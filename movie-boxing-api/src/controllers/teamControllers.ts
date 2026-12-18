import { type Request, type Response } from 'express';
import { pool } from '../config/db.js';
import {
    getMovieData,
    isProfane,
    declinePendingTradesForMovies,
    leaguePhase,
    phaseRefusal,
    MAX_TEAMS_PER_LEAGUE,
    TEAM_NAME_MIN_LENGTH,
    TEAM_NAME_MAX_LENGTH,
} from '../utils/helpers.js';
import { USER_LEAGUE_STANDINGS_SQL } from '../services/leagueService.js';
import * as bcrypt from 'bcrypt';

/**
 * Admin Manual Assignment: Overrides a specific slot for a team.
 * PROTECTED: Requires authenticateToken, requireAuth
 */
export const assignMovie = async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    const { TeamId, TMDBId, SlotNumber } = req.body;

    if (!TeamId || !TMDBId || !SlotNumber) {
        return res.status(400).send("Missing required fields: TeamId, TMDBId, or SlotNumber.");
    }

    const client = await pool.connect();

    try {
        // 1. Get League Context (and verify the caller is the league admin)
        const contextQuery = `
            SELECT l."LeagueId", l."StartingNumber", l."BenchNumber", l."AdminUserId"
            FROM "Teams" t
            JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            WHERE t."TeamId" = $1
        `;
        const contextResult = await client.query(contextQuery, [TeamId]);
        const league = contextResult.rows[0];

        if (!league) {
            return res.status(404).send("League/Team context not found.");
        }

        if (Number(league.AdminUserId) !== userId) {
            return res.status(403).send("Only the league admin can assign movies.");
        }

        const leagueId = league.LeagueId;
        const startingNumber = Number(league.StartingNumber);
        const rosterSize = startingNumber + Number(league.BenchNumber);
        const slot = Number(SlotNumber);

        if (!Number.isInteger(slot) || slot < 1 || slot > rosterSize) {
            return res.status(400).send(`SlotNumber must be between 1 and ${rosterSize}.`);
        }

        const IsStarting = slot <= startingNumber;

        // 2. Resolve Movie: Find or create in Postgres via helper
        const movie = await getMovieData(TMDBId);
        const internalMovieId = movie.MovieId || movie.movieid;

        // 3. Start Transaction
        await client.query('BEGIN');

        // 4. Duplicate Check
        const duplicateCheckQuery = `
            SELECT 1 FROM "TeamMovies" 
            WHERE "LeagueId" = $1 AND "MovieId" = $2 AND "TeamId" <> $3
        `;
        const dupCheck = await client.query(duplicateCheckQuery, [leagueId, internalMovieId, TeamId]);

        if (dupCheck.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).send("This movie is already owned by another team in this league.");
        }

        // 5. Delete existing occupant of the slot
        await client.query(
            'DELETE FROM "TeamMovies" WHERE "TeamId" = $1 AND "OrderDrafted" = $2',
            [TeamId, slot]
        );

        // 6. Insert new assignment
        const insertQuery = `
            INSERT INTO "TeamMovies" ("TeamId", "MovieId", "DateAdded", "IsStarting", "OrderDrafted", "LeagueId")
            VALUES ($1, $2, NOW(), $3, $4, $5)
        `;
        await client.query(insertQuery, [
            TeamId,
            internalMovieId,
            IsStarting,
            slot,
            leagueId
        ]);

        await client.query('COMMIT');
        return res.status(200).json({
            success: true,
            message: `Successfully assigned ${movie.Title || movie.title} to slot ${slot}.`
        });

    } catch (error: any) {
        await client.query('ROLLBACK');
        console.error("Admin Manual Assign Error:", error);
        return res.status(500).send(error.message || "Internal Server Error");
    } finally {
        // CRITICAL: Always release the client back to the pool
        client.release();
    }
};

/**
 * Create a new team and join a league.
 * PROTECTED: Requires authenticateToken, requireAuth
 */
export const createTeam = async (req: Request, res: Response) => {
    // 1. Extract data from middleware and body
    const ownerUserId = req.user!.userId;
    const { TeamName, LeagueId, LeaguePassword } = req.body;

    // 2. Validate required fields
    if (!TeamName || LeagueId === undefined) {
        return res.status(400).send("Missing required fields: TeamName or LeagueId.");
    }

    if (isProfane(TeamName)) {
        return res.status(400).send("Team name contains inappropriate language.");
    }

    // MB-010. Team names had no length rules at all.
    const trimmedName = String(TeamName).trim();
    if (trimmedName.length < TEAM_NAME_MIN_LENGTH || trimmedName.length > TEAM_NAME_MAX_LENGTH) {
        return res.status(400).send(
            `Team name must be between ${TEAM_NAME_MIN_LENGTH} and ${TEAM_NAME_MAX_LENGTH} characters.`
        );
    }

    try {
        // 3. Fetch the league, its phase and its size
        const leagueQuery = `
            SELECT "JoinPasswordHash", "IsDrafting", "HasDrafted", "LeagueWinnerId", "EndDate",
                   (SELECT COUNT(1) FROM "Teams" WHERE "LeagueId" = $1) AS "TeamCount"
            FROM "Leagues"
            WHERE "LeagueId" = $1
        `;
        const leagueResult = await pool.query(leagueQuery, [LeagueId]);

        if (leagueResult.rows.length === 0) {
            return res.status(404).send("League not found.");
        }

        const league = leagueResult.rows[0];

        // MB-010. Joining was possible at ANY point. Joining while IsDrafting
        // changes TotalTeams underneath pickMovie and breaks its snake-order
        // maths; joining afterwards leaves a team with an empty roster that
        // can never be filled.
        const phase = leaguePhase(league);
        if (phase !== 'open') {
            return res.status(409).send(phaseRefusal(phase, 'join this league'));
        }

        const teamCount = Number(league.TeamCount ?? league.teamcount ?? 0);
        if (teamCount >= MAX_TEAMS_PER_LEAGUE) {
            return res.status(409).send(`This league is full (${MAX_TEAMS_PER_LEAGUE} teams).`);
        }

        const dbHash = league.JoinPasswordHash ?? league.joinpasswordhash ?? null;

        // 4. Verification Logic
        // If the league has a password (private), verify it
        if (dbHash !== null) {
            const isMatch = await bcrypt.compare(LeaguePassword || "", dbHash);
            if (!isMatch) {
                return res.status(401).send("Invalid league password.");
            }
        }

        const dupCheck = await pool.query(
            'SELECT 1 FROM "Teams" WHERE "LeagueId" = $1 AND "OwnerUserId" = $2',
            [LeagueId, ownerUserId]
        );
        if (dupCheck.rows.length > 0) {
            return res.status(400).send("You already have a team in this league.");
        }

        // 5. Insert the new team into Postgres
        const insertQuery = `
            INSERT INTO "Teams" ("LeagueId", "OwnerUserId", "TeamName")
            VALUES ($1, $2, $3)
            RETURNING *;
        `;

        const { rows } = await pool.query(insertQuery, [LeagueId, ownerUserId, trimmedName]);

        if (rows.length > 0) {
            return res.status(201).json(rows[0]);
        } else {
            return res.status(500).send("Failed to create team.");
        }

    } catch (error) {
        console.error(`Error creating team: ${error}`);
        return res.status(500).send("Internal server error.");
    }
};

/**
 * Delete a team (owner only).
 * PROTECTED: Requires authenticateToken, requireAuth
 */
export const deleteTeam = async (req: Request, res: Response) => {
    // 1. Get teamId from query string (?id=X)
    const teamId = req.query.id;
    if (!teamId) {
        return res.status(400).send("Team ID is required");
    }

    // 2. Identify the user from our middleware
    const userId = req.user!.userId;
    const numericTeamId = parseInt(teamId as string);

    if (!Number.isInteger(numericTeamId)) {
        return res.status(400).send("Team ID must be a number");
    }

    const client = await pool.connect();

    try {
        // 3. MB-010. Ownership AND phase. Leaving mid-draft changes TotalTeams
        //    under pickMovie's snake-order maths; leaving mid-season removes a
        //    rival from everyone else's standings, and takes that team's movies
        //    out of the league for good.
        const teamRes = await client.query(
            `SELECT t."OwnerUserId", t."LeagueId",
                    l."IsDrafting", l."HasDrafted", l."LeagueWinnerId", l."EndDate"
             FROM "Teams" t
             JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
             WHERE t."TeamId" = $1`,
            [numericTeamId]
        );

        if (teamRes.rows.length === 0) {
            return res.status(404).send("Team not found");
        }

        const team = teamRes.rows[0];

        if (Number(team.OwnerUserId ?? team.owneruserid) !== userId) {
            return res.status(403).send("Forbidden: You are not the owner of this team");
        }

        const phase = leaguePhase(team);
        if (phase !== 'open') {
            return res.status(409).send(phaseRefusal(phase, 'leave this league'));
        }

        // 4. "Teams" has no foreign keys pointing at it (confirmed against the
        //    baseline schema), so nothing cascades and nothing errors — a plain
        //    DELETE would silently orphan "TeamMovies" and "TradeProposals"
        //    rows. In the open phase there should be neither, but clear them in
        //    the same transaction rather than trusting that.
        await client.query('BEGIN');

        await client.query(
            `UPDATE "TradeProposals" SET "Status" = 'Declined', "ProcessedAt" = NOW()
             WHERE "Status" = 'Pending' AND ("ProposingTeamId" = $1 OR "TargetTeamId" = $1)`,
            [numericTeamId]
        );
        await client.query('DELETE FROM "TeamMovies" WHERE "TeamId" = $1', [numericTeamId]);

        const result = await client.query(
            `DELETE FROM "Teams" WHERE "TeamId" = $1 AND "OwnerUserId" = $2`,
            [numericTeamId, userId]
        );

        if (!result.rowCount) {
            await client.query('ROLLBACK');
            return res.status(403).send("Forbidden: You are not the owner of this team or team not found");
        }

        await client.query('COMMIT');
        return res.status(200).send("Team deleted successfully");
    } catch (error) {
        await client.query('ROLLBACK');
        console.error(`Error deleting team: ${error}`);
        return res.status(500).send("Internal server error");
    } finally {
        client.release();
    }
};

/**
 * Fetch all teams for the logged-in user, including their movie picks.
 * Optimized for the dashboard.
 * PROTECTED: Requires authenticateToken, requireAuth
 */
export const getUserTeamsAndPicks = async (req: Request, res: Response) => {
    const userId = req.user!.userId;

    try {
        const query = `
            SELECT 
                t."TeamId", 
                t."TeamName", 
                t."LeagueId",
                l."LeagueName",
                l."StartingNumber",
                l."BenchNumber",
                l."StartDate",
                l."EndDate",
                -- Returns true if today's date is strictly before EndDate, otherwise false
                (CURRENT_DATE < l."EndDate"::date) AS "IsActive",
                tm."MovieId",
                tm."OrderDrafted",
                tm."IsStarting",
                m."Title",
                m."PosterUrl",
                m."USReleaseDate",
                -- Use frozen box office if snapshot exists, otherwise live data
                COALESCE(lms."FrozenBoxOffice", m."BoxOffice") AS "DisplayBoxOffice"
            FROM "Teams" t
            LEFT JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            LEFT JOIN "TeamMovies" tm ON t."TeamId" = tm."TeamId"
            LEFT JOIN "Movies" m ON tm."MovieId" = m."MovieId"
            -- Join snapshot table matching movie data on the exact day the league ended
            LEFT JOIN "LeagueMovieSnapshots" lms ON m."MovieId" = lms."MovieId" 
                AND l."EndDate"::date = lms."SnapshotDate"
            WHERE t."OwnerUserId" = $1
            ORDER BY t."TeamId", tm."OrderDrafted" ASC
        `;

        const { rows } = await pool.query(query, [userId]);

        const teamsMap = new Map();

        rows.forEach(row => {
            const tId = row.TeamId || row.teamid;

            if (!teamsMap.has(tId)) {
                teamsMap.set(tId, {
                    TeamId: tId,
                    TeamName: row.TeamName || row.teamname,
                    LeagueId: row.LeagueId || row.leagueid,
                    LeagueName: row.LeagueName || row.leaguename,
                    StartingNumber: row.StartingNumber || row.startingnumber,
                    BenchNumber: row.BenchNumber || row.benchnumber,
                    IsActive: row.IsActive !== undefined ? row.IsActive : row.isactive,
                    StartDate: row.StartDate,
                    EndDate: row.EndDate,
                    // Filled in below from USER_LEAGUE_STANDINGS_SQL.
                    Rank: null,
                    TiedCount: null,
                    TeamCount: null,
                    TotalRevenue: 0,
                    LeaderRevenue: 0,
                    Picks: []
                });
            }

            const movieId = row.MovieId || row.movieid;
            if (movieId) {
                teamsMap.get(tId).Picks.push({
                    MovieId: movieId,
                    Title: row.Title || row.title,
                    PosterUrl: row.PosterUrl || row.posterurl,
                    // Uses the coalesced display property now!
                    BoxOffice: row.DisplayBoxOffice || row.displayboxoffice,
                    OrderDrafted: row.OrderDrafted || row.orderdrafted,
                    ReleaseDate: row.USReleaseDate || row.usreleasedate,
                    IsStarting: row.IsStarting !== undefined ? row.IsStarting : row.isstarting
                });
            }
        });

        // UI-001. Where the user stands in each league, scored by MB-011's rule
        // rather than by anything the client works out for itself.
        //
        // This is a second query rather than a join because the first one
        // returns one row per PICK: folding a per-team aggregate into it would
        // either need a window over the exploded rows or repeat the total on
        // every pick row. Both are easy to get subtly wrong, and standings are
        // the thing that must not be subtly wrong.
        //
        // It also replaces the total the app used to compute. The client
        // summed `OrderDrafted <= 5` against a hard-coded 5, which counted
        // bench picks and ignored the league's own StartingNumber - the exact
        // disagreement MB-011 was filed to end, still live in the client.
        const { rows: standings } = await pool.query(USER_LEAGUE_STANDINGS_SQL, [userId]);

        for (const s of standings) {
            const team = teamsMap.get(s.TeamId ?? s.teamid);
            if (!team) continue;  // another player's team in the same league
            team.Rank = s.Rank ?? s.rank;
            team.TiedCount = s.TiedCount ?? s.tiedcount;
            team.TeamCount = s.TeamCount ?? s.teamcount;
            team.TotalRevenue = Number(s.TotalRevenue ?? s.totalrevenue ?? 0);
            team.LeaderRevenue = Number(s.LeaderRevenue ?? s.leaderrevenue ?? 0);
        }

        return res.status(200).json(Array.from(teamsMap.values()));

    } catch (error) {
        console.error(`Error fetching user teams and picks: ${error}`);
        return res.status(500).send("Internal server error");
    }
};

/**
 * Public/Peer View: Fetch all teams for a specific user ID.
 * PROTECTED: Requires a valid token, but allows viewing any valid userId.
 */
export const getTeamsByUserId = async (req: Request, res: Response) => {
    // 1. Get the target ID from the query string (?userId=X)
    const targetUserId = req.query.userId;

    if (!targetUserId) {
        return res.status(400).send("User ID is required to view a profile.");
    }

    try {
        // 2. Postgres Join Query
        // We include LeagueName so people can see which leagues their friends are in.
        const query = `
            SELECT 
                t."TeamId", 
                t."TeamName", 
                t."LeagueId",
                l."LeagueName"
            FROM "Teams" t
            LEFT JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            WHERE t."OwnerUserId" = $1
        `;

        const { rows } = await pool.query(query, [parseInt(targetUserId as string)]);

        // 3. Return an empty array if no teams, rather than a 404. 
        // This makes it easier for your Next.js frontend to map() safely.
        return res.status(200).json(rows);

    } catch (err) {
        console.error('Error fetching profile teams:', err);
        return res.status(500).send("Internal Server Error");
    }
};

/**
 * Replace a movie in a team slot (Free Agency logic).
 * Rules: Monthly limit, No premiered movies, League-wide duplicates.
 */
export const replaceMovie = async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    const { TeamId, TMDBId, Slot } = req.body;

    if (!TeamId || !TMDBId || !Slot) {
        return res.status(400).send("Missing TeamId, TMDBId, or Slot.");
    }

    // MB-013. Slot has to be a whole number before it is compared to the
    // roster size below; "99" used to sail through and add an extra movie
    // rather than replacing one.
    const slotNumber = Number(Slot);
    if (!Number.isInteger(slotNumber) || slotNumber < 1) {
        return res.status(400).send("Slot must be a whole number of 1 or more.");
    }

    const client = await pool.connect();

    try {
        // 1. Auth & League Context Check (Now fetching the occupant as well).
        //    This runs BEFORE the movie is resolved: getMovieData inserts the
        //    TMDB record if it is new, so resolving first let anyone who could
        //    reach the endpoint write rows into "Movies" for a team they do
        //    not own. It also saves a TMDB call on a request that cannot win.
        const teamQuery = `
            SELECT
                l."LeagueId", l."StartingNumber", l."BenchNumber", l."StartDate", t."OwnerUserId",
                tm."MovieId" AS "OccupantMovieId",
                m."Title" AS "OccupantTitle",
                m."InternationalReleaseDate" AS "OccupantReleaseDate"
            FROM "Teams" t
            JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            LEFT JOIN "TeamMovies" tm ON t."TeamId" = tm."TeamId" AND tm."OrderDrafted" = $2
            LEFT JOIN "Movies" m ON tm."MovieId" = m."MovieId"
            WHERE t."TeamId" = $1
        `;
        const teamRes = await client.query(teamQuery, [TeamId, slotNumber]);
        const team = teamRes.rows[0];

        if (!team) return res.status(404).send("Team not found.");

        if ((team.OwnerUserId || team.owneruserid) !== userId) {
            return res.status(403).send("You do not have Front Office authority for this team.");
        }

        const leagueId = team.LeagueId || team.leagueid;
        const startingNumber = team.StartingNumber || team.startingnumber;
        const benchNumber = team.BenchNumber ?? team.benchnumber ?? 0;
        const rosterSize = Number(startingNumber) + Number(benchNumber);

        // MB-013. The upper bound, which the endpoint never had.
        if (slotNumber > rosterSize) {
            return res.status(400).send(
                `Slot must be between 1 and ${rosterSize} for this league's roster.`
            );
        }

        const IsStarting = slotNumber <= startingNumber;

        // 2. Resolve Incoming Movie
        const movie = await getMovieData(TMDBId);
        const internalMovieId = movie.MovieId || movie.movieid;

        const today = new Date();
        const incomingReleaseDate = new Date(movie.InternationalReleaseDate || movie.internationalreleasedate);

        // Rule: Cannot sign a movie that has already released
        if (incomingReleaseDate <= today) {
            return res.status(400).send("Cannot sign a movie that has already premiered.");
        }

        // 3. Rule: Cannot replace a STARTING movie if it has already premiered
        if (IsStarting && team.OccupantReleaseDate) {
            const occupantRelease = new Date(team.OccupantReleaseDate);
            if (occupantRelease <= today) {
                return res.status(400).send(
                    `Illegal Move: ${team.OccupantTitle} has already premiered and is locked in a starting slot.`
                );
            }
        }

        await client.query('BEGIN');

        // 0. Ensure league season has officially started
        // (Assuming `leagueStartDate` is fetched from your DB or passed in)
        if (new Date() < new Date(team.StartDate || team.startdate)) {
            await client.query('ROLLBACK');
            return res.status(400).send("Front Office Error: Free agency opens after the league start date.");
        }

        // 4. Monthly Cooldown Check (Calendar Month)
        // Checks if a free agent was already signed in the current calendar month,
        // explicitly ignoring initial draft picks.
        const cooldownQuery = `
            SELECT 1 FROM "TeamMovies" 
            WHERE "TeamId" = $1 
            AND "AcquisitionType" = 'FREE_AGENT' -- Excludes draft picks
            AND EXTRACT(MONTH FROM "DateAdded") = EXTRACT(MONTH FROM NOW())
            AND EXTRACT(YEAR FROM "DateAdded") = EXTRACT(YEAR FROM NOW())
        `;

        const cooldownRes = await client.query(cooldownQuery, [TeamId]);
        if (cooldownRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).send("Front Office Error: You have already used your free agent signing for this month.");
        }

        // 5. Duplicate Check (League-wide)
        const dupQuery = `SELECT 1 FROM "TeamMovies" WHERE "LeagueId" = $1 AND "MovieId" = $2`;
        const dupRes = await client.query(dupQuery, [leagueId, internalMovieId]);
        if (dupRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).send("Scouting Error: That movie is already on a roster in this league.");
        }

        // 6. Execute the Swap
        await client.query(
            'DELETE FROM "TeamMovies" WHERE "TeamId" = $1 AND "OrderDrafted" = $2',
            [TeamId, slotNumber]
        );

        const insertQuery = `
            INSERT INTO "TeamMovies" ("TeamId", "MovieId", "DateAdded", "IsStarting", "OrderDrafted", "LeagueId", "AcquisitionType")
            VALUES ($1, $2, NOW(), $3, $4, $5, $6)
        `;
        await client.query(insertQuery, [TeamId, internalMovieId, IsStarting, slotNumber, leagueId, 'FREE_AGENT']);

        // 7. MB-009. The outgoing movie just left this roster, so any pending
        //    trade for it can never be honoured. Decline those now, in this
        //    league only, rather than leaving them to fail at accept time.
        const outgoingMovieId = Number(team.OccupantMovieId ?? team.occupantmovieid);
        if (Number.isInteger(outgoingMovieId)) {
            await declinePendingTradesForMovies(client, Number(leagueId), [outgoingMovieId]);
        }

        await client.query('COMMIT');
        return res.status(200).send("Transaction Complete! Movie swapped.");

    } catch (error: any) {
        await client.query('ROLLBACK');
        console.error("Replace Movie Error:", error);
        return res.status(500).send(error.message || "Internal Server Error");
    } finally {
        client.release();
    }
};

/**
 * Swap two movie slots within the same team.
 * Rule: A movie cannot move from Bench to Starter if it has already premiered.
 */
export const swapMovies = async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    const { TeamId, Slot1, Slot2 } = req.body;

    if (!TeamId || Slot1 === undefined || Slot2 === undefined) {
        return res.status(400).send("Missing TeamId, Slot1, or Slot2");
    }

    if (Number(Slot1) === Number(Slot2)) {
        return res.status(400).send("Choose two different slots to swap.");
    }

    const client = await pool.connect();

    try {
        // 0. Only the team owner may reshuffle their roster
        const ownerRes = await client.query(
            'SELECT "OwnerUserId" FROM "Teams" WHERE "TeamId" = $1',
            [TeamId]
        );
        if (ownerRes.rows.length === 0) {
            return res.status(404).send("Team not found.");
        }
        if (Number(ownerRes.rows[0].OwnerUserId) !== userId) {
            return res.status(403).send("You do not have Front Office authority for this team.");
        }

        // 1. Get starting limit (and validate existence)
        const contextQuery = `
            SELECT l."StartingNumber", tm."OrderDrafted", m."InternationalReleaseDate", m."Title"
            FROM "Teams" t
            JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            JOIN "TeamMovies" tm ON t."TeamId" = tm."TeamId"
            JOIN "Movies" m ON tm."MovieId" = m."MovieId"
            WHERE t."TeamId" = $1 AND (tm."OrderDrafted" = $2 OR tm."OrderDrafted" = $3)
        `;
        const contextRes = await client.query(contextQuery, [TeamId, Slot1, Slot2]);

        if (contextRes.rows.length < 2) {
            return res.status(404).send("One or both slots are empty.");
        }

        const startingLimit = contextRes.rows[0].StartingNumber || contextRes.rows[0].startingnumber;

        // 2. Perform Release Date Check
        const today = new Date();
        for (const movie of contextRes.rows) {
            const current = movie.OrderDrafted || movie.orderdrafted;
            const target = current === Slot1 ? Slot2 : Slot1;

            // Check if movie is crossing the "Start/Bench Line"
            const isMovingToBench = current <= startingLimit && target > startingLimit;
            const isMovingToStarter = current > startingLimit && target <= startingLimit;

            if (isMovingToBench || isMovingToStarter) {
                const releaseDate = new Date(movie.InternationalReleaseDate || movie.internationalreleasedate);

                if (releaseDate <= today) {
                    const direction = isMovingToBench ? "be benched" : "be started";
                    return res.status(400).send(
                        `Illegal Move: ${movie.Title} has already released and cannot ${direction}.`
                    );
                }
            }
        }

        // 3. THE SINGLE STATEMENT SWAP
        const swapQuery = `
            UPDATE "TeamMovies"
            SET 
                "OrderDrafted" = CASE 
                    WHEN "OrderDrafted" = $1 THEN $2 
                    ELSE $1 
                END,
                "IsStarting" = CASE 
                    WHEN (CASE WHEN "OrderDrafted" = $1 THEN $2 ELSE $1 END) <= $3 THEN TRUE 
                    ELSE FALSE 
                END
            WHERE "TeamId" = $4 AND "OrderDrafted" IN ($1, $2)
        `;

        await client.query(swapQuery, [Slot1, Slot2, startingLimit, TeamId]);

        return res.status(200).send("Swap successful");

    } catch (err) {
        console.error("Swap Error:", err);
        return res.status(500).send("Database error.");
    } finally {
        client.release();
    }
};

/**
 * Update an existing team (owner only).
 * Currently supports updating TeamName.
 */
export const updateTeam = async (req: Request, res: Response) => {
    // 1. Identification
    const teamId = req.query.id;
    const userId = req.user!.userId;
    const { TeamName } = req.body;

    if (!teamId) return res.status(400).send("Team ID is required");
    if (!TeamName) return res.status(400).send("No fields provided to update");

    if (isProfane(TeamName)) {
        return res.status(400).send("Team name contains inappropriate language.");
    }

    if (userId == 7) {
        return res.status(403).send("Nick, you have lost team naming privileges.");
    }

    try {
        // 2. Postgres Dynamic Update
        // Note: Using RETURNING * to replace OUTPUT INSERTED.*
        const query = `
            UPDATE "Teams"
            SET "TeamName" = $1
            WHERE "TeamId" = $2 AND "OwnerUserId" = $3
            RETURNING *;
        `;

        const { rows } = await pool.query(query, [
            TeamName,
            parseInt(teamId as string),
            userId
        ]);

        if (rows.length > 0) {
            return res.status(200).json(rows[0]);
        } else {
            return res.status(403).send("Forbidden: You are not the owner or team not found");
        }
    } catch (error) {
        console.error(`Error updating team: ${error}`);
        return res.status(500).send("Internal server error");
    }
};

/**
 * Admin Endpoint: Clear a specific roster slot for a team.
 * PROTECTED: Requires authenticateToken, requireAuth
 * Body: { TeamId, OrderDrafted, LeagueId }
 */
export const clearRosterSlot = async (req: Request, res: Response) => {
    const adminUserId = req.user!.userId; // Assuming middleware sets this
    const { TeamId, OrderDrafted, LeagueId } = req.body;

    if (!TeamId || !OrderDrafted || !LeagueId) {
        return res.status(400).send("Missing required fields.");
    }

    const client = await pool.connect();

    try {
        // 1. Verify Requesting User is the League Admin
        const adminCheck = await client.query(
            'SELECT "AdminUserId" FROM "Leagues" WHERE "LeagueId" = $1',
            [LeagueId]
        );

        if (adminCheck.rows[0]?.AdminUserId !== adminUserId) {
            return res.status(403).send("Only the league admin can clear slots.");
        }

        await client.query('BEGIN');

        // 2. Delete the record, keeping the movie that left the roster.
        const deleteResult = await client.query(
            `DELETE FROM "TeamMovies"
             WHERE "TeamId" = $1 AND "OrderDrafted" = $2 AND "LeagueId" = $3
             RETURNING "MovieId"`,
            [TeamId, OrderDrafted, LeagueId]
        );

        if (deleteResult.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).send("No movie found in that slot.");
        }

        // 3. MB-009. Pending trades for a movie that is no longer on a roster
        //    can never be honoured, so decline them in the same transaction.
        const removed = deleteResult.rows.map((r: any) => Number(r.MovieId ?? r.movieid));
        const declined = await declinePendingTradesForMovies(client, Number(LeagueId), removed);

        await client.query('COMMIT');

        return res.status(200).json({
            success: true,
            message: "Slot cleared successfully.",
            declinedTrades: declined,
        });

    } catch (error: any) {
        await client.query('ROLLBACK');
        console.error(`Clear Slot Error: ${error.message}`);
        return res.status(500).send("Internal server error.");
    } finally {
        client.release();
    }
};

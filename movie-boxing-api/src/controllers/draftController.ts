import { type Request, type Response } from 'express';
import { pool } from '../config/db.js';
import { getMovieData, draftOrderForPickPosition } from '../utils/helpers.js';
import { io } from '../index.js';
import { notifyDraftTurn } from '../services/notificationService.js';

/**
 * Draft/Pick a movie for a team.
 * Validates league dates, roster limits, and availability.
 */
export const pickMovie = async (req: Request, res: Response) => {
    const ownerUserId = req.user!.userId;
    const TeamId = Number(req.body.TeamId);
    const { tmdbId } = req.body;

    if (!TeamId || tmdbId === undefined) {
        return res.status(400).send("Missing TeamId or tmdbId");
    }

    let movie: any;
    try {
        // Resolve (or create) the movie before opening the transaction: this may call TMDB.
        movie = await getMovieData(tmdbId);
    } catch (error: any) {
        console.error(`Pick Error (movie lookup): ${error.message}`);
        return res.status(400).send("Could not find that movie.");
    }
    const internalMovieId = movie.MovieId || movie.movieid;

    const client = await pool.connect();
    let inTransaction = false;

    try {
        await client.query('BEGIN');
        inTransaction = true;

        // 1. Lock the league row so concurrent picks are serialized.
        //    Every pick in a league must take this lock before validating the turn.
        const lockRes = await client.query(
            `SELECT l."LeagueId"
             FROM "Leagues" l
             JOIN "Teams" t ON t."LeagueId" = l."LeagueId"
             WHERE t."TeamId" = $1
             FOR UPDATE OF l`,
            [TeamId]
        );

        if (lockRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).send("Team or Movie not found");
        }

        // 2. Get Stats and calculate Current Turn (now consistent under the lock)
        const validationQuery = `
            SELECT 
                (SELECT COUNT(*) FROM "TeamMovies" WHERE "LeagueId" = l."LeagueId" AND "MovieId" = $1) as "AlreadyPicked",
                (SELECT COUNT(*) FROM "TeamMovies" WHERE "TeamId" = $2) as "CurrentPicks",
                (SELECT COUNT(*) FROM "Teams" WHERE "LeagueId" = l."LeagueId") as "TotalTeams",
                t."OwnerUserId", t."DraftOrder",
                l."StartingNumber", l."BenchNumber", l."LeagueId",
                l."StartDate", l."EndDate", l."PreferredReleaseDate",
                l."IsDrafting", l."HasDrafted",
                l."DraftUsersTurn" as "CurrentPickPosition",
                m."USReleaseDate", m."InternationalReleaseDate"
            FROM "Teams" t
            JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            JOIN "Movies" m ON m."MovieId" = $1
            WHERE t."TeamId" = $2
        `;

        const valRes = await client.query(validationQuery, [internalMovieId, TeamId]);
        const stats = valRes.rows[0];

        if (!stats) {
            await client.query('ROLLBACK');
            return res.status(404).send("Team or Movie not found");
        }

        if (!stats.IsDrafting || stats.HasDrafted) {
            await client.query('ROLLBACK');
            return res.status(400).send("This league is not currently drafting.");
        }

        const leagueId = stats.LeagueId;
        const currentPickPosition = parseInt(stats.CurrentPickPosition);
        const totalTeams = parseInt(stats.TotalTeams);
        const userDraftOrder = parseInt(stats.DraftOrder);
        const currentPicksCount = parseInt(stats.CurrentPicks);

        // 3. VERIFY CURRENT TURN (SNAKE LOGIC)
        // MB-050: this arithmetic now lives in one place, because the push
        // notification for "it's your turn" needs the identical calculation.
        const expectedOrder = draftOrderForPickPosition(currentPickPosition, totalTeams);

        if (userDraftOrder !== expectedOrder || Number(stats.OwnerUserId) !== ownerUserId) {
            await client.query('ROLLBACK');
            return res.status(403).send("It is not your turn to draft.");
        }

        // 4. Roster & Date Validations
        if (parseInt(stats.AlreadyPicked) > 0) {
            await client.query('ROLLBACK');
            return res.status(400).send("Movie already taken");
        }

        const maxRosterSize = stats.StartingNumber + stats.BenchNumber;
        if (currentPicksCount >= maxRosterSize) {
            await client.query('ROLLBACK');
            return res.status(400).send("Roster full");
        }

        const releaseDate = new Date(stats.PreferredReleaseDate === 'us' ? stats.USReleaseDate : stats.InternationalReleaseDate);
        if (releaseDate < new Date(stats.StartDate) || releaseDate > new Date(stats.EndDate)) {
            await client.query('ROLLBACK');
            return res.status(400).send("Movie release date outside league window");
        }

        // 5. Insert the Pick
        const rosterSlot = currentPicksCount + 1;
        const isBench = currentPicksCount >= stats.StartingNumber;

        const insertPick = `
            INSERT INTO "TeamMovies" ("TeamId", "MovieId", "DateAdded", "IsStarting", "OrderDrafted", "LeagueId")
            VALUES ($1, $2, NOW(), $3, $4, $5)
        `;
        await client.query(insertPick, [TeamId, internalMovieId, !isBench, rosterSlot, leagueId]);

        // 6. Advance Global Draft Position or Finish League
        const nextPickPosition = currentPickPosition + 1;
        const maxGlobalPicks = totalTeams * maxRosterSize;

        // Check if this was the final pick of the draft
        const isLastPick = currentPickPosition === maxGlobalPicks;

        if (isLastPick) {
            // Finalize the league status
            await client.query(`
                UPDATE "Leagues" 
                SET "IsDrafting" = false, 
                    "HasDrafted" = true 
                WHERE "LeagueId" = $1
            `, [leagueId]);
        } else {
            // Just move to the next person
            await client.query(`
                UPDATE "Leagues" 
                SET "DraftUsersTurn" = $1 
                WHERE "LeagueId" = $2
            `, [nextPickPosition, leagueId]);
        }

        await client.query('COMMIT');
        inTransaction = false;

        // 7. Broadcast to Arena
        io.to(`league_${leagueId}`).emit("draftUpdate", {
            lastPick: movie.Title,
            nextPick: isLastPick ? currentPickPosition : nextPickPosition,
            isFinished: isLastPick
        });

        // MB-050: push the next drafter. The socket broadcast above only
        // reaches people with the app OPEN, which is precisely not the person
        // who needs telling. Not awaited: a draft pick is watched live and must
        // not wait on Expo. No push on the final pick - nobody is on the clock.
        if (!isLastPick) {
            void notifyDraftTurn(leagueId, nextPickPosition);
        }

        return res.status(201).json({
            success: true,
            nextPick: isLastPick ? currentPickPosition : nextPickPosition,
            isFinished: isLastPick
        });

    } catch (error: any) {
        if (inTransaction) await client.query('ROLLBACK');
        console.error(`Pick Error: ${error.message}`);
        return res.status(500).send("Internal server error");
    } finally {
        client.release();
    }
};

/**
 * startDraft: Endpoint to start the draft for a league. 
 * Validates admin status, ensures the league hasn't already drafted, 
 * and toggles IsDrafting to true.
 */
export const startDraft = async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    const leagueId = Number(req.body.leagueId ?? req.query.id);
    const { newOrder } = req.body; // newOrder: [{ teamId, order }]

    if (!leagueId) {
        return res.status(400).send("League ID is required.");
    }

    const client = await pool.connect();
    let inTransaction = false;

    try {
        await client.query('BEGIN');
        inTransaction = true;

        // 1. Lock the league and verify the caller is its admin and it hasn't drafted yet
        const leagueRes = await client.query(
            `SELECT "AdminUserId", "IsDrafting", "HasDrafted" FROM "Leagues" WHERE "LeagueId" = $1 FOR UPDATE`,
            [leagueId]
        );
        const league = leagueRes.rows[0];

        if (!league) {
            await client.query('ROLLBACK');
            return res.status(404).send("League not found.");
        }
        if (Number(league.AdminUserId) !== userId) {
            await client.query('ROLLBACK');
            return res.status(403).send("Only the league admin can start the draft.");
        }
        if (league.IsDrafting || league.HasDrafted) {
            await client.query('ROLLBACK');
            return res.status(409).send("This league's draft has already started.");
        }

        // 2. Update the Draft Order: must cover every team exactly once with orders 1..N
        if (newOrder !== undefined) {
            const teamsRes = await client.query(
                'SELECT "TeamId" FROM "Teams" WHERE "LeagueId" = $1',
                [leagueId]
            );
            const leagueTeamIds = new Set(teamsRes.rows.map((r: any) => Number(r.TeamId)));
            const orderTeamIds = Array.isArray(newOrder) ? newOrder.map((i: any) => Number(i?.teamId)) : [];
            const orders = Array.isArray(newOrder) ? newOrder.map((i: any) => Number(i?.order)).sort((a, b) => a - b) : [];

            const isValidOrder =
                Array.isArray(newOrder) &&
                newOrder.length === leagueTeamIds.size &&
                new Set(orderTeamIds).size === orderTeamIds.length &&
                orderTeamIds.every(id => leagueTeamIds.has(id)) &&
                orders.every((o, idx) => o === idx + 1);

            if (!isValidOrder) {
                await client.query('ROLLBACK');
                return res.status(400).send("Draft order must list every team in the league exactly once, numbered 1 to N.");
            }

            for (const item of newOrder) {
                await client.query(
                    `UPDATE "Teams" SET "DraftOrder" = $1 WHERE "TeamId" = $2 AND "LeagueId" = $3`,
                    [Number(item.order), Number(item.teamId), leagueId]
                );
            }
        }

        // 3. Flip the League status and set the turn to 1
        await client.query(
            `UPDATE "Leagues" SET "IsDrafting" = true, "DraftUsersTurn" = 1 WHERE "LeagueId" = $1`,
            [leagueId]
        );

        await client.query('COMMIT');
        inTransaction = false;

        // 4. Broadcast via Socket that the draft has begun
        io.to(`league_${leagueId}`).emit("draftStarted", { leagueId });

        return res.status(200).json({ success: true });

    } catch (error: any) {
        if (inTransaction) await client.query('ROLLBACK');
        console.error("Start Draft Error:", error);
        return res.status(500).send("Failed to start draft");
    } finally {
        client.release();
    }
};

/**
 * updateDraftOrder: Endpoint to update the draft order of teams in a league.
 * Validates admin status and updates the DraftOrder field for each team.
 * Expects body: { leagueId: number, newOrder: [{ teamId: number, order: number }] }
 */
export const updateDraftOrder = async (req: Request, res: Response) => {
    const { leagueId, newOrder } = req.body; // newOrder: [{ teamId: 1, order: 1 }, { teamId: 2, order: 2 }]
    const userId = req.user!.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Security: Ensure the user is the Admin for this league
        const adminCheck = await client.query(
            'SELECT "AdminUserId" FROM "Leagues" WHERE "LeagueId" = $1',
            [leagueId]
        );

        if (adminCheck.rows[0]?.AdminUserId !== userId) {
            throw new Error("Unauthorized");
        }

        // Update each team's position
        for (const item of newOrder) {
            await client.query(
                'UPDATE "Teams" SET "DraftOrder" = $1 WHERE "TeamId" = $2 AND "LeagueId" = $3',
                [item.order, item.teamId, leagueId]
            );
        }

        await client.query('COMMIT');
        res.status(200).send("Order updated");
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).send("Failed to update order");
    } finally {
        client.release();
    }
};
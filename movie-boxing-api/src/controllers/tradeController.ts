import { type Request, type Response } from 'express';
import { pool } from '../config/db.js';
import { notifyTradeOffered } from '../services/notificationService.js';
import { declinePendingTradesForMovies } from '../utils/helpers.js';

/**
 * Create Trade Proposal
 * POST /api/trades/create
 */
export const createTrade = async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    const ProposingTeamId = Number(req.body.ProposingTeamId);
    const TargetTeamId = Number(req.body.TargetTeamId);
    const OfferedMovieId = Number(req.body.OfferedMovieId);
    const RequestedMovieId = Number(req.body.RequestedMovieId);
    const { Incentive } = req.body;

    if (!ProposingTeamId || !TargetTeamId || !OfferedMovieId || !RequestedMovieId) {
        return res.status(400).send("Missing required fields for trade proposal.");
    }

    if (ProposingTeamId === TargetTeamId) {
        return res.status(400).send("A team cannot trade with itself.");
    }

    try {
        // Only the owner of the proposing team may offer its movies
        const ownerRes = await pool.query(
            'SELECT "OwnerUserId" FROM "Teams" WHERE "TeamId" = $1',
            [ProposingTeamId]
        );
        if (ownerRes.rows.length === 0) {
            return res.status(404).send("Proposing team not found.");
        }
        if (Number(ownerRes.rows[0].OwnerUserId) !== userId) {
            return res.status(403).send("You can only propose trades for your own team.");
        }

        const verificationQuery = `
            SELECT tm."TeamId", tm."MovieId", t."LeagueId", l."StartDate", l."EndDate"
            FROM "TeamMovies" tm
            JOIN "Teams" t ON tm."TeamId" = t."TeamId"
            JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
            WHERE tm."TeamId" IN ($1, $2) AND tm."MovieId" IN ($3, $4);
        `;
        const vResult = await pool.query(verificationQuery, [ProposingTeamId, TargetTeamId, OfferedMovieId, RequestedMovieId]);

        if (vResult.rows.length < 2) {
            return res.status(404).send("Ownership verification failed.");
        }

        const [rowA, rowB] = vResult.rows;

        if (rowA.LeagueId !== rowB.LeagueId) {
            return res.status(400).send("Teams must be in the same league.");
        }

        const now = new Date();
        if (now < rowA.StartDate || now > rowA.EndDate) {
            return res.status(403).send("Trades are only allowed while the league is active.");
        }

        const proposerOwnsOffered = vResult.rows.find(r => r.TeamId === ProposingTeamId && r.MovieId === OfferedMovieId);
        const targetOwnsRequested = vResult.rows.find(r => r.TeamId === TargetTeamId && r.MovieId === RequestedMovieId);

        if (!proposerOwnsOffered || !targetOwnsRequested) {
            return res.status(403).send("One of the teams no longer owns the movie involved.");
        }

        // Updated INSERT to use the 'Status' ENUM
        const insertQuery = `
            INSERT INTO "TradeProposals" ("ProposingTeamId", "TargetTeamId", "OfferedMovieId", "RequestedMovieId", "Incentive", "CreatedAt", "Status")
            VALUES ($1, $2, $3, $4, $5, NOW(), 'Pending')
            RETURNING *;
        `;

        const { rows } = await pool.query(insertQuery, [ProposingTeamId, TargetTeamId, OfferedMovieId, RequestedMovieId, Incentive || null]);

        // MB-050: tell the other side. Deliberately NOT awaited - the proposer
        // is waiting on this response and should not also wait on a round trip
        // to Expo. notifyTradeOffered swallows its own errors, so this cannot
        // become an unhandled rejection, and a failed push must never turn a
        // successfully recorded trade into an error.
        void notifyTradeOffered(Number(rows[0].TradeId ?? rows[0].tradeid));

        return res.status(201).json(rows[0]);
    } catch (error) {
        console.error(`Error proposing trade: ${error}`);
        return res.status(500).send("Internal server error.");
    }
};

/**
 * Accept Trade Proposal
 */
export const acceptTrade = async (req: Request, res: Response) => {
    const ownerUserId = req.user!.userId;
    const { TradeId } = req.body;

    if (!TradeId) return res.status(400).send("Trade ID required.");

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const tradeQuery = `
            SELECT t.*, l."StartDate", l."EndDate", l."LeagueId",
                   team."OwnerUserId" as "TargetOwnerId",
                   proposer."LeagueId" AS "ProposerLeagueId"
            FROM "TradeProposals" t
            JOIN "Teams" team ON t."TargetTeamId" = team."TeamId"
            JOIN "Teams" proposer ON t."ProposingTeamId" = proposer."TeamId"
            JOIN "Leagues" l ON team."LeagueId" = l."LeagueId"
            WHERE t."TradeId" = $1 AND t."Status" = 'Pending';
        `;
        const tradeRes = await client.query(tradeQuery, [TradeId]);

        if (tradeRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).send("Trade proposal not found or already processed.");
        }

        const trade = tradeRes.rows[0];

        if (trade.TargetOwnerId !== ownerUserId) {
            await client.query('ROLLBACK');
            return res.status(403).send("Only the trade recipient can accept this trade.");
        }

        const now = new Date();
        if (now < trade.StartDate || now > trade.EndDate) {
            await client.query('ROLLBACK');
            return res.status(403).send("Trades cannot be accepted outside of active league dates.");
        }

        const leagueId = Number(trade.LeagueId);

        // The two teams must still be in the same league. createTrade checks
        // this, but nothing stops the rosters changing in between.
        if (Number(trade.ProposerLeagueId) !== leagueId) {
            await client.query('ROLLBACK');
            return res.status(409).send("The teams in this trade are no longer in the same league.");
        }

        // MB-009. Re-verify ownership AT ACCEPT TIME, under a row lock.
        // Nothing did this before: if the proposer had since dropped the
        // offered movie (free agency, or a slot the admin cleared), the first
        // UPDATE matched no rows, the second still ran, and the movie ended up
        // on both teams. Locking both rows also serialises two accepts racing.
        const lockRes = await client.query(
            `
            SELECT "TeamId", "MovieId"
            FROM "TeamMovies"
            WHERE "LeagueId" = $5
              AND (("TeamId" = $1 AND "MovieId" = $2) OR ("TeamId" = $3 AND "MovieId" = $4))
            FOR UPDATE
            `,
            [trade.ProposingTeamId, trade.OfferedMovieId, trade.TargetTeamId, trade.RequestedMovieId, leagueId]
        );

        const holds = (teamId: number, movieId: number) =>
            lockRes.rows.some(
                (r: any) => Number(r.TeamId ?? r.teamid) === Number(teamId)
                         && Number(r.MovieId ?? r.movieid) === Number(movieId)
            );

        if (!holds(trade.ProposingTeamId, trade.OfferedMovieId) ||
            !holds(trade.TargetTeamId, trade.RequestedMovieId)) {
            // Stale proposal: decline it rather than leave it pending forever.
            await client.query(
                `UPDATE "TradeProposals" SET "Status" = 'Declined', "ProcessedAt" = NOW() WHERE "TradeId" = $1`,
                [TradeId]
            );
            await client.query('COMMIT');
            return res.status(409).send("One of the teams no longer owns the movie in this trade. The proposal has been declined.");
        }

        // ATOMIC SWAP. Each UPDATE must touch exactly one row; anything else
        // means the roster moved under us, so give up on the whole thing.
        //
        // Two UPDATEs, not delete-and-insert: between them the requested movie
        // sits on both teams, which only survives because
        // UQ_TeamMovies_League_Movie is DEFERRABLE INITIALLY DEFERRED.
        const swapOne = await client.query(
            `UPDATE "TeamMovies" SET "MovieId" = $1 WHERE "TeamId" = $2 AND "MovieId" = $3`,
            [trade.RequestedMovieId, trade.ProposingTeamId, trade.OfferedMovieId]
        );
        const swapTwo = await client.query(
            `UPDATE "TeamMovies" SET "MovieId" = $1 WHERE "TeamId" = $2 AND "MovieId" = $3`,
            [trade.OfferedMovieId, trade.TargetTeamId, trade.RequestedMovieId]
        );

        if (swapOne.rowCount !== 1 || swapTwo.rowCount !== 1) {
            await client.query('ROLLBACK');
            console.error(
                `Trade ${TradeId} swap touched ${swapOne.rowCount}/${swapTwo.rowCount} rows, expected 1/1`
            );
            return res.status(409).send("The rosters changed while this trade was being accepted. Nothing was moved.");
        }

        // Updated UPDATE to 'Accepted'
        await client.query(
            `UPDATE "TradeProposals" SET "Status" = 'Accepted', "ProcessedAt" = NOW() WHERE "TradeId" = $1`,
            [TradeId]
        );

        // Auto-decline the other pending trades for these two movies — in THIS
        // league only. The old query matched "MovieId" alone, so accepting a
        // trade here declined unrelated proposals in every other league.
        await declinePendingTradesForMovies(
            client,
            leagueId,
            [Number(trade.OfferedMovieId), Number(trade.RequestedMovieId)],
            Number(TradeId)
        );

        await client.query('COMMIT');
        return res.status(200).json({ message: "Trade successful. Rosters updated." });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error("Accept Trade Error:", error);
        return res.status(500).send("Internal server error.");
    } finally {
        client.release();
    }
};

/**
 * Deny (Target) or Rescind (Proposer) Trade Proposal
 */
export const denyTrade = async (req: Request, res: Response) => {
    const ownerUserId = req.user!.userId;
    const { TradeId } = req.body;

    if (!TradeId) return res.status(400).send("Trade ID required.");

    try {
        const findQuery = `
            SELECT t.*, 
                   tp."OwnerUserId" as "ProposerOwnerId",
                   tt."OwnerUserId" as "TargetOwnerId"
            FROM "TradeProposals" t
            JOIN "Teams" tp ON t."ProposingTeamId" = tp."TeamId"
            JOIN "Teams" tt ON t."TargetTeamId" = tt."TeamId"
            WHERE t."TradeId" = $1 AND t."Status" = 'Pending';
        `;
        const tradeRes = await pool.query(findQuery, [TradeId]);

        if (tradeRes.rows.length === 0) {
            return res.status(404).send("Pending trade proposal not found.");
        }

        const trade = tradeRes.rows[0];
        const isProposer = trade.ProposerOwnerId === ownerUserId;
        const isTarget = trade.TargetOwnerId === ownerUserId;

        if (!isProposer && !isTarget) {
            return res.status(403).send("You are not authorized to modify this trade.");
        }

        // Logic to differentiate Status
        const newStatus = isProposer ? 'Rescinded' : 'Declined';

        await pool.query(
            `UPDATE "TradeProposals" SET "Status" = $1, "ProcessedAt" = NOW() WHERE "TradeId" = $2`,
            [newStatus, TradeId]
        );

        return res.status(200).json({ message: isTarget ? "Trade denied." : "Trade withdrawn." });
    } catch (error) {
        console.error("Deny Trade Error:", error);
        return res.status(500).send("Internal server error.");
    }
};

/**
 * Get Pending Trades for User
 */
export const getPendingTrades = async (req: Request, res: Response) => {
    const userId = req.user!.userId;

    try {
        const query = `
            SELECT t.*, 
                   m1."Title" as "OfferedMovieTitle", m1."PosterUrl" as "OfferedPoster",
                   m2."Title" as "RequestedMovieTitle", m2."PosterUrl" as "RequestedPoster",
                   tp."TeamName" as "ProposingTeamName", tp."OwnerUserId" as "ProposingOwnerUserId",
                   tt."TeamName" as "TargetTeamName", tt."OwnerUserId" as "TargetOwnerUserId",
                   l."LeagueId", l."LeagueName"
            FROM "TradeProposals" t
            JOIN "Teams" tp ON t."ProposingTeamId" = tp."TeamId"
            JOIN "Teams" tt ON t."TargetTeamId" = tt."TeamId"
            JOIN "Movies" m1 ON t."OfferedMovieId" = m1."MovieId"
            JOIN "Movies" m2 ON t."RequestedMovieId" = m2."MovieId"
            JOIN "Leagues" l ON tp."LeagueId" = l."LeagueId"
            WHERE t."Status" = 'Pending' 
            AND (tp."OwnerUserId" = $1 OR tt."OwnerUserId" = $1);
        `;
        const { rows } = await pool.query(query, [userId]);
        return res.json(rows);
    } catch (error) {
        return res.status(500).send("Internal server error.");
    }
};

/**
 * Get Trade History for a League
 */
export const getTradeHistory = async (req: Request, res: Response) => {
    const { id } = req.query;

    try {
        const query = `
            SELECT t.*, 
                   m1."Title" as "OfferedMovieTitle", 
                   m2."Title" as "RequestedMovieTitle",
                   tp."TeamName" as "ProposingTeamName",
                   tt."TeamName" as "TargetTeamName"
            FROM "TradeProposals" t
            JOIN "Teams" tp ON t."ProposingTeamId" = tp."TeamId"
            JOIN "Teams" tt ON t."TargetTeamId" = tt."TeamId"
            JOIN "Movies" m1 ON t."OfferedMovieId" = m1."MovieId"
            JOIN "Movies" m2 ON t."RequestedMovieId" = m2."MovieId"
            WHERE tp."LeagueId" = $1 
              AND t."Status" != 'Pending'
            ORDER BY t."ProcessedAt" DESC;
        `;
        const { rows } = await pool.query(query, [id]);
        return res.json(rows);
    } catch (error) {
        console.error(error);
        return res.status(500).send("Internal server error.");
    }
};
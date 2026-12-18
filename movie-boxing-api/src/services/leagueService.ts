import { pool } from '../config/db.js';

/**
 * MB-011. ONE definition of what a team has scored, shared by the leaderboard
 * and the winner calculation.
 *
 * They used to disagree, and the app showed it: the leaderboard ranked on
 * STARTERS with LIVE "BoxOffice", while the winner was the highest
 * SUM(FrozenBoxOffice) across ALL "TeamMovies", bench included. So the crowned
 * winner could be a different person from the leader shown all season.
 *
 * The rules, in one place:
 *   - starters only ("IsStarting" = true); the bench never scores
 *   - frozen box office when a snapshot exists for this league's end date,
 *     otherwise the live figure, so the same query serves a season in
 *     progress and a finished one
 *   - ties broken by released starters, then by "TeamId", so the order is
 *     total and the winner is reproducible
 *
 * $1 is the LeagueId.
 */
/**
 * MB-011's rule, in pieces, so that a second query can score teams the same
 * way without a second copy of it drifting. `LEAGUE_STANDINGS_SQL` below is
 * built from these and is byte-identical to the query it replaced - there is a
 * test that pins exactly that, because the leaderboard and the winner both
 * depend on it and neither had any test coverage before.
 */
const SCORE_COLUMNS = `
        COALESCE(SUM(COALESCE(lms."FrozenBoxOffice", m."BoxOffice")), 0) AS "TotalRevenue",
        COUNT(CASE WHEN m."InternationalReleaseDate" <= NOW() THEN 1 END) AS "ReleasedCount"`;

/** Starters only. The `IsStarting` predicate lives in the JOIN on purpose: as
 *  a WHERE clause it would drop teams that have not drafted yet. */
const SCORE_JOINS = `
    LEFT JOIN "TeamMovies" tm ON t."TeamId" = tm."TeamId" AND tm."IsStarting" = true
    LEFT JOIN "Movies" m ON tm."MovieId" = m."MovieId"
    LEFT JOIN "LeagueMovieSnapshots" lms
        ON lms."MovieId" = m."MovieId" AND lms."SnapshotDate" = l."EndDate"::date`;

/** Total order, so the winner is reproducible and rank is never ambiguous. */
const SCORE_ORDER = `"TotalRevenue" DESC, "ReleasedCount" DESC, t."TeamId" ASC`;

export const LEAGUE_STANDINGS_SQL = `
    SELECT
        t."TeamId",
        t."TeamName",
        t."OwnerUserId",
        u."DisplayName" AS "OwnerName",${SCORE_COLUMNS}
    FROM "Teams" t
    JOIN "Users" u ON t."OwnerUserId" = u."UserId"
    JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"${SCORE_JOINS}
    WHERE t."LeagueId" = $1
    GROUP BY t."TeamId", t."TeamName", t."OwnerUserId", u."DisplayName"
    ORDER BY ${SCORE_ORDER}
`;

/**
 * Every team in every league the given user has a team in, scored by MB-011's
 * rule and ranked within its league.
 *
 * This exists because /teams/my-teams returns only the caller's own teams, so
 * the app could not work out where they stood without one request per league
 * (UI-001). Ranking belongs here rather than in the client for the same reason
 * the winner does: there must be one definition of what a team has scored.
 *
 * $1 is the UserId.
 */
export const USER_LEAGUE_STANDINGS_SQL = `
    WITH "Scored" AS (
        SELECT
            t."TeamId",
            t."LeagueId",${SCORE_COLUMNS}
        FROM "Teams" t
        JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"${SCORE_JOINS}
        WHERE t."LeagueId" IN (
            SELECT "LeagueId" FROM "Teams" WHERE "OwnerUserId" = $1
        )
        GROUP BY t."TeamId", t."LeagueId"
    )
    SELECT
        "TeamId",
        "LeagueId",
        "TotalRevenue",
        -- Deliberately NOT ordered by "TeamId", unlike LEAGUE_STANDINGS_SQL.
        -- There, the TeamId tiebreak exists so the winner is reproducible: it
        -- turns a tie into a decision. Here a tie is information the reader
        -- needs. With TeamId in the ordering, RANK can never return the same
        -- position twice, so before anyone has scored - every total 0 - three
        -- teams come back 1st, 2nd and 3rd, and the page tells two of them
        -- they are losing a season that has not started.
        RANK() OVER (
            PARTITION BY "LeagueId"
            ORDER BY "TotalRevenue" DESC, "ReleasedCount" DESC
        )::int AS "Rank",
        COUNT(*) OVER (
            PARTITION BY "LeagueId", "TotalRevenue", "ReleasedCount"
        )::int AS "TiedCount",
        COUNT(*) OVER (PARTITION BY "LeagueId")::int AS "TeamCount",
        MAX("TotalRevenue") OVER (PARTITION BY "LeagueId") AS "LeaderRevenue"
    FROM "Scored"
`;

export async function snapshotEndingLeagues() {
    // MB-011. This used to look for leagues that ended EXACTLY yesterday, so a
    // single missed or failed run meant a league never got a winner at all.
    // Select every finished league that has not been settled yet instead, and
    // the job becomes a catch-up: it is safe to run late, twice, or by hand.
    console.log('Cron Job: settling leagues that have ended and have no winner...');

    try {
        const { rows: leagues } = await pool.query(
            `SELECT "LeagueId", "LeagueName", "EndDate"
             FROM "Leagues"
             WHERE "EndDate"::date < CURRENT_DATE
               AND "LeagueWinnerId" IS NULL
             ORDER BY "EndDate"`
        );

        if (leagues.length === 0) {
            console.log('Cron Job: no unsettled leagues have ended.');
            return;
        }

        for (const league of leagues) {
            const leagueEndDate = new Date(league.EndDate).toISOString().split('T')[0];
            console.log(`Freezing final scores for ${league.LeagueName} (ended ${leagueEndDate})`);

            const client = await pool.connect();

            try {
                await client.query('BEGIN');

                // 1. Freeze the box office of every movie on a roster in this
                //    league, against the league's own end date.
                const { rows: moviesToFreeze } = await client.query(`
                    SELECT DISTINCT m."MovieId", m."BoxOffice"
                    FROM "Movies" m
                    JOIN "TeamMovies" p ON m."MovieId" = p."MovieId"
                    JOIN "Teams" t ON p."TeamId" = t."TeamId"
                    WHERE t."LeagueId" = $1
                `, [league.LeagueId]);

                for (const movie of moviesToFreeze) {
                    await client.query(
                        `INSERT INTO "LeagueMovieSnapshots"
                            ("MovieId", "SnapshotDate", "FrozenBoxOffice")
                         VALUES ($1, $2, $3)
                         ON CONFLICT ("MovieId", "SnapshotDate")
                         DO UPDATE SET "FrozenBoxOffice" = EXCLUDED."FrozenBoxOffice"`,
                        [movie.MovieId, leagueEndDate, movie.BoxOffice]
                    );
                }

                // 2. Crown the winner using the SAME standings the leaderboard
                //    shows (LEAGUE_STANDINGS_SQL) — starters only, frozen
                //    figures now that the snapshot above exists. The old query
                //    summed every TeamMovies row, bench included, which is why
                //    the winner could differ from the leader in the app.
                const { rows: standings } = await client.query(LEAGUE_STANDINGS_SQL, [league.LeagueId]);

                if (standings.length === 0) {
                    await client.query('ROLLBACK');
                    console.warn(`League ${league.LeagueId} has no teams; left unsettled.`);
                    continue;
                }

                const winner = standings[0];
                const tied = standings.filter(
                    (row: any) => String(row.TotalRevenue) === String(winner.TotalRevenue)
                );

                if (tied.length > 1) {
                    // The order is total, so this is decided, not arbitrary —
                    // but say so, because a tie on box office is worth knowing.
                    console.warn(
                        `League ${league.LeagueId}: ${tied.length} teams tied on ${winner.TotalRevenue}. ` +
                        `Broken by released starters, then TeamId. Winner: team ${winner.TeamId} ` +
                        `(user ${winner.OwnerUserId}).`
                    );
                }

                await client.query(
                    `UPDATE "Leagues" SET "LeagueWinnerId" = $2 WHERE "LeagueId" = $1`,
                    [league.LeagueId, winner.OwnerUserId]
                );

                await client.query('COMMIT');
                console.log(
                    `Settled league ${league.LeagueId}: froze ${moviesToFreeze.length} movies, ` +
                    `winner user ${winner.OwnerUserId} on ${winner.TotalRevenue}.`
                );
            } catch (leagueErr) {
                await client.query('ROLLBACK');
                console.error(`Error settling league ${league.LeagueId}:`, leagueErr);
            } finally {
                client.release();
            }
        }
    } catch (err) {
        console.error('Critical Failure in Snapshot Cron:', err);
    }
}

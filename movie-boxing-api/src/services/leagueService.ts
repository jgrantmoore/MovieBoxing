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
export const LEAGUE_STANDINGS_SQL = `
    SELECT
        t."TeamId",
        t."TeamName",
        t."OwnerUserId",
        u."DisplayName" AS "OwnerName",
        COALESCE(SUM(COALESCE(lms."FrozenBoxOffice", m."BoxOffice")), 0) AS "TotalRevenue",
        COUNT(CASE WHEN m."InternationalReleaseDate" <= NOW() THEN 1 END) AS "ReleasedCount"
    FROM "Teams" t
    JOIN "Users" u ON t."OwnerUserId" = u."UserId"
    JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
    LEFT JOIN "TeamMovies" tm ON t."TeamId" = tm."TeamId" AND tm."IsStarting" = true
    LEFT JOIN "Movies" m ON tm."MovieId" = m."MovieId"
    LEFT JOIN "LeagueMovieSnapshots" lms
        ON lms."MovieId" = m."MovieId" AND lms."SnapshotDate" = l."EndDate"::date
    WHERE t."LeagueId" = $1
    GROUP BY t."TeamId", t."TeamName", t."OwnerUserId", u."DisplayName"
    ORDER BY "TotalRevenue" DESC, "ReleasedCount" DESC, t."TeamId" ASC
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

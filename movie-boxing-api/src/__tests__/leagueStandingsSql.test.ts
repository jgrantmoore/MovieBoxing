/**
 * MB-011 / UI-001 unit tests.
 *
 * Same approach as the other suites here: node:test, deterministic, offline.
 * This package has no way to test a query against a database, so what is
 * tested is the SQL as text - which is enough for the thing that actually went
 * wrong, and went wrong silently.
 *
 * MB-011 exists because two queries disagreed about what a team had scored:
 * the leaderboard ranked on starters with live box office, while the winner
 * summed every pick including the bench with frozen figures. The crowned
 * winner could be a different person from the leader shown all season. The fix
 * was one shared definition — and it had no test at all until UI-001 needed a
 * second query to score teams the same way.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LEAGUE_STANDINGS_SQL, USER_LEAGUE_STANDINGS_SQL } from '../services/leagueService.js';

const normalise = (sql: string) => sql.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// The refactor is a no-op
// ---------------------------------------------------------------------------

/**
 * The exact text of LEAGUE_STANDINGS_SQL before it was rebuilt from shared
 * fragments. Two callers depend on it — the leaderboard and the winner — and
 * neither had coverage, so this pins that composing it changed nothing.
 */
const BEFORE_REFACTOR = `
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

test('LEAGUE_STANDINGS_SQL is unchanged by being composed from fragments', () => {
    assert.equal(normalise(LEAGUE_STANDINGS_SQL), normalise(BEFORE_REFACTOR));
});

// ---------------------------------------------------------------------------
// Both queries score a team the same way
// ---------------------------------------------------------------------------

const BOTH: [string, string][] = [
    ['LEAGUE_STANDINGS_SQL', LEAGUE_STANDINGS_SQL],
    ['USER_LEAGUE_STANDINGS_SQL', USER_LEAGUE_STANDINGS_SQL],
];

test('the bench never scores, in either query', () => {
    // The exact bug MB-011 was filed for, and the one the leagues page still
    // had in the client (UI-001): it summed OrderDrafted <= 5 rather than
    // IsStarting, so a bench pick counted toward the total on screen.
    for (const [name, sql] of BOTH) {
        assert.ok(
            normalise(sql).includes('AND tm."IsStarting" = true'),
            `${name} must filter to starters in the JOIN`,
        );
        assert.ok(
            !normalise(sql).includes('OrderDrafted'),
            `${name} must not score by draft order`,
        );
    }
});

test('a frozen figure beats the live one, in either query', () => {
    for (const [name, sql] of BOTH) {
        assert.ok(
            normalise(sql).includes(
                'COALESCE(SUM(COALESCE(lms."FrozenBoxOffice", m."BoxOffice")), 0) AS "TotalRevenue"',
            ),
            `${name} must prefer FrozenBoxOffice`,
        );
        assert.ok(
            normalise(sql).includes('lms."SnapshotDate" = l."EndDate"::date'),
            `${name} must join the snapshot on the league end date`,
        );
    }
});

test('both queries score on revenue first, then released count', () => {
    for (const [name, sql] of BOTH) {
        assert.ok(
            /"TotalRevenue" DESC, "ReleasedCount" DESC/.test(normalise(sql)),
            `${name} must order by revenue, then released count`,
        );
    }
});

test('only the winner query breaks ties by TeamId', () => {
    // LEAGUE_STANDINGS_SQL needs a total order so the crowned winner is
    // reproducible: there, a tie must become a decision. The display query
    // must NOT do that - with TeamId in the ordering, RANK can never repeat a
    // position, so three teams on nothing come back 1st, 2nd and 3rd and the
    // page tells two of them they are losing before the season has started.
    assert.ok(normalise(LEAGUE_STANDINGS_SQL).includes('t."TeamId" ASC'));
    assert.ok(!/ORDER BY "TotalRevenue" DESC, "ReleasedCount" DESC, "TeamId"/
        .test(normalise(USER_LEAGUE_STANDINGS_SQL)));
});

// ---------------------------------------------------------------------------
// What the new query adds
// ---------------------------------------------------------------------------

test('USER_LEAGUE_STANDINGS_SQL ranks within a league, not across all of them', () => {
    assert.ok(normalise(USER_LEAGUE_STANDINGS_SQL).includes('PARTITION BY "LeagueId"'));
});

test('USER_LEAGUE_STANDINGS_SQL scores every team in the league, not just the caller\'s', () => {
    // The subquery narrows to the user's LEAGUES. If it narrowed to their
    // TEAMS instead, Rank and TeamCount would both come back as 1 and the
    // feature would look like it worked.
    assert.ok(
        normalise(USER_LEAGUE_STANDINGS_SQL).includes(
            'WHERE t."LeagueId" IN ( SELECT "LeagueId" FROM "Teams" WHERE "OwnerUserId" = $1 )',
        ),
    );
});

test('USER_LEAGUE_STANDINGS_SQL carries the figures the leagues page needs', () => {
    const sql = normalise(USER_LEAGUE_STANDINGS_SQL);
    for (const column of ['AS "Rank"', 'AS "TeamCount"', 'AS "LeaderRevenue"']) {
        assert.ok(sql.includes(column), `missing ${column}`);
    }
});

test('USER_LEAGUE_STANDINGS_SQL uses RANK, so tied teams share a position', () => {
    const sql = normalise(USER_LEAGUE_STANDINGS_SQL);
    assert.ok(sql.includes('RANK() OVER'));
    assert.ok(!sql.includes('ROW_NUMBER() OVER'), 'ROW_NUMBER would invent an order');
});

test('USER_LEAGUE_STANDINGS_SQL reports how many share your position', () => {
    // Rank alone cannot tell "1st of 3" from "tied 1st of 3", and at the start
    // of a season every team is tied on nothing.
    assert.ok(normalise(USER_LEAGUE_STANDINGS_SQL).includes('AS "TiedCount"'));
});

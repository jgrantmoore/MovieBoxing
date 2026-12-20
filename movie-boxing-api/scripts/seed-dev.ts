/**
 * Seeds the DEVELOPMENT database with a small, realistic data set.
 *
 *   npm run seed:dev          (expects dev DB vars in the environment)
 *   railway run -e development --service "MovieBoxing API" -- npm run seed:dev
 *
 * This script DELETES every row in the database before inserting. It is guarded
 * three ways so it cannot be pointed at production:
 *   1. the environment must identify itself as development
 *   2. NODE_ENV must not be "production"
 *   3. the database must contain no user outside the seed email domain
 * Guard 3 is the real backstop: production has real users, so it aborts there
 * even if the first two are somehow satisfied.
 *
 * Test credentials are documented in seed/README.md. They are deliberately
 * well-known and must never be used for an account on a real deployment.
 */
import { pool } from '../src/config/db.js';
import { createMovieFromTMDBId } from '../src/utils/helpers.js';
import bcrypt from 'bcrypt';

const SEED_EMAIL_DOMAIN = 'seed.test';
const SEED_PASSWORD = 'DevPassword123!';
const MOVIE_COUNT = 20;
const STARTING_SLOTS = 3;
const BENCH_SLOTS = 1;

const log = (msg: string) => console.log(`[seed] ${msg}`);
const fail = (msg: string): never => {
    console.error(`\n[seed] REFUSING TO RUN: ${msg}\n`);
    process.exit(1);
};

/** Fails unless we are certainly pointed at a development database. */
async function assertDevelopmentTarget() {
    const railwayEnv = process.env.RAILWAY_ENVIRONMENT_NAME;
    const declared = process.env.SEED_TARGET === 'dev';

    if (railwayEnv !== 'development' && !declared) {
        fail(
            `environment is not development (RAILWAY_ENVIRONMENT_NAME=${railwayEnv ?? 'unset'}). ` +
            `Run via "railway run -e development", or set SEED_TARGET=dev for a local database.`
        );
    }
    if (process.env.NODE_ENV === 'production') {
        fail('NODE_ENV is "production".');
    }

    // The backstop: refuse if this database holds anyone who is not a seed user.
    //
    // MB-023 exception: a closed account is rewritten to
    // deleted-<id>-<rand>@deleted.invalid. `.invalid` is reserved by RFC 2606,
    // so nobody can own an address there and only our own anonymizer writes
    // one - it is a seed user that has been through account deletion, not real
    // data. Without this, testing deletion once makes the development database
    // permanently un-seedable, which is exactly what happened on 2026-12-09.
    const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n
           FROM "Users"
          WHERE "Email" NOT LIKE $1
            AND "Email" NOT LIKE '%@deleted.invalid'`,
        [`%@${SEED_EMAIL_DOMAIN}`]
    );
    if (rows[0].n > 0) {
        fail(
            `this database holds ${rows[0].n} user(s) outside @${SEED_EMAIL_DOMAIN}. ` +
            `That looks like real data, so it is not a seedable development database.`
        );
    }

    log(`target confirmed: ${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_NAME}`);
}

async function wipe() {
    await pool.query(`
        TRUNCATE TABLE
            "TradeProposals", "TeamMovies", "DraftPlans", "LeagueMovieSnapshots",
            "Teams", "Leagues", "VerificationCodes", "RefreshTokens",
            "ContactRequests", "Movies", "Users"
        RESTART IDENTITY CASCADE
    `);
    log('existing rows cleared');
}

async function seedUsers() {
    const hash = await bcrypt.hash(SEED_PASSWORD, 12);
    const people = [
        { username: 'admin', name: 'Dev Admin' },
        { username: 'rival', name: 'Rival Rita' },
        { username: 'bench', name: 'Benchwarmer Bob' },
        // Belongs to no league on purpose: the only way to test whether a
        // NEWCOMER can join a league that has already drafted (MB-010).
        { username: 'drifter', name: 'Free Agent Fred' },
    ];

    const ids: number[] = [];
    for (const p of people) {
        const { rows } = await pool.query(
            `INSERT INTO "Users" ("Email", "PasswordHash", "DisplayName", "JoinDate", "Username", "IsVerified")
             VALUES ($1, $2, $3, NOW(), $4, TRUE)
             RETURNING "UserId"`,
            [`${p.username}@${SEED_EMAIL_DOMAIN}`, hash, p.name, p.username]
        );
        ids.push(rows[0].UserId);
    }

    // ADMIN_USER_IDS is set to "1" in the dev environment, so the admin must be UserId 1.
    if (ids[0] !== 1) {
        fail(`admin user got UserId ${ids[0]}, expected 1 — ADMIN_USER_IDS=1 would not match.`);
    }
    log(`users: ${ids.length} created (admin=UserId ${ids[0]})`);
    return ids;
}

/** TMDB ids for movies releasing from tomorrow onward. */
async function discoverUpcomingTmdbIds(): Promise<number[]> {
    const key = process.env.TMDB_API_KEY;
    if (!key) {
        log('TMDB_API_KEY not set — falling back to synthetic movies');
        return [];
    }

    const from = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 240 * 86400_000).toISOString().slice(0, 10);
    const url =
        `https://api.themoviedb.org/3/discover/movie` +
        `?include_adult=false&language=en-US&sort_by=popularity.desc` +
        `&primary_release_date.gte=${from}&primary_release_date.lte=${to}`;

    try {
        const res = await fetch(url, {
            headers: { accept: 'application/json', Authorization: `Bearer ${key}` },
        });
        if (!res.ok) {
            log(`TMDB discover failed (${res.status}) — falling back to synthetic movies`);
            return [];
        }
        const data: any = await res.json();
        return (data.results || []).slice(0, MOVIE_COUNT).map((m: any) => m.id);
    } catch (err) {
        log(`TMDB discover errored (${err}) — falling back to synthetic movies`);
        return [];
    }
}

async function seedSyntheticMovies() {
    const titles = [
        'Knockout Nights', 'The Final Reel', 'Popcorn Kingdom', 'Last Call at Midnight',
        'Silver Screen Saints', 'The Understudy', 'Neon Harbour', 'Paper Tigers',
        'A Quiet Opening', 'Grandstand', 'The Long Intermission', 'Bitter Orange',
        'Hollow Crown', 'Second Billing', 'Matinee', 'The Cutting Room',
        'Afterglow', 'Static', 'The Booking Agent', 'Closing Credits',
    ].slice(0, MOVIE_COUNT);

    for (const [i, title] of titles.entries()) {
        const release = new Date(Date.now() + (14 + i * 7) * 86400_000).toISOString().slice(0, 10);
        await pool.query(
            `INSERT INTO "Movies"
                ("TMDBId", "Title", "Description", "USReleaseDate", "InternationalReleaseDate",
                 "PosterUrl", "Budget", "BoxOffice", "Status", "DataRecent")
             VALUES ($1, $2, $3, $4, $4, NULL, 0, 0, 'Post Production', TRUE)`,
            [900000 + i, title, 'Synthetic seed movie.', release]
        );
    }
    log(`movies: ${titles.length} synthetic rows created`);
}

async function seedMovies() {
    const tmdbIds = await discoverUpcomingTmdbIds();

    if (tmdbIds.length === 0) {
        await seedSyntheticMovies();
    } else {
        let ok = 0;
        for (const id of tmdbIds) {
            try {
                await createMovieFromTMDBId(id);
                ok++;
            } catch (err) {
                log(`  skipped TMDB id ${id}: ${err}`);
            }
            await new Promise(r => setTimeout(r, 120)); // be polite to TMDB
        }
        log(`movies: ${ok} fetched from TMDB`);
        if (ok === 0) await seedSyntheticMovies();
    }

    const { rows } = await pool.query(
        `SELECT "MovieId", "USReleaseDate", "InternationalReleaseDate"
         FROM "Movies" ORDER BY "USReleaseDate"`
    );
    if (rows.length === 0) fail('no movies were created');
    return rows;
}

const asDate = (d: Date) => d.toISOString().slice(0, 10);

async function seedLeague(opts: {
    name: string;
    adminUserId: number;
    memberIds: number[];
    startDate: string;
    endDate: string;
    drafted: boolean;
    movieIds: number[];
}) {
    const { rows: leagueRows } = await pool.query(
        `INSERT INTO "Leagues"
            ("LeagueName", "AdminUserId", "StartDate", "EndDate", "StartingNumber", "BenchNumber",
             "JoinPasswordHash", "PreferredReleaseDate", "FreeAgentsAllowed", "HasDrafted",
             "IsDrafting", "DraftUsersTurn")
         VALUES ($1, $2, $3, $4, $5, $6, NULL, 'us', TRUE, $7, FALSE, $8)
         RETURNING "LeagueId"`,
        [
            opts.name, opts.adminUserId, opts.startDate, opts.endDate,
            STARTING_SLOTS, BENCH_SLOTS, opts.drafted, opts.drafted ? 0 : 1,
        ]
    );
    const leagueId = leagueRows[0].LeagueId;

    const teamIds: number[] = [];
    for (const [i, userId] of opts.memberIds.entries()) {
        const { rows } = await pool.query(
            `INSERT INTO "Teams" ("LeagueId", "OwnerUserId", "TeamName", "DraftOrder")
             VALUES ($1, $2, $3, $4) RETURNING "TeamId"`,
            [leagueId, userId, `Team ${String.fromCharCode(65 + i)}`, i + 1]
        );
        teamIds.push(rows[0].TeamId);
    }

    if (opts.drafted) {
        const perTeam = STARTING_SLOTS + BENCH_SLOTS;
        let cursor = 0;
        for (const teamId of teamIds) {
            for (let slot = 1; slot <= perTeam; slot++) {
                const movieId = opts.movieIds[cursor++];
                if (movieId === undefined) fail('not enough movies to fill the drafted league');
                await pool.query(
                    `INSERT INTO "TeamMovies"
                        ("TeamId", "MovieId", "DateAdded", "IsStarting", "OrderDrafted", "LeagueId", "AcquisitionType")
                     VALUES ($1, $2, NOW(), $3, $4, $5, 'DRAFT')`,
                    [teamId, movieId, slot <= STARTING_SLOTS, slot, leagueId]
                );
            }
        }
    }

    log(`league "${opts.name}" (LeagueId ${leagueId}): ${teamIds.length} teams, drafted=${opts.drafted}`);
    return { leagueId, teamIds };
}

async function main() {
    await assertDevelopmentTarget();
    await wipe();

    const [adminId, rivalId, benchId] = await seedUsers();  // 'drifter' joins nothing
    const movies = await seedMovies();
    const movieIds = movies.map((m: any) => m.MovieId);

    // Span the league windows around the movies that were actually created, so
    // every seeded movie passes pickMovie's "release date inside the league
    // window" check. TMDB's per-country theatrical dates don't always match the
    // primary release date we filtered discover on, so some land in the past.
    const releases = movies.map((m: any) => new Date(m.USReleaseDate).getTime());
    const firstRelease = new Date(Math.min(...releases) - 86400_000);
    const lastRelease = new Date(Math.max(...releases) + 86400_000);
    const monthAgo = new Date(Date.now() - 30 * 86400_000);

    await seedLeague({
        name: 'Draft Night (ready to draft)',
        adminUserId: adminId,
        memberIds: [adminId, rivalId, benchId],
        startDate: asDate(firstRelease),
        endDate: asDate(lastRelease),
        drafted: false,
        movieIds: [],
    });

    await seedLeague({
        name: 'Summer Season (mid-season)',
        adminUserId: adminId,
        memberIds: [adminId, rivalId, benchId],
        // Started in the past so free agency is open, but no later than the
        // earliest release, so the whole catalogue is in window here too.
        startDate: asDate(firstRelease < monthAgo ? firstRelease : monthAgo),
        endDate: asDate(lastRelease),
        drafted: true,
        movieIds: movieIds,
    });

    // Two more drafted leagues, deliberately holding the SAME movies as each
    // other and as "Summer Season". UQ_TeamMovies_League_Movie is per-league,
    // so one movie may sit on a roster in several leagues at once — which is
    // exactly the shape needed to prove that accepting a trade in one league
    // does not decline pending trades for the same movie in another (MB-009).
    // Nothing else in the smoke suite touches these two, so their rosters stay
    // predictable: with members in this order, team A is admin's and team B is
    // rival's, holding movieIds[0..3] and [4..7] respectively.
    const crossoverMovies = movieIds.slice(0, (STARTING_SLOTS + BENCH_SLOTS) * 3);

    for (const name of ['Crossover A (mid-season)', 'Crossover B (mid-season)']) {
        await seedLeague({
            name,
            adminUserId: adminId,
            memberIds: [adminId, rivalId, benchId],
            startDate: asDate(firstRelease < monthAgo ? firstRelease : monthAgo),
            endDate: asDate(lastRelease),
            drafted: true,
            movieIds: crossoverMovies,
        });
    }

    // An OPEN league nobody has drafted, so the happy paths of joining and
    // leaving stay testable: the smoke suite starts "Draft Night"'s draft,
    // which moves that league out of the open phase (MB-010).
    await seedLeague({
        name: 'Spare Lobby (open)',
        adminUserId: adminId,
        memberIds: [adminId, rivalId, benchId],
        startDate: asDate(firstRelease),
        endDate: asDate(lastRelease),
        drafted: false,
        movieIds: [],
    });

    // A league that ENDED three days ago and was never settled, for MB-011.
    // Two things need it: the catch-up (the old job only looked for leagues
    // that ended exactly "yesterday", so this one would never get a winner),
    // and the agreement between the leaderboard and the crowned winner.
    //
    // Its box office is rigged so the two old, disagreeing definitions of
    // "best team" pick DIFFERENT winners:
    //   admin's team  starters 100+100+100 = 300, bench   0  -> all movies 300
    //   rival's team  starters  90+ 90+ 90 = 270, bench 500  -> all movies 770
    // Starters only (what the leaderboard shows, and now the only rule) makes
    // admin the winner. Summing every roster row, bench included, as the old
    // winner query did, makes it rival. So "leaderboard leader == winner"
    // fails on the old code and passes on the new.
    const endedMovies = movieIds.slice(12, 20);
    if (endedMovies.length < 8) fail('need at least 20 movies to seed the finished league');

    // TWO of them, so each half of MB-011 fails on the old code for its own
    // reason rather than both failing because nothing was settled:
    //   "ended yesterday"   - the old job DOES settle this one, and crowns the
    //                         wrong team, so it isolates the scoring disagreement
    //   "ended three days ago" - the old job never looks at it, so it isolates
    //                         the missing catch-up
    // They share the same 8 movies; uniqueness is per-league.
    const endedStart = new Date(Date.now() - 120 * 86400_000);

    const ended = await seedLeague({
        name: 'Finished Season (ended yesterday)',
        adminUserId: adminId,
        memberIds: [adminId, rivalId],
        startDate: asDate(endedStart),
        endDate: asDate(new Date(Date.now() - 1 * 86400_000)),
        drafted: true,
        movieIds: endedMovies,
    });

    await seedLeague({
        name: 'Stale Season (ended three days ago)',
        adminUserId: adminId,
        memberIds: [adminId, rivalId],
        startDate: asDate(endedStart),
        endDate: asDate(new Date(Date.now() - 3 * 86400_000)),
        drafted: true,
        movieIds: endedMovies,
    });

    // Box office, in DOLLARS.
    //
    // These were 100, 90 and 500 - arithmetic small enough to read, but the
    // app renders box office in millions (UI-002), so every figure in the
    // development database displayed as "$0.0M" and no screen that shows money
    // could be judged against it. They are the same numbers scaled by a
    // million, so the relationships the fixtures depend on are untouched and
    // the figures now look like box office.
    const M = 1_000_000;

    // seedLeague fills slots in order, so team 1 (admin) took endedMovies[0..3]
    // and team 2 (rival) took [4..7], with slots 1..3 starting and 4 on the bench.
    //
    // The 500M on rival's BENCH is the MB-011 regression fixture: counted
    // correctly, admin wins 300M to 270M; counted wrongly, with the bench
    // included, rival wins 770M and the crowned winner stops matching the
    // leaderboard. Do not flatten it.
    const boxOffice: [number, number][] = [
        [endedMovies[0], 100 * M], [endedMovies[1], 100 * M], [endedMovies[2], 100 * M], [endedMovies[3], 0],
        [endedMovies[4], 90 * M],  [endedMovies[5], 90 * M],  [endedMovies[6], 90 * M],  [endedMovies[7], 500 * M],
    ];

    // The mid-season leagues had no money at all, so "Your Leagues" could show
    // a standing for a finished season and nothing for a live one - the case
    // anyone actually looks at. These are movieIds[0..11], which "Summer
    // Season" and both Crossover leagues all draft, so the three leagues show
    // the same ranking.
    //
    // Pitched so admin is SECOND and can see a gap, rather than leading every
    // league, and so each team's bench pick is its biggest film: if the bench
    // were ever counted again, admin would jump to first and the error would
    // be obvious on the leagues page rather than silent.
    //
    //   admin  (movieIds[0..2])  180.4 + 95.2 + 61.5  = 337.1M   2nd
    //   rival  (movieIds[4..6])  412.3 + 188.9 + 74.6 = 675.8M   1st
    //   bench  (movieIds[8..10]) 240.0 + 31.2 + 12.8  = 284.0M   3rd
    const liveBoxOffice: [number, number][] = [
        [movieIds[0], 180_400_000], [movieIds[1], 95_200_000], [movieIds[2], 61_500_000],
        [movieIds[3], 900_000_000],   // admin's bench - must never score
        [movieIds[4], 412_300_000], [movieIds[5], 188_900_000], [movieIds[6], 74_600_000],
        [movieIds[7], 850_000_000],   // rival's bench
        [movieIds[8], 240_000_000], [movieIds[9], 31_200_000], [movieIds[10], 12_800_000],
        [movieIds[11], 700_000_000],  // bench user's bench
    ];

    for (const [movieId, amount] of [...boxOffice, ...liveBoxOffice]) {
        if (movieId === undefined) continue;   // fewer movies than slots
        await pool.query('UPDATE "Movies" SET "BoxOffice" = $2 WHERE "MovieId" = $1', [movieId, amount]);
    }
    log(`league ${ended.leagueId} rigged: admin $300.0M on starters, rival $270.0M on starters / $770.0M with bench`);
    log('mid-season leagues rigged: rival 1st $675.8M, admin 2nd $337.1M, bench 3rd $284.0M');

    log('done. Credentials are in seed/README.md');
    await pool.end();
}

main().catch(async err => {
    console.error('[seed] failed:', err);
    await pool.end();
    process.exit(1);
});

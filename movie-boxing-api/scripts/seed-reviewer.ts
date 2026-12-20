/**
 * Seeds demo data for ONE existing account, so an App Store reviewer opening
 * the app sees a working product instead of empty screens.
 *
 *   REVIEWER_USER_ID=21 npm run seed:reviewer              # dry run, prints the plan
 *   REVIEWER_USER_ID=21 APPLY=1 npm run seed:reviewer      # writes
 *   REVIEWER_USER_ID=21 APPLY=1 RESET=1 npm run seed:reviewer  # removes, then rewrites
 *   REVIEWER_USER_ID=21 APPLY=1 REMOVE_ONLY=1 npm run seed:reviewer  # removes, adds nothing
 *
 * HOW THIS DIFFERS FROM seed-dev.ts, AND WHY IT HAS TO
 * ----------------------------------------------------
 * `seed-dev.ts` TRUNCATEs the database. Running it against production would
 * destroy every real account, which is why it carries three guards. This
 * script is the opposite shape, because it is MEANT to run against production:
 *
 *   - It never truncates and never deletes a row it did not create.
 *   - It does not create the reviewer's account. That account is real and was
 *     registered through the app; this only gives it something to look at.
 *   - Everything it creates is marked (see MARKER / DEMO_EMAIL_DOMAIN) so a
 *     later run can find its own rows and nobody else's.
 *   - It writes nothing without APPLY=1. The default prints the plan.
 *
 * WHY THE OPPONENTS ARE FAKE
 * --------------------------
 * The reviewer could have been dropped into real users' leagues. That is worse
 * in both directions: real users get a stranger in their league, and the
 * reviewer - an outsider - sees real people's display names. So this creates
 * its own opponents, at `@reviewer.invalid`. `.invalid` is reserved by RFC 2606
 * and can never be delivered to, so no real person can ever be mailed at one
 * of these addresses, and no real signup can collide with them.
 *
 * WHAT THE REVIEWER WILL SEE
 * --------------------------
 * Two leagues, because one cannot show both halves of the product:
 *   1. a mid-season drafted league, with box office and standings, where they
 *      are ranked against three opponents;
 *   2. a league that has not drafted, so the draft flow is reachable.
 *
 * NOTE ON RE-SUBMISSION: reviewers test account deletion, because Apple
 * requires the app to offer it. If they delete the account, this data goes
 * with it and the account itself is gone - re-register it and run this again.
 */
import { pool } from '../src/config/db.js';
import bcrypt from 'bcrypt';

/** Stamped on every league this script creates, so it can find them again. */
const MARKER = '[Demo]';
/** RFC 2606 reserved. Can never receive mail; can never be a real signup. */
const DEMO_EMAIL_DOMAIN = 'reviewer.invalid';
const OPPONENT_COUNT = 3;
const STARTING_SLOTS = 3;
const BENCH_SLOTS = 1;

const APPLY = process.env.APPLY === '1';
const RESET = process.env.RESET === '1';
/**
 * Take the demo data away and put nothing back. Needed twice over: to tidy
 * production once the app is approved, and because `seed-dev.ts` refuses to
 * run while any user sits outside its own email domain - which the demo
 * opponents do - so without this there is no way to restore a development
 * database after testing this script on it.
 */
const REMOVE_ONLY = process.env.REMOVE_ONLY === '1';

const log = (msg: string) => console.log(`[reviewer-seed] ${msg}`);
const fail = (msg: string): never => {
    console.error(`\n[reviewer-seed] REFUSING TO RUN: ${msg}\n`);
    process.exit(1);
};

function targetUserId(): number {
    const raw = process.env.REVIEWER_USER_ID;
    if (!raw) {
        fail('REVIEWER_USER_ID is not set. Name the account to seed, e.g. REVIEWER_USER_ID=21.');
    }
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
        fail(`REVIEWER_USER_ID must be a positive whole number; got "${raw}".`);
    }
    return id;
}

/**
 * Reads the account and shows who it is. The id is typed by a human and a
 * wrong one would decorate a REAL user's account with demo leagues, so the
 * plan always names the holder and a dry run is the default.
 */
async function loadTarget(userId: number) {
    const { rows } = await pool.query(
        `SELECT "UserId", "Email", "Username", "DisplayName" FROM "Users" WHERE "UserId" = $1`,
        [userId]
    );
    if (rows.length === 0) {
        fail(`no user with UserId ${userId}. Register the reviewer account first, then re-run.`);
    }
    const u = rows[0];
    log(`target: UserId ${u.UserId} — ${u.DisplayName} (@${u.Username}, ${u.Email})`);
    return u;
}

/** Leagues this script created for this user, found by their marked name. */
async function findExisting(userId: number) {
    const { rows } = await pool.query(
        `SELECT DISTINCT l."LeagueId", l."LeagueName"
           FROM "Leagues" l
           JOIN "Teams" t ON t."LeagueId" = l."LeagueId"
          WHERE l."LeagueName" LIKE $1 AND t."OwnerUserId" = $2`,
        [`${MARKER}%`, userId]
    );
    return rows as { LeagueId: number; LeagueName: string }[];
}

/**
 * Removes only what this script made: its leagues, their teams and picks, and
 * the fake opponents. Deletion is explicit and ordered rather than relying on
 * cascades, because MB-029 records that nothing references "Teams" by foreign
 * key - dropping a league would otherwise strand its "TeamMovies" rows.
 */
async function removeExisting(userId: number, leagueIds: number[]) {
    if (leagueIds.length === 0) return;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows: teamRows } = await client.query(
            `SELECT "TeamId" FROM "Teams" WHERE "LeagueId" = ANY($1::int[])`, [leagueIds]
        );
        const teamIds = teamRows.map(r => r.TeamId);
        if (teamIds.length > 0) {
            await client.query(
                `DELETE FROM "TradeProposals"
                  WHERE "ProposingTeamId" = ANY($1::int[]) OR "TargetTeamId" = ANY($1::int[])`,
                [teamIds]
            );
            await client.query(`DELETE FROM "TeamMovies" WHERE "TeamId" = ANY($1::int[])`, [teamIds]);
        }
        await client.query(`DELETE FROM "DraftPlans" WHERE "LeagueId" = ANY($1::int[])`, [leagueIds]);
        await client.query(`DELETE FROM "Teams" WHERE "LeagueId" = ANY($1::int[])`, [leagueIds]);
        await client.query(`DELETE FROM "Leagues" WHERE "LeagueId" = ANY($1::int[])`, [leagueIds]);
        // The opponents are only ever referenced by the teams just removed.
        const { rows: gone } = await client.query(
            `DELETE FROM "Users" WHERE "Email" LIKE $1 RETURNING "UserId"`,
            [`%@${DEMO_EMAIL_DOMAIN}`]
        );
        if (gone.length > 0) {
            await client.query(`DELETE FROM "RefreshTokens" WHERE "UserId" = ANY($1::int[])`,
                [gone.map(g => g.UserId)]);
        }
        await client.query('COMMIT');
        log(`removed ${leagueIds.length} demo league(s) and ${gone.length} demo opponent(s)`);
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

/** Movies already in the database. This never calls TMDB and never writes to "Movies". */
async function pickMovies(need: number) {
    const { rows } = await pool.query(
        `SELECT "MovieId", "Title", "BoxOffice" FROM "Movies"
          WHERE "BoxOffice" IS NOT NULL
          ORDER BY "BoxOffice" DESC NULLS LAST
          LIMIT $1`,
        [need]
    );
    if (rows.length < need) {
        fail(
            `the database holds ${rows.length} usable movies but ${need} are needed. ` +
            `This script will not invent movie rows on a real deployment.`
        );
    }
    return rows as { MovieId: number; Title: string }[];
}

async function createOpponents(client: any) {
    // Never signed into: a random hash, discarded, so there is no shared secret.
    const hash = await bcrypt.hash(`demo-${Date.now()}-${Math.random()}`, 10);
    const names = ['Reel Rivals', 'Box Office Bandits', 'The Popcorn Pack'];
    const ids: number[] = [];
    for (let i = 0; i < OPPONENT_COUNT; i++) {
        const { rows } = await client.query(
            `INSERT INTO "Users" ("Email", "PasswordHash", "DisplayName", "JoinDate", "Username", "IsVerified")
             VALUES ($1, $2, $3, NOW(), $4, TRUE) RETURNING "UserId"`,
            [`demo${i + 1}@${DEMO_EMAIL_DOMAIN}`, hash, names[i], `demo_rival_${i + 1}`]
        );
        ids.push(rows[0].UserId);
    }
    return ids;
}

const asDate = (d: Date) => d.toISOString().slice(0, 10);

/**
 * A password no one holds, so the demo leagues cannot be joined.
 *
 * Found by reading the join path after the first production run: league
 * search is `WHERE "LeagueName" ILIKE '%query%'` across EVERY league, and
 * `createTeam` skips the password check entirely when "JoinPasswordHash" is
 * NULL. A drafted league is protected by the phase gate (MB-010), but an
 * undrafted one is open - so any real user searching "summer" could have
 * joined the reviewer's league and appeared in it mid-review. The reviewer
 * never needs to join: they are given their team directly.
 */
async function unjoinablePasswordHash() {
    const secret = `${Date.now()}-${Math.random()}-${Math.random()}`;
    return bcrypt.hash(secret, 10);
}

async function createLeague(client: any, opts: {
    name: string; adminUserId: number; memberIds: number[];
    startDate: string; endDate: string; drafted: boolean;
    movieIds: number[];
}) {
    const { rows: leagueRows } = await client.query(
        `INSERT INTO "Leagues"
            ("LeagueName", "AdminUserId", "StartDate", "EndDate", "StartingNumber", "BenchNumber",
             "JoinPasswordHash", "PreferredReleaseDate", "FreeAgentsAllowed", "HasDrafted",
             "IsDrafting", "DraftUsersTurn")
         VALUES ($1, $2, $3, $4, $5, $6, $9, 'us', TRUE, $7, FALSE, $8)
         RETURNING "LeagueId"`,
        [opts.name, opts.adminUserId, opts.startDate, opts.endDate,
         STARTING_SLOTS, BENCH_SLOTS, opts.drafted, opts.drafted ? 0 : 1,
         await unjoinablePasswordHash()]
    );
    const leagueId = leagueRows[0].LeagueId;

    const teamIds: number[] = [];
    for (const [i, userId] of opts.memberIds.entries()) {
        const teamName = userId === opts.memberIds[0] ? 'My Team' : `Team ${String.fromCharCode(65 + i)}`;
        const { rows } = await client.query(
            `INSERT INTO "Teams" ("LeagueId", "OwnerUserId", "TeamName", "DraftOrder")
             VALUES ($1, $2, $3, $4) RETURNING "TeamId"`,
            [leagueId, userId, teamName, i + 1]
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
                await client.query(
                    `INSERT INTO "TeamMovies"
                        ("TeamId", "MovieId", "DateAdded", "IsStarting", "OrderDrafted", "LeagueId", "AcquisitionType")
                     VALUES ($1, $2, NOW(), $3, $4, $5, 'DRAFT')`,
                    [teamId, movieId, slot <= STARTING_SLOTS, slot, leagueId]
                );
            }
        }
    }
    return leagueId;
}

async function main() {
    const userId = targetUserId();
    log(APPLY ? 'MODE: APPLY (this writes)' : 'MODE: dry run (nothing will be written)');
    await loadTarget(userId);

    const existing = await findExisting(userId);

    if (REMOVE_ONLY) {
        log(`would remove ${existing.length} demo league(s) and every @${DEMO_EMAIL_DOMAIN} opponent`);
        if (!APPLY) {
            log('Dry run only. Re-run with APPLY=1 to write.');
            await pool.end();
            return;
        }
        await removeExisting(userId, existing.map(e => e.LeagueId));
        log('done.');
        await pool.end();
        return;
    }

    if (existing.length > 0 && !RESET) {
        fail(
            `this account already has ${existing.length} demo league(s): ` +
            `${existing.map(e => `"${e.LeagueName}"`).join(', ')}. ` +
            `Re-run with RESET=1 to replace them, or leave them as they are.`
        );
    }

    const perTeam = STARTING_SLOTS + BENCH_SLOTS;
    const need = (OPPONENT_COUNT + 1) * perTeam;
    const movies = await pickMovies(need);

    const today = new Date();
    const start = new Date(today); start.setDate(start.getDate() - 30);
    const end = new Date(today); end.setDate(end.getDate() + 60);

    log('');
    log('PLAN');
    log(`  remove   : ${existing.length} existing demo league(s)${RESET ? '' : ' (none)'}`);
    log(`  create   : ${OPPONENT_COUNT} opponents at @${DEMO_EMAIL_DOMAIN}`);
    log(`  create   : "${MARKER} Awards Season" — drafted, mid-season, ${OPPONENT_COUNT + 1} teams`);
    log(`  create   : "${MARKER} Summer Blockbusters" — not drafted, draft flow reachable`);
    log(`  movies   : ${movies.length} existing rows, e.g. ${movies.slice(0, 3).map(m => m.Title).join(', ')}`);
    log(`  touches  : nothing owned by any other real account`);
    log('');

    if (!APPLY) {
        log('Dry run only. Re-run with APPLY=1 to write.');
        await pool.end();
        return;
    }

    if (RESET && existing.length > 0) {
        await removeExisting(userId, existing.map(e => e.LeagueId));
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const opponents = await createOpponents(client);
        const members = [userId, ...opponents];

        const draftedId = await createLeague(client, {
            name: `${MARKER} Awards Season`,
            adminUserId: userId, memberIds: members,
            startDate: asDate(start), endDate: asDate(end),
            drafted: true, movieIds: movies.map(m => m.MovieId),
        });
        const openId = await createLeague(client, {
            name: `${MARKER} Summer Blockbusters`,
            adminUserId: userId, memberIds: members,
            startDate: asDate(today), endDate: asDate(end),
            drafted: false, movieIds: [],
        });
        await client.query('COMMIT');
        log(`created LeagueId ${draftedId} (drafted) and LeagueId ${openId} (open)`);
        log('done.');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
    await pool.end();
}

main().catch(err => { console.error(err); process.exit(1); });

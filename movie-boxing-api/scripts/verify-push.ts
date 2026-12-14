/**
 * MB-050 integration check: does a MOVED release date actually reach the user?
 *
 * That is the whole premise of putting release reminders on the server, so it
 * is the thing worth proving against a real database rather than a mock. Runs
 * the actual hourly job against real rows, with PUSH_DRY_RUN so nothing is sent
 * to Expo.
 *
 *   PUSH_DRY_RUN=true SEED_TARGET=dev npx tsx scripts/verify-push.ts
 *
 * Guarded like seed-dev.ts: refuses to touch a database holding non-seed users.
 * It restores every release date it changes and deletes its own rows, so the
 * database is left as it was found.
 */
import { pool } from '../src/config/db.js';
import {
    sendReleaseReminders,
    localCalendarDate,
    addDaysToCalendarDate,
} from '../src/services/notificationService.js';

let passed = 0;
let failed = 0;

const check = (label: string, ok: boolean, detail = '') => {
    if (ok) {
        passed++;
        console.log(`  PASS  ${label}`);
    } else {
        failed++;
        console.log(`  FAIL  ${label}${detail ? ` - ${detail}` : ''}`);
    }
};

const TZ = 'America/New_York';
const TEST_TOKEN = 'ExponentPushToken[mb050-verify-script]';

/** 9 AM local on a given calendar date in TZ, as a real instant. */
const nineAmLocalOn = (calendarDate: string): Date => {
    // Walk hour by hour from UTC midnight until the local clock reads 09 on
    // the right local date. Crude, but immune to offset and DST arithmetic.
    const [y, m, d] = calendarDate.split('-').map(Number);
    for (let h = 0; h < 48; h++) {
        const candidate = new Date(Date.UTC(y, m - 1, d, h, 0, 0));
        const localDate = localCalendarDate(candidate, TZ);
        const localHourStr = new Intl.DateTimeFormat('en-GB', {
            timeZone: TZ, hour: '2-digit', hourCycle: 'h23',
        }).format(candidate);
        if (localDate === calendarDate && localHourStr === '09') return candidate;
    }
    throw new Error(`could not find 9am local on ${calendarDate}`);
};

const logRows = async (userId: number) => {
    const { rows } = await pool.query(
        `SELECT "DedupeKey", "Kind" FROM "NotificationLog" WHERE "UserId" = $1 ORDER BY "NotificationLogId"`,
        [userId]
    );
    return rows.map((r) => r.DedupeKey ?? r.dedupekey);
};

const main = async () => {
    // ---- guard ----
    const { rows: guard } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM "Users"
          WHERE "Email" NOT LIKE '%@seed.test' AND "Email" NOT LIKE '%@deleted.invalid'`
    );
    if (guard[0].n > 0) {
        console.error(`REFUSING: database holds ${guard[0].n} non-seed user(s). This is not a dev database.`);
        process.exit(1);
    }
    if (process.env.PUSH_DRY_RUN !== 'true') {
        console.error('REFUSING: set PUSH_DRY_RUN=true so this cannot send real pushes.');
        process.exit(1);
    }

    // ---- find a seed team that has a pick, in a league still running ----
    const { rows: picks } = await pool.query(
        `SELECT t."TeamId", t."OwnerUserId", tm."MovieId", l."LeagueId",
                l."PreferredReleaseDate", m."USReleaseDate", m."InternationalReleaseDate"
           FROM "Teams" t
           JOIN "TeamMovies" tm ON tm."TeamId" = t."TeamId"
           JOIN "Movies" m ON m."MovieId" = tm."MovieId"
           JOIN "Leagues" l ON l."LeagueId" = t."LeagueId"
          WHERE l."EndDate" >= CURRENT_DATE
          LIMIT 1`
    );
    if (picks.length === 0) {
        console.error('No seed team with a pick in a running league. Run npm run seed:dev first.');
        process.exit(1);
    }
    const p = picks[0];
    const userId = Number(p.OwnerUserId ?? p.owneruserid);
    const teamId = Number(p.TeamId ?? p.teamid);
    const movieId = Number(p.MovieId ?? p.movieid);
    const preference = p.PreferredReleaseDate ?? p.preferredreleasedate;
    const originalUS = p.USReleaseDate ?? p.usreleasedate;
    const originalINTL = p.InternationalReleaseDate ?? p.internationalreleasedate;
    const leagueId = Number(p.LeagueId ?? p.leagueid);

    // Section 1 widens this league's window into 2027 so the reminder job does
    // not filter the film out. That makes the league INACTIVE for trading,
    // which broke section 6 until these were captured and put back - the
    // script was sabotaging its own later checks.
    const { rows: windowRows } = await pool.query(
        `SELECT "StartDate", "EndDate" FROM "Leagues" WHERE "LeagueId" = $1`, [leagueId]
    );
    const originalStart = windowRows[0]?.StartDate ?? windowRows[0]?.startdate;
    const originalEnd = windowRows[0]?.EndDate ?? windowRows[0]?.enddate;

    console.log(`\nUsing user ${userId}, team ${teamId}, movie ${movieId}, league preference "${preference}"\n`);

    const dateColumn = preference === 'in' ? 'InternationalReleaseDate' : 'USReleaseDate';
    const otherColumn = preference === 'in' ? 'USReleaseDate' : 'InternationalReleaseDate';

    try {
        // ---- set up: a token with a known timezone, and clean slate ----
        await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [userId]);
        await pool.query(
            `INSERT INTO "UserPushTokens" ("UserId","Token","Platform","TimeZone")
             VALUES ($1,$2,'ios',$3)
             ON CONFLICT ("Token") DO UPDATE SET "UserId" = EXCLUDED."UserId", "TimeZone" = EXCLUDED."TimeZone"`,
            [userId, TEST_TOKEN, TZ]
        );

        // =====================================================================
        console.log('1. a film releasing tomorrow produces a reminder');
        // =====================================================================
        const day1 = '2027-06-10';                      // the day the user is reminded
        const release1 = addDaysToCalendarDate(day1, 1); // 2027-06-11
        await pool.query(
            `UPDATE "Movies" SET "${dateColumn}" = $1::date, "${otherColumn}" = $2::date WHERE "MovieId" = $3`,
            [release1, addDaysToCalendarDate(release1, 30), movieId]
        );
        // Make sure the league window contains it, or the job filters it out.
        await pool.query(
            `UPDATE "Leagues" SET "StartDate" = $1::date, "EndDate" = $2::date WHERE "LeagueId" = $3`,
            ['2027-01-01', '2027-12-31', leagueId]
        );

        let summary = await sendReleaseReminders(nineAmLocalOn(day1));
        let keys = await logRows(userId);
        // ONE notification, however many of this user's teams own the film.
        // The seed admin owns Avengers: Doomsday in three leagues, and an
        // earlier version of this job buzzed three times for it.
        check('exactly one notification, however many leagues', summary.sent === 1, `sent=${summary.sent}`);
        check(
            `the key is per-user and carries the release date (${release1})`,
            keys.includes(`release:${userId}:${movieId}:${release1}`),
            keys.join(', ')
        );
        check('exactly one log row', keys.length === 1, `${keys.length} rows`);
        check(
            'the date used is the one the LEAGUE prefers, not the other column',
            !keys.some((k: string) => k.endsWith(addDaysToCalendarDate(release1, 30))),
            keys.join(', ')
        );

        // =====================================================================
        console.log('\n2. running again the same morning does NOT notify twice');
        // =====================================================================
        summary = await sendReleaseReminders(nineAmLocalOn(day1));
        keys = await logRows(userId);
        check('nothing new was sent', summary.sent === 0, `sent=${summary.sent}`);
        check('still exactly one log row', keys.length === 1, `${keys.length} rows`);
        check('it was recognised as a duplicate', summary.duplicates >= 1, `duplicates=${summary.duplicates}`);

        // =====================================================================
        console.log('\n3. THE POINT OF THE FEATURE: the studio moves the date');
        // =====================================================================
        // This is what the on-device scheduler cannot do. Its notification for
        // the 11th is already sitting in the OS queue; the server recomputes.
        const release2 = '2027-06-25';
        const day2 = '2027-06-24';
        await pool.query(
            `UPDATE "Movies" SET "${dateColumn}" = $1::date WHERE "MovieId" = $2`,
            [release2, movieId]
        );

        summary = await sendReleaseReminders(nineAmLocalOn(day2));
        keys = await logRows(userId);
        check('the user is reminded again, for the NEW date', summary.sent === 1, `sent=${summary.sent}`);
        check(
            `a second key exists for ${release2}`,
            keys.includes(`release:${userId}:${movieId}:${release2}`),
            keys.join(', ')
        );
        check('both reminders are recorded, not one overwriting the other', keys.length === 2, `${keys.length} rows`);

        // =====================================================================
        console.log('\n4. the send window is respected');
        // =====================================================================
        await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [userId]);
        // 3 AM local: outside the window, so nothing should go out even though
        // the film does release tomorrow.
        const threeAm = new Date(nineAmLocalOn(day2).getTime() - 6 * 3600 * 1000);
        summary = await sendReleaseReminders(threeAm);
        check('nothing is sent at 3 AM local', summary.sent === 0, `sent=${summary.sent}`);
        check('no timezone was in the window', summary.timezonesInWindow === 0, `${summary.timezonesInWindow}`);

        // =====================================================================
        console.log('\n5. a user with no device gets no reminder and no log row');
        // =====================================================================
        await pool.query(`DELETE FROM "UserPushTokens" WHERE "Token" = $1`, [TEST_TOKEN]);
        await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [userId]);
        summary = await sendReleaseReminders(nineAmLocalOn(day2));
        keys = await logRows(userId);
        check('no reminder without a registered device', summary.sent === 0, `sent=${summary.sent}`);
        check('no log row either', keys.length === 0, `${keys.length} rows`);
        // =====================================================================
        // Put the league window back BEFORE the social checks: a league whose
        // dates sit in 2027 is not active, and trading is refused in one.
        await pool.query(
            `UPDATE "Leagues" SET "StartDate" = $1::date, "EndDate" = $2::date WHERE "LeagueId" = $3`,
            [originalStart, originalEnd, leagueId]
        );

        console.log('\n6. social hooks, through the real HTTP endpoints');
        // =====================================================================
        // Calling the controllers over HTTP rather than the notify functions
        // directly, because the thing most likely to be wrong is the WIRING -
        // a hook that was never called looks identical to a hook that works
        // when you only test the function it should have called.
        const base = process.env.SMOKE_BASE;
        if (!base) {
            console.log('  SKIP  set SMOKE_BASE=http://localhost:7071/api with the API running');
        } else {
            const PW = 'DevPassword123!';
            const api = async (path: string, opts: any = {}) => {
                const res = await fetch(`${base}${path}`, {
                    method: opts.method ?? 'GET',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
                    },
                    body: opts.body ? JSON.stringify(opts.body) : undefined,
                });
                const text = await res.text();
                let json: any; try { json = JSON.parse(text); } catch { /* text */ }
                return { status: res.status, text, json };
            };
            const signIn = async (username: string) => {
                const r = await api('/auth/login', { method: 'POST', body: { username, password: PW } });
                if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${r.text}`);
                return r.json;
            };

            const adminS = await signIn('admin');
            const rivalS = await signIn('rival');

            // --- trade offer ---
            // Register a device for the RECIPIENT. Without this the hook runs,
            // finds nobody to tell, and reports 'no-tokens' - which is exactly
            // why the smoke suite saw zero pushes: it registers tokens after
            // the trade section rather than before it.
            const rivalToken = 'ExponentPushToken[verify-rival]';
            await api('/user/push-token', {
                method: 'POST', token: rivalS.accessToken,
                body: { token: rivalToken, platform: 'ios', timeZone: TZ },
            });
            await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [rivalS.userId]);

            const mid = await api('/leagues?id=2', { token: adminS.accessToken });
            const adminTeam = mid.json.Teams.find((t: any) => String(t.OwnerUserId) === String(adminS.userId));
            const rivalTeam = mid.json.Teams.find((t: any) => String(t.OwnerUserId) === String(rivalS.userId));
            const offered = adminTeam?.Picks?.[0];
            const requested = rivalTeam?.Picks?.[0];

            if (!offered || !requested) {
                check('could find two teams with picks to trade', false, 'seed data missing picks');
            } else {
                const trade = await api('/trades/create', {
                    method: 'POST', token: adminS.accessToken,
                    body: {
                        ProposingTeamId: adminTeam.TeamId,
                        TargetTeamId: rivalTeam.TeamId,
                        OfferedMovieId: offered.MovieId,
                        RequestedMovieId: requested.MovieId,
                    },
                });
                check('a trade proposal is accepted', trade.status === 201, `${trade.status} ${trade.text.slice(0, 80)}`);

                // The hook is fire-and-forget, so give it a moment to land.
                await new Promise((r) => setTimeout(r, 1200));
                const { rows: tradeLog } = await pool.query(
                    `SELECT "DedupeKey", "Kind" FROM "NotificationLog" WHERE "UserId" = $1 AND "Kind" = 'trade_offer'`,
                    [rivalS.userId]
                );
                check('the TARGET of the trade was notified', tradeLog.length === 1,
                    `${tradeLog.length} rows: ${tradeLog.map((x: any) => x.DedupeKey ?? x.dedupekey).join(',')}`);
                const tradeId = Number(trade.json?.TradeId ?? trade.json?.tradeid);
                check('...keyed on the trade id',
                    tradeLog.some((x: any) => (x.DedupeKey ?? x.dedupekey) === `trade_offer:${tradeId}`),
                    `expected trade_offer:${tradeId}`);

                const { rows: proposerLog } = await pool.query(
                    `SELECT 1 FROM "NotificationLog" WHERE "UserId" = $1 AND "Kind" = 'trade_offer'`,
                    [adminS.userId]
                );
                check('the PROPOSER was not notified of their own offer', proposerLog.length === 0,
                    `${proposerLog.length} rows`);
            }
            await api('/user/push-token', {
                method: 'DELETE', token: rivalS.accessToken, body: { token: rivalToken },
            });

            // --- draft turn ---
            // League 1 is seeded ready to draft, with admin first.
            const ready = await api('/leagues?id=1', { token: adminS.accessToken });
            const teams: any[] = ready.json?.Teams ?? [];
            const first = teams.find((t) => Number(t.DraftOrder) === 1);
            const second = teams.find((t) => Number(t.DraftOrder) === 2);

            if (!first || !second) {
                check('league 1 has an ordered draft to run', false, `${teams.length} teams`);
            } else {
                const secondOwner = Number(second.OwnerUserId);
                const secondToken = 'ExponentPushToken[verify-second-drafter]';
                await pool.query(
                    `INSERT INTO "UserPushTokens" ("UserId","Token","Platform","TimeZone")
                     VALUES ($1,$2,'ios',$3) ON CONFLICT ("Token") DO UPDATE SET "UserId" = EXCLUDED."UserId"`,
                    [secondOwner, secondToken, TZ]
                );
                await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [secondOwner]);

                const started = await api('/drafts/start', {
                    method: 'POST', token: adminS.accessToken, body: { leagueId: 1 },
                });
                check('the draft starts', started.status === 200 || started.status === 201,
                    `${started.status} ${started.text.slice(0, 80)}`);

                // Whoever is first picks, which advances the turn to the second.
                const firstOwnerSession = String(first.OwnerUserId) === String(adminS.userId) ? adminS : rivalS;
                // /movies gives the seeded catalogue; picks go by tmdbId.
                const catalogue = await api('/movies');
                const candidate = (catalogue.json ?? [])[0];
                if (!candidate) {
                    check('a draftable film was available', false, 'the movie catalogue is empty');
                } else {
                    const pick = await api('/drafts/pick', {
                        method: 'POST', token: firstOwnerSession.accessToken,
                        body: { TeamId: first.TeamId, tmdbId: candidate.TMDBId },
                    });
                    check('the first pick succeeds', pick.status === 201,
                        `${pick.status} ${pick.text.slice(0, 100)}`);

                    await new Promise((r) => setTimeout(r, 1200));
                    const { rows: turnLog } = await pool.query(
                        `SELECT "DedupeKey" FROM "NotificationLog" WHERE "UserId" = $1 AND "Kind" = 'draft_turn'`,
                        [secondOwner]
                    );
                    check('the NEXT drafter was put on the clock', turnLog.length === 1,
                        `${turnLog.length} rows: ${turnLog.map((x: any) => x.DedupeKey ?? x.dedupekey).join(',')}`);
                    check('...keyed on league and pick position',
                        turnLog.some((x: any) => (x.DedupeKey ?? x.dedupekey) === 'draft_turn:1:2'),
                        'expected draft_turn:1:2');
                }
                await pool.query(`DELETE FROM "UserPushTokens" WHERE "Token" = $1`, [secondToken]);
                await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [secondOwner]);
            }
        }

    } finally {
        // ---- restore everything ----
        await pool.query(
            `UPDATE "Movies" SET "USReleaseDate" = $1::date, "InternationalReleaseDate" = $2::date WHERE "MovieId" = $3`,
            [originalUS, originalINTL, movieId]
        );
        await pool.query(
            `UPDATE "Leagues" SET "StartDate" = $1::date, "EndDate" = $2::date WHERE "LeagueId" = $3`,
            [originalStart, originalEnd, leagueId]
        );
        await pool.query(`DELETE FROM "UserPushTokens" WHERE "Token" = $1`, [TEST_TOKEN]);
        await pool.query(`DELETE FROM "NotificationLog" WHERE "UserId" = $1`, [userId]);
        await pool.end();
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    // The draft section leaves league 1 mid-draft, which the seed resets.
    console.log('NOTE: release dates and league windows are restored, but the draft');
    console.log('      section leaves league 1 started. Re-seed before the smoke suite.');
    process.exit(failed === 0 ? 0 : 1);
};

main().catch((err) => {
    console.error('verify-push crashed:', err);
    process.exit(1);
});

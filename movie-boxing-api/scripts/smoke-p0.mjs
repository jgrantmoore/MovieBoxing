/**
 * Smoke tests for the P0 security fixes, run against a live API.
 *
 *   npm run seed:dev && npm run smoke:p0
 *
 * Defaults to the development API. Override with SMOKE_BASE. It MUTATES the
 * database it points at (starts a draft, makes picks, registers a user), so
 * never aim it at production; re-run the seed afterwards to reset.
 *
 * Expects the seeded data: admin=UserId 1, rival=UserId 2, bench=UserId 3,
 * league 1 ready to draft, league 2 mid-season. See seed/README.md.
 *
 * The MB-014 section changes bench's password and puts it back, so that section
 * is re-runnable on its own; everything above it is not.
 *
 * The MB-023 section at the very end CLOSES the `bench` account. Nothing may be
 * added after it that needs bench, and the seed must be re-run before the next
 * pass - which is true of this suite regardless.
 *
 * RUN THE API WITH A RAISED AUTH LIMIT (MB-026):
 *
 *   PORT=7071 ENABLE_CRON=false RATE_LIMIT_AUTH_MAX=200 PUSH_DRY_RUN=true \
 *   PASSWORD_RESET_ECHO=true npm run dev
 *
 * PUSH_DRY_RUN matters (MB-050): making a draft pick and proposing a trade now
 * fire push notifications, and without it this suite tries to reach Expo for
 * real on every one.
 *
 * PASSWORD_RESET_ECHO matters (MB-059): a reset code exists only in an inbox,
 * so without it the MB-059 section can test the refusals but not a reset that
 * works, and it says so and skips those assertions. The flag is ignored unless
 * the caller is on loopback and NODE_ENV is not production - see
 * resetEchoAllowed in authController.ts. Never set it in a deployment.
 *
 * The auth limiter counts FAILED attempts, and this suite deliberately
 * produces dozens of them (taken names, malformed input, bad Google tokens),
 * so it trips the production default of 20/minute part way through. The limiter
 * itself is still exercised below, against the username-check endpoint, which
 * has its own budget and so cannot poison the auth one.
 */
const BASE = process.env.SMOKE_BASE || 'https://movieboxing-api-development.up.railway.app/api';
const PW = 'DevPassword123!';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
    console.log(`${ok ? ' PASS' : ' FAIL'}  ${name}${detail ? `  -> ${detail}` : ''}`);
    ok ? pass++ : fail++;
};

async function req(path, { method = 'GET', token, body } = {}) {
    const res = await fetch(`${BASE}${path}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { /* text body */ }
    return { status: res.status, text, json };
}

const login = async (username) => {
    const r = await req('/auth/login', { method: 'POST', body: { username, password: PW } });
    if (r.status !== 200) throw new Error(`login ${username} failed: ${r.status} ${r.text}`);
    return r.json;
};

const main = async () => {
    console.log(`\nTarget: ${BASE}\n`);

    const admin = await login('admin');
    const rival = await login('rival');
    console.log(`logged in: admin=${admin.userId} rival=${rival.userId}\n`);

    // Find the two seeded leagues and the teams in them
    const ready = await req('/leagues?id=1', { token: admin.accessToken });
    const mid = await req('/leagues?id=2', { token: admin.accessToken });
    const adminTeamReady = ready.json.Teams.find(t => String(t.OwnerUserId) === String(admin.userId));
    const rivalTeamMid = mid.json.Teams.find(t => String(t.OwnerUserId) === String(rival.userId));
    const adminTeamMid = mid.json.Teams.find(t => String(t.OwnerUserId) === String(admin.userId));

    console.log('--- MB-001 roster endpoints ---');
    let r = await req('/teams/swap', { method: 'POST', body: { TeamId: rivalTeamMid.TeamId, Slot1: 1, Slot2: 4 } });
    check('swap with no token is rejected', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/teams/swap', { method: 'POST', token: admin.accessToken, body: { TeamId: rivalTeamMid.TeamId, Slot1: 1, Slot2: 4 } });
    check("swap on another user's team is rejected", r.status === 403, `${r.status} ${r.text.slice(0, 60)}`);

    // Slots 1 and 2 are both starters, so this does not cross the start/bench
    // line and is not blocked by the "already released" rule.
    r = await req('/teams/swap', { method: 'POST', token: admin.accessToken, body: { TeamId: adminTeamMid.TeamId, Slot1: 1, Slot2: 2 } });
    check('swap on your own team still works', r.status === 200, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/teams/assign-movie', { method: 'POST', token: rival.accessToken, body: { TeamId: adminTeamMid.TeamId, TMDBId: 1003596, SlotNumber: 1 } });
    check('assign-movie by a non-admin is rejected', r.status === 403, `${r.status} ${r.text.slice(0, 60)}`);

    console.log('\n--- MB-002 trades ---');
    const adminPick = adminTeamMid.Picks[0], rivalPick = rivalTeamMid.Picks[0];
    r = await req('/trades/create', {
        method: 'POST', token: rival.accessToken,
        body: {
            ProposingTeamId: adminTeamMid.TeamId,   // not the caller's team
            TargetTeamId: rivalTeamMid.TeamId,
            OfferedMovieId: adminPick.MovieId,
            RequestedMovieId: rivalPick.MovieId,
        },
    });
    check("cannot propose a trade for someone else's team", r.status === 403, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/trades/create', {
        method: 'POST', token: rival.accessToken,
        body: {
            ProposingTeamId: rivalTeamMid.TeamId, TargetTeamId: rivalTeamMid.TeamId,
            OfferedMovieId: rivalPick.MovieId, RequestedMovieId: rivalPick.MovieId,
        },
    });
    check('self-trade is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    console.log('\n--- MB-003 draft start ---');
    r = await req('/drafts/start', { method: 'POST', body: { leagueId: 1 } });
    check('start draft with no token is rejected', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/drafts/start', { method: 'POST', token: rival.accessToken, body: { leagueId: 1 } });
    check('start draft by a non-admin is rejected', r.status === 403, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/drafts/start', { method: 'POST', token: admin.accessToken, body: { leagueId: 1, newOrder: [{ teamId: 999999, order: 1 }] } });
    check('start draft with a bogus order is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/drafts/start', { method: 'POST', token: admin.accessToken, body: { leagueId: 1 } });
    check('admin can start the draft', r.status === 200, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/drafts/start', { method: 'POST', token: admin.accessToken, body: { leagueId: 1 } });
    check('starting an already-started draft is rejected', r.status === 409, `${r.status} ${r.text.slice(0, 60)}`);

    console.log('\n--- MB-004 concurrent picks ---');
    const movies = (await req('/movies')).json;
    const [m1, m2] = movies.slice(0, 2);
    const [a, b] = await Promise.all([
        req('/drafts/pick', { method: 'POST', token: admin.accessToken, body: { TeamId: adminTeamReady.TeamId, tmdbId: m1.TMDBId } }),
        req('/drafts/pick', { method: 'POST', token: admin.accessToken, body: { TeamId: adminTeamReady.TeamId, tmdbId: m2.TMDBId } }),
    ]);
    const okCount = [a, b].filter(x => x.status === 201).length;
    check('two simultaneous picks yield exactly one success', okCount === 1, `statuses ${a.status}/${b.status}`);

    const after = await req('/leagues?id=1', { token: admin.accessToken });
    const picksNow = after.json.Teams.find(t => t.TeamId === adminTeamReady.TeamId).Picks.length;
    check('exactly one pick was recorded', picksNow === 1, `team has ${picksNow} pick(s)`);
    check('turn advanced by exactly one', Number(after.json.DraftUsersTurn) === 2, `DraftUsersTurn=${after.json.DraftUsersTurn}`);

    console.log('\n--- MB-005 registration / verification ---');
    const uniq = Date.now().toString().slice(-7);
    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'Smoke Test', username: `smoke${uniq}`, email: `smoke${uniq}@seed.test`, password: 'SmokeTest123!', ageConfirmed: true },
    });
    const newUserId = r.json?.userId;
    check('register succeeds', r.status === 201, `${r.status}`);
    check('register returns NO access token', !r.json?.accessToken, `accessToken ${r.json?.accessToken ? 'PRESENT' : 'absent'}`);
    check('register returns NO refresh token', !r.json?.refreshToken, `refreshToken ${r.json?.refreshToken ? 'PRESENT' : 'absent'}`);

    r = await req('/auth/login', { method: 'POST', body: { username: `smoke${uniq}`, password: 'SmokeTest123!' } });
    check('unverified user cannot log in', r.status === 403, `${r.status}`);
    // MB-016: the client routes to the verify screen off this userId, so the
    // 403 carrying it is a contract, not an incidental detail.
    check('the 403 carries the userId the verify screen needs',
        r.json?.userId != null, `userId=${r.json?.userId}`);

    let last;
    for (let i = 0; i < 6; i++) {
        last = await req('/auth/verify-email', { method: 'POST', body: { userId: newUserId, code: '000000' } });
    }
    check('verification brute force is rate limited', last.status === 429, `6th attempt -> ${last.status}`);

    r = await req('/auth/resend-code', { method: 'POST', body: { userId: newUserId } });
    check('resend-code route exists', r.status !== 404, `${r.status}`);
    check('resend-code answers in JSON with a message', r.json?.message != null,
        `${r.status} ${r.text.slice(0, 60)}`);

    // MB-017. Every register error used to be a bare text body while success
    // was JSON, so the client's response.json() threw and showed a connection
    // error for what was really a taken username.
    console.log('\n--- MB-017 register reports why it refused ---');
    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'Dupe', username: 'admin', email: `dupe${uniq}@seed.test`, password: 'SmokeTest123!', ageConfirmed: true },
    });
    check('a taken username is refused with 409', r.status === 409, `${r.status}`);
    check('...as JSON, not text', r.json != null, `body: ${r.text.slice(0, 60)}`);
    check('...with a message a user can act on', typeof r.json?.message === 'string' && r.json.message.length > 0,
        `message=${r.json?.message}`);
    check('...naming which field collided', r.json?.field === 'username', `field=${r.json?.field}`);

    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'Dupe', username: `ok${uniq}`, email: 'admin@seed.test', password: 'SmokeTest123!', ageConfirmed: true },
    });
    check('a taken email is refused, naming the email field',
        r.status === 409 && r.json?.field === 'email', `${r.status} field=${r.json?.field}`);

    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'Bad', username: 'has a space', email: `sp${uniq}@seed.test`, password: 'SmokeTest123!', ageConfirmed: true },
    });
    check('a malformed username is refused as JSON', r.status === 400 && r.json?.message != null,
        `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'Bad', username: `em${uniq}`, email: 'not-an-email', password: 'SmokeTest123!', ageConfirmed: true },
    });
    check('a malformed email is refused as JSON', r.status === 400 && r.json?.message != null,
        `${r.status} ${r.text.slice(0, 60)}`);

    // ---------------------------------------------------------------
    // MB-068. The 13+ confirmation has to be refused by the SERVER.
    // ---------------------------------------------------------------
    // Before this, the confirmation was a checkbox in register.tsx guarded by
    // a client-side `if` and nothing else, and the two social sign-up paths
    // never asked at all. The gate was a property of one screen rather than of
    // account creation. These assertions exist so it cannot quietly go back to
    // being that: every one of them creates an account if the gate is gone.
    console.log('\n--- MB-068 age confirmation is enforced server-side ---');

    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'NoAge', username: `noage${uniq}`, email: `noage${uniq}@seed.test`, password: 'SmokeTest123!' },
    });
    check('register with no age confirmation is refused with 403', r.status === 403, `${r.status}`);
    check('...with the code the mobile client keys on',
        r.json?.code === 'AGE_CONFIRMATION_REQUIRED', `code=${r.json?.code}`);
    check('...naming the field to set', r.json?.field === 'ageConfirmed', `field=${r.json?.field}`);
    check('...and a message that states the threshold',
        typeof r.json?.message === 'string' && r.json.message.includes('13'), `message=${r.json?.message}`);

    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'NoAge', username: `noage2${uniq}`, email: `noage2${uniq}@seed.test`, password: 'SmokeTest123!', ageConfirmed: false },
    });
    check('an explicit false is refused', r.status === 403, `${r.status}`);

    // The string "true" is the shape a hand-rolled client sends, and it is
    // truthy - so `if (body.ageConfirmed)` would wave it through.
    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'NoAge', username: `noage3${uniq}`, email: `noage3${uniq}@seed.test`, password: 'SmokeTest123!', ageConfirmed: 'true' },
    });
    check('the STRING "true" is refused, not treated as truthy', r.status === 403, `${r.status}`);

    r = await req('/auth/register', {
        method: 'POST',
        body: { name: 'NoAge', username: `noage4${uniq}`, email: `noage4${uniq}@seed.test`, password: 'SmokeTest123!', ageConfirmed: 1 },
    });
    check('the number 1 is refused', r.status === 403, `${r.status}`);

    // The refusal must come BEFORE anything that would create or leak state.
    // A refused sign-up must not have taken the username with it.
    r = await req('/auth/check-username', { method: 'POST', body: { username: `noage${uniq}` } });
    check('a refused sign-up did not consume the username',
        r.status === 200 && r.json?.available === true,
        `${r.status} available=${r.json?.available}`);

    // Social sign-up shares the same predicate (src/utils/ageConfirmation.ts,
    // unit-tested). It cannot be exercised here because reaching the gate
    // needs a real Google or Apple token, and a forged one is rejected first.
    r = await req('/auth/apple', { method: 'POST', body: { identityToken: 'not-a-jwt' } });
    check('the Apple path still rejects a bad token before any age check',
        r.status === 401, `${r.status}`);

    // A real trade, proposed and accepted. acceptTrade swaps the two movies with
    // two separate UPDATEs, so between them the requested movie sits on both
    // teams in the same league. That transiently violates
    // UQ_TeamMovies_League_Movie, which is why the constraint must be
    // DEFERRABLE INITIALLY DEFERRED. If it is ever made immediate, this fails.
    console.log('\n--- trades work with the deferred uniqueness constraints ---');
    const beforeMid = await req('/leagues?id=2', { token: admin.accessToken });
    const aTeam = beforeMid.json.Teams.find(t => String(t.OwnerUserId) === String(admin.userId));
    const rTeam = beforeMid.json.Teams.find(t => String(t.OwnerUserId) === String(rival.userId));
    const give = rTeam.Picks[0].MovieId;   // rival offers this
    const want = aTeam.Picks[0].MovieId;   // and wants this from admin

    r = await req('/trades/create', {
        method: 'POST', token: rival.accessToken,
        body: {
            ProposingTeamId: rTeam.TeamId, TargetTeamId: aTeam.TeamId,
            OfferedMovieId: give, RequestedMovieId: want,
        },
    });
    const tradeId = r.json?.TradeId;
    check('rival can propose a trade for their own team', r.status === 201, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/trades/accept', { method: 'POST', token: rival.accessToken, body: { TradeId: tradeId } });
    check('proposer cannot accept their own trade', r.status === 403, `${r.status} ${r.text.slice(0, 50)}`);

    r = await req('/trades/accept', { method: 'POST', token: admin.accessToken, body: { TradeId: tradeId } });
    check('recipient can accept (deferred constraint holds)', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    const afterMid = await req('/leagues?id=2', { token: admin.accessToken });
    const aAfter = afterMid.json.Teams.find(t => t.TeamId === aTeam.TeamId).Picks.map(p => p.MovieId);
    const rAfter = afterMid.json.Teams.find(t => t.TeamId === rTeam.TeamId).Picks.map(p => p.MovieId);
    check('movies actually changed hands', aAfter.includes(give) && rAfter.includes(want),
          `admin has ${give}: ${aAfter.includes(give)}, rival has ${want}: ${rAfter.includes(want)}`);
    check('no movie ended up on both rosters', !aAfter.some(m => rAfter.includes(m)),
          `overlap: ${aAfter.filter(m => rAfter.includes(m))}`);

    console.log('\n--- MB-047 Google token verification ---');
    r = await req('/auth/sync-google', { method: 'POST', body: {} });
    check('missing Google token is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/auth/sync-google', { method: 'POST', body: { token: 'not-a-jwt' } });
    check('malformed Google token is rejected with 401', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);

    // Structurally valid JWT, signed with a key that is not Google's. Proves we
    // reach signature verification and reject, rather than trusting the claims.
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const forged = [
        b64({ alg: 'RS256', kid: 'nope', typ: 'JWT' }),
        b64({
            iss: 'https://accounts.google.com',
            aud: 'some-other-app.apps.googleusercontent.com',
            sub: '1', email: 'admin@seed.test', email_verified: true,
            exp: Math.floor(Date.now() / 1000) + 3600,
        }),
        'ZmFrZXNpZ25hdHVyZQ',
    ].join('.');
    r = await req('/auth/sync-google', { method: 'POST', body: { token: forged } });
    check('forged token claiming a seeded user is rejected', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);
    check('forged token did NOT return a session', !r.json?.accessToken, r.json?.accessToken ? 'TOKEN ISSUED' : 'no token issued');

    // MB-061. The Apple endpoint has the same shape of hazard as the Google
    // one and therefore gets the same probes. A correctly signed Apple token
    // proves Apple issued it, not that Apple issued it to THIS app, so the
    // forged-token case below is the one that matters: it is structurally a
    // real Apple token, claiming a seeded user, and it must not buy a session.
    console.log('\n--- MB-061 Apple token verification ---');
    r = await req('/auth/apple', { method: 'POST', body: {} });
    check('missing Apple identity token is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/auth/apple', { method: 'POST', body: { identityToken: 'not-a-jwt' } });
    check('malformed Apple token is rejected with 401', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);

    const forgedApple = [
        b64({ alg: 'RS256', kid: 'nope', typ: 'JWT' }),
        b64({
            iss: 'https://appleid.apple.com',
            aud: 'com.someone.else',
            sub: '001234.forged.0001', email: 'admin@seed.test', email_verified: 'true',
            exp: Math.floor(Date.now() / 1000) + 3600,
        }),
        'ZmFrZXNpZ25hdHVyZQ',
    ].join('.');
    r = await req('/auth/apple', { method: 'POST', body: { identityToken: forgedApple } });
    check('forged Apple token claiming a seeded user is rejected', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);
    check('forged Apple token did NOT return a session', !r.json?.accessToken, r.json?.accessToken ? 'TOKEN ISSUED' : 'no token issued');

    // The audience is the boundary (MB-047). A token with the right issuer but
    // another app's bundle id must fail even before the signature is weighed.
    const wrongAudience = [
        b64({ alg: 'RS256', kid: 'nope', typ: 'JWT' }),
        b64({
            iss: 'https://appleid.apple.com',
            aud: 'com.grantmoore.someotherapp',
            sub: '001234.forged.0002',
            exp: Math.floor(Date.now() / 1000) + 3600,
        }),
        'ZmFrZXNpZ25hdHVyZQ',
    ].join('.');
    r = await req('/auth/apple', { method: 'POST', body: { identityToken: wrongAudience } });
    check('Apple token for another bundle id is rejected', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);

    console.log('\n--- MB-056 version gate config ---');
    // The gate has to work for a build too old to log in, so this endpoint
    // must answer with no token at all.
    r = await req('/config');
    check('config endpoint answers unauthenticated', r.status === 200, `${r.status}`);
    check('config returns an integer floor', Number.isInteger(r.json?.minSupportedBuild),
        `minSupportedBuild=${JSON.stringify(r.json?.minSupportedBuild)}`);
    check('config returns an integer recommended build', Number.isInteger(r.json?.recommendedBuild),
        `recommendedBuild=${JSON.stringify(r.json?.recommendedBuild)}`);
    // A blocking screen whose button goes nowhere is a dead end.
    check('config returns an http(s) store url', /^https?:\/\//.test(r.json?.storeUrl ?? ''),
        `${r.json?.storeUrl}`);
    // The floor can never be below zero, whatever is in the environment - that
    // is the fail-open contract, and it is the half that cannot be checked by
    // reading the code on a running deploy.
    check('config floor is never negative', (r.json?.minSupportedBuild ?? -1) >= 0,
        `${r.json?.minSupportedBuild}`);

    console.log('\n--- MB-008 admin-only endpoints ---');
    r = await req('/movies/test-profane?text=hello');
    check('admin endpoint rejects anonymous', r.status === 401, `${r.status}`);
    r = await req('/movies/test-profane?text=hello', { token: rival.accessToken });
    check('admin endpoint rejects non-admin (user 2)', r.status === 403, `${r.status}`);
    r = await req('/movies/test-profane?text=hello', { token: admin.accessToken });
    check('admin endpoint allows admin (user 1)', r.status === 200, `${r.status}`);


    // MB-014 / MB-048 / MB-049. updateUser used to apply no username rules at
    // all, so an account could take the victim's EMAIL ADDRESS as its username.
    // UQ_Users_Username and UQ_Users_Email are single-column constraints and
    // never compare the two columns, so the database does not stop that on its
    // own — the charset rule and login's one-column resolution do.
    console.log('\n--- MB-014 profile update ---');
    const bench = await login('bench');
    const BENCH_NEW_PW = 'BenchNewPassword123!';

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { name: 'Benchwarmer Bob' } });
    check('display-name-only update needs no current password', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { username: 'admin@seed.test' } });
    check("a username that is another user's email is rejected", r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { username: 'ab' } });
    check('a too-short username is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { username: 'admin' } });
    check("taking another user's username is 409, not 500", r.status === 409, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { username: 'bench' } });
    check('resubmitting your own username is accepted', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { password: BENCH_NEW_PW } });
    check('password change without currentPassword is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { password: BENCH_NEW_PW, currentPassword: 'not-the-password' } });
    check('password change with the wrong currentPassword is rejected', r.status === 403, `${r.status} ${r.text.slice(0, 80)}`);

    const benchOldRefresh = bench.refreshToken;
    r = await req('/user/update', { method: 'PUT', token: bench.accessToken, body: { password: BENCH_NEW_PW, currentPassword: PW } });
    check('password change with the correct currentPassword succeeds', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);
    check('the response carries a replacement refresh token', !!r.json?.refreshToken, r.json?.refreshToken ? 'present' : 'MISSING');
    const benchNewRefresh = r.json?.refreshToken;

    r = await req('/auth/refresh', { method: 'POST', body: { refreshToken: benchOldRefresh } });
    check('the refresh token from before the change is revoked', r.status !== 200, `${r.status}`);

    r = await req('/auth/refresh', { method: 'POST', body: { refreshToken: benchNewRefresh } });
    check('the replacement refresh token still works', r.status === 200, `${r.status}`);

    r = await req('/auth/login', { method: 'POST', body: { username: 'bench', password: PW } });
    check('the old password no longer logs in', r.status === 401, `${r.status}`);

    r = await req('/auth/login', { method: 'POST', body: { username: 'bench', password: BENCH_NEW_PW } });
    check('the new password logs in', r.status === 200, `${r.status}`);
    const benchAfter = r.json;

    // Put it back, so this section can run again without re-seeding.
    r = await req('/user/update', { method: 'PUT', token: benchAfter.accessToken, body: { password: PW, currentPassword: BENCH_NEW_PW } });
    check('the seeded password is restored for re-runs', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    console.log('\n--- MB-049 login identifier resolution ---');
    r = await req('/auth/login', { method: 'POST', body: { username: 'bench@seed.test', password: PW } });
    check('login by email resolves that account', r.status === 200 && String(r.json?.userId) === String(benchAfter.userId),
        `${r.status} userId=${r.json?.userId} expected ${benchAfter.userId}`);

    r = await req('/auth/login', { method: 'POST', body: { username: 'bench', password: PW } });
    check('login by username resolves that account', r.status === 200 && String(r.json?.userId) === String(benchAfter.userId),
        `${r.status} userId=${r.json?.userId} expected ${benchAfter.userId}`);

    // An email-shaped identifier is looked up in "Email" only, so a username
    // column can never answer for it.
    r = await req('/auth/login', { method: 'POST', body: { username: 'nobody@seed.test', password: PW } });
    check('an unknown email is refused', r.status === 401, `${r.status}`);

    r = await req('/auth/login', { method: 'POST', body: { username: 'bench', password: 'wrong-password' } });
    check('the wrong password is refused', r.status === 401, `${r.status}`);


    console.log('\n--- MB-012 updateLeague no longer leaks the join-password hash ---');
    r = await req('/leagues/update?id=2', {
        method: 'PUT', token: admin.accessToken,
        body: { LeagueName: 'Summer Season (mid-season)' },
    });
    check('the league admin can update the league', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);
    check('the response does NOT carry JoinPasswordHash',
        r.json != null && !('JoinPasswordHash' in r.json),
        'JoinPasswordHash' in (r.json || {}) ? 'LEAKED' : 'absent');
    check('the response reports isPrivate instead',
        r.json != null && 'isPrivate' in r.json, `isPrivate=${r.json?.isPrivate}`);
    check('no key of the response looks like a hash',
        !Object.values(r.json || {}).some(v => typeof v === 'string' && v.startsWith('$2')),
        'bcrypt-looking value present?');

    console.log('\n--- MB-013 free-agent slot bounds ---');
    const midNow = await req('/leagues?id=2', { token: admin.accessToken });
    const adminTeamNow = midNow.json.Teams.find(t => String(t.OwnerUserId) === String(admin.userId));
    const rivalTeamNow = midNow.json.Teams.find(t => String(t.OwnerUserId) === String(rival.userId));
    const rosterSize = midNow.json.Rules.Starting + midNow.json.Rules.Bench;
    const someTmdbId = adminTeamNow.Picks[0].TMDBId;

    r = await req('/teams/replace', {
        method: 'POST', token: admin.accessToken,
        body: { TeamId: adminTeamNow.TeamId, TMDBId: someTmdbId, Slot: 99 },
    });
    check(`a slot past the roster size (${rosterSize}) is rejected`,
        r.status === 400 && /between 1 and/.test(r.text), `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/teams/replace', {
        method: 'POST', token: admin.accessToken,
        body: { TeamId: adminTeamNow.TeamId, TMDBId: someTmdbId, Slot: -1 },
    });
    check('a negative slot is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/teams/replace', {
        method: 'POST', token: admin.accessToken,
        body: { TeamId: adminTeamNow.TeamId, TMDBId: someTmdbId, Slot: 'abc' },
    });
    check('a non-numeric slot is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);

    // Auth is checked before the movie is resolved now, so a request for
    // someone else's team cannot make the API fetch and insert a TMDB record.
    r = await req('/teams/replace', {
        method: 'POST', token: rival.accessToken,
        body: { TeamId: adminTeamNow.TeamId, TMDBId: someTmdbId, Slot: 1 },
    });
    check("replace on another user's team is rejected", r.status === 403, `${r.status} ${r.text.slice(0, 80)}`);

    // MB-009. A pending proposal for a movie that has left its roster can
    // never be honoured. Clearing the slot declines it, in this league only,
    // and accepting it afterwards does not move anything.
    console.log('\n--- MB-009 trade integrity when a movie leaves a roster ---');
    const offered = rivalTeamNow.Picks[0];
    const requested = adminTeamNow.Picks[0];

    r = await req('/trades/create', {
        method: 'POST', token: rival.accessToken,
        body: {
            ProposingTeamId: rivalTeamNow.TeamId, TargetTeamId: adminTeamNow.TeamId,
            OfferedMovieId: offered.MovieId, RequestedMovieId: requested.MovieId,
        },
    });
    const staleTradeId = r.json?.TradeId;
    check('rival proposes a trade offering one of its own movies', r.status === 201, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/teams/clear-slot', {
        method: 'DELETE', token: admin.accessToken,
        body: { TeamId: rivalTeamNow.TeamId, OrderDrafted: offered.OrderDrafted, LeagueId: 2 },
    });
    check('the league admin clears the slot holding the offered movie', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);
    check('clearing the slot declined the pending trade', Number(r.json?.declinedTrades) >= 1,
        `declinedTrades=${r.json?.declinedTrades}`);

    r = await req('/trades/accept', { method: 'POST', token: admin.accessToken, body: { TradeId: staleTradeId } });
    check('the stale proposal can no longer be accepted', r.status === 404 || r.status === 409,
        `${r.status} ${r.text.slice(0, 80)}`);

    const afterStale = await req('/leagues?id=2', { token: admin.accessToken });
    const adminPicksAfter = afterStale.json.Teams.find(t => t.TeamId === adminTeamNow.TeamId).Picks.map(p => p.MovieId);
    check('the requested movie never left the target roster', adminPicksAfter.includes(requested.MovieId),
        `admin still holds ${requested.MovieId}: ${adminPicksAfter.includes(requested.MovieId)}`);
    check('the cleared movie is on nobody in the league',
        !afterStale.json.Teams.some(t => t.Picks.some(p => p.MovieId === offered.MovieId)),
        `movie ${offered.MovieId} still on a roster?`);


    // MB-009, the other half: the auto-decline must not reach out of its own
    // league. The original query matched "OfferedMovieId"/"RequestedMovieId"
    // alone, so accepting a trade here declined every pending proposal for
    // those movies in EVERY other league. The two Crossover leagues hold the
    // same movies as each other, which is what makes this provable.
    console.log('\n--- MB-009 the auto-decline stays inside its own league ---');
    const allLeagues = await req('/leagues/search?q=Crossover', { token: admin.accessToken });
    const crossA = allLeagues.json?.find(l => l.LeagueName === 'Crossover A (mid-season)');
    const crossB = allLeagues.json?.find(l => l.LeagueName === 'Crossover B (mid-season)');
    check('both Crossover leagues are seeded', !!crossA && !!crossB,
        `A=${crossA?.LeagueId} B=${crossB?.LeagueId}`);

    const loadTeams = async (leagueId) => {
        const l = await req(`/leagues?id=${leagueId}`, { token: admin.accessToken });
        return {
            adminTeam: l.json.Teams.find(t => String(t.OwnerUserId) === String(admin.userId)),
            rivalTeam: l.json.Teams.find(t => String(t.OwnerUserId) === String(rival.userId)),
        };
    };

    const lgA = await loadTeams(crossA.LeagueId);
    const lgB = await loadTeams(crossB.LeagueId);

    // The same two movies are on the same owners in both leagues.
    const xMovie = lgA.rivalTeam.Picks[0].MovieId;   // rival offers this
    const yMovie = lgA.adminTeam.Picks[0].MovieId;   // and wants this
    check('the two leagues really do share these movies',
        lgB.rivalTeam.Picks.some(p => p.MovieId === xMovie) && lgB.adminTeam.Picks.some(p => p.MovieId === yMovie),
        `x=${xMovie} y=${yMovie} present in B`);

    // The proposal that must SURVIVE, in league B.
    r = await req('/trades/create', {
        method: 'POST', token: rival.accessToken,
        body: {
            ProposingTeamId: lgB.rivalTeam.TeamId, TargetTeamId: lgB.adminTeam.TeamId,
            OfferedMovieId: xMovie, RequestedMovieId: yMovie,
        },
    });
    const bystanderTradeId = r.json?.TradeId;
    check('a pending trade exists in the other league', r.status === 201, `${r.status} ${r.text.slice(0, 80)}`);

    // The same trade in league A, which we then accept.
    r = await req('/trades/create', {
        method: 'POST', token: rival.accessToken,
        body: {
            ProposingTeamId: lgA.rivalTeam.TeamId, TargetTeamId: lgA.adminTeam.TeamId,
            OfferedMovieId: xMovie, RequestedMovieId: yMovie,
        },
    });
    const acceptedTradeId = r.json?.TradeId;
    check('the same trade is proposed in this league', r.status === 201, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/trades/accept', { method: 'POST', token: admin.accessToken, body: { TradeId: acceptedTradeId } });
    check('accepting it in this league succeeds', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    const pendingAfter = await req('/trades/pending', { token: rival.accessToken });
    const bystander = (pendingAfter.json || []).find(t => t.TradeId === bystanderTradeId);
    check("the other league's trade is STILL pending", !!bystander,
        bystander ? `TradeId ${bystanderTradeId} survived` : `TradeId ${bystanderTradeId} was wrongly declined`);

    // And the accept still did its own job.
    const lgAAfter = await loadTeams(crossA.LeagueId);
    check('the accepted trade moved the movies in its own league',
        lgAAfter.adminTeam.Picks.some(p => p.MovieId === xMovie) && lgAAfter.rivalTeam.Picks.some(p => p.MovieId === yMovie),
        `admin has ${xMovie}, rival has ${yMovie}`);

    // The bystander league's rosters must be untouched.
    const lgBAfter = await loadTeams(crossB.LeagueId);
    check("the other league's rosters are untouched",
        lgBAfter.rivalTeam.Picks.some(p => p.MovieId === xMovie) && lgBAfter.adminTeam.Picks.some(p => p.MovieId === yMovie),
        `rival still has ${xMovie}, admin still has ${yMovie}`);


    console.log('\n--- MB-010 league lifecycle guards ---');
    const lobby = (await req('/leagues/search?q=Spare Lobby', { token: admin.accessToken }))
        .json?.find(l => l.LeagueName === 'Spare Lobby (open)');
    check('the open league is seeded', !!lobby, `LeagueId ${lobby?.LeagueId}`);

    // 'drifter' is in no league, so these test the phase rule itself rather
    // than tripping over "you already have a team here". League 2 has drafted;
    // league 1's draft was started earlier in this run.
    const drifter = await login('drifter');

    r = await req('/teams/create', {
        method: 'POST', token: drifter.accessToken,
        body: { TeamName: 'Late Arrival', LeagueId: 2 },
    });
    check('a newcomer cannot join a league that has drafted', r.status === 409, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/teams/create', {
        method: 'POST', token: drifter.accessToken,
        body: { TeamName: 'Late Arrival', LeagueId: 1 },
    });
    check('a newcomer cannot join a league mid-draft', r.status === 409, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/teams/create', {
        method: 'POST', token: drifter.accessToken,
        body: { TeamName: 'x', LeagueId: lobby.LeagueId },
    });
    check('a one-character team name is refused', r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req('/teams/create', {
        method: 'POST', token: drifter.accessToken,
        body: { TeamName: 'Fred United', LeagueId: lobby.LeagueId },
    });
    check('joining an OPEN league still works', r.status === 201, `${r.status} ${r.text.slice(0, 80)}`);

    // Leaving: refused once the draft has started, allowed while open.
    // Find bench's team by its OWNER, not by elimination - other users may
    // have teams in this league by now.
    const bench2 = await login('bench');
    const midTeams = await req('/leagues?id=2', { token: admin.accessToken });
    const benchTeamMid = midTeams.json.Teams.find(t => String(t.OwnerUserId) === String(bench2.userId));
    check("bench's team in the drafted league is found", !!benchTeamMid, `TeamId ${benchTeamMid?.TeamId}`);
    r = await req(`/teams/delete?id=${benchTeamMid.TeamId}`, { method: 'DELETE', token: bench2.accessToken });
    check('leaving a league that has drafted is refused', r.status === 409, `${r.status} ${r.text.slice(0, 80)}`);

    const lobbyTeams = await req(`/leagues?id=${lobby.LeagueId}`, { token: admin.accessToken });
    const benchLobbyTeam = lobbyTeams.json.Teams.find(t => String(t.OwnerUserId) === String(bench2.userId));
    r = await req(`/teams/delete?id=${benchLobbyTeam.TeamId}`, { method: 'DELETE', token: bench2.accessToken });
    check('leaving an open league still works', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    r = await req(`/teams/delete?id=${benchLobbyTeam.TeamId}`, { method: 'DELETE', token: rival.accessToken });
    check('deleting a team you do not own is refused', r.status === 403 || r.status === 404, `${r.status}`);

    // Roster shape is frozen once rosters exist around it.
    r = await req('/leagues/update?id=2', {
        method: 'PUT', token: admin.accessToken, body: { StartingNumber: 5 },
    });
    check('changing StartingNumber after the draft is refused', r.status === 409, `${r.status} ${r.text.slice(0, 90)}`);

    r = await req('/leagues/update?id=2', {
        method: 'PUT', token: admin.accessToken, body: { BenchNumber: 4 },
    });
    check('changing BenchNumber after the draft is refused', r.status === 409, `${r.status} ${r.text.slice(0, 90)}`);

    r = await req(`/leagues/update?id=${lobby.LeagueId}`, {
        method: 'PUT', token: admin.accessToken, body: { StartingNumber: 3 },
    });
    check('changing StartingNumber in an open league still works', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

    // MB-011. The leaderboard and the crowned winner must be the same team.
    // The finished league is rigged so starters-only and bench-included
    // disagree: admin wins on starters, rival wins if the bench counts.
    console.log('\n--- MB-011 the winner is the team the leaderboard shows ---');
    const finished = (await req('/leagues/search?q=Finished Season', { token: admin.accessToken }))
        .json?.find(l => l.LeagueName === 'Finished Season (ended yesterday)');
    check('the league that ended yesterday is seeded', !!finished, `LeagueId ${finished?.LeagueId}`);

    // The second one ended three days ago, which the old job never looked at.
    const stale = (await req('/leagues/search?q=Stale Season', { token: admin.accessToken }))
        .json?.find(l => l.LeagueName === 'Stale Season (ended three days ago)');
    check('the league that ended three days ago is seeded', !!stale, `LeagueId ${stale?.LeagueId}`);

    const board = await req(`/leagues/leaderboard?id=${finished.LeagueId}`);
    check('its leaderboard loads', board.status === 200 && Array.isArray(board.json), `${board.status}`);
    const leader = board.json[0];
    check('the leaderboard ranks on STARTERS only (admin $300.0M, not rival $770.0M)',
        Number(leader.TotalRevenue) === 300_000_000 && String(leader.OwnerUserId) === String(admin.userId),
        `leader=${leader.OwnerName} total=${leader.TotalRevenue} owner=${leader.OwnerUserId}`);

    const beforeSettle = await req(`/leagues?id=${finished.LeagueId}`, { token: admin.accessToken });
    check('it has no winner yet', beforeSettle.json?.WinnerId == null, `WinnerId=${beforeSettle.json?.WinnerId}`);

    r = await req('/leagues/snapshot', { token: admin.accessToken });
    check('the settle job runs', r.status === 200, `${r.status} ${r.text.slice(0, 60)}`);

    // This league ended yesterday, so even the old job settled it - but it
    // crowned the team that wins once the BENCH is counted. This assertion is
    // the whole point of MB-011: one definition of "best", not two.
    const afterSettle = await req(`/leagues?id=${finished.LeagueId}`, { token: admin.accessToken });
    check('it now has a winner', afterSettle.json?.WinnerId != null, `WinnerId=${afterSettle.json?.WinnerId}`);
    check('the crowned winner IS the leaderboard leader (starters, not bench)',
        String(afterSettle.json?.WinnerId) === String(leader.OwnerUserId),
        `winner=${afterSettle.json?.WinnerId} leader=${leader.OwnerUserId} (rival would be ${rival.userId})`);

    // This one ended three days ago: the old job only ever looked for leagues
    // that ended EXACTLY yesterday, so a single missed run stranded it forever.
    const afterStaleSettle = await req(`/leagues?id=${stale.LeagueId}`, { token: admin.accessToken });
    check('a league whose settle day was missed is caught up',
        afterStaleSettle.json?.WinnerId != null, `WinnerId=${afterStaleSettle.json?.WinnerId}`);
    check('the caught-up league crowns the same leader',
        String(afterStaleSettle.json?.WinnerId) === String(admin.userId),
        `winner=${afterStaleSettle.json?.WinnerId} expected ${admin.userId}`);

    // Settling must not disturb the leagues that are still running.
    const stillRunning = await req('/leagues?id=2', { token: admin.accessToken });
    check('an in-progress league is left unsettled', stillRunning.json?.WinnerId == null,
        `league 2 WinnerId=${stillRunning.json?.WinnerId}`);

    // And the frozen figures keep the same leaderboard after settling.
    const boardAfter = await req(`/leagues/leaderboard?id=${finished.LeagueId}`);
    check('the leaderboard is unchanged by freezing',
        String(boardAfter.json[0]?.OwnerUserId) === String(leader.OwnerUserId)
        && Number(boardAfter.json[0]?.TotalRevenue) === 300_000_000,
        `${boardAfter.json[0]?.OwnerUserId} / ${boardAfter.json[0]?.TotalRevenue}`);


    // MB-019. The client now logs the user out ONLY when refresh comes back
    // 401 or 403, and keeps the session on anything else, so that a 5xx or an
    // outage no longer signs everybody out and discards their refresh token.
    // That rests on the API using those codes for a genuinely dead token, and
    // nothing else — which these pin down.
    console.log('\n--- MB-019 refresh says "dead" with 401/403 and nothing else ---');
    r = await req('/auth/refresh', { method: 'POST', body: { refreshToken: 'not-a-real-token' } });
    check('a garbage refresh token is refused with 403', r.status === 403, `${r.status} ${r.text.slice(0, 60)}`);
    check('...and not a 5xx, which would now be treated as "keep the session"',
        r.status < 500, `${r.status}`);

    r = await req('/auth/refresh', { method: 'POST', body: {} });
    check('a missing refresh token is refused with 401', r.status === 401, `${r.status} ${r.text.slice(0, 60)}`);

    const revoked = await login('bench');
    r = await req('/auth/logout', { method: 'POST', body: { refreshToken: revoked.refreshToken } });
    check('logout accepts the refresh token', r.status === 200 || r.status === 204, `${r.status}`);
    r = await req('/auth/refresh', { method: 'POST', body: { refreshToken: revoked.refreshToken } });
    check('a logged-out refresh token is refused with 403', r.status === 403, `${r.status}`);

    // ---------------------------------------------------------------
    // MB-026. Abuse controls: rate limiting, CORS, socket joins.
    // ---------------------------------------------------------------
    console.log('\n--- MB-026 rate limiting ---');

    // Hammer the username check, which has its own budget (30/min by default)
    // and is deliberately NOT the auth budget, so tripping it here leaves the
    // rest of the suite able to log in.
    let limited = null;
    let seenHeader = null;
    for (let i = 0; i < 45 && !limited; i++) {
        const resp = await fetch(`${BASE}/auth/check-username`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: `ratelimitprobe${i}` }),
        });
        seenHeader = seenHeader || resp.headers.get('ratelimit-limit') || resp.headers.get('ratelimit');
        if (resp.status === 429) limited = { status: resp.status, body: await resp.text() };
    }
    check('hammering an endpoint eventually returns 429', limited !== null,
        limited ? `429 after the limit` : 'never limited in 45 requests');
    check('...and the 429 body is JSON with a message, not bare text',
        limited !== null && (() => { try { return typeof JSON.parse(limited.body).message === 'string'; } catch { return false; } })(),
        limited ? limited.body.slice(0, 60) : 'n/a');
    check('...and the response advertises the limit in a standard header',
        seenHeader !== null, seenHeader ? `ratelimit-limit present` : 'no ratelimit header');

    // The limiter must not be global: a different endpoint keeps working while
    // check-username is throttled. This is the bug where one limiter in front
    // of everything takes the whole API down for a user who typed too fast.
    r = await req('/leagues/leaderboard?id=2');
    check('a throttled endpoint does not throttle the rest of the API', r.status === 200, `${r.status}`);

    console.log('\n--- MB-026 CORS ---');

    // The native apps send no Origin at all, so this must keep working. Every
    // other assertion in this file has relied on it, but pin it explicitly.
    r = await req('/leagues/leaderboard?id=2');
    check('a request with no Origin is allowed (native apps send none)', r.status === 200, `${r.status}`);

    const corsProbe = async (origin) => {
        const resp = await fetch(`${BASE}/leagues/leaderboard?id=2`, { headers: { Origin: origin } });
        return { status: resp.status, acao: resp.headers.get('access-control-allow-origin') };
    };

    let probe = await corsProbe('https://evil.example.com');
    check('an unlisted origin gets NO access-control-allow-origin header',
        probe.acao === null, `acao=${probe.acao}`);
    check('...and specifically not "*", which is what it used to send',
        probe.acao !== '*', `acao=${probe.acao}`);

    probe = await corsProbe('http://localhost:3000');
    check('localhost is allowed outside production, so next dev still works',
        probe.acao === 'http://localhost:3000', `acao=${probe.acao}`);

    // ---------------------------------------------------------------
    // MB-022. Search must agree with the draft about dates.
    // ---------------------------------------------------------------
    console.log('\n--- MB-022 search uses the league, not the request body ---');

    r = await req('/movies/search?q=Avengers', { method: 'POST', body: { LeagueId: 2 } });
    check('search with a LeagueId succeeds', r.status === 200, `${r.status}`);
    const leagueHits = Array.isArray(r.json) ? r.json : [];

    // The date search filters on must be the date the draft validates against.
    // These used to be three separate implementations that disagreed, and the
    // stored column was additionally written a day early.
    const stored = await req('/movies');
    const storedByTitle = new Map(
        (Array.isArray(stored.json) ? stored.json : []).map(m => [
            m.Title || m.title,
            String(m.USReleaseDate || m.usreleasedate || '').slice(0, 10),
        ])
    );
    const comparable = leagueHits.filter(m => storedByTitle.has(m.title));
    const mismatched = comparable.filter(m => (m.release_date || '').slice(0, 10) !== storedByTitle.get(m.title));
    check('the date search filters on matches the stored date the draft checks',
        comparable.length > 0 && mismatched.length === 0,
        comparable.length === 0
            ? 'no overlap to compare'
            : `${comparable.length} compared, ${mismatched.length} mismatched` +
              (mismatched[0] ? ` (e.g. ${mismatched[0].title}: ${mismatched[0].release_date?.slice(0,10)} vs ${storedByTitle.get(mismatched[0].title)})` : ''));

    // LeagueId drives the window, so a client cannot widen its own search.
    r = await req('/movies/search?q=Avengers', {
        method: 'POST',
        body: { LeagueId: 2, StartDate: '1900-01-01', EndDate: '2100-01-01' },
    });
    const widened = Array.isArray(r.json) ? r.json : [];
    check('a client cannot widen the window by sending its own dates',
        widened.length === leagueHits.length, `${widened.length} vs ${leagueHits.length}`);

    r = await req('/movies/search?q=Avengers', { method: 'POST', body: { LeagueId: 99999 } });
    check('an unknown LeagueId is refused with 404', r.status === 404, `${r.status}`);

    r = await req('/movies/search?q=Avengers', { method: 'POST', body: { LeagueId: 'abc' } });
    check('a non-numeric LeagueId is refused with 400', r.status === 400, `${r.status}`);

    r = await req('/movies/search', { method: 'POST', body: { LeagueId: 2 } });
    check('a missing query is refused as JSON', r.status === 400 && typeof r.json?.message === 'string',
        `${r.status} ${r.text.slice(0, 50)}`);

    // ---------------------------------------------------------------
    // ---------------------------------------------------------------------
    // MB-050 push token registration
    // ---------------------------------------------------------------------
    // Runs before MB-023 because that section closes `bench`, and the
    // token-reassignment check below needs two live accounts.
    //
    // RUN THE API WITH PUSH_DRY_RUN=true. Without it these calls are harmless
    // (registration never sends anything), but the trade and draft hooks
    // further up would try to reach Expo for real.
    console.log('\n--- MB-050 push notifications ---');

    const TOKEN_A = 'ExponentPushToken[smoke-device-a]';
    const TOKEN_B = 'ExponentPushToken[smoke-device-b]';

    let pt = await req('/user/push-token', {
        method: 'POST', token: admin.accessToken,
        body: { token: TOKEN_A, platform: 'ios', timeZone: 'America/New_York' },
    });
    check('a valid push token registers', pt.status === 200, `${pt.status} ${pt.text.slice(0, 80)}`);

    pt = await req('/user/push-token', {
        method: 'POST', token: admin.accessToken,
        body: { token: TOKEN_A, platform: 'ios', timeZone: 'Europe/London' },
    });
    check('registering the same token twice is fine (upsert, not a duplicate)',
        pt.status === 200, `${pt.status}`);

    pt = await req('/user/push-token', { method: 'POST', token: admin.accessToken, body: {} });
    check('a missing token is refused', pt.status === 400, `${pt.status}`);
    check('...naming the field', pt.json?.field === 'token', JSON.stringify(pt.json));

    pt = await req('/user/push-token', {
        method: 'POST', token: admin.accessToken, body: { token: 'not-an-expo-token' },
    });
    check('a token that is not an Expo token is refused', pt.status === 400, `${pt.status}`);

    pt = await req('/user/push-token', {
        method: 'POST', token: admin.accessToken,
        body: { token: TOKEN_B, timeZone: 'Mars/Olympus_Mons' },
    });
    check('a nonsense timezone does not refuse the registration', pt.status === 200, `${pt.status}`);

    pt = await req('/user/push-token', { method: 'POST', body: { token: TOKEN_A } });
    check('registering without a session is refused', pt.status === 401, `${pt.status}`);

    // The privacy case the UNIQUE on "Token" exists for: one handset, two
    // people. Registering admin's token as rival must MOVE it, not duplicate
    // it, or admin keeps receiving pushes about rival's leagues.
    pt = await req('/user/push-token', {
        method: 'POST', token: rival.accessToken,
        body: { token: TOKEN_A, platform: 'ios', timeZone: 'America/Chicago' },
    });
    check('a token re-registered by another user is accepted', pt.status === 200, `${pt.status}`);
    // admin may no longer remove it - it is not theirs now.
    pt = await req('/user/push-token', {
        method: 'DELETE', token: admin.accessToken, body: { token: TOKEN_A },
    });
    check('...and the previous owner can no longer unregister it',
        pt.status === 200 && pt.json?.removed === 0, `${pt.status} removed=${pt.json?.removed}`);
    // the new owner can.
    pt = await req('/user/push-token', {
        method: 'DELETE', token: rival.accessToken, body: { token: TOKEN_A },
    });
    check('...while the new owner can', pt.status === 200 && pt.json?.removed === 1,
        `${pt.status} removed=${pt.json?.removed}`);

    pt = await req('/user/push-token', {
        method: 'DELETE', token: admin.accessToken, body: { token: TOKEN_B },
    });
    check('a device unregisters on logout', pt.status === 200 && pt.json?.removed === 1,
        `removed=${pt.json?.removed}`);

    pt = await req('/user/push-token', {
        method: 'DELETE', token: admin.accessToken, body: { token: 'ExponentPushToken[never-seen]' },
    });
    check('unregistering an unknown token is not an error', pt.status === 200 && pt.json?.removed === 0,
        `${pt.status} removed=${pt.json?.removed}`);

    console.log('\n--- MB-059 password reset ---');

    // Uses `drifter`, which belongs to no league and is touched only by the
    // MB-010 section above, and `rival` for the attempt cap (that test never
    // redeems a code, so rival's password is unchanged by it). drifter's
    // password is put back at the end through /user/update - the same trick the
    // MB-014 section uses - because a second reset code would have to wait out
    // the 60-second per-account cooldown.
    //
    // NOTE on budgets. forgot-password shares ONE emailLimiter bucket with
    // resend-code and contact/create (10 per 15 minutes per IP by default), and
    // this section spends 2 of it. reset-password is on the auth limiter, which
    // counts failures, and the attempt-cap test below spends 6.
    //
    // THE CODE-DEPENDENT HALF ONLY RUNS LOCALLY. forgot-password returns the
    // code as `devCode` only when PASSWORD_RESET_ECHO=true, NODE_ENV is not
    // production, and the caller is on loopback - there is no other way for an
    // HTTP-only suite to learn a code that exists solely in an inbox. Against
    // the deployed development API those assertions are skipped and the total
    // is lower; the refusal paths below still run everywhere.
    //
    //   PORT=7071 ENABLE_CRON=false RATE_LIMIT_AUTH_MAX=200 PUSH_DRY_RUN=true \
    //   PASSWORD_RESET_ECHO=true npm run dev

    const DRIFTER_NEW_PW = 'DrifterResetPassword123!';

    r = await req('/auth/forgot-password', { method: 'POST', body: {} });
    check('forgot-password with no email is refused', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/auth/forgot-password', { method: 'POST', body: { email: 'not-an-email' } });
    check('forgot-password with a malformed email is refused', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    // Account enumeration. These two answers must be indistinguishable, or the
    // endpoint becomes an oracle for "does this address have an account".
    const unknownAsk = await req('/auth/forgot-password', {
        method: 'POST', body: { email: 'definitely-nobody@seed.test' },
    });
    check('forgot-password for an unknown address answers 200', unknownAsk.status === 200, `${unknownAsk.status}`);

    const knownAsk = await req('/auth/forgot-password', {
        method: 'POST', body: { email: 'drifter@seed.test' },
    });
    check('forgot-password for a real address answers 200', knownAsk.status === 200, `${knownAsk.status}`);
    check('...with the same message as the unknown address',
        knownAsk.json?.message === unknownAsk.json?.message,
        `known=${JSON.stringify(knownAsk.json?.message)} unknown=${JSON.stringify(unknownAsk.json?.message)}`);
    check('...and the unknown address is told nothing extra',
        unknownAsk.json?.devCode === undefined,
        `devCode=${unknownAsk.json?.devCode}`);

    r = await req('/auth/reset-password', {
        method: 'POST', body: { email: 'drifter@seed.test', code: 'nope', password: DRIFTER_NEW_PW },
    });
    check('reset-password refuses a code of the wrong shape', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/auth/reset-password', {
        method: 'POST', body: { email: 'not-an-email', code: 'ABCD2345', password: DRIFTER_NEW_PW },
    });
    check('reset-password refuses a malformed email', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    r = await req('/auth/reset-password', {
        method: 'POST', body: { email: 'drifter@seed.test', code: 'ABCD2345', password: 'short' },
    });
    check('reset-password refuses a password under the minimum', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

    const driftCode = knownAsk.json?.devCode;

    if (!driftCode) {
        console.log('  SKIP  the code-dependent assertions (no devCode: set PASSWORD_RESET_ECHO=true and run against localhost)');
    } else {
        // A well-formed code that is simply not the right one.
        const wrongCode = driftCode === 'AAAA2222' ? 'BBBB3333' : 'AAAA2222';
        r = await req('/auth/reset-password', {
            method: 'POST', body: { email: 'drifter@seed.test', code: wrongCode, password: DRIFTER_NEW_PW },
        });
        check('a well-formed but wrong code is refused', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

        // The right code against the wrong account. The lookup is scoped by
        // user as well as by code, so this must not resolve.
        r = await req('/auth/reset-password', {
            method: 'POST', body: { email: 'admin@seed.test', code: driftCode, password: DRIFTER_NEW_PW },
        });
        check("a valid code does not work on someone else's account", r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

        // A refused password must not have consumed the code.
        r = await req('/auth/reset-password', {
            method: 'POST', body: { email: 'drifter@seed.test', code: driftCode, password: 'tiny' },
        });
        check('a password the rules refuse does not burn the code', r.status === 400, `${r.status}`);

        const drifterBefore = await req('/auth/login', {
            method: 'POST', body: { username: 'drifter', password: PW },
        });
        const drifterOldRefresh = drifterBefore.json?.refreshToken;

        r = await req('/auth/reset-password', {
            method: 'POST', body: { email: 'drifter@seed.test', code: driftCode, password: DRIFTER_NEW_PW },
        });
        check('the correct code resets the password', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);
        check('...answering in JSON with a message', typeof r.json?.message === 'string', `${r.text.slice(0, 60)}`);
        check('...and issuing no session of its own, since the caller proved nothing but the inbox',
            r.json?.accessToken === undefined && r.json?.refreshToken === undefined,
            `accessToken=${r.json?.accessToken} refreshToken=${r.json?.refreshToken}`);

        // Single use.
        r = await req('/auth/reset-password', {
            method: 'POST', body: { email: 'drifter@seed.test', code: driftCode, password: DRIFTER_NEW_PW },
        });
        check('the same code cannot be redeemed twice', r.status === 400, `${r.status} ${r.text.slice(0, 60)}`);

        r = await req('/auth/login', { method: 'POST', body: { username: 'drifter', password: PW } });
        check('the old password no longer logs in', r.status === 401, `${r.status}`);

        r = await req('/auth/login', { method: 'POST', body: { username: 'drifter', password: DRIFTER_NEW_PW } });
        check('the new password logs in', r.status === 200, `${r.status} ${r.text.slice(0, 60)}`);
        const drifterAfter = r.json;

        // MB-014 revokes every session on a password change; a reset must do
        // the same, or whoever forced the reset keeps their session.
        r = await req('/auth/refresh', { method: 'POST', body: { refreshToken: drifterOldRefresh } });
        check('every refresh token from before the reset is revoked', r.status !== 200, `${r.status}`);

        // Put it back, so this section can run again without re-seeding. Goes
        // through /user/update rather than a second code: the per-account
        // cooldown on forgot-password is 60 seconds.
        r = await req('/user/update', {
            method: 'PUT', token: drifterAfter.accessToken,
            body: { password: PW, currentPassword: DRIFTER_NEW_PW },
        });
        check('the seeded password is restored for re-runs', r.status === 200, `${r.status} ${r.text.slice(0, 80)}`);

        // The attempt cap, on `rival`. Nothing here redeems a code, so rival's
        // password is untouched and the sections after this are unaffected.
        const rivalAsk = await req('/auth/forgot-password', {
            method: 'POST', body: { email: 'rival@seed.test' },
        });
        const rivalCode = rivalAsk.json?.devCode;

        if (!rivalCode) {
            console.log('  SKIP  the attempt cap (no devCode for rival)');
        } else {
            let capStatuses = [];
            for (let i = 0; i < 5; i++) {
                const guess = `ZZZZ${String(2345 + i)}`;
                const attempt = await req('/auth/reset-password', {
                    method: 'POST', body: { email: 'rival@seed.test', code: guess, password: DRIFTER_NEW_PW },
                });
                capStatuses.push(attempt.status);
            }
            check('the first four wrong codes are refused with 400',
                capStatuses.slice(0, 4).every(st => st === 400), capStatuses.join(','));
            check('the fifth trips the attempt cap with 429',
                capStatuses[4] === 429, capStatuses.join(','));

            // And the cap burns the code, so the real one is dead too.
            const afterCap = await req('/auth/reset-password', {
                method: 'POST', body: { email: 'rival@seed.test', code: rivalCode, password: DRIFTER_NEW_PW },
            });
            check('the correct code is dead once the cap is hit', afterCap.status === 400, `${afterCap.status}`);

            // Which must not have changed rival's password.
            r = await req('/auth/login', { method: 'POST', body: { username: 'rival', password: PW } });
            check('a capped-out reset leaves the account working', r.status === 200, `${r.status}`);
        }
    }

    // MB-023. Closing an account. THIS SECTION MUST STAY LAST: it
    // consumes the `bench` account, so nothing after it can log in as
    // bench. Re-seed before the next run, which this suite needs anyway.
    // ---------------------------------------------------------------
    console.log('\n--- MB-023 account deletion (anonymize) ---');

    r = await req('/user', { method: 'DELETE', body: { confirm: 'DELETE', currentPassword: PW } });
    check('deleting an account requires authentication', r.status === 401, `${r.status}`);

    const doomed = await login('bench');
    const doomedTeams = await req('/teams/my-teams', { token: doomed.accessToken });
    const teamCountBefore = Array.isArray(doomedTeams.json) ? doomedTeams.json.length : 0;

    const del = (body) => req('/user', { method: 'DELETE', token: doomed.accessToken, body });

    r = await del({});
    check('deletion without a typed confirmation is refused', r.status === 400, `${r.status}`);
    check('...naming the field that is missing', r.json?.field === 'confirm', `field=${r.json?.field}`);

    r = await del({ confirm: 'delete' });
    check('the confirmation is case-sensitive', r.status === 400, `${r.status}`);

    r = await del({ confirm: 'DELETE' });
    check('an account with a password cannot be closed without it', r.status === 400,
        `${r.status} field=${r.json?.field}`);

    r = await del({ confirm: 'DELETE', currentPassword: 'not-the-password' });
    check('a wrong password is refused with 403', r.status === 403, `${r.status}`);

    // Everything above must have changed nothing.
    r = await req('/auth/login', { method: 'POST', body: { username: 'bench', password: PW } });
    check('a refused deletion leaves the account working', r.status === 200, `${r.status}`);

    r = await del({ confirm: 'DELETE', currentPassword: PW });
    check('a confirmed deletion succeeds', r.status === 200, `${r.status}`);
    check('...and says what happened, in JSON', typeof r.json?.message === 'string',
        `${r.text.slice(0, 70)}`);

    r = await req('/auth/login', { method: 'POST', body: { username: 'bench', password: PW } });
    check('the closed account can no longer log in', r.status === 401, `${r.status}`);

    r = await req('/auth/refresh', { method: 'POST', body: { refreshToken: doomed.refreshToken } });
    check('its refresh tokens are revoked, so other devices are out', r.status === 403, `${r.status}`);

    // The whole point of anonymizing: the other players keep their season.
    r = await req(`/leagues?id=2`);
    check('a league the closed account played in still loads', r.status === 200, `${r.status}`);
    const survivors = r.json?.Teams || [];
    check('...with every team still present', survivors.length === 3, `${survivors.length} teams`);
    check('...the departed owner shown as a former player',
        survivors.some(t => t.Owner === 'Former Player'),
        survivors.map(t => t.Owner).join(', '));
    check('...and that team keeping its picks',
        (survivors.find(t => t.Owner === 'Former Player')?.Picks || []).length > 0,
        `${(survivors.find(t => t.Owner === 'Former Player')?.Picks || []).length} picks`);
    check('the teams themselves were not deleted', teamCountBefore > 0, `had ${teamCountBefore} before`);

    console.log(`\n${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
};

main().catch(e => { console.error('smoke run error:', e); process.exit(2); });

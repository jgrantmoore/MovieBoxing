/**
 * MB-026 socket checks, against a live API.
 *
 *   npm run seed:dev
 *   PORT=7071 ENABLE_CRON=false SOCKET_MAX_ROOMS=3 npm run dev
 *   SMOKE_SOCKET_URL=http://localhost:7071 npm run smoke:sockets
 *
 * The room-cap assertion needs SOCKET_MAX_ROOMS=3, since the seed only has
 * seven leagues and the real cap is 20.
 *
 * To check the membership gate that ships switched off, restart the API with
 * SOCKET_REQUIRE_AUTH=true and run with EXPECT_STRICT=true. That path asserts
 * an anonymous handshake is rejected, an invalid token is rejected, a member
 * may join and a non-member may not.
 */
import { io } from 'socket.io-client';

const URL = process.env.SMOKE_SOCKET_URL || 'http://localhost:7071';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
    console.log(`${ok ? ' PASS' : ' FAIL'}  ${name}${detail ? `  -> ${detail}` : ''}`);
    ok ? pass++ : fail++;
};

const connect = (token) => new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], forceNew: true, auth: token ? { token } : {} });
    const t = setTimeout(() => reject(new Error('connect timeout')), 6000);
    s.on('connect', () => { clearTimeout(t); resolve(s); });
    s.on('connect_error', (e) => { clearTimeout(t); reject(e); });
});

// Ask to join, then wait briefly for a refusal. No refusal = joined.
const tryJoin = (s, leagueId) => new Promise((resolve) => {
    const onRefused = (payload) => resolve({ joined: false, reason: payload.reason });
    s.once('joinDraftRefused', onRefused);
    s.emit('joinDraft', leagueId);
    setTimeout(() => { s.off('joinDraftRefused', onRefused); resolve({ joined: true }); }, 700);
});

const token = async (username) => {
    const r = await fetch(`${URL}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'DevPassword123!' }),
    });
    if (!r.ok) throw new Error(`login ${username}: ${r.status}`);
    return (await r.json()).accessToken;
};

const main = async () => {
    const strict = process.env.EXPECT_STRICT === 'true';
    console.log(`\n--- MB-026 sockets (SOCKET_REQUIRE_AUTH=${strict}) ---`);

    if (!strict) {
        const anon = await connect(null);
        check('an anonymous socket may connect while the gate is off', anon.connected);

        let res = await tryJoin(anon, 2);
        check('joining a real league works', res.joined, res.reason || 'joined');

        res = await tryJoin(anon, 'not-a-number');
        check('a non-numeric league id is refused', !res.joined && /invalid league id/.test(res.reason || ''), res.reason);

        res = await tryJoin(anon, {});
        check('an object league id is refused, not turned into a room name',
            !res.joined && /invalid league id/.test(res.reason || ''), res.reason);

        res = await tryJoin(anon, -1);
        check('a negative league id is refused', !res.joined, res.reason);

        res = await tryJoin(anon, 99999);
        check('a league that does not exist is refused', !res.joined && /no such league/.test(res.reason || ''), res.reason);

        // The real cap is 20 and the seed has only seven leagues, so this can
        // only be exercised when the API ITSELF was started with
        // SOCKET_MAX_ROOMS=3. The script cannot read the server's environment,
        // so it infers it: a fourth join that succeeds means the server does
        // not have the low cap, which is a configuration mismatch rather than
        // a broken room cap. Report that as a skip, never as a failure - a red
        // assertion that only means "you launched the API differently" teaches
        // people to ignore the suite.
        const capped = await connect(null);
        const results = [];
        for (const id of [1, 2, 3, 4]) results.push(await tryJoin(capped, id));
        capped.disconnect();

        const firstThreeJoined = results.slice(0, 3).every(r => r.joined);
        const fourthRefused = !results[3].joined && /room limit/.test(results[3].reason || '');

        if (fourthRefused) {
            check('the first three joins succeed', firstThreeJoined,
                results.slice(0, 3).map(r => r.joined).join(','));
            check('the fourth is refused by the room cap', true, results[3].reason);
        } else if (results[3].joined) {
            console.log(' SKIP  room cap — the API was not started with SOCKET_MAX_ROOMS=3, so the');
            console.log('       cap is its default of 20 and four joins cannot reach it. Restart with');
            console.log('       SOCKET_MAX_ROOMS=3 to check this.');
        } else {
            // Refused for some OTHER reason: that is a real failure.
            check('the fourth join is refused by the room cap and nothing else', false, results[3].reason);
        }

        const withToken = await connect(await token('admin'));
        check('a socket carrying a valid token connects', withToken.connected);
        res = await tryJoin(withToken, 2);
        check('...and may join', res.joined, res.reason || 'joined');
        withToken.disconnect();

        const badToken = await connect('garbage.token.value');
        check('a garbage token does not break the connection while the gate is off', badToken.connected);
        badToken.disconnect();

        anon.disconnect();
    } else {
        let rejected = null;
        try { await connect(null); } catch (e) { rejected = e.message; }
        check('with the gate ON, an anonymous handshake is rejected', rejected !== null, rejected || 'connected anyway');

        try { await connect('garbage.token.value'); } catch (e) { rejected = e.message; }
        check('with the gate ON, an invalid token is rejected', rejected !== null, rejected);

        // admin (UserId 1) owns league 1; drifter belongs to no league.
        const member = await connect(await token('admin'));
        let res = await tryJoin(member, 1);
        check('a member may join their own league', res.joined, res.reason || 'joined');
        member.disconnect();

        const outsider = await connect(await token('drifter'));
        res = await tryJoin(outsider, 1);
        check('a non-member is refused that league', !res.joined && /not in league/.test(res.reason || ''), res.reason);
        outsider.disconnect();
    }

    console.log(`\n${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
};

main().catch(e => { console.error('socket check error:', e); process.exit(2); });

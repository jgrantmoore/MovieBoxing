/**
 * MB-050 unit tests.
 *
 * Uses node:test, which is built into Node - no new dependency, and the API had
 * no test runner before this.
 *
 * Everything here is deterministic and offline. The two things worth testing in
 * this feature are the timezone arithmetic (where "tomorrow" is genuinely
 * ambiguous and DST is waiting) and the ticket-to-token mapping in the sender
 * (where being wrong silently unsubscribes a working device).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    groupReminders,
    groupedContent,
    groupedDedupeKey,
    localCalendarDate,
    localHour,
    addDaysToCalendarDate,
    isWithinSendWindow,
    releaseDedupeKey,
    reminderContent,
    type ReleaseReminderRow,
} from '../services/notificationService.js';
import { sendExpoPushes, checkExpoReceipts, type PushMessage } from '../services/pushService.js';
import { draftOrderForPickPosition } from '../utils/helpers.js';

// ---------------------------------------------------------------------------
// Calendar arithmetic
// ---------------------------------------------------------------------------

test('addDaysToCalendarDate crosses a month boundary', () => {
    assert.equal(addDaysToCalendarDate('2026-12-31', 1), '2027-01-01');
    assert.equal(addDaysToCalendarDate('2026-01-31', 1), '2026-02-01');
});

test('addDaysToCalendarDate handles a leap day', () => {
    assert.equal(addDaysToCalendarDate('2028-02-28', 1), '2028-02-29');
    assert.equal(addDaysToCalendarDate('2027-02-28', 1), '2027-03-01');
});

test('addDaysToCalendarDate is unaffected by DST', () => {
    // 8 March 2026 is a US spring-forward date: that local day is 23 hours
    // long. Adding 86,400,000 ms to a LOCAL Date here would land back on the
    // 8th. Going through UTC keeps it calendar arithmetic.
    assert.equal(addDaysToCalendarDate('2026-03-08', 1), '2026-03-09');
    // And the autumn 25-hour day.
    assert.equal(addDaysToCalendarDate('2026-11-01', 1), '2026-11-02');
});

// ---------------------------------------------------------------------------
// Timezones: the reason this job runs hourly
// ---------------------------------------------------------------------------

test('the same instant is a different calendar day in different timezones', () => {
    // 10 December 2026, 04:30 UTC.
    const now = new Date('2026-12-10T04:30:00Z');
    assert.equal(localCalendarDate(now, 'Europe/London'), '2026-12-10');
    // Still the 9th in New York and Los Angeles.
    assert.equal(localCalendarDate(now, 'America/New_York'), '2026-12-09');
    assert.equal(localCalendarDate(now, 'America/Los_Angeles'), '2026-12-09');
    // Already well into the 10th in Tokyo.
    assert.equal(localCalendarDate(now, 'Asia/Tokyo'), '2026-12-10');
});

test('localHour reports the local clock, not UTC', () => {
    const now = new Date('2026-12-10T14:00:00Z');
    assert.equal(localHour(now, 'Europe/London'), 14);
    assert.equal(localHour(now, 'America/New_York'), 9);
    assert.equal(localHour(now, 'America/Los_Angeles'), 6);
    assert.equal(localHour(now, 'Asia/Tokyo'), 23);
});

test('localHour renders midnight as 0, never 24', () => {
    // hourCycle h23 exists for this: some ICU builds give "24" for midnight
    // with hour12:false, which would break every comparison.
    const now = new Date('2026-12-10T05:00:00Z');
    assert.equal(localHour(now, 'America/New_York'), 0);
});

test('the send window is one timezone at a time - the whole point of hourly', () => {
    // 14:00 UTC is 09:00 in New York: in window there, nowhere else nearby.
    const now = new Date('2026-12-10T14:00:00Z');
    assert.equal(isWithinSendWindow(now, 'America/New_York'), true, 'NY is at 9am');
    assert.equal(isWithinSendWindow(now, 'America/Los_Angeles'), false, 'LA is only 6am');
    assert.equal(isWithinSendWindow(now, 'Asia/Tokyo'), false, 'Tokyo is 11pm');
    // Three hours later, LA has reached 9am and New York is in catch-up range.
    const later = new Date('2026-12-10T17:00:00Z');
    assert.equal(isWithinSendWindow(later, 'America/Los_Angeles'), true, 'LA is now 9am');
    assert.equal(isWithinSendWindow(later, 'America/New_York'), true, 'NY at noon is still catch-up');
});

test('the window closes in the evening rather than sending a useless reminder', () => {
    // 04:00 UTC is 23:00 in New York. "Releases tomorrow" then is noise.
    const now = new Date('2026-12-11T04:00:00Z');
    assert.equal(isWithinSendWindow(now, 'America/New_York'), false);
});

// ---------------------------------------------------------------------------
// Dedupe: the behaviour the feature exists for
// ---------------------------------------------------------------------------

const row = (over: Partial<ReleaseReminderRow> = {}): ReleaseReminderRow => ({
    TeamId: 7,
    OwnerUserId: 3,
    MovieId: 42,
    Title: 'Dune: Part Three',
    IsStarting: true,
    LeagueId: 2,
    LeagueName: 'Office League',
    ReleaseDate: '2026-12-18',
    ...over,
});

test('a moved release date produces a NEW dedupe key, so the user is told again', () => {
    // This is the entire reason the date is in the key. If TMDB moves a film,
    // a key of team+movie alone would read as "already sent" and the
    // correction would never reach anyone.
    const before = releaseDedupeKey(row({ ReleaseDate: '2026-12-18' }));
    const after = releaseDedupeKey(row({ ReleaseDate: '2026-12-25' }));
    assert.notEqual(before, after);
    assert.equal(before, 'release:7:42:2026-12-18');
});

test('the same reminder twice produces the same key, so it is sent once', () => {
    assert.equal(releaseDedupeKey(row()), releaseDedupeKey(row()));
});

test('two teams owning the same film get separate keys', () => {
    assert.notEqual(releaseDedupeKey(row({ TeamId: 7 })), releaseDedupeKey(row({ TeamId: 8 })));
});

test('reminder text distinguishes a starter from a bench pick, and names the league', () => {
    const starter = reminderContent(row({ IsStarting: true }));
    const bench = reminderContent(row({ IsStarting: false }));
    assert.match(starter.title, /Starter/);
    assert.match(starter.body, /starting lineup/);
    assert.match(bench.title, /Bench/);
    assert.match(bench.body, /swap it into your starting lineup/);
    // A push arriving cold has to say which league it is about.
    assert.match(starter.body, /Office League/);
    assert.match(bench.body, /Office League/);
});

// ---------------------------------------------------------------------------
// Snake draft: one copy, used by both the turn check and the notification
// ---------------------------------------------------------------------------

test('snake draft order reverses on even rounds', () => {
    const n = 4;
    // Round 1: picks 1-4 run 1,2,3,4
    assert.deepEqual([1, 2, 3, 4].map((p) => draftOrderForPickPosition(p, n)), [1, 2, 3, 4]);
    // Round 2: picks 5-8 run 4,3,2,1
    assert.deepEqual([5, 6, 7, 8].map((p) => draftOrderForPickPosition(p, n)), [4, 3, 2, 1]);
    // Round 3 back to 1,2,3,4
    assert.deepEqual([9, 10, 11, 12].map((p) => draftOrderForPickPosition(p, n)), [1, 2, 3, 4]);
});

test('snake draft handles a two-team league and a one-team league', () => {
    assert.deepEqual([1, 2, 3, 4].map((p) => draftOrderForPickPosition(p, 2)), [1, 2, 2, 1]);
    assert.deepEqual([1, 2, 3].map((p) => draftOrderForPickPosition(p, 1)), [1, 1, 1]);
});

test('snake draft does not divide by zero on an empty league', () => {
    assert.equal(draftOrderForPickPosition(1, 0), 0);
});

// ---------------------------------------------------------------------------
// The sender: which token gets deleted
// ---------------------------------------------------------------------------

const okResponse = (tickets: any[]) => ({
    ok: true,
    status: 200,
    json: async () => ({ data: tickets }),
    text: async () => '',
});

const msgs = (...tokens: string[]): PushMessage[] =>
    tokens.map((to) => ({ to, title: 't', body: 'b' }));

test('a successful send counts tickets and prunes nothing', async () => {
    const pruned: string[] = [];
    const out = await sendExpoPushes(msgs('ExponentPushToken[a]', 'ExponentPushToken[b]'), {
        fetchImpl: async () => okResponse([{ status: 'ok', id: '1' }, { status: 'ok', id: '2' }]) as any,
        pruneImpl: async (t) => { pruned.push(t); },
    });
    assert.equal(out.sent, 2);
    assert.equal(out.failed, 0);
    assert.deepEqual(pruned, []);
    assert.deepEqual(out.ticketIds, ['1', '2']);
});

test('DeviceNotRegistered prunes the RIGHT token, by ticket index', async () => {
    // The second message's ticket is the error, so the second token must be the
    // one deleted. An off-by-one here unsubscribes a device that works.
    const pruned: string[] = [];
    const out = await sendExpoPushes(
        msgs('ExponentPushToken[good]', 'ExponentPushToken[dead]', 'ExponentPushToken[alsogood]'),
        {
            fetchImpl: async () =>
                okResponse([
                    { status: 'ok', id: '1' },
                    { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
                    { status: 'ok', id: '3' },
                ]) as any,
            pruneImpl: async (t) => { pruned.push(t); },
        }
    );
    assert.deepEqual(pruned, ['ExponentPushToken[dead]']);
    assert.equal(out.sent, 2);
    assert.equal(out.failed, 1);
});

test('a non-DeviceNotRegistered ticket error prunes nothing', async () => {
    // MessageTooBig or MessageRateExceeded says nothing about the device.
    const pruned: string[] = [];
    const out = await sendExpoPushes(msgs('ExponentPushToken[a]'), {
        fetchImpl: async () =>
            okResponse([{ status: 'error', message: 'too big', details: { error: 'MessageTooBig' } }]) as any,
        pruneImpl: async (t) => { pruned.push(t); },
    });
    assert.deepEqual(pruned, []);
    assert.equal(out.failed, 1);
});

test('a ticket/message count mismatch prunes NOTHING rather than guessing', async () => {
    // If Expo returns fewer tickets than messages, the index no longer
    // identifies a token. Deleting on a guess would be worse than not pruning.
    const pruned: string[] = [];
    const out = await sendExpoPushes(msgs('ExponentPushToken[a]', 'ExponentPushToken[b]'), {
        fetchImpl: async () =>
            okResponse([{ status: 'error', details: { error: 'DeviceNotRegistered' } }]) as any,
        pruneImpl: async (t) => { pruned.push(t); },
    });
    assert.deepEqual(pruned, [], 'must not delete a token it cannot identify');
    assert.equal(out.failed, 1);
});

test('an HTTP failure counts the batch failed and never throws', async () => {
    const out = await sendExpoPushes(msgs('ExponentPushToken[a]'), {
        fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}), text: async () => 'bad gateway' }) as any,
    });
    assert.equal(out.sent, 0);
    assert.equal(out.failed, 1);
});

test('a thrown transport error never escapes', async () => {
    // The rule for this file: a push failing must never fail the caller.
    const out = await sendExpoPushes(msgs('ExponentPushToken[a]'), {
        fetchImpl: async () => { throw new Error('socket hang up'); },
    });
    assert.equal(out.failed, 1);
    assert.equal(out.sent, 0);
});

test('messages are chunked at 100 per request (Expo\'s documented send cap)', async () => {
    const batchSizes: number[] = [];
    const tokens = Array.from({ length: 250 }, (_, i) => `ExponentPushToken[${i}]`);
    const out = await sendExpoPushes(msgs(...tokens), {
        fetchImpl: async (_url, init: any) => {
            const body = JSON.parse(init.body as string);
            batchSizes.push(body.length);
            return okResponse(body.map(() => ({ status: 'ok', id: 'x' }))) as any;
        },
    });
    assert.deepEqual(batchSizes, [100, 100, 50]);
    assert.equal(out.sent, 250);
});

test('an empty message list does not call the transport at all', async () => {
    let called = false;
    const out = await sendExpoPushes([], { fetchImpl: async () => { called = true; return okResponse([]) as any; } });
    assert.equal(called, false);
    assert.equal(out.sent, 0);
});

// ---------------------------------------------------------------------------
// Grouping: one buzz per film per morning
// ---------------------------------------------------------------------------

test('the same film on three teams becomes ONE notification', () => {
    // The seed admin really does own one film across three leagues, and the
    // first version of this job sent three separate pushes for it.
    const groups = groupReminders([
        row({ TeamId: 4, LeagueId: 1, LeagueName: 'Summer Season' }),
        row({ TeamId: 9, LeagueId: 2, LeagueName: 'Crossover A' }),
        row({ TeamId: 11, LeagueId: 3, LeagueName: 'Crossover B' }),
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].entries.length, 3);
});

test('different films stay separate, and so do different users', () => {
    const groups = groupReminders([
        row({ MovieId: 1 }),
        row({ MovieId: 2 }),
        row({ MovieId: 1, OwnerUserId: 99 }),
    ]);
    assert.equal(groups.length, 3);
});

test('a film on the same team in two leagues on DIFFERENT dates stays separate', () => {
    // MB-022's rule means the same film can have two different release dates
    // for one user. Those are genuinely two reminders, on two mornings.
    const groups = groupReminders([
        row({ LeagueId: 1, ReleaseDate: '2026-12-18' }),
        row({ LeagueId: 2, ReleaseDate: '2026-12-25' }),
    ]);
    assert.equal(groups.length, 2);
});

test('the grouped key is per user and still carries the date', () => {
    const [g] = groupReminders([row({ TeamId: 4 }), row({ TeamId: 9, LeagueId: 2 })]);
    assert.equal(groupedDedupeKey(g), 'release:3:42:2026-12-18');
    // A moved date is still a new key - the whole premise, preserved by grouping.
    const [moved] = groupReminders([row({ ReleaseDate: '2026-12-25' })]);
    assert.notEqual(groupedDedupeKey(g), groupedDedupeKey(moved));
});

test('a single-league group keeps the EXACT wording the device used', () => {
    // Moving to the server must not silently reword the common case.
    const [g] = groupReminders([row({ IsStarting: true })]);
    const content = groupedContent(g);
    assert.equal(content.title, '🎬 Starter Releasing Tomorrow: Dune: Part Three');
    assert.match(content.body, /hits theaters tomorrow/);
});

test('a multi-league group names every league', () => {
    const [g] = groupReminders([
        row({ TeamId: 4, LeagueId: 1, LeagueName: 'Summer Season', IsStarting: true }),
        row({ TeamId: 9, LeagueId: 2, LeagueName: 'Crossover A', IsStarting: true }),
        row({ TeamId: 11, LeagueId: 3, LeagueName: 'Crossover B', IsStarting: true }),
    ]);
    const content = groupedContent(g);
    assert.equal(content.title, '🎬 Releasing Tomorrow: Dune: Part Three');
    assert.match(content.body, /Summer Season, Crossover A and Crossover B/);
});

test('a mixed starter/bench group says which is which', () => {
    const [g] = groupReminders([
        row({ TeamId: 4, LeagueId: 1, LeagueName: 'Alpha', IsStarting: true }),
        row({ TeamId: 9, LeagueId: 2, LeagueName: 'Beta', IsStarting: false }),
    ]);
    const body = groupedContent(g).body;
    assert.match(body, /Starting in Alpha/);
    assert.match(body, /bench in Beta/);
    assert.match(body, /swap it in/);
});

test('an all-bench group across leagues nudges a swap', () => {
    const [g] = groupReminders([
        row({ TeamId: 4, LeagueId: 1, LeagueName: 'Alpha', IsStarting: false }),
        row({ TeamId: 9, LeagueId: 2, LeagueName: 'Beta', IsStarting: false }),
    ]);
    const body = groupedContent(g).body;
    assert.match(body, /on your bench in Alpha and Beta/);
    assert.match(body, /swap it in/);
});

test('league order in the text is stable regardless of row order', () => {
    // Otherwise the message text changes between runs and cannot be asserted.
    const a = groupedContent(groupReminders([
        row({ TeamId: 9, LeagueId: 2, LeagueName: 'Beta', IsStarting: true }),
        row({ TeamId: 4, LeagueId: 1, LeagueName: 'Alpha', IsStarting: true }),
    ])[0]).body;
    const b = groupedContent(groupReminders([
        row({ TeamId: 4, LeagueId: 1, LeagueName: 'Alpha', IsStarting: true }),
        row({ TeamId: 9, LeagueId: 2, LeagueName: 'Beta', IsStarting: true }),
    ])[0]).body;
    assert.equal(a, b);
    assert.match(a, /Alpha and Beta/);
});

test('receipts are chunked at 1000, not at the send limit of 100', async () => {
    // Sends and receipts have different documented caps - 100 and 1000. Using
    // the send cap for both was valid but made ten times the requests needed.
    const batchSizes: number[] = [];
    const ids = Array.from({ length: 2500 }, (_, i) => `ticket-${i}`);
    await checkExpoReceipts(ids, {
        fetchImpl: async (_url, init: any) => {
            batchSizes.push(JSON.parse(init.body as string).ids.length);
            return { ok: true, status: 200, json: async () => ({ data: {} }), text: async () => '' } as any;
        },
    });
    assert.deepEqual(batchSizes, [1000, 1000, 500]);
});

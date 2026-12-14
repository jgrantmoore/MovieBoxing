/**
 * MB-050: sending push notifications.
 *
 * Talks to Expo's push API directly with global `fetch` rather than pulling in
 * `expo-server-sdk`. Two reasons: the API is two documented endpoints, and the
 * chunking plus error classification are the parts most likely to be subtly
 * wrong, so they are better written here where they can be unit-tested against
 * a fake transport than trusted inside a dependency that cannot be exercised
 * without real device tokens.
 *
 * THE RULE FOR EVERY CALLER: a push failing must never fail the thing that
 * caused it. Proposing a trade and making a draft pick are real writes the user
 * is waiting on; a dead Expo endpoint or an unreachable APNs must not turn a
 * successful pick into a 500. Everything exported here therefore swallows its
 * own errors and reports them in the return value instead of throwing.
 */
import { pool } from '../config/db.js';

const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';

/**
 * Expo's documented limits, checked against the push docs on 2026-12-11 rather
 * than set from memory:
 *
 *   - "You are trying to send more than 100 push notifications in one request."
 *   - "You are trying to get more than 1000 push receipts in one request."
 *   - "You are exceeding the request limit of 600 notifications per second per
 *     project."
 *
 * Sends and receipts have DIFFERENT caps, so they get different constants. The
 * first version chunked receipts at 100 too, which was valid but made ten times
 * the requests needed.
 *
 * The 600/second limit is not defended against here, deliberately. Sends go out
 * one group at a time, each awaiting its own round trip, so real throughput is
 * bounded by latency at well under a hundred a second - and a release morning
 * sends one notification per user per film, not per team, since they are
 * grouped. If this ever approaches 600/s the fix is a token-bucket in
 * sendExpoPushes, and MessageRateExceeded is already handled correctly in the
 * meantime: it is not DeviceNotRegistered, so no token is pruned, and
 * notifyUser releases the dedupe claim so the next tick retries.
 */
const SEND_CHUNK_SIZE = 100;
const RECEIPT_CHUNK_SIZE = 1000;

export type NotificationKind = 'release' | 'trade_offer' | 'draft_turn';

export interface PushMessage {
    to: string;
    title: string;
    body: string;
    data?: Record<string, unknown>;
}

export interface SendOutcome {
    sent: number;
    failed: number;
    /** Tokens Expo told us are dead. Already deleted by the time this returns. */
    pruned: string[];
    /** Ticket ids worth checking receipts for later, if anyone wants to. */
    ticketIds: string[];
}

type FetchLike = (url: string, init: Record<string, unknown>) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<any>;
    text: () => Promise<string>;
}>;

/**
 * PUSH_DRY_RUN=true logs what would be sent and sends nothing.
 *
 * This is not a nicety. Real sends need APNs and FCM credentials uploaded to
 * Expo, which cannot be done from a developer machine, so without a dry run
 * there is no way to exercise any of this end to end before release. The smoke
 * suite relies on it.
 */
const isDryRun = () => process.env.PUSH_DRY_RUN === 'true';

const chunk = <T>(items: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out;
};

/**
 * Deletes a push token. Called when Expo reports it is no longer registered -
 * the app was uninstalled, or the user turned notifications off.
 */
const pruneToken = async (token: string): Promise<void> => {
    try {
        await pool.query(`DELETE FROM "UserPushTokens" WHERE "Token" = $1`, [token]);
    } catch (err) {
        console.error('[push] failed to prune token:', err);
    }
};

/**
 * Sends a batch. Never throws.
 *
 * Expo returns one ticket per message IN ORDER, so the index is what maps a
 * ticket back to the token that earned it; that mapping is the only way to know
 * which token to delete on DeviceNotRegistered.
 */
export interface SendDeps {
    fetchImpl?: FetchLike;
    /**
     * Injectable so that tests can assert WHICH token would be deleted without
     * a database. Deciding that wrongly is the worst thing this file can do -
     * an off-by-one in the ticket mapping would silently unsubscribe a healthy
     * device - so it is the part that most needs to be testable.
     */
    pruneImpl?: (token: string) => Promise<void>;
}

export const sendExpoPushes = async (
    messages: PushMessage[],
    deps: SendDeps = {}
): Promise<SendOutcome> => {
    const fetchImpl = deps.fetchImpl ?? (fetch as unknown as FetchLike);
    const prune = deps.pruneImpl ?? pruneToken;
    const outcome: SendOutcome = { sent: 0, failed: 0, pruned: [], ticketIds: [] };
    if (messages.length === 0) return outcome;

    if (isDryRun()) {
        for (const m of messages) {
            console.log(`[push][dry-run] -> ${m.to.slice(0, 24)}… | ${m.title} | ${m.body}`);
        }
        outcome.sent = messages.length;
        return outcome;
    }

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    };
    // Optional. Expo lets you require an access token so a leaked project id
    // alone cannot be used to push to your users.
    if (process.env.EXPO_ACCESS_TOKEN) {
        headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }

    for (const batch of chunk(messages, SEND_CHUNK_SIZE)) {
        try {
            const res = await fetchImpl(EXPO_SEND_URL, {
                method: 'POST',
                headers,
                body: JSON.stringify(
                    batch.map((m) => ({
                        to: m.to,
                        title: m.title,
                        body: m.body,
                        data: m.data ?? {},
                        sound: 'default',
                    }))
                ),
            });

            if (!res.ok) {
                // A transport-level failure. Count the whole batch failed and
                // move on; the hourly job will try again on its next tick, and
                // the dedupe claim is released by the caller.
                console.error(`[push] send failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
                outcome.failed += batch.length;
                continue;
            }

            const body = await res.json();
            const tickets: any[] = Array.isArray(body?.data) ? body.data : [];

            if (tickets.length !== batch.length) {
                // Should not happen, but if it does, do NOT guess at the
                // mapping: a wrong index would delete a healthy token.
                console.error(
                    `[push] ticket count ${tickets.length} != message count ${batch.length}; skipping token pruning for this batch`
                );
            }

            for (let i = 0; i < tickets.length; i++) {
                const ticket = tickets[i];
                if (ticket?.status === 'ok') {
                    outcome.sent++;
                    if (ticket.id) outcome.ticketIds.push(ticket.id);
                    continue;
                }
                outcome.failed++;
                const reason = ticket?.details?.error;
                console.error(`[push] ticket error: ${reason ?? 'unknown'} - ${ticket?.message ?? ''}`);
                if (reason === 'DeviceNotRegistered' && tickets.length === batch.length) {
                    const dead = batch[i].to;
                    outcome.pruned.push(dead);
                    await prune(dead);
                }
            }
        } catch (err) {
            console.error('[push] send threw:', err);
            outcome.failed += batch.length;
        }
    }

    return outcome;
};

/**
 * Checks delivery receipts and prunes tokens Expo has since given up on.
 *
 * Separate from sending because receipts are not ready immediately. Nothing
 * calls this on a schedule yet; it exists so that the pruning path is written
 * once, correctly, for whoever wires it to a job. Never throws.
 */
export const checkExpoReceipts = async (
    ticketIds: string[],
    deps: SendDeps = {}
): Promise<{ pruned: string[] }> => {
    const fetchImpl = deps.fetchImpl ?? (fetch as unknown as FetchLike);
    const pruned: string[] = [];
    if (ticketIds.length === 0 || isDryRun()) return { pruned };

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
        headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }

    for (const batch of chunk(ticketIds, RECEIPT_CHUNK_SIZE)) {
        try {
            const res = await fetchImpl(EXPO_RECEIPTS_URL, {
                method: 'POST',
                headers,
                body: JSON.stringify({ ids: batch }),
            });
            if (!res.ok) {
                console.error(`[push] receipts failed: HTTP ${res.status}`);
                continue;
            }
            const body = await res.json();
            const receipts = body?.data ?? {};
            for (const id of Object.keys(receipts)) {
                const r = receipts[id];
                if (r?.status === 'error' && r?.details?.error === 'DeviceNotRegistered') {
                    // A receipt identifies a ticket, not a token, so there is
                    // nothing to delete by id here. Log it loudly; the next
                    // send to that token gets DeviceNotRegistered on the
                    // ticket itself and prunes it there.
                    console.warn(`[push] receipt ${id}: DeviceNotRegistered`);
                }
            }
        } catch (err) {
            console.error('[push] receipts threw:', err);
        }
    }
    return { pruned };
};

/**
 * Claims the right to send one notification, exactly once.
 *
 * Returns true if the caller may send, false if it has already been sent. The
 * UNIQUE constraint on "DedupeKey" does the work, so two processes racing on
 * the same key cannot both win.
 *
 * On a database error this returns FALSE - refusing to send. A duplicate
 * notification is worse than a missing one here, and the hourly job gets
 * another go either way.
 */
export const claimNotification = async (
    userId: number,
    kind: NotificationKind,
    dedupeKey: string
): Promise<boolean> => {
    try {
        const { rows } = await pool.query(
            `INSERT INTO "NotificationLog" ("UserId", "Kind", "DedupeKey")
             VALUES ($1, $2, $3)
             ON CONFLICT ("DedupeKey") DO NOTHING
             RETURNING "NotificationLogId"`,
            [userId, kind, dedupeKey]
        );
        return rows.length > 0;
    } catch (err) {
        console.error('[push] claim failed:', err);
        return false;
    }
};

/** Gives a claim back, so a later run can retry after a failed send. */
export const releaseNotification = async (dedupeKey: string): Promise<void> => {
    try {
        await pool.query(`DELETE FROM "NotificationLog" WHERE "DedupeKey" = $1`, [dedupeKey]);
    } catch (err) {
        console.error('[push] release failed:', err);
    }
};

export const tokensForUser = async (userId: number): Promise<string[]> => {
    const { rows } = await pool.query(
        `SELECT "Token" FROM "UserPushTokens" WHERE "UserId" = $1`,
        [userId]
    );
    return rows.map((r) => r.Token || r.token);
};

export type NotifyResult = 'sent' | 'duplicate' | 'no-tokens' | 'failed';

/**
 * The one call the social hooks use: claim, look up the user's devices, send.
 *
 * Never throws - see the file header. A caller that cares can read the result,
 * but a trade controller should simply ignore it.
 */
export const notifyUser = async (
    userId: number,
    kind: NotificationKind,
    dedupeKey: string,
    content: { title: string; body: string; data?: Record<string, unknown> }
): Promise<NotifyResult> => {
    try {
        if (!(await claimNotification(userId, kind, dedupeKey))) return 'duplicate';

        const tokens = await tokensForUser(userId);
        if (tokens.length === 0) {
            // No device registered. Keep the claim: if they register later we
            // do not want a backlog of stale notifications arriving at once.
            return 'no-tokens';
        }

        const outcome = await sendExpoPushes(
            tokens.map((to) => ({ to, title: content.title, body: content.body, data: { kind, ...content.data } }))
        );

        if (outcome.sent === 0 && outcome.failed > 0) {
            await releaseNotification(dedupeKey);
            return 'failed';
        }
        return 'sent';
    } catch (err) {
        console.error('[push] notifyUser threw:', err);
        return 'failed';
    }
};

/**
 * NOTE for later: "NotificationLog" grows without bound. Nothing prunes it.
 * At this scale that is years away, but when it matters, delete rows older
 * than a season - the release keys embed a date, so an old row can never
 * suppress a current notification.
 */

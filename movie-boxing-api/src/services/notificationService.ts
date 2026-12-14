/**
 * MB-050: server-side release reminders.
 *
 * WHY THIS MOVED OFF THE DEVICE
 * The on-device scheduler (MovieBoxingApp/src/utils/teamNotificationScheduler.ts)
 * schedules an OS notification using the release date it knew at the moment the
 * app was last opened. Release dates move constantly, and the nightly TMDB sync
 * in movieService.ts already detects exactly that - `hasUSReleaseDateChanged`.
 * So the server learns on the night it happens, while a device that is not
 * opened again keeps its stale reminder and fires on the wrong day. Computing
 * the reminder server-side from current data is the only way a moved date is
 * honoured without the user doing anything.
 *
 * WHAT IT COST
 * The device scheduler got one thing right for free: it fired at 9 AM in the
 * user's own morning, because it ran on their clock. A cron tick happens at one
 * instant everywhere, so to keep that this job runs HOURLY and uses the
 * timezone stored with each push token to work out whose morning it currently
 * is. That is the whole reason "UserPushTokens"."TimeZone" exists.
 */
import { pool } from '../config/db.js';
import { claimNotification, notifyUser, releaseNotification, sendExpoPushes } from './pushService.js';
import { draftOrderForPickPosition } from '../utils/helpers.js';

/**
 * The hour, in the user's own timezone, at which reminders go out. Matches the
 * 9 AM the on-device scheduler used, so moving to the server is not also a
 * change in when people are interrupted.
 */
const targetHour = (): number => {
    const raw = parseInt(process.env.PUSH_REMINDER_HOUR ?? '9', 10);
    return Number.isFinite(raw) && raw >= 0 && raw <= 23 ? raw : 9;
};

/**
 * How many hours past the target a late run may still send. The job is meant to
 * fire at 9; if a deploy or an outage means it misses that tick, sending at 10
 * or 11 is better than skipping the day, and the dedupe key makes a catch-up
 * safe. Beyond mid-afternoon it stops, because "releases tomorrow" arriving at
 * 11 PM is noise rather than a reminder.
 */
const CATCH_UP_HOURS = 6;

/** A device that reported no usable timezone is treated as Eastern. */
const FALLBACK_TIMEZONE = 'America/New_York';

/**
 * The calendar date in a given timezone, as YYYY-MM-DD.
 *
 * en-CA is used because its short date format IS YYYY-MM-DD, which avoids
 * reassembling parts by hand.
 */
export const localCalendarDate = (now: Date, timeZone: string): string =>
    new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);

/**
 * The hour 0-23 in a given timezone.
 *
 * hourCycle 'h23' is deliberate: with hour12:false some ICU builds render
 * midnight as "24", which would never equal a target hour of 9 but would break
 * any comparison that assumed 0-23.
 */
export const localHour = (now: Date, timeZone: string): number =>
    parseInt(
        new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now),
        10
    );

/**
 * Adds days to a YYYY-MM-DD calendar date, returning YYYY-MM-DD.
 *
 * Done in UTC on purpose. This is calendar arithmetic, not clock arithmetic -
 * "the day after the 10th" is the 11th regardless of what the clock did in
 * between, so going through UTC sidesteps DST entirely. Doing it with a local
 * Date would land on the same day twice across a spring-forward boundary.
 */
export const addDaysToCalendarDate = (date: string, days: number): string => {
    const [y, m, d] = date.split('-').map(Number);
    const t = Date.UTC(y, m - 1, d) + days * 86_400_000;
    const next = new Date(t);
    const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(next.getUTCDate()).padStart(2, '0');
    return `${next.getUTCFullYear()}-${mm}-${dd}`;
};

/** True when it is currently within the send window in this timezone. */
export const isWithinSendWindow = (now: Date, timeZone: string): boolean => {
    const hour = localHour(now, timeZone);
    const target = targetHour();
    return hour >= target && hour <= target + CATCH_UP_HOURS;
};

export interface ReleaseReminderRow {
    TeamId: number;
    OwnerUserId: number;
    MovieId: number;
    Title: string;
    IsStarting: boolean;
    LeagueId: number;
    LeagueName: string;
    ReleaseDate: string;
}

/**
 * Finds every pick that releases on `releaseDate` for users whose push tokens
 * carry `timeZone`.
 *
 * The CASE on "PreferredReleaseDate" is MB-022's rule, and it is why this
 * cannot be a simple "movies releasing tomorrow" query: the SAME film has
 * different release dates in two leagues, so a reminder is a property of
 * (team, movie, league), never of the movie alone. A US-preference league sees
 * Mission: Impossible on 05-23 while an international one sees it on 05-17.
 *
 * Only leagues that have not finished are considered - a reminder about a film
 * in a league that ended last month is noise.
 */
export const findReleaseReminders = async (
    timeZone: string,
    releaseDate: string,
    today: string
): Promise<ReleaseReminderRow[]> => {
    const { rows } = await pool.query(
        `SELECT DISTINCT
                t."TeamId",
                t."OwnerUserId",
                m."MovieId",
                m."Title",
                tm."IsStarting",
                l."LeagueId",
                l."LeagueName",
                (CASE WHEN l."PreferredReleaseDate" = 'in'
                      THEN m."InternationalReleaseDate"
                      ELSE m."USReleaseDate" END)::text AS "ReleaseDate"
           FROM "UserPushTokens" upt
           JOIN "Teams"      t  ON t."OwnerUserId" = upt."UserId"
           JOIN "Leagues"    l  ON l."LeagueId"    = t."LeagueId"
           JOIN "TeamMovies" tm ON tm."TeamId"     = t."TeamId"
           JOIN "Movies"     m  ON m."MovieId"     = tm."MovieId"
          WHERE COALESCE(upt."TimeZone", $1) = $2
            AND l."EndDate" >= $3::date
            AND (CASE WHEN l."PreferredReleaseDate" = 'in'
                      THEN m."InternationalReleaseDate"
                      ELSE m."USReleaseDate" END) = $4::date`,
        [FALLBACK_TIMEZONE, timeZone, today, releaseDate]
    );
    return rows.map((r) => ({
        TeamId: r.TeamId ?? r.teamid,
        OwnerUserId: r.OwnerUserId ?? r.owneruserid,
        MovieId: r.MovieId ?? r.movieid,
        Title: r.Title ?? r.title,
        IsStarting: r.IsStarting ?? r.isstarting,
        LeagueId: r.LeagueId ?? r.leagueid,
        LeagueName: r.LeagueName ?? r.leaguename,
        ReleaseDate: r.ReleaseDate ?? r.releasedate,
    }));
};

/**
 * The notification text. Kept deliberately close to the wording the on-device
 * scheduler used, so moving to the server is not also a copy change - with one
 * addition: the league name. The device version could assume context because
 * the user had just been looking at a league; a server push arriving cold to
 * someone in four leagues needs to say which one.
 */
export const reminderContent = (row: ReleaseReminderRow) =>
    row.IsStarting
        ? {
              title: `🎬 Starter Releasing Tomorrow: ${row.Title}`,
              body: `"${row.Title}" hits theaters tomorrow! It's in your starting lineup in ${row.LeagueName} and will count toward your box office gross.`,
          }
        : {
              title: `🎬 Bench Pick Releasing Tomorrow: ${row.Title}`,
              body: `"${row.Title}" releases tomorrow. It's on your bench in ${row.LeagueName} — swap it into your starting lineup if you want its gross!`,
          };

/**
 * The dedupe key. THE RELEASE DATE IS PART OF IT, and that is the feature
 * rather than an implementation detail: when TMDB moves a film, the key changes
 * and the user is told about the new date. A key of just team+movie would
 * silently swallow exactly the case this whole service exists to handle.
 */
export const releaseDedupeKey = (row: ReleaseReminderRow): string =>
    `release:${row.TeamId}:${row.MovieId}:${row.ReleaseDate}`;

// ---------------------------------------------------------------------------
// Grouping: one notification per film per morning, not one per team
// ---------------------------------------------------------------------------
//
// Found by running this against the seed database: the admin owns Avengers:
// Doomsday on three teams in three leagues, so the first version sent THREE
// push notifications for one film on one morning. Each was individually
// correct - the lineup decision really is per league - but three buzzes for
// one release is what makes people turn notifications off.
//
// So candidates are grouped by (user, film, release date) and sent as one
// notification that names the leagues. The dedupe key moves with it, from
// per-team to per-user, and still carries the date so a moved release is
// still announced again.

export interface GroupedReminder {
    userId: number;
    movieId: number;
    title: string;
    releaseDate: string;
    entries: { leagueId: number; leagueName: string; teamId: number; isStarting: boolean }[];
}

export const groupReminders = (rows: ReleaseReminderRow[]): GroupedReminder[] => {
    const byKey = new Map<string, GroupedReminder>();
    for (const r of rows) {
        const key = `${r.OwnerUserId}:${r.MovieId}:${r.ReleaseDate}`;
        let g = byKey.get(key);
        if (!g) {
            g = {
                userId: r.OwnerUserId,
                movieId: r.MovieId,
                title: r.Title,
                releaseDate: r.ReleaseDate,
                entries: [],
            };
            byKey.set(key, g);
        }
        g.entries.push({
            leagueId: r.LeagueId,
            leagueName: r.LeagueName,
            teamId: r.TeamId,
            isStarting: r.IsStarting,
        });
    }
    // Stable ordering so the message text is deterministic - otherwise the
    // league list would reorder between runs and the text would be untestable.
    for (const g of byKey.values()) {
        g.entries.sort((a, b) => a.leagueId - b.leagueId);
    }
    return [...byKey.values()];
};

/** "A", "A and B", "A, B and C" */
const joinNames = (names: string[]): string =>
    names.length <= 1
        ? (names[0] ?? '')
        : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * The grouped notification text.
 *
 * The single-league wording is left EXACTLY as the on-device scheduler had it,
 * so that moving this to the server is not also a silent copy change for the
 * common case. Only the multi-league case is new, because the device version
 * could not produce it.
 */
export const groupedContent = (g: GroupedReminder): { title: string; body: string } => {
    if (g.entries.length === 1) {
        return reminderContent({
            TeamId: g.entries[0].teamId,
            OwnerUserId: g.userId,
            MovieId: g.movieId,
            Title: g.title,
            IsStarting: g.entries[0].isStarting,
            LeagueId: g.entries[0].leagueId,
            LeagueName: g.entries[0].leagueName,
            ReleaseDate: g.releaseDate,
        });
    }

    const starters = g.entries.filter((e) => e.isStarting).map((e) => e.leagueName);
    const bench = g.entries.filter((e) => !e.isStarting).map((e) => e.leagueName);

    let body: string;
    if (bench.length === 0) {
        body = `"${g.title}" hits theaters tomorrow! It's in your starting lineup in ${joinNames(starters)}.`;
    } else if (starters.length === 0) {
        body = `"${g.title}" releases tomorrow. It's on your bench in ${joinNames(bench)} — swap it in if you want its gross!`;
    } else {
        body =
            `"${g.title}" releases tomorrow. Starting in ${joinNames(starters)}; ` +
            `on your bench in ${joinNames(bench)} — swap it in if you want its gross.`;
    }

    return { title: `🎬 Releasing Tomorrow: ${g.title}`, body };
};

/**
 * The dedupe key for a grouped reminder: per USER, per film, per release date.
 * The date is still in it, for the same reason as before - a film that moves
 * earns a new key and a fresh reminder.
 */
export const groupedDedupeKey = (g: GroupedReminder): string =>
    `release:${g.userId}:${g.movieId}:${g.releaseDate}`;

export interface ReminderRunSummary {
    timezonesConsidered: number;
    timezonesInWindow: number;
    candidates: number;
    sent: number;
    duplicates: number;
    noTokens: number;
    failed: number;
}

/**
 * The hourly job. Never throws - a cron callback that throws takes the process
 * with it on some runtimes, and a missed reminder must not cost an API.
 */
export const sendReleaseReminders = async (now: Date = new Date()): Promise<ReminderRunSummary> => {
    const summary: ReminderRunSummary = {
        timezonesConsidered: 0,
        timezonesInWindow: 0,
        candidates: 0,
        sent: 0,
        duplicates: 0,
        noTokens: 0,
        failed: 0,
    };

    try {
        const { rows: tzRows } = await pool.query(
            `SELECT DISTINCT COALESCE("TimeZone", $1) AS tz FROM "UserPushTokens"`,
            [FALLBACK_TIMEZONE]
        );
        summary.timezonesConsidered = tzRows.length;

        for (const tzRow of tzRows) {
            const tz: string = tzRow.tz;

            // A timezone that Postgres hands back but Intl cannot parse would
            // throw inside the date helpers; skip it rather than lose the run.
            let today: string;
            try {
                if (!isWithinSendWindow(now, tz)) continue;
                today = localCalendarDate(now, tz);
            } catch (err) {
                console.error(`[push] unusable timezone ${tz}:`, err);
                continue;
            }
            summary.timezonesInWindow++;

            const tomorrow = addDaysToCalendarDate(today, 1);
            const rows = await findReleaseReminders(tz, tomorrow, today);
            const groups = groupReminders(rows);
            summary.candidates += groups.length;

            for (const group of groups) {
                const key = groupedDedupeKey(group);
                if (!(await claimNotification(group.userId, 'release', key))) {
                    summary.duplicates++;
                    continue;
                }

                const { rows: tokenRows } = await pool.query(
                    `SELECT "Token" FROM "UserPushTokens"
                      WHERE "UserId" = $1 AND COALESCE("TimeZone", $2) = $3`,
                    [group.userId, FALLBACK_TIMEZONE, tz]
                );
                const tokens: string[] = tokenRows.map((t) => t.Token ?? t.token);
                if (tokens.length === 0) {
                    summary.noTokens++;
                    continue;
                }

                const content = groupedContent(group);
                const outcome = await sendExpoPushes(
                    tokens.map((to) => ({
                        to,
                        ...content,
                        data: {
                            kind: 'release',
                            movieId: group.movieId,
                            releaseDate: group.releaseDate,
                            // Every league this film is in for this user, so a
                            // tap can go somewhere sensible even when it spans
                            // several.
                            leagues: group.entries.map((e) => ({
                                leagueId: e.leagueId,
                                teamId: e.teamId,
                                isStarting: e.isStarting,
                            })),
                        },
                    }))
                );

                if (outcome.sent > 0) {
                    summary.sent++;
                } else {
                    // Give the claim back so the next hourly tick retries.
                    await releaseNotification(key);
                    summary.failed++;
                }
            }
        }

        console.log(
            `[push] release reminders: ${summary.sent} sent, ${summary.duplicates} already sent, ` +
            `${summary.failed} failed, ${summary.noTokens} without a device ` +
            `(${summary.timezonesInWindow}/${summary.timezonesConsidered} timezones in window)`
        );
    } catch (err) {
        console.error('[push] release reminder run failed:', err);
    }

    return summary;
};

// ---------------------------------------------------------------------------
// Social notifications (MB-050)
// ---------------------------------------------------------------------------
//
// Both of these are called with `void` from their controllers, deliberately.
// A draft pick is something the user is watching happen, and a trade proposal
// is a form submit; neither should wait on a round trip to Expo's servers
// before returning. Nothing here throws, so a floating promise cannot produce
// an unhandled rejection.

/**
 * "Someone offered you a trade."
 *
 * Goes to the owner of the TARGET team - the person who has a decision to
 * make. The proposer already knows.
 *
 * Dedupe key is the trade id, so a retried request or a double-tapped button
 * cannot notify twice for the same proposal.
 */
export const notifyTradeOffered = async (tradeId: number): Promise<void> => {
    try {
        const { rows } = await pool.query(
            `SELECT tt."OwnerUserId"   AS "TargetUserId",
                    pu."DisplayName"   AS "ProposerName",
                    om."Title"         AS "OfferedTitle",
                    rm."Title"         AS "RequestedTitle",
                    l."LeagueName",
                    l."LeagueId"
               FROM "TradeProposals" tp
               JOIN "Teams"  tt ON tt."TeamId"  = tp."TargetTeamId"
               JOIN "Teams"  pt ON pt."TeamId"  = tp."ProposingTeamId"
               JOIN "Users"  pu ON pu."UserId"  = pt."OwnerUserId"
               JOIN "Movies" om ON om."MovieId" = tp."OfferedMovieId"
               JOIN "Movies" rm ON rm."MovieId" = tp."RequestedMovieId"
               JOIN "Leagues" l ON l."LeagueId" = tt."LeagueId"
              WHERE tp."TradeId" = $1`,
            [tradeId]
        );
        if (rows.length === 0) return;

        const r = rows[0];
        const targetUserId = Number(r.TargetUserId ?? r.targetuserid);
        const proposer = r.ProposerName ?? r.proposername;
        const offered = r.OfferedTitle ?? r.offeredtitle;
        const requested = r.RequestedTitle ?? r.requestedtitle;
        const leagueName = r.LeagueName ?? r.leaguename;

        await notifyUser(targetUserId, 'trade_offer', `trade_offer:${tradeId}`, {
            title: `🔄 ${proposer} wants to trade`,
            body: `They're offering "${offered}" for your "${requested}" in ${leagueName}.`,
            data: { tradeId, leagueId: Number(r.LeagueId ?? r.leagueid) },
        });
    } catch (err) {
        console.error('[push] notifyTradeOffered failed:', err);
    }
};

/**
 * "It's your turn to draft."
 *
 * This is the notification with real urgency - a draft is live and everyone
 * else is waiting - and the one a socket broadcast cannot cover, because the
 * point is to reach someone whose app is CLOSED. The socket room already tells
 * everyone watching.
 *
 * `pickPosition` is the global pick number the draft has advanced TO. The team
 * is resolved through the shared snake-draft helper, so this can never disagree
 * with the turn check in pickMovie about whose turn it is.
 */
export const notifyDraftTurn = async (leagueId: number, pickPosition: number): Promise<void> => {
    try {
        const { rows: countRows } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM "Teams" WHERE "LeagueId" = $1`,
            [leagueId]
        );
        const totalTeams = countRows[0]?.n ?? 0;
        if (totalTeams <= 0) return;

        const order = draftOrderForPickPosition(pickPosition, totalTeams);

        const { rows } = await pool.query(
            `SELECT t."OwnerUserId", l."LeagueName"
               FROM "Teams" t
               JOIN "Leagues" l ON l."LeagueId" = t."LeagueId"
              WHERE t."LeagueId" = $1 AND t."DraftOrder" = $2`,
            [leagueId, order]
        );
        if (rows.length === 0) return;

        const userId = Number(rows[0].OwnerUserId ?? rows[0].owneruserid);
        const leagueName = rows[0].LeagueName ?? rows[0].leaguename;

        await notifyUser(userId, 'draft_turn', `draft_turn:${leagueId}:${pickPosition}`, {
            title: "🎯 You're on the clock",
            body: `It's your pick in ${leagueName}.`,
            data: { leagueId, pickPosition },
        });
    } catch (err) {
        console.error('[push] notifyDraftTurn failed:', err);
    }
};

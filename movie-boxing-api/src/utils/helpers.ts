import { pool } from '../config/db.js';
import { checkProfanity } from 'glin-profanity';



/**
 * Verifies team ownership and returns league details.
 */
export async function verifyTeamOwnership(teamId: number, ownerUserId: number) {
    // In Postgres, use double quotes for MixedCase column/table names
    const query = `
        SELECT t."OwnerUserId", t."LeagueId", l."StartingNumber", l."BenchNumber"
        FROM "Teams" t
        JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
        WHERE t."TeamId" = $1
    `;

    const { rows } = await pool.query(query, [teamId]);

    if (rows.length === 0) {
        throw new Error("Team not found");
    }

    const record = rows[0];
    // Check both potential casings from the DB
    const recordOwnerId = record.OwnerUserId || record.owneruserid;

    if (recordOwnerId !== ownerUserId) {
        throw new Error("Forbidden: You do not own this team");
    }

    return {
        leagueId: record.LeagueId || record.leagueid,
        startingNumber: record.StartingNumber || record.startingnumber,
        benchNumber: record.BenchNumber || record.benchnumber
    };
}

/**
 * Checks if a movie is already picked in the league.
 */
export async function checkMoviePickedInLeague(leagueId: number, movieId: number): Promise<void> {
    const query = `
        SELECT "MovieId" FROM "TeamMovies" 
        WHERE "LeagueId" = $1 AND "MovieId" = $2
    `;
    const { rows } = await pool.query(query, [leagueId, movieId]);

    if (rows.length > 0) {
        throw new Error("Movie is already picked in this league");
    }
}

/**
 * Gets the pick count for a team.
 */
export async function getTeamPickCount(teamId: number): Promise<number> {
    const query = 'SELECT COUNT(*) AS "PickCount" FROM "TeamMovies" WHERE "TeamId" = $1';
    const { rows } = await pool.query(query, [teamId]);

    // Postgres returns COUNT as a string
    return parseInt(rows[0].PickCount || rows[0].pickcount);
}

/**
 * Get Movie info using TMDB id.
 */
export async function getMovieData(tmdbId: number) {
    const query = 'SELECT * FROM "Movies" WHERE "TMDBId" = $1';
    const { rows } = await pool.query(query, [tmdbId]);

    if (rows.length > 0) {
        return rows[0];
    }

    return await createMovieFromTMDBId(tmdbId);
}

export async function getMovieIdByTMDBId(tmdbId: number): Promise<number> {
    const query = 'SELECT "MovieId" FROM "Movies" WHERE "TMDBId" = $1';
    const { rows } = await pool.query(query, [tmdbId]);

    if (rows.length === 0) {
        throw new Error("Movie not found");
    }
    return rows[0].MovieId || rows[0].movieid;
}

/**
 * TMDB Integration: Fetch and Save to Postgres
 */
export async function createMovieFromTMDBId(tmdbId: number) {
    try {
        const options = {
            method: 'GET',
            headers: {
                accept: 'application/json',
                Authorization: `Bearer ${process.env.TMDB_API_KEY}`
            }
        };

        const [movieRes, releaseRes] = await Promise.all([
            fetch(`https://api.themoviedb.org/3/movie/${tmdbId}`, options),
            fetch(`https://api.themoviedb.org/3/movie/${tmdbId}/release_dates`, options)
        ]);

        const movieData: any = await movieRes.json();
        const releaseData: any = await releaseRes.json();

        // MB-022: one shared selector, so this agrees with search and with the
        // nightly sync. Both columns are NOT NULL, hence the today fallback -
        // see selectReleaseDates and MB-053.
        const picked = selectReleaseDates(releaseData.results, movieData.release_date);
        const usReleaseDate = picked.usReleaseDate || new Date().toISOString();
        const internationalReleaseDate = picked.internationalReleaseDate || new Date().toISOString();

        // --- Postgres Insert ---
        const insertQuery = `
            INSERT INTO "Movies" (
                "TMDBId", "Title", "Description", "USReleaseDate", 
                "InternationalReleaseDate", "PosterUrl", "Budget", 
                "BoxOffice", "Status", "DataRecent"
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            RETURNING *;
        `;

        const values = [
            tmdbId,
            movieData.title,
            movieData.overview || "",
            // MB-022: a calendar-date STRING, not a Date - see
            // toCalendarDateString for the day that went missing.
            toCalendarDateString(usReleaseDate),
            toCalendarDateString(internationalReleaseDate),
            movieData.poster_path,
            movieData.budget || 0,
            movieData.revenue || 0,
            movieData.status,
            1 // DataRecent
        ];

        const { rows } = await pool.query(insertQuery, values);
        return rows[0];

    } catch (err) {
        throw new Error("Error fetching/saving movie: " + err);
    }
}

/**
 * *NICOLAS* Helper
 * Node 
 * Identifying 
 * Crude/
 * Obscene 
 * Language 
 * And 
 * Slurs
 */
export function isProfane(text: string): boolean {
    const lowerText = text.toLowerCase()
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .replace(/[ğġ]/g, "g");
    const noSpaceText = lowerText.replaceAll(" ", "");

    console.log(noSpaceText);

    // 1. Standalone check
    const basicRegex = /\bn+[\W_]*[gq]+[\W_]*[a4*]/i;
    if (basicRegex.test(lowerText) || basicRegex.test(noSpaceText)) {
        return true;
    }

    // 2. Primary Zero-Tolerance Regex (Runs on compressed text for heavy obfuscation)
    const zeroToleranceRegex = /(?:^|[^a-z])(?:n|\\\/\\|\/\\\/)+[\W_]*[i1l!|*a]*[\W_]*[gqğġ9]+[\W_]*[gqğġ9]*[\W_]*[aer3@*4]+[r]*(?:[^a-z]|$)/i;
    const compressedText = lowerText.replace(/\s+/g, '');

    if (zeroToleranceRegex.test(compressedText) || zeroToleranceRegex.test(lowerText) || zeroToleranceRegex.test(noSpaceText)) {
        return true; 
    }

    // 3. Normalization (For the standard glin-profanity scanner)
    const sanitizedText = text.replace(/[*_~.$#@!\-]/g, '');

    // 4. Evaluation
    const result = checkProfanity(sanitizedText, {
        severityLevels: true, 
        allowObfuscatedMatch: true,    
        fuzzyToleranceLevel: 0.6, 
        wordBoundaries: false,
        enableContextAware: false,
    });

    if (!result.containsProfanity) return false;

    // Look through the matches for severity thresholds
    const hasSevereWords = result.profaneWords.some((match: any) => match.severity >= 2);

    return hasSevereWords;
}
/* ------------------------------------------------------------------------- *
 * User identity: one place for the username/email rules (MB-014, MB-048)
 *
 * register() used to own these rules and updateUser() had none, which is how
 * the squatting attack in MB-048 worked. Both call in here now.
 *
 * Note what the database does NOT do for us. UQ_Users_Username and
 * UQ_Users_Email are two separate single-column constraints, so nothing stops
 * one row's "Username" from equalling another row's "Email" — the constraints
 * never compare the two columns. The charset rule below is what blocks that,
 * because a valid username cannot contain "@"; findIdentityConflict checks it
 * again as a backstop in case the charset rule is ever loosened.
 * ------------------------------------------------------------------------- */

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 50;

export type IdentityCheck =
    | { ok: true; value: string }
    | { ok: false; message: string };

export function normalizeUsername(raw: unknown): string {
    return String(raw ?? '').trim().toLowerCase();
}

export function normalizeEmail(raw: unknown): string {
    return String(raw ?? '').trim().toLowerCase();
}

/**
 * The single source of truth for what a username may be.
 * Returns the normalized (trimmed, lowercased) value on success.
 */
export function validateUsername(raw: unknown): IdentityCheck {
    const value = normalizeUsername(raw);

    if (!value) {
        return { ok: false, message: "Username is required." };
    }
    if (value.length < USERNAME_MIN_LENGTH || value.length > USERNAME_MAX_LENGTH) {
        return {
            ok: false,
            message: `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters.`,
        };
    }
    // Letters, numbers and underscores only. This is also what stops a username
    // from being an email address (no "@", no "."), which is the MB-048 attack.
    if (!/^[a-z0-9_]+$/.test(value)) {
        return { ok: false, message: "Username can only contain letters, numbers, and underscores." };
    }
    if (isProfane(value)) {
        return { ok: false, message: "Username contains inappropriate language." };
    }

    return { ok: true, value };
}

export function validateEmail(raw: unknown): IdentityCheck {
    const value = normalizeEmail(raw);

    if (!value) {
        return { ok: false, message: "Email is required." };
    }
    if (value.length > 254 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value)) {
        return { ok: false, message: "Enter a valid email address." };
    }

    return { ok: true, value };
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

/**
 * MB-059. What a password may be.
 *
 * Note what this does NOT yet apply to. `register` and `updateUser` have never
 * enforced any password rule at all - register checks only that the field is
 * non-empty, and updateUser only that it has length - so every existing
 * account was allowed to choose anything, and some may have. Adding a rule
 * there is a change to two endpoints the mobile app already talks to, which is
 * its own piece of work; this validator is used by the reset endpoint only,
 * where there is no existing client behaviour to break.
 *
 * That asymmetry is deliberate but temporary: an account can currently be
 * registered with a password it could not reset to. Worth closing, and filed
 * with MB-059 rather than fixed here.
 *
 * The maximum is not cosmetic. bcrypt truncates at 72 BYTES, so anything past
 * that is silently ignored rather than making the password stronger, and a
 * megabyte-long one is free CPU for an attacker to spend. 200 is well clear of
 * any real passphrase while keeping the hash call bounded.
 *
 * No character-class rule on purpose: it pushes people toward `Password1!` and
 * away from length, which is the thing that actually helps.
 */
export function validatePassword(raw: unknown): IdentityCheck {
    const value = typeof raw === 'string' ? raw : '';

    if (!value) {
        return { ok: false, message: "Password is required." };
    }
    if (value.length < PASSWORD_MIN_LENGTH) {
        return {
            ok: false,
            message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
        };
    }
    if (value.length > PASSWORD_MAX_LENGTH) {
        return {
            ok: false,
            message: `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.`,
        };
    }

    return { ok: true, value };
}

export type IdentityConflict = 'username' | 'email' | null;

/**
 * Is this username or email already in use by a *different* account?
 *
 * Pass `excludeUserId` when updating an existing user so that re-submitting
 * your own username is not reported as a collision.
 */
export async function findIdentityConflict(opts: {
    username?: string;
    email?: string;
    excludeUserId?: number;
}): Promise<IdentityConflict> {
    const { username, email, excludeUserId } = opts;

    if (!username && !email) {
        return null;
    }

    // $1 username, $2 email, $3 user to exclude (0 excludes nobody).
    const query = `
        SELECT "Username", "Email"
        FROM "Users"
        WHERE "UserId" <> $3
          AND (
                ($1::text IS NOT NULL AND ("Username" = $1 OR "Email" = $1))
             OR ($2::text IS NOT NULL AND ("Email" = $2 OR "Username" = $2))
          )
    `;

    const { rows } = await pool.query(query, [
        username ?? null,
        email ?? null,
        excludeUserId ?? 0,
    ]);

    if (rows.length === 0) {
        return null;
    }

    // Report the field the caller can actually act on.
    if (username) {
        const taken = rows.some(r => {
            const u = r.Username ?? r.username;
            const e = r.Email ?? r.email;
            return u === username || e === username;
        });
        if (taken) return 'username';
    }

    return email ? 'email' : 'username';
}

/* ------------------------------------------------------------------------- *
 * Trade invalidation (MB-009)
 * ------------------------------------------------------------------------- */

/**
 * Decline every pending trade in ONE league that involves any of these movies.
 *
 * Call this whenever a movie leaves a roster — accepted trade, free-agent
 * replacement, a slot cleared by the admin — because a pending proposal for a
 * movie its team no longer owns can never be honoured.
 *
 * `TradeProposals` has no "LeagueId" column, so the league is reached through
 * the proposing team. Scoping to it matters: the original query matched
 * "MovieId" alone and declined unrelated trades in other leagues.
 *
 * Takes a client rather than the pool so it joins the caller's transaction.
 */
export async function declinePendingTradesForMovies(
    client: { query: (q: string, v?: any[]) => Promise<any> },
    leagueId: number,
    movieIds: number[],
    exceptTradeId?: number
): Promise<number> {
    const ids = movieIds.filter(id => Number.isInteger(id));
    if (ids.length === 0) return 0;

    const result = await client.query(
        `
        UPDATE "TradeProposals" tp
        SET "Status" = 'Declined', "ProcessedAt" = NOW()
        WHERE tp."Status" = 'Pending'
          AND ($3::int IS NULL OR tp."TradeId" <> $3)
          AND (tp."OfferedMovieId" = ANY($2::int[]) OR tp."RequestedMovieId" = ANY($2::int[]))
          AND EXISTS (
              SELECT 1 FROM "Teams" t
              WHERE t."TeamId" = tp."ProposingTeamId" AND t."LeagueId" = $1
          )
        `,
        [leagueId, ids, exceptTradeId ?? null]
    );

    return result.rowCount ?? 0;
}

/* ------------------------------------------------------------------------- *
 * League lifecycle (MB-010)
 *
 * open → drafting → active → finished, and nothing goes backwards. Every
 * endpoint that changes who is in a league, or the shape of its rosters,
 * asks this which phase it is in rather than reading the three booleans
 * itself and reaching its own conclusion.
 * ------------------------------------------------------------------------- */

export type LeaguePhase = 'open' | 'drafting' | 'active' | 'finished';

export const MAX_TEAMS_PER_LEAGUE = 20;
export const TEAM_NAME_MAX_LENGTH = 100;  // "Teams"."TeamName" is varchar(100)
export const TEAM_NAME_MIN_LENGTH = 2;

export interface LeaguePhaseRow {
    IsDrafting?: boolean | null;
    isdrafting?: boolean | null;
    HasDrafted?: boolean | null;
    hasdrafted?: boolean | null;
    LeagueWinnerId?: number | null;
    leaguewinnerid?: number | null;
    EndDate?: string | Date | null;
    enddate?: string | Date | null;
}

export function leaguePhase(row: LeaguePhaseRow): LeaguePhase {
    const isDrafting = row.IsDrafting ?? row.isdrafting ?? false;
    const hasDrafted = row.HasDrafted ?? row.hasdrafted ?? false;
    const winnerId = row.LeagueWinnerId ?? row.leaguewinnerid ?? null;
    const endDate = row.EndDate ?? row.enddate ?? null;

    // A crowned winner settles it. So does the end date passing, even if the
    // snapshot job has not caught up yet (see snapshotEndingLeagues).
    if (winnerId !== null) return 'finished';
    if (endDate !== null) {
        const end = new Date(endDate as any);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (!Number.isNaN(end.getTime()) && end < today) return 'finished';
    }

    if (isDrafting) return 'drafting';
    if (hasDrafted) return 'active';
    return 'open';
}

/** Plain-language reason a phase refuses a change, for the client. */
export function phaseRefusal(phase: LeaguePhase, action: string): string {
    switch (phase) {
        case 'drafting':
            return `Cannot ${action} while the draft is in progress.`;
        case 'active':
            return `Cannot ${action} after the draft has finished.`;
        case 'finished':
            return `Cannot ${action}: this league is over.`;
        default:
            return `Cannot ${action} right now.`;
    }
}

// ---------------------------------------------------------------------------
// Release-date selection (MB-022)
//
// There were THREE copies of this logic - searchMovies computed a date live
// from TMDB, getMovieData computed one when first storing a film, and
// syncMovieData recomputed one every night - and they did not agree. Their
// fallback chains differed, so for a film with sparse release data, search
// could filter on one date while the draft validated against another. That is
// the real reason "search shows films you cannot draft": not only the missing
// preference, but two different answers to "when does this come out".
//
// One selector now, used by all three.
// ---------------------------------------------------------------------------

/** Which date a league scores and validates by. Matches "PreferredReleaseDate". */
export type ReleasePreference = 'us' | 'in';

export const normalizeReleasePreference = (value: unknown): ReleasePreference =>
    String(value ?? '').toLowerCase() === 'us' ? 'us' : 'in';

type TmdbReleaseResults = Array<{
    iso_3166_1?: string;
    release_dates?: Array<{ type?: number; release_date?: string }>;
}>;

const earliest = (dates: string[]): string | undefined =>
    dates.filter(Boolean).sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];

/**
 * Pick the US and international release dates from a TMDB /release_dates
 * payload.
 *
 * Returns null when TMDB knows nothing at all. Callers that write to
 * "Movies" must substitute something, because both columns are NOT NULL -
 * they use today's date, which is what all three copies did before. That is
 * preserved rather than endorsed: a film with no known release date being
 * recorded as released today is its own bug, filed as MB-053.
 *
 * - US: the US theatrical date (type 3); failing that the first US date of any
 *   type; failing that the earliest date anywhere; failing that TMDB's own
 *   top-level release_date.
 * - International: the earliest premiere-or-theatrical date (type 2 or 3)
 *   anywhere in the world; failing that the earliest date of any type; failing
 *   that TMDB's top-level release_date.
 */
export const selectReleaseDates = (
    releaseResults: TmdbReleaseResults | undefined,
    tmdbReleaseDate?: string | null
): { usReleaseDate: string | null; internationalReleaseDate: string | null } => {
    const results = releaseResults || [];

    const allDates = results.flatMap(r => (r.release_dates || []).map(rd => rd.release_date || ''));
    const premiereOrTheatrical = results.flatMap(r =>
        (r.release_dates || [])
            .filter(rd => rd.type === 2 || rd.type === 3)
            .map(rd => rd.release_date || '')
    );

    const earliestAnywhere = earliest(allDates);
    const fallback = tmdbReleaseDate || null;

    const internationalReleaseDate =
        earliest(premiereOrTheatrical) || earliestAnywhere || fallback;

    const usEntry = results.find(r => r.iso_3166_1 === 'US');
    const usTheatrical = (usEntry?.release_dates || []).find(rd => rd.type === 3)?.release_date;
    const usAny = (usEntry?.release_dates || [])[0]?.release_date;

    const usReleaseDate = usTheatrical || usAny || earliestAnywhere || fallback;

    return {
        usReleaseDate: usReleaseDate || null,
        internationalReleaseDate: internationalReleaseDate || null,
    };
};

/**
 * Format a release date for a Postgres `date` column (MB-022).
 *
 * Passing a JS Date instead silently loses a day on any machine behind UTC.
 * TMDB gives dates as UTC midnight; node-postgres serialises a Date for a
 * `date` parameter using the LOCAL calendar day, so on a US-timezone machine
 * "2026-12-18T00:00:00.000Z" was written as 2026-12-17. Measured: every one of
 * the 14 seeded films was stored exactly one day early.
 *
 * It only shows up where the writer's clock is not UTC - Railway is, which is
 * why production looked fine while a locally run seed or sync poisoned the
 * development database. Keep the calendar day as a string and there is no
 * instant to convert.
 */
export const toCalendarDateString = (value: string | Date | null | undefined): string | null => {
    if (!value) return null;

    // A Date here is almost always one node-postgres built from a `date`
    // column, and it builds those at LOCAL midnight. So read the local parts:
    // toISOString() would be right for a negative UTC offset and a day out for
    // a positive one, which is the same trap in the other direction.
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1).padStart(2, '0');
        const d = String(value.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    // A string from TMDB is UTC midnight, and its first ten characters are
    // already the calendar day it means. Take them literally rather than
    // parsing, so no timezone ever enters the picture.
    const text = String(value);
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
    if (match) return match[1];

    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
};

/** The one date a league with this preference cares about. */
export const releaseDateFor = (
    preference: ReleasePreference,
    dates: { usReleaseDate: string | null; internationalReleaseDate: string | null }
): string | null => (preference === 'us' ? dates.usReleaseDate : dates.internationalReleaseDate);

/**
 * MB-050: which team's turn is it at a given global pick position?
 *
 * Snake draft: round 1 runs 1..N by "DraftOrder", round 2 runs N..1, and so on.
 * Returns the "DraftOrder" value of the team that is up.
 *
 * Extracted because the notification code needs exactly the arithmetic that
 * pickMovie already used to VERIFY a turn. Two copies of this would be the same
 * fault MB-022 was about - three divergent copies of the release-date rule - so
 * both the check and the notification now call this one function. If the draft
 * ever stops being a snake, there is one place to change.
 */
export const draftOrderForPickPosition = (pickPosition: number, totalTeams: number): number => {
    if (totalTeams <= 0) return 0;
    const round = Math.ceil(pickPosition / totalTeams);
    const relativePos = (pickPosition - 1) % totalTeams;
    return round % 2 === 0 ? totalTeams - relativePos : relativePos + 1;
};

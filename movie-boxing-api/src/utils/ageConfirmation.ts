/**
 * MB-068. The 13+ confirmation, in one place.
 *
 * WHY A MODULE FOR SO LITTLE
 * --------------------------
 * There are three ways to create an account - `/auth/register`,
 * `/auth/sync-google` and `/auth/apple` - and the check has to be identical on
 * all three or the gate is decorative on whichever one was missed. That is not
 * hypothetical here: MB-019 records the request-header code drifting across
 * three call sites in the mobile client for exactly this reason, and MB-048
 * exploited username rules that disagreed between `register` and `updateUser`.
 * One exported predicate, imported three times, cannot drift.
 *
 * WHAT THIS CHECKS, AND WHAT IT DOES NOT
 * --------------------------------------
 * It checks that the client asserted the user confirmed they are 13 or older.
 * It does NOT verify anybody's age, and nothing here should be described as
 * though it does. The assertion comes from the app and is trivially forged by
 * anything that is not the app.
 *
 * That is still worth having, and the reason is worth writing down because it
 * is easy to dismiss this as theatre. Before MB-068 the confirmation existed
 * only as a checkbox in `register.tsx`, enforced by a client-side `if`, and
 * the two social sign-up paths never asked at all - so an account could be
 * created with no age question anywhere in the flow. The server-side check
 * makes the claim true for every account the real app creates, and makes the
 * refusal auditable via "AgeConfirmedAt". It moves the gate from "the screen
 * that happens to have a tick-box" to "the thing that creates accounts".
 *
 * Grant chose this over a date-of-birth picker on 2026-12-20. MB-068 records
 * the trade-off honestly, including that the amended COPPA Rule's "neutral age
 * screen" language fits an open date entry better than a box stating the
 * answer you need. That is a decision about which law applies to this app, not
 * a defect in this file.
 */

/** The threshold the app asks about. Referenced in the message, not inferred. */
export const MINIMUM_AGE = 13;

/**
 * Machine-readable marker for the refusal.
 *
 * The mobile client keys on this rather than on the message text, because the
 * social paths have to tell "you must confirm your age" apart from every other
 * 403 in order to prompt and retry with the SAME provider token. Matching on
 * prose would break the retry the first time somebody reworded the copy.
 */
export const AGE_CONFIRMATION_REQUIRED = 'AGE_CONFIRMATION_REQUIRED';

/**
 * True only for a literal boolean `true`.
 *
 * Fails closed on purpose. The string "true", 1, and "on" are all things a
 * hand-rolled client might send, and accepting them would mean the one value
 * this gate turns on is whatever a caller happened to type. The app sends JSON
 * and therefore sends a real boolean.
 */
export function isAgeConfirmed(body: unknown): boolean {
    return (body as { ageConfirmed?: unknown } | null)?.ageConfirmed === true;
}

/** The single refusal body, so all three paths answer identically. */
export function ageConfirmationRefusal() {
    return {
        code: AGE_CONFIRMATION_REQUIRED,
        field: 'ageConfirmed',
        message: `You must confirm that you are at least ${MINIMUM_AGE} years old to create an account.`,
    };
}

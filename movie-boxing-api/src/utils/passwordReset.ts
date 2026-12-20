/**
 * MB-059. The pure parts of password reset: making a code, normalizing what
 * the user typed back at us, and hashing it for storage.
 *
 * These live apart from the controller so they can be tested without a
 * database, which is the only testing this package has (src/__tests__).
 */
import crypto from 'crypto';

/**
 * The code alphabet, and the reason it is not the digits 0-9.
 *
 * "VerificationCodes" uses a 6-digit code: a million possibilities, guarded by
 * a 5-attempt counter held in a module-level Map that empties on every deploy
 * and is per-instance. Getting one wrong ticks a user as verified. Getting a
 * RESET code wrong hands over the account, so the same shape is not good
 * enough here.
 *
 * 31 characters over 8 positions is 31^8, just under 2^40 - about a million
 * times the 6-digit space - and still short enough to read off an email and
 * type. Excluded: I, L, O, 0, 1 (misread as each other in most fonts) and U
 * (so that no 8-character draw can spell an unfortunate word, which a code
 * people read aloud to support staff eventually would).
 */
export const RESET_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const RESET_CODE_LENGTH = 8;

/** How long a code lives. Matches the verification code's 15 minutes. */
export const RESET_CODE_TTL_MS = 15 * 60 * 1000;

/** Wrong codes allowed against one issued code before it is burned. */
export const MAX_RESET_ATTEMPTS = 5;

/**
 * A new reset code.
 *
 * crypto.randomInt, not Math.random: this value is a credential. randomInt is
 * also rejection-sampled internally, so there is no modulo bias across an
 * alphabet whose length does not divide 2^32.
 */
export const generateResetCode = (): string => {
    let code = '';
    for (let i = 0; i < RESET_CODE_LENGTH; i++) {
        code += RESET_CODE_ALPHABET[crypto.randomInt(0, RESET_CODE_ALPHABET.length)];
    }
    return code;
};

/**
 * What the user typed, in the form the code was issued in.
 *
 * People paste codes with the spaces or hyphens they were displayed with, in
 * whatever case their keyboard felt like, so strip anything that is not part of
 * the alphabet and upper-case the rest. Doing this in one place is what keeps
 * "abcd efgh" and "ABCD-EFGH" from being three different codes.
 */
export const normalizeResetCode = (raw: unknown): string =>
    String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Does this look like a code at all? Cheap refusal before touching the database. */
export const isResetCodeShaped = (normalized: string): boolean =>
    normalized.length === RESET_CODE_LENGTH &&
    [...normalized].every(ch => RESET_CODE_ALPHABET.includes(ch));

/**
 * The digest stored in "PasswordResets"."CodeHash".
 *
 * The code itself is never written down: it goes in one email and nowhere
 * else. Lookup hashes the submitted code and queries by digest, so no secret
 * is ever string-compared and a database leak yields nothing redeemable.
 *
 * Normalizes first, so hashing is consistent whatever the caller passes.
 */
export const hashResetCode = (raw: unknown): string =>
    crypto.createHash('sha256').update(normalizeResetCode(raw)).digest('hex');

/** Display form: ABCD-EFGH. Easier to read back than eight unbroken characters. */
export const formatResetCode = (code: string): string =>
    code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;

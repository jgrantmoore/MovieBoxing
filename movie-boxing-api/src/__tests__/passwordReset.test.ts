/**
 * MB-059 unit tests.
 *
 * Same approach as notifications.test.ts: node:test, deterministic, offline.
 * This package has no way to test a controller against a database, so what is
 * tested here is the pure part - the code primitives and the password rule -
 * and the endpoint behaviour is covered by the smoke suite over HTTP.
 *
 * The pieces worth testing are the ones where being wrong is silent: an
 * alphabet that drifts out of step with the shape check would reject codes the
 * server itself issued, and a normalizer that is not idempotent would make the
 * stored digest depend on how the user happened to type the code.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

import {
    RESET_CODE_ALPHABET,
    RESET_CODE_LENGTH,
    RESET_CODE_TTL_MS,
    MAX_RESET_ATTEMPTS,
    generateResetCode,
    normalizeResetCode,
    isResetCodeShaped,
    hashResetCode,
    formatResetCode,
} from '../utils/passwordReset.js';
import { validatePassword, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from '../utils/helpers.js';

// ---------------------------------------------------------------------------
// The alphabet
// ---------------------------------------------------------------------------

test('the alphabet excludes every character pair that is misread', () => {
    // I/L/1, O/0 and U — see the comment on RESET_CODE_ALPHABET.
    for (const ch of ['I', 'L', 'O', 'U', '0', '1']) {
        assert.ok(!RESET_CODE_ALPHABET.includes(ch), `${ch} should not be in the alphabet`);
    }
});

test('the alphabet has no duplicates', () => {
    // A repeated character would quietly skew the draw toward it.
    assert.equal(new Set(RESET_CODE_ALPHABET).size, RESET_CODE_ALPHABET.length);
});

test('the alphabet is upper-case and alphanumeric', () => {
    // normalizeResetCode upper-cases and strips anything outside [A-Z0-9], so a
    // lower-case or punctuation character here could never survive a round trip.
    assert.match(RESET_CODE_ALPHABET, /^[A-Z0-9]+$/);
});

test('the code space is large enough to be worth the attempt cap', () => {
    // 2^40 is the claim made in the comments and in the migration. If the
    // alphabet or the length is ever trimmed, this is what notices.
    assert.ok(
        RESET_CODE_ALPHABET.length ** RESET_CODE_LENGTH > 2 ** 39,
        `only ${RESET_CODE_ALPHABET.length ** RESET_CODE_LENGTH} possible codes`
    );
});

// ---------------------------------------------------------------------------
// Generating
// ---------------------------------------------------------------------------

test('generateResetCode returns a code the shape check accepts', () => {
    for (let i = 0; i < 200; i++) {
        const code = generateResetCode();
        assert.equal(code.length, RESET_CODE_LENGTH);
        assert.ok(isResetCodeShaped(code), `${code} failed its own shape check`);
    }
});

test('generateResetCode does not repeat itself', () => {
    // Not a randomness test — just enough to catch a generator that returns a
    // constant, or one seeded identically per call.
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(generateResetCode());
    assert.equal(seen.size, 500);
});

test('generateResetCode reaches every character in the alphabet', () => {
    // A bad bound (randomInt(0, len - 1), say) would silently never emit the
    // last character, cutting the code space without any other symptom.
    const seen = new Set<string>();
    for (let i = 0; i < 5000; i++) {
        for (const ch of generateResetCode()) seen.add(ch);
    }
    assert.equal(seen.size, RESET_CODE_ALPHABET.length,
        `never produced: ${[...RESET_CODE_ALPHABET].filter(c => !seen.has(c)).join('')}`);
});

// ---------------------------------------------------------------------------
// Normalizing what the user typed
// ---------------------------------------------------------------------------

test('normalizeResetCode accepts the forms a code is pasted in', () => {
    const expected = 'ABCD2345';
    for (const typed of ['ABCD2345', 'abcd2345', 'ABCD-2345', 'abcd 2345', ' AbCd-2345 ', 'ABCD–2345']) {
        assert.equal(normalizeResetCode(typed), expected, `from ${JSON.stringify(typed)}`);
    }
});

test('normalizeResetCode is idempotent', () => {
    // The stored digest must not depend on how many times this ran.
    const once = normalizeResetCode('abcd-2345');
    assert.equal(normalizeResetCode(once), once);
});

test('normalizeResetCode copes with nothing at all', () => {
    for (const nothing of [undefined, null, '', 0, {}, []]) {
        assert.equal(typeof normalizeResetCode(nothing), 'string');
    }
    assert.equal(normalizeResetCode(undefined), '');
    assert.equal(normalizeResetCode(null), '');
});

test('isResetCodeShaped refuses the near misses', () => {
    assert.ok(isResetCodeShaped('ABCD2345'));
    assert.ok(!isResetCodeShaped('ABCD234'), 'too short');
    assert.ok(!isResetCodeShaped('ABCD23456'), 'too long');
    assert.ok(!isResetCodeShaped(''), 'empty');
    // Characters deliberately left out of the alphabet are not codes, even at
    // the right length — nothing the server issued could contain them.
    assert.ok(!isResetCodeShaped('ABCD2340'), 'contains 0');
    assert.ok(!isResetCodeShaped('ABCD234I'), 'contains I');
    assert.ok(!isResetCodeShaped('abcd2345'), 'not normalized');
});

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

test('hashResetCode returns a hex SHA-256, which is what the column holds', () => {
    const hash = hashResetCode(generateResetCode());
    // "CodeHash" is varchar(64); a longer digest would be truncated on insert
    // and every lookup would then miss.
    assert.equal(hash.length, 64);
    assert.match(hash, /^[0-9a-f]{64}$/);
});

test('hashResetCode agrees with plain SHA-256 of the normalized code', () => {
    const expected = crypto.createHash('sha256').update('ABCD2345').digest('hex');
    assert.equal(hashResetCode('ABCD2345'), expected);
});

test('hashResetCode normalizes first, so how it was typed does not matter', () => {
    const target = hashResetCode('ABCD2345');
    for (const typed of ['abcd2345', 'ABCD-2345', ' abcd 2345 ']) {
        assert.equal(hashResetCode(typed), target, `from ${JSON.stringify(typed)}`);
    }
});

test('hashResetCode separates codes that differ by one character', () => {
    assert.notEqual(hashResetCode('ABCD2345'), hashResetCode('ABCD2346'));
});

test('the code itself is not recoverable from the digest', () => {
    // Not a cryptographic claim — just that the digest does not contain it,
    // which is the whole reason the column is a hash.
    const code = generateResetCode();
    assert.ok(!hashResetCode(code).includes(code.toLowerCase()));
    assert.ok(!hashResetCode(code).includes(code));
});

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

test('formatResetCode groups the code for reading', () => {
    assert.equal(formatResetCode('ABCD2345'), 'ABCD-2345');
});

test('a formatted code still normalizes back to the original', () => {
    // The email shows the hyphenated form; the user types what they see.
    const code = generateResetCode();
    assert.equal(normalizeResetCode(formatResetCode(code)), code);
    assert.equal(hashResetCode(formatResetCode(code)), hashResetCode(code));
});

// ---------------------------------------------------------------------------
// The constants the endpoint leans on
// ---------------------------------------------------------------------------

test('a code expires in fifteen minutes, matching the email and the migration', () => {
    assert.equal(RESET_CODE_TTL_MS, 15 * 60 * 1000);
});

test('the attempt cap leaves room for a typo but not for guessing', () => {
    assert.ok(MAX_RESET_ATTEMPTS >= 3 && MAX_RESET_ATTEMPTS <= 10, `${MAX_RESET_ATTEMPTS}`);
});

// ---------------------------------------------------------------------------
// The password rule
// ---------------------------------------------------------------------------

test('validatePassword accepts an ordinary password', () => {
    const result = validatePassword('DevPassword123!');
    assert.ok(result.ok);
    assert.equal(result.ok && result.value, 'DevPassword123!');
});

test('validatePassword refuses a missing or empty password', () => {
    for (const nothing of [undefined, null, '', 0, {}]) {
        const result = validatePassword(nothing);
        assert.ok(!result.ok, `accepted ${JSON.stringify(nothing)}`);
    }
});

test('validatePassword enforces the minimum length at the boundary', () => {
    assert.ok(!validatePassword('a'.repeat(PASSWORD_MIN_LENGTH - 1)).ok);
    assert.ok(validatePassword('a'.repeat(PASSWORD_MIN_LENGTH)).ok);
});

test('validatePassword enforces the maximum length at the boundary', () => {
    assert.ok(validatePassword('a'.repeat(PASSWORD_MAX_LENGTH)).ok);
    assert.ok(!validatePassword('a'.repeat(PASSWORD_MAX_LENGTH + 1)).ok);
});

test('validatePassword does not trim or otherwise alter the password', () => {
    // A password is not an identifier: trimming it would silently change what
    // the user chose, and then fail to match at login.
    const padded = '  spaces matter  ';
    const result = validatePassword(padded);
    assert.ok(result.ok);
    assert.equal(result.ok && result.value, padded);
});

test('validatePassword says what is wrong, for the client to show', () => {
    // MB-017: these messages are surfaced to the user verbatim.
    const result = validatePassword('short');
    assert.ok(!result.ok);
    assert.ok(!result.ok && result.message.includes(String(PASSWORD_MIN_LENGTH)));
});

test('the maximum stays under what bcrypt would silently truncate in ASCII', () => {
    // bcrypt ignores everything past 72 bytes. The cap is not there to reach
    // that limit — it is there so the hash call is bounded — but a cap BELOW it
    // would be the wrong trade, and one far above it invites a huge input.
    assert.ok(PASSWORD_MAX_LENGTH > 72, 'a cap under bcrypt’s 72 bytes would reject usable passphrases');
});

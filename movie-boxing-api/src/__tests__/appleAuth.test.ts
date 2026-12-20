/**
 * MB-061 unit tests.
 *
 * Same approach as the other suites here: node:test, deterministic, offline.
 * Signature verification needs Apple's live keys and is therefore covered by
 * the smoke suite over HTTP; what is tested here is the part that is pure and
 * the part where being wrong is silent.
 *
 * The claim mapping is worth its own tests for one reason. Apple sends
 * `email_verified` and `is_private_email` **as strings** in some flows and as
 * JSON booleans in others. A plain truthiness check reads the string "false"
 * as true — and `email_verified` is the claim the email-linking path trusts
 * before attaching an Apple identity to an account that already exists. Get
 * that wrong and an unverified address silently becomes a way into somebody
 * else's account, which is MB-047's shape of bug in a new place.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    asAppleBoolean,
    parseAppleAudiences,
    toAppleIdentity,
} from '../utils/appleAuth.js';

// ---------------------------------------------------------------------------
// Audience parsing. This list IS the security boundary (MB-047).
// ---------------------------------------------------------------------------

test('audiences: a single bundle id', () => {
    assert.deepEqual(parseAppleAudiences('com.grantmoore.movieboxing'), ['com.grantmoore.movieboxing']);
});

test('audiences: several, with the whitespace people actually type', () => {
    assert.deepEqual(
        parseAppleAudiences(' com.grantmoore.movieboxing , com.grantmoore.movieboxing.service '),
        ['com.grantmoore.movieboxing', 'com.grantmoore.movieboxing.service'],
    );
});

test('audiences: an unset variable yields an empty list, so the caller fails closed', () => {
    // The endpoint checks for this and answers 503. It must never read as
    // "no audience restriction", which is the MB-047 bug exactly.
    assert.deepEqual(parseAppleAudiences(''), []);
    assert.deepEqual(parseAppleAudiences('   '), []);
    assert.deepEqual(parseAppleAudiences(',,'), []);
});

// ---------------------------------------------------------------------------
// Apple's stringly-typed booleans.
// ---------------------------------------------------------------------------

test('booleans: the string "true" and the boolean true both mean true', () => {
    assert.equal(asAppleBoolean('true'), true);
    assert.equal(asAppleBoolean(true), true);
});

test('booleans: the string "false" means FALSE, not "a non-empty string"', () => {
    // The whole reason this helper exists.
    assert.equal(asAppleBoolean('false'), false);
    assert.equal(asAppleBoolean(false), false);
});

test('booleans: anything missing or unexpected is false, never true', () => {
    assert.equal(asAppleBoolean(undefined), false);
    assert.equal(asAppleBoolean(null), false);
    assert.equal(asAppleBoolean(''), false);
    assert.equal(asAppleBoolean(1), false);
    assert.equal(asAppleBoolean('TRUE'), false);
});

// ---------------------------------------------------------------------------
// Claim mapping.
// ---------------------------------------------------------------------------

test('identity: a first sign-in with a real address', () => {
    const identity = toAppleIdentity({
        sub: '001234.abcdef.0001',
        email: 'grant@example.com',
        email_verified: 'true',
        is_private_email: 'false',
    });

    assert.equal(identity.sub, '001234.abcdef.0001');
    assert.equal(identity.email, 'grant@example.com');
    assert.equal(identity.emailVerified, true);
    assert.equal(identity.isPrivateEmail, false);
});

test('identity: a Hide My Email sign-in is flagged private', () => {
    const identity = toAppleIdentity({
        sub: '001234.abcdef.0002',
        email: 'xyz123@privaterelay.appleid.com',
        email_verified: true,
        is_private_email: true,
    });

    assert.equal(identity.email, 'xyz123@privaterelay.appleid.com');
    assert.equal(identity.isPrivateEmail, true);
});

test('identity: a returning sign-in carries no email, and that is not an error', () => {
    // Apple omits the email claim after the first authorization. The account
    // is found by `sub`, so this is the normal case rather than a failure.
    const identity = toAppleIdentity({ sub: '001234.abcdef.0003' });

    assert.equal(identity.sub, '001234.abcdef.0003');
    assert.equal(identity.email, null);
    assert.equal(identity.emailVerified, false);
});

test('identity: a non-string email is discarded rather than coerced', () => {
    const identity = toAppleIdentity({ sub: '001234.abcdef.0004', email: 12345 });
    assert.equal(identity.email, null);
});

test('identity: no subject is refused, because sub is the account key', () => {
    assert.throws(() => toAppleIdentity({ email: 'grant@example.com' }), /no subject/);
});

test('identity: the subject is always a string, whatever Apple sends', () => {
    const identity = toAppleIdentity({ sub: 10203040 });
    assert.equal(identity.sub, '10203040');
    assert.equal(typeof identity.sub, 'string');
});

/**
 * MB-068 unit tests.
 *
 * This gate fails in one direction only, and that is the whole point of
 * testing it. Wrongly refusing a sign-up is visible immediately - somebody
 * cannot make an account and says so. Wrongly ACCEPTING one is invisible:
 * the account exists, "AgeConfirmedAt" records a confirmation that was never
 * given, and nothing anywhere reports a problem.
 *
 * So the bulk of these push values that a careless truthiness check would let
 * through. Every one of them must be refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    isAgeConfirmed,
    ageConfirmationRefusal,
    AGE_CONFIRMATION_REQUIRED,
    MINIMUM_AGE,
} from '../utils/ageConfirmation.js';

test('a literal true is the only thing that passes', () => {
    assert.equal(isAgeConfirmed({ ageConfirmed: true }), true);
});

test('a missing field is refused', () => {
    assert.equal(isAgeConfirmed({}), false);
});

test('false is refused', () => {
    assert.equal(isAgeConfirmed({ ageConfirmed: false }), false);
});

test('truthy values that are not true are refused', () => {
    // Everything here is truthy in JavaScript. `if (body.ageConfirmed)` would
    // accept all of them, which is exactly the mistake this guards.
    for (const value of ['true', 'TRUE', 'yes', 'on', 1, -1, [], {}, 'false', '0']) {
        assert.equal(
            isAgeConfirmed({ ageConfirmed: value }),
            false,
            `${JSON.stringify(value)} must not pass the age gate`,
        );
    }
});

test('falsy values are refused', () => {
    for (const value of [0, '', null, undefined, NaN]) {
        assert.equal(isAgeConfirmed({ ageConfirmed: value }), false);
    }
});

test('a body that is not an object is refused rather than throwing', () => {
    // Express gives a parsed body, but a malformed request can leave it null
    // or a bare string. Throwing here would turn a refusal into a 500.
    for (const body of [null, undefined, 'ageConfirmed=true', 42, []]) {
        assert.equal(isAgeConfirmed(body), false);
    }
});

test('a nested or renamed field does not pass', () => {
    assert.equal(isAgeConfirmed({ user: { ageConfirmed: true } }), false);
    assert.equal(isAgeConfirmed({ AgeConfirmed: true }), false);
    assert.equal(isAgeConfirmed({ age_confirmed: true }), false);
});

test('the refusal carries a stable machine-readable code', () => {
    // The mobile client keys on this to tell "confirm your age" apart from
    // every other 403, so it can prompt and retry with the same provider
    // token. If this string changes, the social retry stops working.
    const refusal = ageConfirmationRefusal();
    assert.equal(refusal.code, AGE_CONFIRMATION_REQUIRED);
    assert.equal(refusal.code, 'AGE_CONFIRMATION_REQUIRED');
});

test('the refusal names the field the client should set', () => {
    assert.equal(ageConfirmationRefusal().field, 'ageConfirmed');
});

test('the refusal message states the actual threshold', () => {
    assert.match(ageConfirmationRefusal().message, new RegExp(String(MINIMUM_AGE)));
    assert.equal(MINIMUM_AGE, 13);
});

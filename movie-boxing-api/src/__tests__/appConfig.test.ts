/**
 * MB-056 unit tests.
 *
 * The version gate's failure modes are asymmetric, and that asymmetry is the
 * thing worth testing. A gate that wrongly lets an old build through costs a
 * support conversation. A gate that wrongly blocks costs *every install*,
 * all at once, with no way to reach them - because the gate is what reaching
 * them would have used.
 *
 * So most of these cover one question: does a mistake open the gate or close
 * it? Every malformed input below must open it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseBuildNumber, readAppConfig, describeAppConfig } from '../utils/appConfig.js';

const STORE_URL = 'https://apps.apple.com/app/id6762702231';

test('an unset floor gates nothing', () => {
    const config = readAppConfig({});
    assert.equal(config.minSupportedBuild, 0);
    assert.equal(config.recommendedBuild, 0);
});

test('a valid floor is read as an integer', () => {
    const config = readAppConfig({ MIN_SUPPORTED_BUILD: '42', RECOMMENDED_BUILD: '50' });
    assert.equal(config.minSupportedBuild, 42);
    assert.equal(config.recommendedBuild, 50);
});

test('zero is a real value, not a missing one', () => {
    // It is how the gate ships disabled, so it must survive parsing rather
    // than being swapped for a fallback the way a rate limit of 0 would be.
    assert.equal(parseBuildNumber('0', 'MIN_SUPPORTED_BUILD'), 0);
});

test('a word where an integer belongs opens the gate', () => {
    assert.equal(parseBuildNumber('fifty', 'MIN_SUPPORTED_BUILD'), 0);
});

test('a decimal opens the gate rather than being rounded into one', () => {
    // Rounding would invent a floor nobody typed. 1.9 is not build 2.
    assert.equal(parseBuildNumber('1.9', 'MIN_SUPPORTED_BUILD'), 0);
});

test('a negative number opens the gate', () => {
    assert.equal(parseBuildNumber('-5', 'MIN_SUPPORTED_BUILD'), 0);
});

test('an empty or whitespace value opens the gate', () => {
    assert.equal(parseBuildNumber('', 'MIN_SUPPORTED_BUILD'), 0);
    assert.equal(parseBuildNumber('   ', 'MIN_SUPPORTED_BUILD'), 0);
});

test('a recommended build below the floor is raised to the floor', () => {
    // Everything under the floor is blocked outright, so a soft prompt aimed
    // below it addresses nobody.
    const config = readAppConfig({ MIN_SUPPORTED_BUILD: '40', RECOMMENDED_BUILD: '20' });
    assert.equal(config.minSupportedBuild, 40);
    assert.equal(config.recommendedBuild, 40);
});

test('a recommended build with no floor is left alone', () => {
    const config = readAppConfig({ RECOMMENDED_BUILD: '20' });
    assert.equal(config.minSupportedBuild, 0);
    assert.equal(config.recommendedBuild, 20);
});

test('the store url defaults to the App Store listing', () => {
    assert.equal(readAppConfig({}).storeUrl, STORE_URL);
});

test('a store url override is honoured', () => {
    const config = readAppConfig({ IOS_STORE_URL: 'https://example.test/app' });
    assert.equal(config.storeUrl, 'https://example.test/app');
});

test('a store url that is not a url is discarded', () => {
    // A dead link on a blocking screen leaves the user with no way out at all.
    const config = readAppConfig({ IOS_STORE_URL: 'apps.apple.com/app/id1' });
    assert.equal(config.storeUrl, STORE_URL);
});

test('the boot line says when the gate is off', () => {
    assert.equal(describeAppConfig(readAppConfig({})), 'version_gate=off');
});

test('the boot line reports the floor when one is set', () => {
    const config = readAppConfig({ MIN_SUPPORTED_BUILD: '12', RECOMMENDED_BUILD: '15' });
    assert.equal(describeAppConfig(config), 'version_gate=min:12,recommended:15');
});

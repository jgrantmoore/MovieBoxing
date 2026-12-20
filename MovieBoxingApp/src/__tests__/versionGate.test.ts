/**
 * MB-056 unit tests.
 *
 * The gate's two failure directions cost wildly different amounts. Letting an
 * old build through costs a support conversation. Blocking wrongly costs every
 * install at once, and cannot be undone by shipping anything, because the
 * thing that would deliver the fix is what just locked them out.
 *
 * Most of what follows is therefore the same question asked about different
 * kinds of bad input: does this open the gate or close it? All of them must
 * open it.
 */
import {
    parseAppConfig,
    parseCurrentBuild,
    evaluateVersionGate,
    type RemoteAppConfig,
} from '../utils/versionGate';

const config = (over: Partial<RemoteAppConfig> = {}): RemoteAppConfig => ({
    minSupportedBuild: 10,
    recommendedBuild: 20,
    storeUrl: 'https://apps.apple.com/app/id6762702231',
    ...over,
});

describe('evaluateVersionGate', () => {
    it('blocks a build below the floor', () => {
        expect(evaluateVersionGate(9, config())).toBe('blocked');
    });

    it('treats the floor as inclusive', () => {
        // The floor is the oldest SUPPORTED build, not the oldest blocked one.
        // Reading it the other way blocks the build an operator just typed.
        //
        // Asserted as "not blocked" rather than "ok", because with a higher
        // recommended build sitting above it the honest answer at the floor is
        // 'recommended'. The first draft of this test asserted 'ok' and failed
        // on exactly that - the test was wrong, not the gate.
        expect(evaluateVersionGate(10, config())).not.toBe('blocked');
        expect(evaluateVersionGate(10, config({ recommendedBuild: 10 }))).toBe('ok');
    });

    it('recommends between the floor and the recommended build', () => {
        expect(evaluateVersionGate(15, config())).toBe('recommended');
    });

    it('is satisfied at the recommended build', () => {
        expect(evaluateVersionGate(20, config())).toBe('ok');
    });

    it('is satisfied above everything', () => {
        expect(evaluateVersionGate(999, config())).toBe('ok');
    });

    it('opens when there is no config at all', () => {
        // The offline / API-outage path. An app that will not open on a plane
        // is a worse outcome than one running a slightly old build.
        expect(evaluateVersionGate(1, null)).toBe('ok');
    });

    it('opens when the local build cannot be read', () => {
        expect(evaluateVersionGate(null, config())).toBe('ok');
    });

    it('gates nothing when the floor is zero', () => {
        // How the gate ships: present in the build, inert until armed.
        expect(evaluateVersionGate(1, config({ minSupportedBuild: 0, recommendedBuild: 0 })))
            .toBe('ok');
    });

    it('does not compare build numbers as strings', () => {
        // The trap the item calls out: "10" < "9" lexically, so a string
        // comparison would block build 10 against a floor of 9.
        expect(evaluateVersionGate(10, config({ minSupportedBuild: 9, recommendedBuild: 0 })))
            .toBe('ok');
    });
});

describe('parseCurrentBuild', () => {
    it('reads a plain integer build', () => {
        expect(parseCurrentBuild('12')).toBe(12);
    });

    it('tolerates surrounding whitespace', () => {
        expect(parseCurrentBuild(' 12 ')).toBe(12);
    });

    it('refuses a dotted version rather than guessing', () => {
        // "1.2.0" has no single integer meaning. Guessing 1 would compare the
        // wrong number against the floor; refusing means the gate opens.
        expect(parseCurrentBuild('1.2.0')).toBeNull();
    });

    it('refuses null, empty and non-numeric values', () => {
        expect(parseCurrentBuild(null)).toBeNull();
        expect(parseCurrentBuild(undefined)).toBeNull();
        expect(parseCurrentBuild('')).toBeNull();
        expect(parseCurrentBuild('beta')).toBeNull();
    });
});

describe('parseAppConfig', () => {
    it('accepts a well-formed payload', () => {
        expect(parseAppConfig({
            minSupportedBuild: 3, recommendedBuild: 5, storeUrl: 'https://example.test/a',
        })).toEqual({ minSupportedBuild: 3, recommendedBuild: 5, storeUrl: 'https://example.test/a' });
    });

    it('rejects anything that is not an object', () => {
        // What a proxy or captive portal actually returns: HTML, or nothing.
        expect(parseAppConfig('<html>502 Bad Gateway</html>')).toBeNull();
        expect(parseAppConfig(null)).toBeNull();
        expect(parseAppConfig(undefined)).toBeNull();
    });

    it('rejects a payload with a missing or non-numeric floor', () => {
        expect(parseAppConfig({ recommendedBuild: 5, storeUrl: 'https://a.test' })).toBeNull();
        expect(parseAppConfig({
            minSupportedBuild: '3', recommendedBuild: 5, storeUrl: 'https://a.test',
        })).toBeNull();
    });

    it('rejects a negative or fractional floor', () => {
        expect(parseAppConfig({
            minSupportedBuild: -1, recommendedBuild: 0, storeUrl: 'https://a.test',
        })).toBeNull();
        expect(parseAppConfig({
            minSupportedBuild: 1.5, recommendedBuild: 0, storeUrl: 'https://a.test',
        })).toBeNull();
    });

    it('rejects a payload whose store url is not an http(s) link', () => {
        // The blocking screen's only exit. A junk value there is a dead end,
        // so the whole config is discarded and the gate stays open.
        expect(parseAppConfig({
            minSupportedBuild: 3, recommendedBuild: 5, storeUrl: 'javascript:alert(1)',
        })).toBeNull();
        expect(parseAppConfig({
            minSupportedBuild: 3, recommendedBuild: 5, storeUrl: '',
        })).toBeNull();
    });
});

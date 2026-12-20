/**
 * MB-056. Deciding whether this build is still allowed to run.
 *
 * Pure on purpose, and in the same shape as `adsConsent.ts`: no imports from
 * `expo-application`, no fetch, no storage. That is what makes it testable
 * under jest-expo, and the reading of this logic is the part most worth
 * testing, because the consequences of getting it wrong are not symmetric.
 *
 * TOO LENIENT: an old build keeps working for a while longer.
 * TOO STRICT:  every install refuses to open, and the mechanism that would
 *              have told them to update is the one that locked them out.
 *
 * So every uncertain case below resolves to 'ok'. A missing config, a
 * malformed config, an unreadable local build number - all of them let the
 * app start. The gate only closes when the server said something specific and
 * this build is genuinely below it.
 */

export interface RemoteAppConfig {
    minSupportedBuild: number;
    recommendedBuild: number;
    storeUrl: string;
}

export type GateVerdict = 'blocked' | 'recommended' | 'ok';

/** Cheap guard: a non-negative integer, which is all a build number ever is. */
function isBuildNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Validate whatever came back over the wire.
 *
 * Nothing here trusts the response. The app will happily be handed a 502 HTML
 * page, an old payload from a cache, or a proxy's error JSON, and the one
 * outcome that must never follow from any of them is a locked-out user.
 * Anything that is not exactly the expected shape returns null, which
 * `evaluateVersionGate` reads as 'ok'.
 */
export function parseAppConfig(raw: unknown): RemoteAppConfig | null {
    if (typeof raw !== 'object' || raw === null) return null;

    const value = raw as Record<string, unknown>;
    if (!isBuildNumber(value.minSupportedBuild)) return null;
    if (!isBuildNumber(value.recommendedBuild)) return null;
    if (typeof value.storeUrl !== 'string' || !/^https?:\/\//i.test(value.storeUrl)) return null;

    return {
        minSupportedBuild: value.minSupportedBuild,
        recommendedBuild: value.recommendedBuild,
        storeUrl: value.storeUrl,
    };
}

/**
 * Read the build number out of what the native layer reports.
 *
 * iOS gives CFBundleVersion as a string. It is normally "1", "2", "3" - EAS
 * increments an integer - but a hand-set value can be "1.2.0", which has no
 * single integer meaning, so it is refused rather than guessed at. Refusing
 * means 'ok', which is the safe direction.
 */
export function parseCurrentBuild(nativeBuildVersion: string | null | undefined): number | null {
    if (!nativeBuildVersion) return null;

    const trimmed = nativeBuildVersion.trim();
    if (!/^\d+$/.test(trimmed)) return null;

    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * COMPARE INTEGERS, NEVER VERSION STRINGS. Under string comparison
 * "1.10.0" < "1.9.0", which would quietly block the newer build and let the
 * older one through - the exact inversion of what the gate is for.
 *
 * The floor is INCLUSIVE: a build equal to `minSupportedBuild` is supported.
 * Reading it the other way would block the very build an operator just set
 * the floor to, which is the most natural value for them to type.
 */
export function evaluateVersionGate(
    currentBuild: number | null,
    config: RemoteAppConfig | null,
): GateVerdict {
    if (config === null) return 'ok';
    if (currentBuild === null) return 'ok';

    if (currentBuild < config.minSupportedBuild) return 'blocked';
    if (currentBuild < config.recommendedBuild) return 'recommended';
    return 'ok';
}

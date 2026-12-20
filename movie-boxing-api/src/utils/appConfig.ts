/**
 * The client configuration the app fetches at launch (MB-056).
 *
 * This is the server half of the minimum-version gate. The app sends its build
 * number and asks what the floor is; the answer decides whether it starts
 * normally, suggests an update, or refuses to go further.
 *
 * THE WHOLE POINT IS THAT RAISING THE FLOOR NEEDS NO APP RELEASE. If the floor
 * lived in the app it would be circular - shipping a build to tell older
 * builds to update is the problem, not the fix. It is environment
 * configuration for the same reason the rate limits are: it can be changed on
 * a running deployment.
 *
 * EVERY FAILURE HERE OPENS THE GATE. An unset variable, a typo, a negative
 * number, a word where an integer should be: all of them mean "gate nothing".
 * This is the opposite of `parseAppleAudiences` in `appleAuth.ts`, which fails
 * *closed* - and the difference is deliberate. That one guards an auth
 * boundary, where the cost of being wrong is letting a stranger in. This one
 * guards app startup, where the cost of being wrong is every install on earth
 * refusing to open because of a mistyped Railway variable.
 */

/** Built from `ascAppId` in `eas.json`. Overridable so a wrong link is not a release. */
const DEFAULT_STORE_URL = 'https://apps.apple.com/app/id6762702231';

export interface AppConfig {
    /** Builds below this are blocked. 0 disables the gate. */
    minSupportedBuild: number;
    /** Builds below this get a dismissable prompt. 0 disables it. */
    recommendedBuild: number;
    /** Where the update button sends people. */
    storeUrl: string;
}

export type EnvLike = Record<string, string | undefined>;

/**
 * Read a build number from the environment, treating anything unusable as 0.
 *
 * Deliberately NOT `envInt` from `middleware/rateLimit.ts`: that helper rejects
 * values <= 0, because a rate limit of zero is nonsense. Here 0 is the most
 * important value in the range - it is how the gate ships disabled - so it has
 * to survive parsing rather than be replaced by a fallback.
 */
export function parseBuildNumber(raw: string | undefined, name: string): number {
    if (raw === undefined || raw.trim() === '') return 0;

    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) {
        console.warn(
            `App config: ignoring ${name}="${raw}" (want a non-negative integer). ` +
            `Treating it as 0, which gates nothing.`,
        );
        return 0;
    }
    return parsed;
}

/**
 * Takes the environment as an argument rather than reading `process.env`
 * directly, so the tests can cover the malformed cases without mutating global
 * state and leaking it into whatever runs next.
 */
export function readAppConfig(env: EnvLike = process.env): AppConfig {
    const minSupportedBuild = parseBuildNumber(env.MIN_SUPPORTED_BUILD, 'MIN_SUPPORTED_BUILD');
    let recommendedBuild = parseBuildNumber(env.RECOMMENDED_BUILD, 'RECOMMENDED_BUILD');

    // A recommended build below the floor cannot mean anything: everything
    // under the floor is already blocked outright, so the soft prompt would
    // address an empty set. Raise it rather than serve a contradiction.
    if (recommendedBuild > 0 && recommendedBuild < minSupportedBuild) {
        console.warn(
            `App config: RECOMMENDED_BUILD (${recommendedBuild}) is below ` +
            `MIN_SUPPORTED_BUILD (${minSupportedBuild}); using the floor for both.`,
        );
        recommendedBuild = minSupportedBuild;
    }

    const rawStoreUrl = env.IOS_STORE_URL?.trim();
    let storeUrl = DEFAULT_STORE_URL;
    if (rawStoreUrl) {
        // A bad link on a blocking screen is a dead end with no way out, so an
        // unparseable one is discarded rather than served.
        if (/^https?:\/\//i.test(rawStoreUrl)) {
            storeUrl = rawStoreUrl;
        } else {
            console.warn(
                `App config: ignoring IOS_STORE_URL="${rawStoreUrl}" (want an http(s) URL); ` +
                `using ${DEFAULT_STORE_URL}`,
            );
        }
    }

    return { minSupportedBuild, recommendedBuild, storeUrl };
}

/** One line for the startup log, so a misconfigured floor is visible on boot. */
export function describeAppConfig(config: AppConfig): string {
    if (config.minSupportedBuild === 0 && config.recommendedBuild === 0) {
        return 'version_gate=off';
    }
    return `version_gate=min:${config.minSupportedBuild},recommended:${config.recommendedBuild}`;
}

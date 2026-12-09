/**
 * Where this build talks to.
 *
 * EXPO_PUBLIC_* variables are inlined by Expo at build time, so this resolves
 * once per build rather than at runtime:
 *   - `npx expo start`  -> .env.local (gitignored)
 *   - EAS builds        -> the `env` block of the profile in eas.json
 *
 * The fallback is production, so a build that forgets to set anything behaves
 * the way every build did before this file existed.
 */
const PRODUCTION_ORIGIN = 'https://api.movieboxing.com';

/** Scheme + host, no trailing slash. Use for sockets and absolute links. */
export const API_ORIGIN = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') || PRODUCTION_ORIGIN;

/** Base for REST calls, e.g. `${API_BASE}/leagues?id=1`. */
export const API_BASE = `${API_ORIGIN}/api`;

/** True when this build points somewhere other than production. */
export const IS_PRODUCTION_API = API_ORIGIN === PRODUCTION_ORIGIN;

/** Short label for the dev badge in the header, e.g. "LOCAL" or "DEV". */
export const API_ENV_LABEL = IS_PRODUCTION_API
    ? null
    : /localhost|127\.0\.0\.1|192\.168|10\.\d+\./.test(API_ORIGIN)
        ? 'LOCAL'
        : 'DEV';

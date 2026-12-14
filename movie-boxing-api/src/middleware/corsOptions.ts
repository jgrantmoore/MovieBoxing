import { type CorsOptions } from 'cors';

/**
 * MB-026. CORS was `cors()` with no options, which answers every origin with
 * `Access-Control-Allow-Origin: *`.
 *
 * The important thing to understand before tightening this: the native apps do
 * NOT send an Origin header, and CORS does not apply to them at all. Only
 * browsers are affected, which here means the Next.js web app. So the
 * allowlist is about the web app, and a request with NO origin (native app,
 * curl, the smoke suite, server-to-server) must still be allowed - refusing
 * those would break every phone while protecting nobody.
 *
 * CORS is also not an access control. It stops a *browser on another site*
 * from reading responses with the user's cookies; it does not stop anyone
 * calling the API directly. The real gate is the JWT on each route.
 */

const DEFAULT_ORIGINS = [
  'https://movieboxing.com',
  // Dormant by design, not dead config (MB-058). Since 2026-12-13 `www` exists
  // but only 301s to the apex, so no page is ever SERVED from www and no
  // browser can send this Origin. It is kept because it costs nothing, and
  // because if www is ever promoted to a real host, CORS already works instead
  // of failing in a way that looks like a bug in the API.
  'https://www.movieboxing.com',
];

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/** Set CORS_ORIGINS to a comma-separated list to override the default. */
export const allowedOrigins = (): string[] => {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_ORIGINS;
};

/** Allow localhost only outside production, so `next dev` keeps working. */
const allowLocalhost = (): boolean => process.env.NODE_ENV !== 'production';

export const isOriginAllowed = (origin: string | undefined): boolean => {
  // No Origin: a native app, curl, or another server. Not a browser, so there
  // is nothing for CORS to protect. Allow it.
  if (!origin) return true;
  if (allowedOrigins().includes(origin)) return true;
  if (allowLocalhost() && LOCAL_ORIGIN.test(origin)) return true;
  return false;
};

export const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) return callback(null, true);
    console.warn(`CORS: refused origin ${origin}`);
    // Refuse by not setting the header, rather than by throwing. An error here
    // becomes a 500, which reads like the API is broken; a plain refusal lets
    // the browser report the CORS failure it actually is.
    return callback(null, false);
  },
  credentials: true,
};

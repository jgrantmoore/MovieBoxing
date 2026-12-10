import rateLimit from 'express-rate-limit';

/**
 * MB-026. Abuse controls.
 *
 * Limits are set by what abuse COSTS, not by a single global number:
 *   - endpoints that send email are the strictest, because an open one is a
 *     spam cannon pointed at other people's inboxes;
 *   - endpoints that call TMDB are next, because they spend quota and money;
 *   - auth is moderate;
 *   - everything else is generous enough that normal use never notices.
 *
 * Windows are deliberately SHORT (a minute, mostly). A long window punishes a
 * legitimate burst for a quarter of an hour and makes the limiter painful to
 * test; a short one still stops a script dead.
 *
 * What this is NOT: a password brute-force defence. Per-IP limiting cannot be
 * one - an attacker rotates IPs, and a shared office NAT shares a bucket. The
 * real control is per-account lockout and a captcha after repeated failures,
 * which is MB-051. Do not read these numbers as more protection than they are.
 *
 * Every limit can be overridden with an env var, so production can be tightened
 * without a deploy.
 */

const envInt = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    console.warn(`Rate limit: ignoring ${name}="${raw}" (want a positive integer); using ${fallback}`);
    return fallback;
  }
  return parsed;
};

const MINUTE = 60_000;

type Spec = {
  windowMs: number;
  limit: number;
  message: string;
  /** Spend the budget only on failures. See authLimiter for why. */
  failuresOnly?: boolean;
};

const make = ({ windowMs, limit, message, failuresOnly = false }: Spec) =>
  rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests: failuresOnly,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // JSON, so the client surfaces the sentence rather than raw braces (MB-017).
    message: { message },
    // The limiter keys on req.ip, which only tells the truth if `trust proxy`
    // matches the real number of hops. index.ts sets it; getting it wrong puts
    // every user in one bucket, so leave this validation on.
    validate: { trustProxy: true, xForwardedForHeader: true },
  });

/** Sends an email. An unlimited one is somebody else's spam problem. */
export const emailLimiter = make({
  windowMs: envInt('RATE_LIMIT_EMAIL_WINDOW_MS', 15 * MINUTE),
  // Counts successes too, unlike authLimiter: a *successful* send is precisely
  // what must be capped here, since the cost lands in someone else's inbox.
  limit: envInt('RATE_LIMIT_EMAIL_MAX', 10),
  message: 'Too many emails requested. Wait a few minutes and try again.',
});

/**
 * Login, register, verify, Google sync.
 *
 * Counts FAILURES only. A successful login is not abuse and should not spend
 * anyone's budget - a household behind one IP can sign in all day. A wrong
 * password is the thing worth slowing down, so the whole allowance goes to
 * those. This also means the number is a real guess-rate cap rather than a cap
 * on how often people may use the app.
 */
export const authLimiter = make({
  windowMs: envInt('RATE_LIMIT_AUTH_WINDOW_MS', MINUTE),
  limit: envInt('RATE_LIMIT_AUTH_MAX', 20),
  message: 'Too many attempts. Wait a minute and try again.',
  failuresOnly: true,
});

/** Typed into on every keystroke behind a 500ms debounce, so give it room. */
export const usernameCheckLimiter = make({
  windowMs: envInt('RATE_LIMIT_USERNAME_WINDOW_MS', MINUTE),
  limit: envInt('RATE_LIMIT_USERNAME_MAX', 30),
  message: 'Slow down a moment, then try that name again.',
});

/** Reaches TMDB, so this one spends real money. */
export const searchLimiter = make({
  windowMs: envInt('RATE_LIMIT_SEARCH_WINDOW_MS', MINUTE),
  limit: envInt('RATE_LIMIT_SEARCH_MAX', 40),
  message: 'Too many searches. Give it a moment.',
});

/**
 * A backstop over the whole API. Generous on purpose: it exists to stop a
 * runaway client or a crude scraper, not to shape normal traffic. The smoke
 * suite alone fires ~105 requests in a few seconds.
 */
export const generalLimiter = make({
  windowMs: envInt('RATE_LIMIT_GENERAL_WINDOW_MS', MINUTE),
  limit: envInt('RATE_LIMIT_GENERAL_MAX', 1000),
  message: 'Too many requests. Slow down.',
});

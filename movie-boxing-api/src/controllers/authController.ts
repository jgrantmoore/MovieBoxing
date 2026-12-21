import type { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';
import { OAuth2Client } from 'google-auth-library';
import { Resend } from 'resend';
import {
    isProfane,
    validateUsername,
    validateEmail,
    validatePassword,
    findIdentityConflict,
} from '../utils/helpers.js';
import { isAgeConfirmed, ageConfirmationRefusal } from '../utils/ageConfirmation.js';
import {
    generateResetCode,
    formatResetCode,
    hashResetCode,
    normalizeResetCode,
    isResetCodeShaped,
    RESET_CODE_TTL_MS,
    MAX_RESET_ATTEMPTS,
} from '../utils/passwordReset.js';
import {
    appleAudiences,
    exchangeAppleAuthorizationCode,
    isAppleServerConfigured,
    primaryAppleClientId,
    verifyAppleIdentityToken,
} from '../utils/appleAuth.js';

/**
 * Build a free username from a seed, matching register's rules (letters,
 * numbers and underscores, 3-50 characters) and appending a number until it is
 * not taken.
 *
 * Extracted from syncGoogleUser when MB-061 added a second social sign-in that
 * needed exactly the same thing. The Apple case is why the seed is a seed
 * rather than an email: a user who picks "Hide My Email" gives us a relay
 * address, and one who has signed in before gives us no address at all, so
 * there is not always an email prefix to work from.
 */
async function deriveUniqueUsername(seed: string): Promise<string> {
    let base = seed.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
    if (base.length < 3) base = (base + '_user').slice(0, 40);

    for (let suffix = 0; suffix < 50; suffix++) {
        const candidate = suffix === 0 ? base : `${base}${suffix}`;
        const { rows: taken } = await pool.query(
            `SELECT 1 FROM "Users" WHERE "Username" = $1`,
            [candidate]
        );
        if (taken.length === 0) return candidate;
    }

    return `${base.slice(0, 30)}_${crypto.randomInt(100000, 1000000)}`;
}

/**
 * The Google OAuth client ids this API will accept ID tokens for.
 *
 * This list IS the security boundary. google-auth-library only checks the
 * token's audience when one is supplied — pass undefined and it accepts any
 * token Google ever signed, for any application, which would let anyone who
 * can obtain a user's ID token from an unrelated app sign in as them here.
 *
 * Comma-separated. GOOGLE_WEB_CLIENT_ID is still read so existing deployments
 * keep working. These are public values: they already ship inside the mobile
 * and web bundles.
 */
export const googleAudiences = (process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_WEB_CLIENT_ID || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);

if (googleAudiences.length === 0) {
    console.error(
        'CRITICAL: no Google client ids configured. Set GOOGLE_CLIENT_IDS ' +
        '(comma-separated) or GOOGLE_WEB_CLIENT_ID. Google sign-in will be refused.'
    );
}

const googleClient = new OAuth2Client(googleAudiences[0]);
const resend = new Resend(process.env.RESEND_API_KEY);

// Brute-force protection for email verification codes.
// In-memory: resets on restart and is per-instance, which is acceptable for a single API instance.
const MAX_VERIFY_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;
const failedVerifyAttempts = new Map<number, number>();
const lastCodeSentAt = new Map<number, number>();

/**
 * HELPER: Generate and Send Verification Code
 * Invalidates any earlier unused codes so only the newest one works.
 */
const sendVerificationCode = async (userId: number, email: string) => {
    const code = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 Minutes

    // 1. Invalidate older codes, then store the new one
    await pool.query(
        `UPDATE "VerificationCodes" SET "Used" = TRUE WHERE "UserId" = $1 AND "Used" = FALSE`,
        [userId]
    );
    failedVerifyAttempts.delete(userId);
    lastCodeSentAt.set(userId, Date.now());

    await pool.query(
        `INSERT INTO "VerificationCodes" ("UserId", "Code", "ExpiresAt") VALUES ($1, $2, $3)`,
        [userId, code, expiresAt]
    );

    // 2. Send via Resend
    await resend.emails.send({
        from: 'MovieBoxing <verify@noreply.movieboxing.com>', // Ensure this domain is verified in Resend
        to: email,
        subject: 'Verify your Ring Entrance',
        html: generateEmailHtml(code)
    });
};

/**
 *  HELPER: the shell every MovieBoxing email shares.
 *
 * MB-059 pulled this out of generateEmailHtml so the reset emails are the same
 * envelope with different words, rather than a third copy of forty lines of
 * table markup. The markup is unchanged from the verification email it came
 * from: nested tables and inline styles because that is what mail clients
 * render reliably.
 *
 * `panel` is the boxed, dashed-border block in the middle - a code, usually.
 * Pass an empty string for an email that has nothing to box.
 */
const emailShell = ({ title = 'MovieBoxing', heading, intro, panel = '', footnote = '' }: {
    title?: string;
    heading: string;
    intro: string;
    panel?: string;
    footnote?: string;
}) => {
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>${title}</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #020617; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;">
            <table border="0" cellpadding="0" cellspacing="0" width="100%" style="table-layout: fixed;">
                <tr>
                    <td align="center" style="padding: 40px 0 40px 0;">
                        <table border="0" cellpadding="0" cellspacing="0" width="400" style="background-color: #0a0a0a; border: 1px solid #1f2937; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);">

                            <tr>
                                <td align="center" style="padding: 40px 40px 20px 40px;">
                                    <h2 style="margin: 0; color: #ffffff; font-style: italic; font-size: 12px; font-weight: 900; letter-spacing: -0.025em; text-transform: uppercase; color: #fff;">
                                        MOVIE<span style="color: #dc2626;">BOXING</span>
                                    </h2>
                                </td>
                            </tr>

                            <tr>
                                <td align="center" style="padding: 0 40px 40px 40px;">
                                    <h1 style="margin: 0; color: #ffffff; font-size: 32px; font-weight: 900; font-style: italic; text-transform: uppercase; letter-spacing: -1px;">
                                        ${heading}
                                    </h1>
                                    <p style="margin: 20px 0 30px 0; color: #94a3b8; font-size: 14px; line-height: 24px;">
                                        ${intro}
                                    </p>

                                    ${panel}

                                    ${footnote ? `<p style="margin: 30px 0 0 0; color: #475569; font-size: 11px; font-weight: bold; text-transform: uppercase;">
                                        ${footnote}
                                    </p>` : ''}
                                </td>
                            </tr>

                            <tr>
                                <td align="center" style="padding: 20px 40px; background-color: #0f172a;">
                                    <p style="margin: 0; color: #64748b; font-size: 10px; line-height: 18px;">
                                        If you didn't request this, you can safely ignore this email.<br>
                                        © 2026 MovieBoxing. All rights reserved.
                                    </p>
                        <div style="display: flex; flex-direction: row; justify-content: center; align-items: center; gap: 1em;">
                            <a target="_blank" style="margin: 0; color: #64748b; font-size: 10px; line-height: 18px;" href="https://movieboxing.com/privacy">
                            Privacy Policy
                            </a>
                        <a target="_blank" style="margin: 0; color: #64748b; font-size: 10px; line-height: 18px;" href="https://movieboxing.com/privacy">
                            Contact Us
                            </a>
                        </div>
                                </td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>
        </body>
        </html>
    `;
};

/** The boxed code block. Monospace and widely spaced so it can be read off. */
const codePanel = (code: string, letterSpacing = '12px', fontSize = '42px') => `
                                    <table border="0" cellpadding="0" cellspacing="0" width="100%">
                                        <tr>
                                            <td align="center" style="background-color: #000000; border: 1px dashed #dc2626; border-radius: 16px; padding: 25px;">
                                                <span style="color: #dc2626; font-size: ${fontSize}; font-weight: 900; letter-spacing: ${letterSpacing}; font-family: monospace;">
                                                    ${code}
                                                </span>
                                            </td>
                                        </tr>
                                    </table>`;

/**
 *  HELPER: generates the HTML for the verification email
 */
const generateEmailHtml = (code: string) => emailShell({
    title: 'MovieBoxing Verification',
    heading: 'SIGNING DAY',
    intro: 'Welcome to MovieBoxing! To step into the arena and start climbing the ranks, please verify your account with the code below:',
    panel: codePanel(code),
    footnote: 'Code expires in 15 minutes',
});

/**
 *  HELPER: MB-059. The password reset email.
 *
 * Eight characters rather than six digits, so the letter spacing is tightened
 * to keep it on one line on a phone.
 */
const generateResetEmailHtml = (code: string) => emailShell({
    heading: 'NEW GAME PLAN',
    intro: 'Someone asked to reset the password on your MovieBoxing account. Enter this code in the app to choose a new one. If this was not you, nothing has changed - you can ignore this email.',
    panel: codePanel(formatResetCode(code), '6px', '34px'),
    footnote: 'Code expires in 15 minutes - single use',
});

/**
 *  HELPER: MB-059. Sent when a reset is asked for on a Google-only account.
 *
 * Such an account has no "PasswordHash" to reset, so there is no code to
 * issue. Saying nothing would leave the owner waiting for an email that is
 * never coming and concluding their account is gone; this tells them how to
 * get in. It is sent to the ACCOUNT HOLDER, not returned to the caller, so it
 * reveals nothing to whoever typed the address in.
 */
const generateGoogleOnlyResetHtml = () => emailShell({
    heading: 'USE GOOGLE',
    intro: 'Someone asked to reset the password on your MovieBoxing account. That account signs in with Google and has no password to reset, so there is nothing to change - tap "Continue with Google" on the login screen to get back in.',
});

/**
 * Handle User Login
 */
export const login = async (req: Request, res: Response) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ message: "Username/Email and password are required." });
    }

    const identifier = username.trim().toLowerCase();

    try {
        // MB-049. This used to be one query — `WHERE "Email" = $1 OR
        // "Username" = $1` — followed by rows[0]. One identifier matched two
        // different columns, so an account whose *username* was the victim's
        // *email address* could come back first and the victim's password was
        // then checked against the attacker's hash (MB-048).
        //
        // UQ_Users_Email and UQ_Users_Username are single-column constraints:
        // they never compare "Username" against "Email", so the database alone
        // does not rule that out. Resolve one column deliberately instead, and
        // refuse anything that is not exactly one row.
        const isEmail = identifier.includes('@');
        const query = isEmail
            ? `SELECT * FROM "Users" WHERE "Email" = $1`
            : `SELECT * FROM "Users" WHERE "Username" = $1`;

        const { rows } = await pool.query(query, [identifier]);

        if (rows.length > 1) {
            // Unreachable while the uniqueness constraints are in place. If it
            // ever happens, refuse rather than guess which account was meant.
            console.error(
                `Login identifier matched ${rows.length} rows on ` +
                `${isEmail ? 'Email' : 'Username'} — uniqueness constraint missing?`
            );
            return res.status(401).json({ message: "Invalid credentials." });
        }

        const user = rows[0];

        if (user && user.PasswordHash == null) {
            return res.status(401).json({ message: "Invalid credentials. If you registered with a Google account, you must log in with Google." });
        }

        if (!user || !(await bcrypt.compare(password, user.PasswordHash || user.passwordhash))) {
            return res.status(401).json({ message: "Invalid credentials." });
        }

        // Block login if not verified
        if (!user.IsVerified && !user.isverified) {
            return res.status(403).json({ message: "Please verify your email before logging in.", userId: user.UserId });
        }

        const accessToken = jwt.sign(
            { userId: user.UserId, name: user.DisplayName },
            process.env.JWT_SECRET!,
            { expiresIn: '15m' }
        );

        const refreshToken = crypto.randomBytes(40).toString('hex');
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);

        await pool.query(
            `INSERT INTO "RefreshTokens" ("UserId", "Token", "ExpiresAt") VALUES ($1, $2, $3)`,
            [user.UserId, refreshToken, expiresAt]
        );

        return res.status(200).json({
            accessToken,
            refreshToken,
            userId: (user.UserId || user.userid).toString(),
            displayName: user.DisplayName || user.displayname,
            email: user.Email || user.email,
            username: user.Username || user.username
        });

    } catch (err) {
        console.error('Login failed:', err);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

/**
 * Handle User Registration
 */
export const register = async (req: Request, res: Response) => {
    const { name, username, email, password } = req.body;

    // MB-017. Every error here used to be a bare text body while the success
    // was JSON, so the client's response.json() threw on the way to showing
    // the real reason and the user got "The arena is unreachable." for a taken
    // username. register was the only endpoint in this file still doing that.
    if (!email || !password || !name || !username) {
        return res.status(400).json({ message: "Must enter all fields to create account." });
    }

    // MB-068. The 13+ confirmation. register.tsx has shown this as a checkbox
    // for a long time and enforced it with a client-side `if` and nothing
    // else, so the claim was true of the app rather than of the account. One
    // of three identical gates; see src/utils/ageConfirmation.ts for why this
    // is a shared predicate and what it does and does not prove.
    if (!isAgeConfirmed(req.body)) {
        return res.status(403).json(ageConfirmationRefusal());
    }

    // Username and email rules live in one place now, shared with updateUser
    // (MB-014): the two used to disagree, which is what MB-048 exploited.
    const usernameCheck = validateUsername(username);
    if (!usernameCheck.ok) {
        return res.status(400).json({ message: usernameCheck.message });
    }
    const parsedUsername = usernameCheck.value;

    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
        return res.status(400).json({ message: emailCheck.message });
    }
    const parsedEmail = emailCheck.value;

    if (isProfane(name)) {
        return res.status(400).json({ message: "Username or display name contains inappropriate language." });
    }

    try {
        const conflict = await findIdentityConflict({
            username: parsedUsername,
            email: parsedEmail,
        });

        if (conflict) {
            return res.status(409).json({
                message: conflict === 'email'
                    ? "That email address is already in use."
                    : "This fighter name is already taken.",
                field: conflict,
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        // Updated Insert: Includes IsVerified defaulting to FALSE
        const insertQuery = `
            INSERT INTO "Users" ("Email", "PasswordHash", "DisplayName", "JoinDate", "Username", "IsVerified", "AgeConfirmedAt") 
            VALUES ($1, $2, $3, NOW(), $4, FALSE, NOW())
            RETURNING "UserId", "DisplayName", "Email", "Username"
        `;
        const result = await pool.query(insertQuery, [parsedEmail, hashedPassword, name, parsedUsername]);
        const newUser = result.rows[0];

        // Send Verification Email. If sending fails the account still exists,
        // so let the client continue to the verify screen and use "resend code".
        try {
            await sendVerificationCode(newUser.UserId, newUser.Email);
        } catch (sendErr) {
            console.error('Verification email failed to send:', sendErr);
        }

        // No session tokens are issued until the email is verified (see verifyEmail + login).
        return res.status(201).json({
            userId: newUser.UserId,
            displayName: newUser.DisplayName,
            username: newUser.Username,
            email: newUser.Email,
            requiresVerification: true // Let the frontend know to redirect to /verify
        });

    } catch (err: any) {
        // The duplicate check above races with concurrent registrations, so
        // UQ_Users_Email / UQ_Users_Username can still fire. Report the
        // collision instead of a generic 500.
        if (err?.code === '23505') {
            const isEmailConstraint = String(err.constraint || '') === 'UQ_Users_Email';
            return res.status(409).json({
                message: isEmailConstraint
                    ? "That email address is already in use."
                    : "This fighter name is already taken.",
                field: isEmailConstraint ? 'email' : 'username',
            });
        }

        console.error('Registration failed:', err);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

/**
 * Verify Code Endpoint
 */
export const verifyEmail = async (req: Request, res: Response) => {
    const { userId, code } = req.body;

    if (!userId || !code) {
        return res.status(400).json({ message: "User ID and code are required." });
    }

    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId) || !/^\d{6}$/.test(String(code))) {
        return res.status(400).json({ message: "Invalid or expired code." });
    }

    if ((failedVerifyAttempts.get(numericUserId) || 0) >= MAX_VERIFY_ATTEMPTS) {
        return res.status(429).json({ message: "Too many attempts. Request a new code." });
    }

    try {
        const query = `
            SELECT * FROM "VerificationCodes" 
            WHERE "UserId" = $1 AND "Code" = $2 AND "Used" = FALSE AND "ExpiresAt" > NOW()
            ORDER BY "ExpiresAt" DESC LIMIT 1
        `;
        const { rows } = await pool.query(query, [numericUserId, String(code)]);
        const validCode = rows[0];

        if (!validCode) {
            const attempts = (failedVerifyAttempts.get(numericUserId) || 0) + 1;
            failedVerifyAttempts.set(numericUserId, attempts);

            if (attempts >= MAX_VERIFY_ATTEMPTS) {
                // Burn every outstanding code so guessing can't continue; the user must request a new one.
                await pool.query(
                    `UPDATE "VerificationCodes" SET "Used" = TRUE WHERE "UserId" = $1 AND "Used" = FALSE`,
                    [numericUserId]
                );
                return res.status(429).json({ message: "Too many attempts. Request a new code." });
            }
            return res.status(400).json({ message: "Invalid or expired code." });
        }

        failedVerifyAttempts.delete(numericUserId);

        // 1. Mark code as used
        await pool.query('UPDATE "VerificationCodes" SET "Used" = TRUE WHERE "Id" = $1', [validCode.Id]);

        // 2. Mark user as verified
        await pool.query('UPDATE "Users" SET "IsVerified" = TRUE WHERE "UserId" = $1', [numericUserId]);

        return res.status(200).json({ message: "Account successfully verified!" });
    } catch (err) {
        console.error('Verification failed:', err);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

/**
 * Resend Verification Code
 */
export const resendCode = async (req: Request, res: Response) => {
    const userId = Number(req.body.userId);

    if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({ message: "User ID is required." });
    }

    const lastSent = lastCodeSentAt.get(userId);
    if (lastSent && Date.now() - lastSent < RESEND_COOLDOWN_MS) {
        return res.status(429).json({ message: "Please wait a minute before requesting another code." });
    }

    try {
        const userQuery = `SELECT "Email", "IsVerified" FROM "Users" WHERE "UserId" = $1`;
        const { rows } = await pool.query(userQuery, [userId]);
        const user = rows[0];

        if (!user) return res.status(404).json({ message: "User not found." });
        if (user.IsVerified) return res.status(400).json({ message: "Account already verified." });

        await sendVerificationCode(userId, user.Email);
        return res.status(200).json({ message: "New code sent to your email." });
    } catch (err) {
        console.error('Resend code failed:', err);
        return res.status(500).json({ message: "Failed to resend code." });
    }
};

/* ---------------------------------------------------------------------------
 * MB-059. Password reset.
 *
 * Before this, a forgotten password was permanent: no self-service recovery,
 * no admin tool, and - as MB-014's note wrongly claimed otherwise - no email
 * fallback either.
 *
 * Shape of the flow, and why:
 *
 *   forgot-password  takes an email, and ALWAYS answers the same thing. It has
 *                    to: a different answer for "no such account" turns this
 *                    endpoint into an account-enumeration oracle against every
 *                    address an attacker cares to try. The cooldown, the
 *                    Google-only case and a failed send all return that same
 *                    sentence too.
 *
 *   reset-password   takes the email, the code and the new password. Scoping
 *                    the lookup by user as well as by code digest is what lets
 *                    wrong guesses be counted per account, and keeps a single
 *                    global guess from ranging over every outstanding code.
 *
 * A successful reset REVOKES EVERY REFRESH TOKEN, as MB-014 does for a password
 * change - whoever forced the reset is signed out everywhere, which is the
 * point of resetting. Unlike MB-014 no replacement token is issued: that caller
 * was already authenticated and this one is not, so they sign in afresh.
 * ------------------------------------------------------------------------- */

/** Per-user cooldown on reset emails, alongside resend-code's. */
const lastResetSentAt = new Map<number, number>();

/**
 * One sentence for every outcome of forgot-password. See the block above.
 */
const FORGOT_PASSWORD_REPLY =
    "If that email has an account, a reset code is on its way.";

/** One sentence for every way a code can fail to be redeemable. */
const INVALID_RESET_CODE = "Invalid or expired reset code.";

/**
 * Should this response carry the code back to the caller?
 *
 * The smoke suite talks to the API over HTTP only and cannot read an inbox, so
 * without this the one path that matters most - a reset that actually works -
 * could not be exercised end to end. It is the same kind of affordance as
 * PUSH_DRY_RUN.
 *
 * THREE conditions, because getting this wrong hands out password resets:
 *   1. PASSWORD_RESET_ECHO=true must be set explicitly. It is deliberately
 *      absent from .env.example - copying that file into a deployment is
 *      exactly how PUSH_DRY_RUN silently disabled production push, and this
 *      flag must never repeat it.
 *   2. NODE_ENV must not be production.
 *   3. The request must come from loopback. A deployed API sits behind
 *      Railway's proxy and never sees 127.0.0.1, so even if the flag were set
 *      there by accident, no remote caller could collect a code.
 */
const resetEchoAllowed = (req: Request): boolean => {
    if (process.env.PASSWORD_RESET_ECHO !== 'true') return false;
    if (process.env.NODE_ENV === 'production') return false;
    const ip = req.ip || '';
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
};

if (process.env.PASSWORD_RESET_ECHO === 'true') {
    console.warn(
        'WARNING: PASSWORD_RESET_ECHO=true - password reset codes will be ' +
        'returned in the forgot-password response to loopback callers. ' +
        'This is for the smoke suite. It must never be set in production.'
    );
}

/**
 * Request a password reset code.
 * POST /api/auth/forgot-password  { email }
 */
export const forgotPassword = async (req: Request, res: Response) => {
    const emailCheck = validateEmail(req.body?.email);

    // A malformed address is refused plainly. This leaks nothing about who has
    // an account - it is a statement about the string, not the database - and
    // telling someone their typo is a typo is worth more than the symmetry.
    if (!emailCheck.ok) {
        return res.status(400).json({ message: emailCheck.message });
    }
    const email = emailCheck.value;

    try {
        const { rows } = await pool.query(
            `SELECT "UserId", "Email", "PasswordHash" FROM "Users" WHERE "Email" = $1`,
            [email]
        );
        const user = rows[0];

        // No such account. Same answer as every other branch.
        if (!user) {
            return res.status(200).json({ message: FORGOT_PASSWORD_REPLY });
        }

        const userId: number = user.UserId ?? user.userid;
        const userEmail: string = user.Email ?? user.email;
        const passwordHash = user.PasswordHash ?? user.passwordhash ?? null;

        // Already sent one a moment ago. Silently do nothing rather than mail
        // them twice - the first code is still valid and still in their inbox.
        const lastSent = lastResetSentAt.get(userId);
        if (lastSent && Date.now() - lastSent < RESEND_COOLDOWN_MS) {
            return res.status(200).json({ message: FORGOT_PASSWORD_REPLY });
        }

        // Google-only account: no password exists to reset. Tell the owner
        // what to do instead; tell the caller nothing different.
        if (passwordHash == null) {
            lastResetSentAt.set(userId, Date.now());
            try {
                await resend.emails.send({
                    from: 'MovieBoxing <verify@noreply.movieboxing.com>',
                    to: userEmail,
                    subject: 'Your MovieBoxing account uses Google',
                    html: generateGoogleOnlyResetHtml(),
                });
            } catch (sendErr) {
                console.error('Google-only reset notice failed to send:', sendErr);
            }
            return res.status(200).json({ message: FORGOT_PASSWORD_REPLY });
        }

        const code = generateResetCode();
        const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS);

        // Only ever one code outstanding per account. Asking again replaces
        // the previous one instead of widening the set an attacker may guess
        // against. Redeemed rows ("UsedAt" set) are left alone - they are the
        // record of when this account's password was last reset.
        await pool.query(
            `DELETE FROM "PasswordResets" WHERE "UserId" = $1 AND "UsedAt" IS NULL`,
            [userId]
        );
        await pool.query(
            `INSERT INTO "PasswordResets" ("UserId", "CodeHash", "ExpiresAt")
             VALUES ($1, $2, $3)`,
            [userId, hashResetCode(code), expiresAt]
        );

        lastResetSentAt.set(userId, Date.now());

        try {
            await resend.emails.send({
                from: 'MovieBoxing <verify@noreply.movieboxing.com>',
                to: userEmail,
                subject: 'Reset your MovieBoxing password',
                html: generateResetEmailHtml(code),
            });
        } catch (sendErr) {
            // The row is already stored, so the code is live even though the
            // email did not go. Nothing useful to say to the caller: a 500
            // here would tell them this address has an account.
            console.error('Password reset email failed to send:', sendErr);
        }

        if (resetEchoAllowed(req)) {
            return res.status(200).json({ message: FORGOT_PASSWORD_REPLY, devCode: code });
        }
        return res.status(200).json({ message: FORGOT_PASSWORD_REPLY });

    } catch (err) {
        console.error('Forgot password failed:', err);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

/**
 * Redeem a reset code and set a new password.
 * POST /api/auth/reset-password  { email, code, password }
 */
export const resetPassword = async (req: Request, res: Response) => {
    const { email, code, password } = req.body ?? {};

    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
        return res.status(400).json({ message: emailCheck.message });
    }

    const normalizedCode = normalizeResetCode(code);
    if (!isResetCodeShaped(normalizedCode)) {
        // Not a code at all. Refused before any query, and with the same
        // sentence a wrong code gets, so shape tells an attacker nothing.
        return res.status(400).json({ message: INVALID_RESET_CODE });
    }

    // Checked before the code is consumed, so a password the rules refuse does
    // not burn the one code the user has.
    const passwordCheck = validatePassword(password);
    if (!passwordCheck.ok) {
        return res.status(400).json({ message: passwordCheck.message });
    }

    const client = await pool.connect();

    try {
        const userRes = await client.query(
            `SELECT "UserId" FROM "Users" WHERE "Email" = $1`,
            [emailCheck.value]
        );
        const user = userRes.rows[0];

        if (!user) {
            return res.status(400).json({ message: INVALID_RESET_CODE });
        }
        const userId: number = user.UserId ?? user.userid;

        const resetRes = await client.query(
            `SELECT "PasswordResetId", "ExpiresAt", "Attempts"
               FROM "PasswordResets"
              WHERE "UserId" = $1 AND "CodeHash" = $2 AND "UsedAt" IS NULL`,
            [userId, hashResetCode(normalizedCode)]
        );
        const reset = resetRes.rows[0];

        // Wrong code, or none outstanding. Charge the miss to whatever code IS
        // outstanding for this account, so guessing has a ceiling. The counter
        // is a column rather than a Map because resendCode's in-memory one
        // empties on every deploy and is per-instance - tolerable for a
        // verification tick, not for a password change.
        if (!reset) {
            const bumped = await client.query(
                `UPDATE "PasswordResets"
                    SET "Attempts" = "Attempts" + 1
                  WHERE "UserId" = $1 AND "UsedAt" IS NULL
                RETURNING "Attempts"`,
                [userId]
            );
            const attempts: number = bumped.rows[0]?.Attempts ?? bumped.rows[0]?.attempts ?? 0;

            if (attempts >= MAX_RESET_ATTEMPTS) {
                // Burn it, so guessing cannot continue against this code.
                await client.query(
                    `DELETE FROM "PasswordResets" WHERE "UserId" = $1 AND "UsedAt" IS NULL`,
                    [userId]
                );
                return res.status(429).json({
                    message: "Too many attempts. Request a new reset code.",
                });
            }
            return res.status(400).json({ message: INVALID_RESET_CODE });
        }

        if (new Date(reset.ExpiresAt ?? reset.expiresat).getTime() <= Date.now()) {
            await client.query(
                `DELETE FROM "PasswordResets" WHERE "PasswordResetId" = $1`,
                [reset.PasswordResetId ?? reset.passwordresetid]
            );
            return res.status(400).json({ message: INVALID_RESET_CODE });
        }

        const hashedPassword = await bcrypt.hash(passwordCheck.value, 12);

        await client.query('BEGIN');
        try {
            // Claim the code first, and only while it is still unused. This
            // UPDATE is what makes it single-use: two requests racing with the
            // same code both reach here, and exactly one gets rowCount 1.
            const claim = await client.query(
                `UPDATE "PasswordResets"
                    SET "UsedAt" = now()
                  WHERE "PasswordResetId" = $1 AND "UsedAt" IS NULL`,
                [reset.PasswordResetId ?? reset.passwordresetid]
            );

            if (claim.rowCount === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: INVALID_RESET_CODE });
            }

            // "IsVerified" is set here as well, deliberately. Redeeming a code
            // that was emailed to this address proves control of the address -
            // which is the only thing verify-email ever proved. Without this,
            // an account that registered, never verified and then forgot its
            // password would reset successfully and still be refused at login
            // with 403, which is a dead end with no way out of it.
            await client.query(
                `UPDATE "Users" SET "PasswordHash" = $1, "IsVerified" = TRUE WHERE "UserId" = $2`,
                [hashedPassword, userId]
            );

            // Every session dies with the old password (MB-014 does the same
            // for a change). Whoever drove the user to reset is signed out.
            await client.query(
                `DELETE FROM "RefreshTokens" WHERE "UserId" = $1`,
                [userId]
            );

            // Any other outstanding code for this account is now pointless.
            await client.query(
                `DELETE FROM "PasswordResets" WHERE "UserId" = $1 AND "UsedAt" IS NULL`,
                [userId]
            );

            await client.query('COMMIT');
        } catch (txErr) {
            await client.query('ROLLBACK');
            throw txErr;
        }

        return res.status(200).json({
            message: "Password updated. Sign in with your new password.",
        });

    } catch (err) {
        console.error('Reset password failed:', err);
        return res.status(500).json({ message: "Internal Server Error" });
    } finally {
        client.release();
    }
};

/**
 * Synchronize Google User (Usually skip verification for Google)
 */
export const syncGoogleUser = async (req: Request, res: Response) => {
    const { token } = req.body;

    if (!token) {
        return res.status(400).json({ message: "Google token is required." });
    }

    // Fail closed. Verifying with no audience would accept tokens issued to
    // any Google OAuth client, so refuse outright rather than check nothing.
    if (googleAudiences.length === 0) {
        console.error('CRITICAL: refusing Google sign-in, no client ids configured.');
        return res.status(503).json({ message: "Google sign-in is not configured on this server." });
    }

    let payload;
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken: token,
            audience: googleAudiences,
        });
        payload = ticket.getPayload();
    } catch (err: any) {
        // Bad signature, expired, or issued to an OAuth client we don't accept.
        console.warn(`Google token rejected: ${err?.message}`);
        return res.status(401).json({ message: "Invalid Google token." });
    }

    try {
        const email = payload?.email;
        const name = payload?.name;

        if (!email) return res.status(400).json({ message: "Email required from Google." });
        if (payload?.email_verified !== true) {
            return res.status(400).json({ message: "Your Google email address is not verified." });
        }

        const checkQuery = `SELECT * FROM "Users" WHERE "Email" = $1`;
        const { rows } = await pool.query(checkQuery, [email.toLowerCase()]);
        
        let user;
        let isNewUser = false;
        if (rows.length > 0) {
            user = rows[0];
        } else {
            isNewUser = true;

            // MB-068. Gate the CREATE, never the sign-in. An account that
            // already exists is somebody logging in, and re-asking their age
            // every time they open the app would be both useless and rude.
            // This is why the check sits inside the `else`, not at the top of
            // the handler next to the token checks.
            if (!isAgeConfirmed(req.body)) {
                return res.status(403).json(ageConfirmationRefusal());
            }

            // Derive a placeholder username from the email prefix. Shared with
            // the Apple path since MB-061; see deriveUniqueUsername.
            const placeholderUsername = await deriveUniqueUsername(email.split('@')[0]);
            const insertQuery = `
                INSERT INTO "Users" ("Email", "DisplayName", "Username", "JoinDate", "PasswordHash", "IsVerified", "AgeConfirmedAt") 
                VALUES ($1, $2, $3, NOW(), NULL, TRUE, NOW()) 
                RETURNING *;
            `; // Google users are auto-verified
            const insertRes = await pool.query(insertQuery, [email.toLowerCase(), name || 'Google User', placeholderUsername]);
            user = insertRes.rows[0];
        }

        const userId = user.UserId || user.userid;
        const accessToken = jwt.sign({ userId, name: user.DisplayName }, process.env.JWT_SECRET!, { expiresIn: '15m' });
        const refreshToken = crypto.randomBytes(40).toString('hex');
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);

        await pool.query(`INSERT INTO "RefreshTokens" ("UserId", "Token", "ExpiresAt") VALUES ($1, $2, $3)`, [userId, refreshToken, expiresAt]);

        return res.status(200).json({
            accessToken,
            refreshToken,
            userId: userId.toString(),
            displayName: user.DisplayName,
            email: user.Email,
            username: user.Username,
            isNewUser: isNewUser
        });
    } catch (err) {
        console.error('Google sync failed:', err);
        return res.status(500).json({ message: "Google Sync failed." });
    }
};

/**
 * POST /api/auth/apple — Sign in with Apple (MB-061).
 *
 * Mirrors syncGoogleUser's contract exactly, so the client's two social
 * buttons behave the same and register.tsx's `isNewUser` prompt works for
 * both. What differs is how the account is found, and it differs for reasons
 * worth stating:
 *
 * - **The key is Apple's `sub`, not the email.** "Hide My Email" issues a
 *   per-app relay address, and the email claim is absent from the identity
 *   token on every sign-in after the first. Matching on email would work until
 *   either of those bit, and then hand the user a second, empty account.
 * - **Email links, once.** If the token carries a verified address that an
 *   account already uses, the Apple id is attached to that account rather than
 *   a duplicate being created. Apple verifies the address, so this is the same
 *   trust the Google path already extends.
 * - **The name arrives once, from the client, and only on first
 *   authorization.** It is not in the token and Apple never sends it again, so
 *   it is persisted at creation and ignored afterwards — an existing account's
 *   display name is not something an unauthenticated request gets to rewrite.
 */
export const syncAppleUser = async (req: Request, res: Response) => {
    const { identityToken, authorizationCode, fullName } = req.body;

    if (!identityToken) {
        return res.status(400).json({ message: "Apple identity token is required." });
    }

    // Fail closed, exactly as the Google path does (MB-047). Verifying with no
    // audience would accept a token issued to any other Apple app.
    if (appleAudiences.length === 0) {
        console.error('CRITICAL: refusing Apple sign-in, no client ids configured.');
        return res.status(503).json({ message: "Sign in with Apple is not configured on this server." });
    }

    let identity;
    try {
        identity = await verifyAppleIdentityToken(identityToken);
    } catch (err: any) {
        console.warn(`Apple token rejected: ${err?.message}`);
        return res.status(401).json({ message: "Invalid Apple token." });
    }

    try {
        const email = identity.email ? identity.email.toLowerCase() : null;

        // 1. The account key.
        const byApple = await pool.query(
            `SELECT * FROM "Users" WHERE "AppleUserId" = $1`,
            [identity.sub]
        );

        let user = byApple.rows[0];
        let isNewUser = false;

        // 2. First time with Apple. Either this person already has an account
        //    under a verified address, or they are new.
        if (!user && email && identity.emailVerified) {
            const byEmail = await pool.query(
                `UPDATE "Users" SET "AppleUserId" = $1 WHERE "Email" = $2 AND "AppleUserId" IS NULL RETURNING *`,
                [identity.sub, email]
            );
            user = byEmail.rows[0];
        }

        // 3. Still nothing: create them.
        if (!user) {
            isNewUser = true;

            // A relay address is a real, deliverable address, so it is stored
            // as the account's email like any other. What it is not is a good
            // username, so the seed falls back to the Apple id when the local
            // part is machine-generated or missing entirely.
            const seed = email && !identity.isPrivateEmail
                ? email.split('@')[0]
                : `fighter_${identity.sub.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
            const placeholderUsername = await deriveUniqueUsername(seed);

            // Apple sends the name to the CLIENT on first authorization only,
            // never in the token, so this is the one chance to keep it.
            const givenName = typeof fullName?.givenName === 'string' ? fullName.givenName.trim() : '';
            const familyName = typeof fullName?.familyName === 'string' ? fullName.familyName.trim() : '';
            const displayName = [givenName, familyName].filter(Boolean).join(' ').slice(0, 100) || 'Apple User';

            // An account with no email at all would be unreachable and
            // unrecoverable, and the column is NOT NULL.
            //
            // Apple sends the email on FIRST authorization only. So this is
            // reached by one specific, reproducible case: the account existed
            // here, was deleted, and Apple was never told - which is exactly
            // what happens while the revocation credentials are unset
            // (MB-061). Apple still considers the app authorized, sends no
            // email, and the user cannot sign up again.
            //
            // The old message here said "please try again", which is advice
            // that cannot work: every retry takes this same branch. The way
            // out is to revoke the app on the device, which makes the next
            // sign-in a first authorization again.
            if (!email) {
                console.warn(
                    `Apple sign-in for unknown user ${identity.sub} carried no email. ` +
                    `Apple still has this app authorized for an account that no longer exists here.`,
                );
                return res.status(400).json({
                    message:
                        "Apple only shares your email the first time you sign in. " +
                        "To start again, open Settings > your name > Sign in with Apple > " +
                        "MovieBoxing, choose Stop Using Apple Account, then sign in again. " +
                        "Or create an account with an email address.",
                });
            }

            // MB-068. Same gate as the Google path, same reason, same place:
            // guarding the create rather than the handler, so returning users
            // sign in untouched.
            if (!isAgeConfirmed(req.body)) {
                return res.status(403).json(ageConfirmationRefusal());
            }

            const insertRes = await pool.query(
                `INSERT INTO "Users" ("Email", "DisplayName", "Username", "JoinDate", "PasswordHash", "IsVerified", "AppleUserId", "AgeConfirmedAt")
                 VALUES ($1, $2, $3, NOW(), NULL, TRUE, $4, NOW())
                 RETURNING *;`,
                [email, displayName, placeholderUsername, identity.sub]
            );
            user = insertRes.rows[0];
        }

        const userId = user.UserId || user.userid;

        // 4. Keep the refresh token so the account can be revoked at Apple's
        //    end when it is deleted, which Apple requires. Best effort by
        //    design: a failure here must not cost the user their sign-in, so
        //    it is logged and stepped over. Skipped entirely until the .p8
        //    credentials are set, which is the unverified half recorded under
        //    MB-061: sign-in works, deletion just cannot tell Apple.
        if (authorizationCode && isAppleServerConfigured()) {
            try {
                const appleRefreshToken = await exchangeAppleAuthorizationCode(
                    authorizationCode,
                    primaryAppleClientId(),
                );
                if (appleRefreshToken) {
                    await pool.query(
                        `UPDATE "Users" SET "AppleRefreshToken" = $1 WHERE "UserId" = $2`,
                        [appleRefreshToken, userId]
                    );
                }
            } catch (exchangeErr: any) {
                console.warn(`Apple code exchange failed for user ${userId}: ${exchangeErr?.message}`);
            }
        }

        const accessToken = jwt.sign({ userId, name: user.DisplayName }, process.env.JWT_SECRET!, { expiresIn: '15m' });
        const refreshToken = crypto.randomBytes(40).toString('hex');
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);
        await pool.query(`INSERT INTO "RefreshTokens" ("UserId", "Token", "ExpiresAt") VALUES ($1, $2, $3)`, [userId, refreshToken, expiresAt]);

        return res.status(200).json({
            accessToken,
            refreshToken,
            userId: userId.toString(),
            displayName: user.DisplayName,
            email: user.Email,
            username: user.Username,
            isNewUser,
        });
    } catch (err) {
        console.error('Apple sync failed:', err);
        return res.status(500).json({ message: "Apple Sign-In failed." });
    }
};

/**
 * Check if a username is already taken.
 * Useful for real-time validation on the registration screen.
 */
export const checkUsername = async (req: Request, res: Response) => {
    const { username } = req.body;

    // 1. Basic Presence Check
    if (!username) {
        return res.status(400).json({ available: false, message: "Username is required." });
    }

    // 2. The same rules register() and updateUser() apply, so the live check
    //    on the client cannot disagree with the eventual write (MB-014).
    const check = validateUsername(username);
    if (!check.ok) {
        return res.status(200).json({
            available: false,
            message: check.message
        });
    }
    const parsedUsername = check.value;

    try {
        // 3. Query Postgres for the username. An existing account's email
        //    address blocks it too: login resolves on one column (MB-049), but
        //    a username that is somebody's email is still confusing.
        const checkQuery = `SELECT "UserId" FROM "Users" WHERE "Username" = $1 OR "Email" = $1`;
        const { rows } = await pool.query(checkQuery, [parsedUsername]);

        if (rows.length > 0) {
            return res.status(200).json({
                available: false,
                message: "This fighter name is already taken."
            });
        }

        // 5. Success - Username is clear
        return res.status(200).json({
            available: true,
            message: "Username is available!"
        });

    } catch (err) {
        console.error('Username check failed:', err);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

export const refresh = async (req: Request, res: Response) => {
    const { refreshToken } = req.body;

    if (!refreshToken) return res.status(401).send("Refresh token required.");

    try {
        // 1. Verify token exists and is not expired
        const query = `
            SELECT rt.*, u."DisplayName" 
            FROM "RefreshTokens" rt
            JOIN "Users" u ON rt."UserId" = u."UserId"
            WHERE rt."Token" = $1 AND rt."ExpiresAt" > NOW() AND u."IsVerified" = TRUE
        `;
        const { rows } = await pool.query(query, [refreshToken]);
        const session = rows[0];

        if (!session) return res.status(403).send("Invalid or expired refresh token.");

        // 2. Generate new Access Token
        const newAccessToken = jwt.sign(
            { userId: session.UserId, name: session.DisplayName },
            process.env.JWT_SECRET!,
            { expiresIn: '15m' }
        );

        res.json({ accessToken: newAccessToken });
    } catch (err) {
        res.status(500).send("Refresh failed.");
    }
};

export const logout = async (req: Request, res: Response) => {
    const { refreshToken } = req.body;

    if (!refreshToken) {
        return res.status(400).json({ message: "Refresh token is required to logout." });
    }

    try {
        // Delete the specific session token
        const deleteQuery = `DELETE FROM "RefreshTokens" WHERE "Token" = $1`;
        const result = await pool.query(deleteQuery, [refreshToken]);

        // Even if the token wasn't found (already deleted), we return 204
        return res.status(204).send();

    } catch (err) {
        console.error('Logout failed:', err);
        return res.status(500).json({ message: "Internal Server Error during logout." });
    }
};
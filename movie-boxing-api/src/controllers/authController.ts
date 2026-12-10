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
    findIdentityConflict,
} from '../utils/helpers.js';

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
 *  HELPER: generates the HTML for the verification email
 */
const generateEmailHtml = (code: string) => {
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>MovieBoxing Verification</title>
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
                                        SIGNING DAY
                                    </h1>
                                    <p style="margin: 20px 0 30px 0; color: #94a3b8; font-size: 14px; line-height: 24px;">
                                        Welcome to MovieBoxing! To step into the arena and start climbing the ranks, please verify your account with the code below:
                                    </p>
                                    
                                    <table border="0" cellpadding="0" cellspacing="0" width="100%">
                                        <tr>
                                            <td align="center" style="background-color: #000000; border: 1px dashed #dc2626; border-radius: 16px; padding: 25px;">
                                                <span style="color: #dc2626; font-size: 42px; font-weight: 900; letter-spacing: 12px; font-family: monospace;">
                                                    ${code}
                                                </span>
                                            </td>
                                        </tr>
                                    </table>

                                    <p style="margin: 30px 0 0 0; color: #475569; font-size: 11px; font-weight: bold; text-transform: uppercase;">
                                        Code expires in 15 minutes
                                    </p>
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
            INSERT INTO "Users" ("Email", "PasswordHash", "DisplayName", "JoinDate", "Username", "IsVerified") 
            VALUES ($1, $2, $3, NOW(), $4, FALSE)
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

            // Derive a placeholder username from the email prefix, matching register's rules
            // (letters, numbers, underscores; 3-50 chars), then append a number until it's free.
            let base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
            if (base.length < 3) base = (base + '_user').slice(0, 40);

            let placeholderUsername: string | null = null;
            for (let suffix = 0; suffix < 50; suffix++) {
                const candidate = suffix === 0 ? base : `${base}${suffix}`;
                const { rows: taken } = await pool.query(
                    `SELECT 1 FROM "Users" WHERE "Username" = $1`,
                    [candidate]
                );
                if (taken.length === 0) {
                    placeholderUsername = candidate;
                    break;
                }
            }
            if (!placeholderUsername) {
                placeholderUsername = `${base.slice(0, 30)}_${crypto.randomInt(100000, 1000000)}`;
            }
            const insertQuery = `
                INSERT INTO "Users" ("Email", "DisplayName", "Username", "JoinDate", "PasswordHash", "IsVerified") 
                VALUES ($1, $2, $3, NOW(), NULL, TRUE) 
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
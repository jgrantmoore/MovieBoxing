import type { Request, Response } from 'express';
import { pool } from '../config/db.js';
import * as bcrypt from 'bcrypt';
import crypto from 'crypto';
import { isProfane, validateUsername, findIdentityConflict } from '../utils/helpers.js';
import { isAppleServerConfigured, primaryAppleClientId, revokeAppleToken } from '../utils/appleAuth.js';

/**
 * Fetch the top 5 movies owned by a user across all active leagues.
 * Used for "Draft Highlights" on the profile or dashboard.
 */
export const getTopPerformingMovies = async (req: Request, res: Response) => {
    // 1. Logic: Use the 'id' query param for viewing others, 
    // or fall back to the logged-in user's ID for their own dashboard.
    const queryId = req.query.id as string;
    const userId = queryId ? parseInt(queryId) : req.user?.userId;

    if (!userId) {
        return res.status(400).send("User ID is required.");
    }

    try {
        // 2. Updated Postgres Query with a CTE for strict deduplication
        const query = `
            WITH UniqueUserMovies AS (
                SELECT DISTINCT ON (m."MovieId")
                    m."MovieId",
                    m."Title",
                    m."BoxOffice",
                    m."InternationalReleaseDate",
                    m."PosterUrl",
                    tm."OrderDrafted",
                    t."TeamName",
                    l."LeagueName"
                FROM "TeamMovies" tm
                JOIN "Movies" m ON tm."MovieId" = m."MovieId"
                JOIN "Teams" t ON tm."TeamId" = t."TeamId"
                JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
                JOIN "Users" u ON t."OwnerUserId" = u."UserId"
                WHERE u."UserId" = $1
                  AND l."EndDate" >= NOW() 
                  AND l."StartDate" <= NOW()
                  AND tm."OrderDrafted" <= 5
                ORDER BY m."MovieId"
            )
            SELECT * 
            FROM UniqueUserMovies
            ORDER BY "BoxOffice" DESC
            LIMIT 5;
        `;

        const { rows } = await pool.query(query, [userId]);

        // 3. Return 200 with empty array if nothing found (standard for lists)
        return res.status(200).json(rows);

    } catch (err) {
        console.error('Database query failed for top movies:', err);
        return res.status(500).send("Internal Server Error");
    }
};

/**
 * Fetch basic profile info for a specific user.
 */
export const getUser = async (req: Request, res: Response) => {
    try {
        // 1. Get the ID from the query string (?id=123)
        const targetUserId = req.query.id;

        if (!targetUserId) {
            return res.status(400).send("User ID is required.");
        }

        // 2. Postgres Query
        const query = `
            SELECT 
                "UserId",
                "Username",
                "JoinDate",
                "DisplayName"
            FROM "Users"
            WHERE "UserId" = $1
        `;

        const { rows } = await pool.query(query, [parseInt(targetUserId as string)]);

        // 3. Handle existence
        if (rows.length === 0) {
            return res.status(404).send("User not found.");
        }

        // Return just the single user object
        return res.status(200).json(rows[0]);

    } catch (err) {
        console.error('Database query failed for getUser:', err);
        return res.status(500).send("Internal Server Error");
    }
};

/**
 * Aggregate stats for a user profile (Total Earnings, Wins, etc.)
 * Only counts STARTER movies toward box office totals and movie counts.
 */
export const getUserStats = async (req: Request, res: Response) => {
    const targetUserId = req.query.id;

    if (!targetUserId) {
        return res.status(400).send("User ID is required.");
    }

    const client = await pool.connect();

    try {
        // 1. Aggregated Global User Stats
        const statsQuery = `
            SELECT 
                u."UserId", u."Username", u."JoinDate", u."DisplayName",
                
                (SELECT COUNT(*) FROM "Teams" WHERE "OwnerUserId" = u."UserId") AS "LeagueCount",
                
                (SELECT COUNT(*) 
                 FROM "TeamMovies" tm 
                 JOIN "Teams" t ON tm."TeamId" = t."TeamId" 
                 WHERE t."OwnerUserId" = u."UserId") AS "MovieCount",
                
                (SELECT COUNT(*) FROM "Leagues" WHERE "LeagueWinnerId" = u."UserId") AS "LeaguesWon",

                -- TotalTrades count
                (SELECT COUNT(*) 
                 FROM "TradeProposals" tp
                 JOIN "Teams" t1 ON tp."ProposingTeamId" = t1."TeamId"
                 JOIN "Teams" t2 ON tp."TargetTeamId" = t2."TeamId"
                 WHERE (t1."OwnerUserId" = u."UserId" OR t2."OwnerUserId" = u."UserId")
                 AND tp."Status" = 'Accepted') AS "TotalTrades",
                
                COALESCE((
                    SELECT SUM(COALESCE(lms."FrozenBoxOffice", m."BoxOffice")) 
                    FROM "Movies" m
                    JOIN "TeamMovies" tm ON m."MovieId" = tm."MovieId" 
                    JOIN "Teams" t ON tm."TeamId" = t."TeamId"
                    -- Brought in Leagues to calculate the snapshot relation
                    JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
                    -- Check if a frozen snapshot exists for the specific end date of this league
                    LEFT JOIN "LeagueMovieSnapshots" lms ON m."MovieId" = lms."MovieId" 
                        AND l."EndDate"::date = lms."SnapshotDate"
                    WHERE t."OwnerUserId" = u."UserId" AND tm."IsStarting" = true
                ), 0) AS "TotalEarnings"
            FROM "Users" u
            WHERE u."UserId" = $1
        `;

        // 2. Recent Leagues with Rank and Activity Status (Kept same as previous update)
        const recentLeaguesQuery = `
            WITH LeagueRankings AS (
                SELECT 
                    t."TeamId", t."OwnerUserId", t."TeamName",
                    l."LeagueId", l."LeagueName", l."StartDate", l."EndDate",
                    RANK() OVER (
                        PARTITION BY l."LeagueId" 
                        ORDER BY COALESCE(SUM(m."BoxOffice"), 0) DESC
                    ) as "PlayerRank",
                    COUNT(*) OVER (PARTITION BY l."LeagueId") as "TotalPlayers"
                FROM "Teams" t
                JOIN "Leagues" l ON t."LeagueId" = l."LeagueId"
                LEFT JOIN "TeamMovies" tm ON t."TeamId" = tm."TeamId" AND tm."IsStarting" = true
                LEFT JOIN "Movies" m ON tm."MovieId" = m."MovieId"
                GROUP BY t."TeamId", l."LeagueId", l."StartDate", l."EndDate"
            )
            SELECT 
                "TeamId", "TeamName", "LeagueId", "LeagueName", "PlayerRank", "TotalPlayers",
                (CURRENT_TIMESTAMP >= "StartDate" AND CURRENT_TIMESTAMP <= "EndDate") AS "LeagueActive"
            FROM LeagueRankings
            WHERE "OwnerUserId" = $1
            ORDER BY "StartDate" DESC
            LIMIT 5
        `;

        const statsRes = await client.query(statsQuery, [targetUserId]);

        if (statsRes.rows.length === 0) {
            return res.status(404).send("User not found.");
        }

        const recentRes = await client.query(recentLeaguesQuery, [targetUserId]);

        const responseData = {
            ...statsRes.rows[0],
            RecentLeagues: recentRes.rows
        };

        return res.status(200).json(responseData);

    } catch (err) {
        console.error('Database query failed for getUserStats:', err);
        return res.status(500).send("Internal Server Error");
    } finally {
        client.release();
    }
};


/**
 * Update user profile details (Display name, Username, or Password).
 * PROTECTED: Requires authenticateToken + requireAuth
 *
 * MB-014 / MB-048. This endpoint used to accept any username with no format,
 * length or uniqueness rules — only a profanity check. That is how an account
 * could take the victim's email address as its username and break their login.
 * It now shares register()'s rules (validateUsername), reports a collision as
 * 409 rather than letting Postgres raise a 500, requires the current password
 * before changing the password, and revokes other sessions when it changes.
 */
export const updateUser = async (req: Request, res: Response) => {
    // 1. Get userId from the verified middleware
    const userId = req.user!.userId;
    const { name, username, password, currentPassword } = req.body;

    if (name && isProfane(name)) {
        return res.status(400).send("Display name contains inappropriate language.");
    }

    if ((userId == 7) && (name || username)) {
        return res.status(403).send("Nick, you have lost naming privileges.");
    }

    // 2. Validate the username with the same rules register() uses.
    let parsedUsername: string | undefined;
    if (username !== undefined && username !== null && String(username).trim() !== '') {
        const check = validateUsername(username);
        if (!check.ok) {
            return res.status(400).send(check.message);
        }
        parsedUsername = check.value;
    }

    const wantsPasswordChange = typeof password === 'string' && password.length > 0;

    if (!name && !parsedUsername && !wantsPasswordChange) {
        return res.status(400).send("No update information provided.");
    }

    const client = await pool.connect();

    try {
        // 3. Load the row we are about to change.
        const existing = await client.query(
            `SELECT "PasswordHash", "Username" FROM "Users" WHERE "UserId" = $1`,
            [userId]
        );

        if (existing.rows.length === 0) {
            return res.status(404).send("User not found.");
        }

        const currentHash = existing.rows[0].PasswordHash ?? existing.rows[0].passwordhash ?? null;
        const currentUsername = existing.rows[0].Username ?? existing.rows[0].username ?? null;

        // 4. A password change has to be proved with the current password.
        //    Google-only accounts have no PasswordHash yet, so there is nothing
        //    to prove — they are setting a first password, not replacing one.
        if (wantsPasswordChange && currentHash) {
            if (!currentPassword) {
                return res.status(400).send("Enter your current password to change it.");
            }
            const matches = await bcrypt.compare(String(currentPassword), currentHash);
            if (!matches) {
                return res.status(403).send("Current password is incorrect.");
            }
        }

        // 5. Uniqueness, so a collision is a clear 409 instead of a 500 from
        //    UQ_Users_Username / UQ_Users_Email.
        if (parsedUsername && parsedUsername !== currentUsername) {
            const conflict = await findIdentityConflict({
                username: parsedUsername,
                excludeUserId: userId,
            });
            if (conflict) {
                return res.status(409).send("This fighter name is already taken.");
            }
        }

        const updateFields: string[] = [];
        const values: any[] = [];
        let paramIndex = 1;

        if (name) {
            updateFields.push(`"DisplayName" = $${paramIndex++}`);
            values.push(name);
        }
        if (parsedUsername) {
            updateFields.push(`"Username" = $${paramIndex++}`);
            values.push(parsedUsername);
        }
        if (wantsPasswordChange) {
            const hashedPassword = await bcrypt.hash(password, 12);
            updateFields.push(`"PasswordHash" = $${paramIndex++}`);
            values.push(hashedPassword);
        }

        values.push(userId);
        const query = `
            UPDATE "Users"
            SET ${updateFields.join(', ')}
            WHERE "UserId" = $${paramIndex}
        `;

        // 6. The write, plus session revocation, as one transaction.
        let newRefreshToken: string | undefined;

        await client.query('BEGIN');
        try {
            const result = await client.query(query, values);

            if (result.rowCount === 0) {
                await client.query('ROLLBACK');
                return res.status(404).send("User not found.");
            }

            if (wantsPasswordChange) {
                // Every outstanding refresh token dies with the old password,
                // then this caller gets a fresh one so the device it is signing
                // in from stays signed in. Other devices have to log in again.
                await client.query(`DELETE FROM "RefreshTokens" WHERE "UserId" = $1`, [userId]);

                newRefreshToken = crypto.randomBytes(40).toString('hex');
                const expiresAt = new Date();
                expiresAt.setDate(expiresAt.getDate() + 30);

                await client.query(
                    `INSERT INTO "RefreshTokens" ("UserId", "Token", "ExpiresAt") VALUES ($1, $2, $3)`,
                    [userId, newRefreshToken, expiresAt]
                );
            }

            await client.query('COMMIT');
        } catch (txErr) {
            await client.query('ROLLBACK');
            throw txErr;
        }

        return res.status(200).json({
            message: "User updated successfully.",
            ...(parsedUsername ? { username: parsedUsername } : {}),
            ...(newRefreshToken ? { refreshToken: newRefreshToken } : {}),
        });

    } catch (err: any) {
        // Backstop: the uniqueness check above races, so the constraint can
        // still fire. Report it as the collision it is, not a 500.
        if (err?.code === '23505') {
            const constraint = String(err.constraint || '');
            if (constraint === 'UQ_Users_Email') {
                return res.status(409).send("That email address is already in use.");
            }
            return res.status(409).send("This fighter name is already taken.");
        }

        console.error('Update failed:', err);
        return res.status(500).send("Internal server error.");
    } finally {
        client.release();
    }
};

/**
 * DELETE /api/user — close the caller's account (MB-023).
 *
 * App Store guideline 5.1.1(v) requires an app that creates accounts to let
 * people delete them in-app, and GDPR expects it independently.
 *
 * ANONYMIZE, NOT ERASE — decided by Grant on 2026-12-09. Everything personal
 * goes; everything the user's leaguemates depend on stays. A hard delete would
 * take the user's teams and picks with it, which breaks a live league for the
 * people who did not leave: standings would change retroactively, films would
 * vanish from the board mid-season, and a snake draft would lose a seat.
 *
 * What goes:
 *   - email, username and display name, replaced with unguessable placeholders
 *   - the password hash
 *   - every refresh token, so all devices are signed out at once
 *   - pending verification codes and saved draft plans, which are personal
 *   - the link from any contact request to the person who sent it
 *
 * What stays, deliberately:
 *   - their teams, their picks and their league memberships, now owned by an
 *     anonymous row, so other players' leagues keep working
 *
 * WHAT THIS DOES NOT HANDLE, and is MB-055: a league whose admin leaves keeps
 * pointing at the anonymized row, so nobody can administer it; the departing
 * team's films stay on its roster instead of returning to the pool; and a
 * deletion during a live draft goes through and leaves a seat nobody can use.
 * Those are fairness problems for the other players rather than privacy ones,
 * which is why the privacy half ships first.
 */
export const deleteUser = async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    const { currentPassword, confirm } = req.body ?? {};

    // Deliberate, typed confirmation. The JWT alone proves who is asking, not
    // that they meant to do something irreversible.
    if (confirm !== 'DELETE') {
        return res.status(400).json({
            message: 'Send confirm: "DELETE" to close the account.',
            field: 'confirm',
        });
    }

    const client = await pool.connect();
    let inTransaction = false;

    try {
        const { rows } = await client.query(
            'SELECT "PasswordHash", "AppleRefreshToken" FROM "Users" WHERE "UserId" = $1',
            [userId]
        );
        if (rows.length === 0) {
            return res.status(404).json({ message: 'Account not found.' });
        }

        const passwordHash = rows[0].PasswordHash ?? rows[0].passwordhash;
        // MB-061. Captured before the row is anonymized, used after the commit.
        const appleRefreshToken: string | null = rows[0].AppleRefreshToken ?? rows[0].applerefreshtoken ?? null;

        // Re-authenticate, exactly as the profile update does (MB-014). An
        // account that only ever signed in with Google has no password to
        // check; the access token is the only proof available there, and it is
        // short-lived, so requiring one would lock those users out of deleting
        // their own account.
        if (passwordHash) {
            if (!currentPassword || typeof currentPassword !== 'string') {
                return res.status(400).json({
                    message: 'Enter your current password to close your account.',
                    field: 'currentPassword',
                });
            }
            const ok = await bcrypt.compare(currentPassword, passwordHash);
            if (!ok) {
                return res.status(403).json({
                    message: 'That password is not correct.',
                    field: 'currentPassword',
                });
            }
        }

        // Unguessable, so nobody can register the placeholder ahead of time to
        // collide with it or to impersonate a closed account. Email and
        // username are both NOT NULL and uniquely constrained, so they have to
        // be replaced rather than cleared.
        const suffix = crypto.randomBytes(5).toString('hex');
        const placeholderUsername = `deleted_${userId}_${suffix}`;
        // .invalid is reserved by RFC 2606 and can never be a real address.
        const placeholderEmail = `deleted-${userId}-${suffix}@deleted.invalid`;

        await client.query('BEGIN');
        inTransaction = true;

        await client.query(
            `UPDATE "Users"
                SET "Email" = $2,
                    "Username" = $3,
                    "DisplayName" = 'Former Player',
                    "PasswordHash" = NULL,
                    "IsVerified" = false,
                    -- MB-061. Both must go. Leaving "AppleUserId" behind would
                    -- let the same Apple account sign straight back into the
                    -- tombstone, since that column is how the Apple path finds
                    -- a user; cleared, a later sign-in correctly starts a new
                    -- account. The refresh token is read above, before this
                    -- runs, so it can still be revoked at Apple's end.
                    "AppleUserId" = NULL,
                    "AppleRefreshToken" = NULL
              WHERE "UserId" = $1`,
            [userId, placeholderEmail, placeholderUsername]
        );

        // Signs out every device, including this one.
        await client.query('DELETE FROM "RefreshTokens" WHERE "UserId" = $1', [userId]);
        await client.query('DELETE FROM "VerificationCodes" WHERE "UserId" = $1', [userId]);
        await client.query('DELETE FROM "DraftPlans" WHERE "UserId" = $1', [userId]);
        // MB-050. This row is ANONYMIZED, not deleted, so the ON DELETE CASCADE
        // on "UserPushTokens" never fires - the devices would otherwise keep
        // receiving pushes for an account the user believes is closed.
        await client.query('DELETE FROM "UserPushTokens" WHERE "UserId" = $1', [userId]);
        // Keep the support thread, drop the person it points at.
        await client.query('UPDATE "ContactRequests" SET "UserId" = NULL WHERE "UserId" = $1', [userId]);

        await client.query('COMMIT');
        inTransaction = false;

        console.log(`Account closed: UserId ${userId} anonymized as ${placeholderUsername}`);

        // MB-061. Apple requires an app offering Sign in with Apple to revoke
        // the token when the account is deleted.
        //
        // Deliberately AFTER the commit, and deliberately unable to fail the
        // request. The user asked to close their account; the account is
        // closed. If Apple is unreachable, or the server credentials are not
        // configured, the right outcome is a closed account and a loud log
        // line — not a 500 that tells someone their deletion failed when it
        // did not, and not a rollback that resurrects it.
        if (appleRefreshToken) {
            if (!isAppleServerConfigured()) {
                console.warn(
                    `Apple revocation SKIPPED for UserId ${userId}: server credentials not configured. ` +
                    'Set APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY.'
                );
            } else {
                try {
                    await revokeAppleToken(appleRefreshToken, primaryAppleClientId());
                    console.log(`Apple token revoked for closed account UserId ${userId}`);
                } catch (revokeErr: any) {
                    console.error(`Apple revocation FAILED for UserId ${userId}: ${revokeErr?.message}`);
                }
            }
        }

        return res.status(200).json({
            message: 'Your account is closed. Your teams stay in their leagues under a former-player name so the other players keep their season.',
        });
    } catch (error: any) {
        if (inTransaction) {
            try { await client.query('ROLLBACK'); } catch { /* already gone */ }
        }
        // A placeholder collision is essentially impossible, but say something
        // useful rather than a bare 500 if one ever happens.
        if (error.code === '23505') {
            console.error(`Account close conflict for UserId ${userId}: ${error.detail}`);
            return res.status(409).json({ message: 'Could not close the account just now. Please try again.' });
        }
        console.error(`Account close failed for UserId ${userId}: ${error.message}`);
        return res.status(500).json({ message: 'Could not close the account.' });
    } finally {
        client.release();
    }
};

/**
 * MB-050: register this device for push notifications.
 *
 * POST /api/user/push-token   { token, platform?, timeZone? }
 *
 * Upserts on "Token", which is what makes a shared handset safe. If someone
 * logs out and a colleague logs in on the same phone, that phone reports the
 * same Expo token; without the re-point, the previous account would keep
 * receiving pushes about a stranger's leagues. ON CONFLICT moves it.
 *
 * The client calls this AFTER login and whenever the token changes - never at
 * launch before a user exists, which is the mistake MB-015 removed.
 */
export const savePushToken = async (req: Request, res: Response) => {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Not authenticated.' });

    const { token, platform, timeZone } = req.body ?? {};

    if (typeof token !== 'string' || token.trim().length === 0) {
        return res.status(400).json({ message: 'A push token is required.', field: 'token' });
    }
    const trimmed = token.trim();

    // Expo tokens have a fixed shape. Rejecting anything else keeps junk and
    // raw FCM/APNs tokens out of a table whose whole contract is "these can be
    // handed to Expo's push API".
    if (!/^Expo(nent)?PushToken\[[^\]]+\]$/.test(trimmed)) {
        return res.status(400).json({
            message: 'That is not an Expo push token.',
            field: 'token',
        });
    }
    if (trimmed.length > 255) {
        return res.status(400).json({ message: 'Push token is too long.', field: 'token' });
    }

    const platformValue =
        platform === 'ios' || platform === 'android' ? platform : null;

    // A bad timezone is stored as NULL rather than refused: it only costs the
    // user correctly-timed release reminders, and refusing would also cost them
    // trade and draft pushes, which do not depend on it.
    let timeZoneValue: string | null = null;
    if (typeof timeZone === 'string' && timeZone.length > 0 && timeZone.length <= 64) {
        try {
            new Intl.DateTimeFormat('en-US', { timeZone });
            timeZoneValue = timeZone;
        } catch {
            console.warn(`[push] rejected unknown timezone from user ${userId}: ${timeZone}`);
        }
    }

    try {
        await pool.query(
            `INSERT INTO "UserPushTokens" ("UserId", "Token", "Platform", "TimeZone")
             VALUES ($1, $2, $3, $4)
             ON CONFLICT ("Token") DO UPDATE
                SET "UserId"     = EXCLUDED."UserId",
                    "Platform"   = COALESCE(EXCLUDED."Platform", "UserPushTokens"."Platform"),
                    "TimeZone"   = COALESCE(EXCLUDED."TimeZone", "UserPushTokens"."TimeZone"),
                    "LastSeenAt" = now()`,
            [userId, trimmed, platformValue, timeZoneValue]
        );
        return res.json({ success: true });
    } catch (err) {
        console.error('Error saving push token:', err);
        return res.status(500).json({ message: 'Could not save the push token.' });
    }
};

/**
 * MB-050: unregister a device.
 *
 * DELETE /api/user/push-token   { token }
 *
 * Called on logout. Scoped to the caller's own tokens, so knowing someone
 * else's token string is not enough to unsubscribe them.
 */
export const deletePushToken = async (req: Request, res: Response) => {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Not authenticated.' });

    const { token } = req.body ?? {};
    if (typeof token !== 'string' || token.trim().length === 0) {
        return res.status(400).json({ message: 'A push token is required.', field: 'token' });
    }

    try {
        const { rowCount } = await pool.query(
            `DELETE FROM "UserPushTokens" WHERE "Token" = $1 AND "UserId" = $2`,
            [token.trim(), userId]
        );
        return res.json({ success: true, removed: rowCount ?? 0 });
    } catch (err) {
        console.error('Error deleting push token:', err);
        return res.status(500).json({ message: 'Could not remove the push token.' });
    }
};

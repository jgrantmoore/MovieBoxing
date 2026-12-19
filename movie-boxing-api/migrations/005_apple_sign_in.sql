-- MB-061: Sign in with Apple.
--
-- App Review guideline 4.8 requires an app that offers a third-party login to
-- also offer one that limits collection to name and email, lets the user keep
-- the email private, and does not track. MovieBoxing ships Google sign-in and
-- nothing else, so it is not currently allowed to ship.
--
-- Two columns on "Users", both nullable, no backfill, no changes to anything
-- that exists. Safe to run on a live database: ALTER TABLE ... ADD COLUMN with
-- no default does not rewrite the table, and the unique index is built over a
-- column where every existing row is NULL.
--
-- NOT YET APPLIED anywhere.
--
-- DEPLOY ORDER (MB-062): this is the SECOND migration waiting for production.
-- 004 and 005 both have to be applied BEFORE `develop` merges to `main`,
-- because the merge is the deploy — Railway releases on push, so code that
-- expects these columns starts serving the moment the merge lands.

BEGIN;

-- ---------------------------------------------------------------------------
-- Users."AppleUserId"
-- ---------------------------------------------------------------------------
-- Apple's `sub` claim: stable for one user and one developer team, and the
-- only identifier that is actually dependable here.
--
-- Email is NOT the key, which is where this departs from the Google path.
-- Apple's "Hide My Email" issues a per-app relay address, and the email claim
-- is absent from the identity token on later sign-ins. Matching on email would
-- therefore work until a user changed that choice and then quietly hand them a
-- second account holding none of their teams.
--
-- Email is still used, once: to LINK an Apple sign-in to an account that
-- already exists under a verified address, so somebody who registered with a
-- password and later taps the Apple button lands in their own account rather
-- than a new one.
ALTER TABLE public."Users" ADD COLUMN IF NOT EXISTS "AppleUserId" character varying(255);

-- Partial, so the many NULLs do not collide. One Apple account, one user.
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_Users_AppleUserId"
    ON public."Users" ("AppleUserId")
    WHERE "AppleUserId" IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Users."AppleRefreshToken"
-- ---------------------------------------------------------------------------
-- Apple requires an app offering Sign in with Apple to revoke the token when
-- the user deletes their account, and revocation needs a token to revoke. It
-- is obtained once, by exchanging the authorization code at first sign-in, and
-- read exactly once more, by DELETE /api/user (MB-023).
--
-- Nullable on purpose and in more than one way: accounts that predate this,
-- accounts that never used Apple, and Apple sign-ins where the exchange failed
-- or the server credentials are not configured. A missing token must never
-- block a deletion — the account still closes, and the revocation is what is
-- skipped.
ALTER TABLE public."Users" ADD COLUMN IF NOT EXISTS "AppleRefreshToken" text;

COMMIT;

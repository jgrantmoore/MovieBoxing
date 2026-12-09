-- Found while dumping the production schema (migrations/000_baseline_schema.sql):
-- "Users" has NO unique constraint on "Email" or "Username". Only the application
-- checks for duplicates, and only in register() — updateUser() does not check at all.
--
-- Consequences today:
--   * updateUser can set your username to another account's username, or to another
--     account's EMAIL ADDRESS. login() matches with
--         WHERE "Email" = $1 OR "Username" = $1
--     and then uses rows[0], so the victim can be locked out of their own login
--     when the squatting row is returned first.
--   * The register() duplicate check has a race window with no database backstop.
--   * syncGoogleUser picks a free username by querying first, which is likewise racy.
--
-- NOT YET APPLIED anywhere. Run the checks first; all three must return zero rows.
-- Expect to find real duplicates here — resolve them by renaming accounts before
-- adding the constraints, and tell the affected users.

-- Check 1: duplicate usernames (case-sensitive, as the app stores them lowercased)
SELECT "Username", COUNT(*), array_agg("UserId")
FROM "Users"
GROUP BY "Username"
HAVING COUNT(*) > 1;

-- Check 2: duplicate emails
SELECT "Email", COUNT(*), array_agg("UserId")
FROM "Users"
GROUP BY "Email"
HAVING COUNT(*) > 1;

-- Check 3: a username that squats on somebody else's email address
SELECT u."UserId" AS squatter, u."Username", v."UserId" AS victim
FROM "Users" u
JOIN "Users" v ON v."Email" = u."Username" AND v."UserId" <> u."UserId";

-- Apply once all three checks are clean:
BEGIN;

-- 000_baseline_schema.sql empties search_path for the rest of the psql session,
-- so set it explicitly: this file must work standalone and when chained after it.
SET search_path = public;

ALTER TABLE "Users" ADD CONSTRAINT "UQ_Users_Username" UNIQUE ("Username");
ALTER TABLE "Users" ADD CONSTRAINT "UQ_Users_Email" UNIQUE ("Email");

COMMIT;

-- Not included deliberately: a UNIQUE on "Movies"("TMDBId"). getMovieData /
-- createMovieFromTMDBId can race and insert the same TMDB id twice, but existing
-- rows must be de-duplicated and their "TeamMovies" references repointed first.
-- Tracked as MB-034.

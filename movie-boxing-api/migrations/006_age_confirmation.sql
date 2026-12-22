-- MB-068: record that an account holder confirmed they are 13 or older.
--
-- WHAT THIS IS NOT. It is not a date of birth, and that is deliberate. The
-- app asks a single yes/no confirmation at sign-up, the same question that was
-- already on the email registration screen, and this column records that the
-- question was asked and answered. Grant chose the confirmation over a
-- date-of-birth picker on 2026-12-20; the reasoning, including where that is
-- weaker under the amended COPPA Rule, is in MB-068 in docs/BACKLOG.md. Read
-- it before "improving" this into a birthday field - storing less here is the
-- decision, not an oversight.
--
-- ONE nullable column on "Users", no backfill, no changes to anything that
-- exists. Safe on a live database: ALTER TABLE ... ADD COLUMN with no default
-- does not rewrite the table.
--
-- NULL MEANS "NEVER ASKED", AND THAT IS A REAL STATE, not a bug to clean up.
-- The 29 accounts on production predate the question entirely. They are
-- grandfathered deliberately (Grant's call, 2026-12-20): the gate applies to
-- new sign-ups, so the backlog entry records that every pre-2026-12-20 account
-- is unverified rather than pretending otherwise. If that is ever revisited,
-- the fix is a prompt at next launch, NOT a backfill - writing NOW() into
-- these rows would manufacture a confirmation nobody ever gave.
--
-- APPLIED to production 2026-12-20, before the 13+ code reached `main`, and to
-- development. Verified 2026-12-22 by reading information_schema on both.
--
-- DEPLOY ORDER: apply this BEFORE the code that reads it reaches production.
-- Railway releases on push to `main`, so the merge IS the deploy (AGENTS.md).
-- Unlike 005 the ordering here is soft - the API only ever writes this column
-- and never reads it back, so code-before-migration fails sign-up rather than
-- corrupting anything. Apply it first regardless.

BEGIN;

-- ---------------------------------------------------------------------------
-- Users."AgeConfirmedAt"
-- ---------------------------------------------------------------------------
-- When the user confirmed they are at least 13. A timestamp rather than a
-- boolean so the record says WHEN the question was answered: if the threshold
-- or the wording ever changes, the rows answered under the old wording can be
-- told apart from the new ones. A boolean would lose that and could not be
-- recovered.
--
-- timestamptz, not timestamp. Everything else here is NOW() on a server whose
-- timezone is not guaranteed, and a compliance record that cannot be placed on
-- a real timeline is worth noticeably less.
ALTER TABLE public."Users"
    ADD COLUMN IF NOT EXISTS "AgeConfirmedAt" timestamptz;

COMMENT ON COLUMN public."Users"."AgeConfirmedAt" IS
    'When the user confirmed they are 13 or older at sign-up (MB-068). NULL means the question was never asked - true for every account created before 2026-12-20. Not a date of birth, and must not be backfilled.';

COMMIT;

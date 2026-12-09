-- MB-004: database-level guarantees that back the draft-pick fix.
-- pickMovie now serializes picks with SELECT ... FOR UPDATE on the league row;
-- these constraints make duplicates impossible even from other write paths
-- (assignMovie, replaceMovie, trades).
--
-- NOT YET APPLIED. Run the checks first; both must return zero rows.
-- If they return rows, resolve those duplicates by hand before adding the constraints.

-- Check 1: the same movie on more than one roster in a league
SELECT "LeagueId", "MovieId", COUNT(*)
FROM "TeamMovies"
GROUP BY "LeagueId", "MovieId"
HAVING COUNT(*) > 1;

-- Check 2: two movies in the same roster slot of a team
SELECT "TeamId", "OrderDrafted", COUNT(*)
FROM "TeamMovies"
GROUP BY "TeamId", "OrderDrafted"
HAVING COUNT(*) > 1;

-- Apply once both checks are clean:
BEGIN;

-- 000_baseline_schema.sql empties search_path for the rest of the psql session,
-- so set it explicitly: this file must work standalone and when chained after it.
SET search_path = public;

-- INITIALLY DEFERRED (checked at COMMIT) because acceptTrade swaps two movies with
-- two separate UPDATEs; between them the same movie briefly sits on both teams.
ALTER TABLE "TeamMovies"
    ADD CONSTRAINT "UQ_TeamMovies_League_Movie" UNIQUE ("LeagueId", "MovieId")
    DEFERRABLE INITIALLY DEFERRED;

-- INITIALLY DEFERRED as well: swapMovies exchanges two rows' OrderDrafted in a
-- single UPDATE, and Postgres checks a non-deferred unique constraint row by row,
-- so the swap would trip it halfway through.
ALTER TABLE "TeamMovies"
    ADD CONSTRAINT "UQ_TeamMovies_Team_Slot" UNIQUE ("TeamId", "OrderDrafted")
    DEFERRABLE INITIALLY DEFERRED;

COMMIT;

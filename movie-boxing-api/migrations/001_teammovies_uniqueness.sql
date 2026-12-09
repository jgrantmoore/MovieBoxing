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

-- INITIALLY DEFERRED (checked at COMMIT) because acceptTrade swaps two movies with
-- two separate UPDATEs; between them the same movie briefly sits on both teams.
ALTER TABLE "TeamMovies"
    ADD CONSTRAINT "UQ_TeamMovies_League_Movie" UNIQUE ("LeagueId", "MovieId")
    DEFERRABLE INITIALLY DEFERRED;

-- DEFERRABLE so the single-statement slot swap in swapMovies (which updates two
-- rows' OrderDrafted at once) doesn't trip the constraint mid-statement.
ALTER TABLE "TeamMovies"
    ADD CONSTRAINT "UQ_TeamMovies_Team_Slot" UNIQUE ("TeamId", "OrderDrafted")
    DEFERRABLE INITIALLY IMMEDIATE;

COMMIT;

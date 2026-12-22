# Movie Boxing — Code Review Backlog

*Review date: 2026-12-08 · Scope: `movie-boxing-api` (Express/Postgres), `MovieBoxingApp` (Expo), `movie-boxing` (Next.js) · Reviewed against the working tree on `main`, including the uncommitted mobile changes.*

> **Design and interface work lives in [UI-BACKLOG.md](UI-BACKLOG.md)** (`UI-0NN`), opened
> 2026-12-14. This file stays the single source of truth for correctness - bugs, security,
> data integrity, release blockers. One exception, by accident of timing: **MB-060** (the
> ads look out of place) was filed here first and stayed here.
>
> **One correctness finding is recorded but NOT yet filed as an `MB-0NN` item.** It came
> out of the December 2026 review of the leagues page and is written up in
> [UI-BACKLOG.md §4](UI-BACKLOG.md#4-working-notes); it wants a number here when someone
> picks it up:
> - a failed leagues fetch renders as **"No leagues found"** - there is no error state, so
>   an outage looks the same as an empty account.
>
> The second finding, hard-coded `STARTING_SLOTS = 5`, **was fixed on 2026-12-17** as part
> of UI-001 and never needed a number. It was worse than its summary: not only was 5 wrong
> where every league starts 3, but it keyed on `OrderDrafted` rather than `IsStarting`, so
> bench picks counted toward "Team Total" and were badged "STARTER".
>
> **Before trusting a green build on `MovieBoxingApp`:** `tsc`, `eslint`, `jest` and CI all
> pass on trees that cannot build, and `expo export` does not run the Xcode codegen phase.
> [UI-BACKLOG.md §4](UI-BACKLOG.md#4-working-notes) has the checks that actually hold and
> the `xcodebuild` command to run.

## 1. Summary

| Package | Health | Notes |
|---|---|---|
| **API** | 🔴 Needs urgent work | Several endpoints that change rosters have **missing or broken authorization**. Draft picks are not concurrency-safe. Google sign-up is broken. Ops/test endpoints are public. No input validation, rate limiting, tests or schema in the repo. |
| **Mobile** | 🟠 Functional, with gaps | Core flows work. It calls two endpoints that don't exist (resend code, push token), shows wrong errors on registration, has no account deletion (App Store blocker), and reminder notifications are wiped across teams. 4 TypeScript errors. |
| **Web** | 🟠 Partly broken / legacy | Access tokens are never refreshed (users are logged out after ~15 min), Google sign-in hits a nonexistent endpoint, and a **TMDB API token is hard-coded in client pages**. Has critical advisories on `next`/`next-auth`. |

**Top 5 risks**
1. **Any logged-in user can rewrite any team's roster** (`/teams/assign-movie`, `/teams/swap`) or **steal movies through a forged trade** (`/trades/create`). → MB-001, MB-002
2. **Anyone can start or restart any league's draft** and reorder it (`/drafts/start`). → MB-003
3. **Double-tapping "draft" can award extra picks** or duplicate a movie (no locking or unique constraint). → MB-004
4. **Account security:** email verification can be bypassed and brute-forced, and every new Google user gets the username `"0"` (the second one fails). → MB-005, MB-006
5. **Leaked secret:** a TMDB bearer token is committed in three web pages. → MB-007

## Progress

**P0 fixes applied in the working tree (2026-12-08; not yet committed or deployed):**
- **MB-001:** `assignMovie` requires the league admin and a valid slot. `swapMovies` requires the team owner. `/teams/swap` and `/teams/replace` now use `requireAuth`.
- **MB-002:** `createTrade` requires the caller to own `ProposingTeamId`, rejects self-trades, and coerces IDs to numbers.
- **MB-003:** `startDraft` requires auth and the league admin, refuses if the draft has already started or finished, and validates `newOrder` (every team, orders 1..N). Raw errors are no longer echoed to the client.
- **MB-004:** `pickMovie` validates and writes inside one transaction under `SELECT … FOR UPDATE` on the league row, and requires `IsDrafting`. DB uniqueness constraints are in `movie-boxing-api/migrations/001_teammovies_uniqueness.sql` — **not yet applied**: run the duplicate checks in that file first.
- **MB-005:** `register` no longer issues tokens; `/auth/refresh` only serves verified users. Codes come from `crypto.randomInt`, and older codes are invalidated when a new one is sent. 5 failed verify attempts burn the outstanding codes (429). `/auth/resend-code` is now routed, with a 60 s cooldown. *(Attempt counters are in-memory: per instance, reset on restart.)*
- **MB-006:** Google sign-up builds a valid, unique username from the email prefix (bounded loop), requires `email_verified`, and logs failures.
- **MB-007:** The legacy web pages holding the TMDB token are deleted (`leaderboard`, `release-order`, `leagues/old`, `MovieCardOld`, `MovieHeader`), and the token is **rotated** — the old one now returns 401 from TMDB. The old token is still in git history, which is harmless now that it is revoked.
- **MB-008:** `/movies/local-box-office-update`, `/movies/test-profane` and `/leagues/snapshot` require an admin (new `requireAdmin` middleware; set `ADMIN_USER_IDS`). The sync is single-flight and the endpoint returns JSON.

**Verified on staging (2026-12-09).** All eight were exercised against the deployed development API and its own database with `npm run seed:dev && npm run smoke:p0` (`movie-boxing-api/scripts/smoke-p0.mjs`): 23 assertions, all passing. Before the fixed code was deployed the same suite failed 16 of them, so the tests do discriminate.

**MB-047 fixed (2026-12-09), on `develop` only.** `/api/auth/sync-google` now verifies against an explicit list of accepted OAuth client ids (`GOOGLE_CLIENT_IDS`, web + iOS), and **fails closed** with 503 if none is configured rather than verifying with no audience. Rejections return 401 instead of 500. Verified on staging: missing, malformed and forged tokens are all refused and issue no session (27 assertions pass); the fail-closed path was verified locally with the ids unset, which logs CRITICAL at startup and returns 503.

> ### ✅ Shipped to production 2026-12-09
> `main` is at the merge commit carrying all of `develop`. `GOOGLE_CLIENT_IDS` was set in production **before** the deploy, so the fail-closed check passes and Google sign-in keeps working.
>
> Verified against `api.movieboxing.com` after the deploy, read-only: `/health` 200; `/teams/swap`, `/teams/replace`, `/drafts/pick`, `/drafts/start`, `/movies/test-profane` and `/movies/local-box-office-update` all 401 without a token; `/auth/sync-google` returns 400 for a missing token and **401, not 503**, for a bad one; `/movies/search?q=dune` returns results, confirming the rotated TMDB key works. The website redeployed and `/leaderboard`, `/release-order` and `/leagues/old` now 404, so no page serves the old token any more.
>
> **MB-007 done:** the TMDB token is rotated. The old token returns 401 from TMDB, and the new one is set in both Railway environments and the local `.env`. It is the same TMDB account, a new token.

**MB-014, MB-049 and the rest of MB-048 fixed (2026-12-09), on `develop` only — not deployed.**
- One shared validator (`validateUsername` / `validateEmail` / `findIdentityConflict` in `src/utils/helpers.ts`) is now the only place the username and email rules live. `register`, `updateUser` and `checkUsername` all call it, so the live availability check on the client can no longer disagree with the eventual write.
- **MB-014:** `updateUser` applies those rules, requires `currentPassword` before changing the password (except for a Google-only account setting its first one), returns **409** on a collision instead of a bare 500, deletes every `RefreshTokens` row on a password change, and hands the calling device a replacement token so only the *other* devices are signed out. `register` and `updateUser` both catch Postgres `23505` as a backstop for the race the pre-check leaves open.
- **MB-049:** `login` decides which column to resolve — an identifier containing `@` is looked up in `"Email"` only, anything else in `"Username"` only — and refuses rather than guessing if more than one row ever comes back.
- **Mobile:** `profile/edit.tsx` collects the current password (shown only while a new one is being typed), stores the replacement refresh token so the device stays signed in, and shows the API's message instead of a blanket "Failed to update profile."
- **Verified:** the smoke suite grew from 32 to **50 assertions**, all passing against the new code run locally against the development database (`SMOKE_BASE=http://localhost:7071/api npm run smoke:p0`). 18 of those are new, covering the username rules, the current-password requirement, refresh-token revocation, the 409, and login resolution by email and by username. The same suite was not run against the deployed development API, which still has the old code; the squatting probe described under MB-048 was, and it succeeded there.
- **Left to do:** deploy to the development environment and re-run the suite against it, then production. The mobile change needs an app build before password changes work from the current store build — see the warning in MB-014.

**MB-009, MB-012 and MB-013 fixed (2026-12-09), on `develop` only - not deployed.**
- **MB-009:** `acceptTrade` now re-verifies, at accept time and under `FOR UPDATE` on both `TeamMovies` rows, that each team still holds its side of the trade; asserts `rowCount === 1` on both halves of the swap and rolls back otherwise; checks the two teams are still in the same league; and declines a stale proposal instead of leaving it pending. The auto-decline is scoped to the league through the proposing team (`declinePendingTradesForMovies` in `utils/helpers.ts`), where it previously matched `MovieId` alone and declined unrelated trades in every other league. The same helper now runs when a movie leaves a roster any other way - `replaceMovie` and `clearRosterSlot`, which is also wrapped in a transaction now.
- **MB-013:** `replaceMovie` validates that `Slot` is a whole number and within `StartingNumber + BenchNumber`. It does not require the slot to be occupied: that would block refilling a slot the admin had cleared, so the bug (an out-of-range slot *adding* a movie) is fixed without changing the product rule. Auth and the slot check also moved ahead of the TMDB lookup, because `getMovieData` inserts the movie row as a side effect, so the old order let a caller who owned nothing write rows into `"Movies"`.
- **MB-012:** `updateLeague` names its returned columns and reports `isPrivate` instead of `RETURNING *`. The other read paths (`getLeague`, `getLeagueInfo`, `searchLeagues`) were checked and already mapped the hash to `isPrivate` without returning it, so this was the only leak, exactly as the item described.
- **Verified:** 72 assertions pass (up from 50), run against this code locally against the development database. **The pre-fix failure was reproduced first**, by stashing the fix: rival proposed movie 8 for admin's movie 14, the admin cleared the slot holding movie 8, and accepting the now-stale proposal returned **200 "Trade successful"** - admin's movie 14 disappeared from the league entirely and admin received movie 8, which was on no roster. With the fix, clearing the slot declines the proposal (`declinedTrades: 1`) and accepting it returns 404.
- The 409 backstop inside `acceptTrade` is no longer reachable over HTTP, since both roster-departure paths decline the proposal first. It was verified directly by forcing a declined proposal back to `Pending` in the database: accept returned **409**, the rosters were unchanged, and the proposal was declined again.
- **The cross-league scoping is covered too.** The seed gained two drafted leagues, "Crossover A" and "Crossover B", which deliberately hold the same movies as each other (`UQ_TeamMovies_League_Movie` is per-league, so one movie may sit on rosters in several leagues). The suite proposes the same trade in both, accepts it in A, and asserts B's proposal is still pending and B's rosters are untouched. Stashing the fix turns exactly that one assertion red — "TradeId 3 was wrongly declined" — so the test discriminates.

**MB-010 and MB-011 fixed (2026-12-09), on `develop` only - not deployed.**
- **MB-011:** `LEAGUE_STANDINGS_SQL` in `services/leagueService.ts` is now the single definition of what a team has scored - starters only, frozen box office where a snapshot exists and the live figure otherwise, ties broken by released starters then `TeamId` so the order is total. `getLeaderboard` uses it verbatim as its `TeamTotals` CTE and the settle job crowns `standings[0]`, so the leader shown all season and the eventual winner cannot disagree. A tie on box office is logged when it is broken.
- **MB-011 catch-up:** the job selects `"EndDate"::date < CURRENT_DATE AND "LeagueWinnerId" IS NULL` instead of leagues that ended exactly yesterday, so it is safe to run late, twice or by hand, and one missed night no longer strands a league without a winner. Each league is settled in its own transaction. (`CURRENT_DATE` is the database's timezone, not the cron's `America/New_York`; for a catch-up job a day of slack does not matter, and it is strictly better than the old exact-match - see MB-036.)
- **MB-010:** `leaguePhase` in `utils/helpers.ts` derives `open → drafting → active → finished` from one row, and the endpoints ask it rather than each reading the booleans. `createTeam` and `deleteTeam` are open-phase only; `updateLeague` freezes `StartingNumber`, `BenchNumber`, `StartDate` and `PreferredReleaseDate` once a draft has begun and all dates once the league is settled, while renaming stays allowed throughout. `createTeam` also caps a league at `MAX_TEAMS_PER_LEAGUE` (20, a guard rail rather than a product rule) and bounds the team name at 2-100 characters.
- **The orphan rows are handled:** nothing has a foreign key pointing at `"Teams"`, so a plain `DELETE` silently left `"TeamMovies"` and `"TradeProposals"` behind. `deleteTeam` now declines that team's pending trades and clears its roster rows in one transaction. Real foreign keys are still MB-029.
- **Mobile:** the Front Office "Delete Team" button takes a `canLeaveLeague` prop (default `true`) and is disabled with an explanation once the draft has started, matching what the API will now allow.
- **Verified:** 96 assertions pass (up from 72). Stashing the fixes turns **10** of them red, each for its own reason - most tellingly `the crowned winner IS the leaderboard leader -> winner=2 leader=1`, the MB-011 disagreement caught in the act, and `a newcomer cannot join a league that has drafted -> 201`, which is MB-010 letting someone into a drafted league.
- The seed grew to support this: a `drifter` user in no league (the only way to test a newcomer joining), a `Spare Lobby` open league (the suite starts `Draft Night`'s draft, so the happy paths of joining and leaving needed somewhere untouched), and two ended leagues whose box office is rigged so starters-only and bench-included pick different winners. See `movie-boxing-api/seed/README.md`.

**MB-016, MB-017 and half of MB-015 fixed (2026-12-09), on `develop` only - not deployed.**
- **MB-017:** `register` was the last endpoint in `authController` still answering errors with a bare text body while its success was JSON, which is exactly why the client's `response.json()` threw and showed "The arena is unreachable." for a taken username. It now returns `{ message }`, plus `field: 'username' | 'email'` on a collision so the screen can point at the offending input. On the client, `readBody` in `src/api/client.ts` reads a body once and copes with either shape, and `apiRequest`/`putRequest` now surface a JSON body's `message` instead of throwing its braces at the user - which improves error text across every screen, not just this one.
- **MB-016:** login routes an unverified account to the verify step. The API already answered 403 with the `userId`; the app showed the message and stopped, and since the verify UI was reachable only in the moments after registering - and registering again returns 409 - anyone who closed the app before entering the code was locked out permanently. Login now offers "Verify Now" and pushes to `/register?verifyUserId=<id>`, which enters the existing verify step directly; its cancel link goes back to login rather than revealing an empty register form.
- The verify step still lives inside `register.tsx` behind a route param rather than becoming its own screen. Extracting it means unpicking a render tree shared by three modes, which belongs with the MB-038 split, not here.
- **MB-015 (half):** `/auth/resend-code` has been routed since MB-005, so the client call now reaches something real. It used to say "Sent!" whatever happened, because `fetch` does not throw on 404; it now reports what the server said, including the 60-second cooldown.
- **Verified:** 105 assertions pass (up from 96). Stashing the fix turns 6 red, including `...as JSON, not text -> body: This fighter name is already taken.` - the text body that made the client throw, caught directly. Two assertions also pin the contracts the client now depends on: the 403 carrying `userId`, and `resend-code` answering in JSON.

**MB-018 and MB-019 fixed (2026-12-09), on `develop` only - not deployed.**
- **MB-019, state and storage can no longer disagree.** The API client used to delete the three SecureStore keys itself and return, leaving the React `session` object intact: the UI went on showing a logged-in user while every request left without a token. It now emits through `src/utils/authEvents.ts` and `AuthProvider` runs its own `logout()`, so one path owns both.
- **MB-019, an outage is not a sign-out.** Any non-OK refresh response logged the user out, so a 500 or a bad gateway signed everybody out *and* discarded their refresh token. Only 401/403 - the server actually rejecting the credentials - is terminal now, at startup and in the client; anything else keeps the session and lets the next request try again.
- **MB-019, refresh is single-flight.** `apiRequest` and `putRequest` each had their own copy of the refresh logic, so a screen firing four requests that all 401'd sent four refreshes, and the loser of that race wrote a stale token over the winner's. Both now share one `refreshAccessToken()` with an in-flight promise.
- **MB-018:** `loginWithGoogle` returned `void`, so `result.isNewUser` was always `undefined` and the prompt never appeared - a new Google user was stuck with the placeholder username built from their email prefix. It returns `{ isNewUser, username, cancelled }` now (the API has always sent `isNewUser`; the client threw it away). The prompt also works from the **login** screen, which creates accounts just as readily as register did and had no prompt at all, and it pre-fills the API's placeholder so the suggestion is already known to be free.
- **Verified, with an honest limit.** 110 assertions pass (up from 105), but all of them are server-side: four new ones pin the contract MB-019 now rests on - a garbage refresh token gives 403, a missing one 401, a logged-out one 403, and none of them 5xx. **The client behaviour itself is reviewed, not exercised.** The mobile package has no test runner at all (no jest, no test script, no tests), so there is nowhere to assert that a 500 keeps the session or that four concurrent 401s produce one refresh. That is MB-030, and these two items are a good argument for it.

**MB-024 done and closed (2026-12-19), on `develop` only - not deployed. The Android half is now MB-065 (P4), parked by decision.**
- **UMP consent now runs before anything else**, via `AdsConsent.gatherConsent()`, which requests a fresh info update and shows the form only where one is required - so it is a no-op outside the EEA and UK. A consent failure is caught and does **not** stop the SDK initializing: losing personalization is better than losing ads entirely.
- **The order is consent, then ATT, then initialize**, which is Google's own guidance and was not what the code did.
- **Both prompts moved off first launch.** The ATT prompt and the ads SDK now wait for a session, so they arrive after someone has signed in and seen the app rather than on a cold start. Nothing visible is delayed: ads only render inside the logged-in tabs.
- **The notification prompt moved to where it means something** - joining or creating a league. It used to fire at the very first launch, before the user had an account, a league, or any film with a release date. **iOS shows that prompt once, ever**, so asking at the wrong moment does not merely annoy; it spends the single chance on a question the user has no reason to say yes to.
- **The `alert()` on simulator launch was already gone**, removed by MB-015's rewrite of `notifications.ts`; only a comment explaining it remains.
- **Two small bugs fixed in passing** in `JoinLeagueModal`: the early returns for "league locked" and "password required" left `joining` true, so the button stayed stuck; and the catch replaced the API's reason with "check your password", which is often not the problem (a taken team name, a full league). Same fault MB-017 fixed on the register screen.
- **Android app ID left alone, by decision.** Grant: *"I am not focused on Android right now and might never release to it."* `androidAppId` still equals `iosAppId` (`~5384495053`) in `app.json`. AdMob issues one app ID per app per platform, so this is almost certainly wrong - but it cannot be verified without the AdMob account and cannot matter until an Android build ships. **If Android is ever released, this is the first thing to check.** That is why the item is ◐ and not 🟡.
- **Honest limit on verification:** `tsc`, lint and the 31 mobile tests are clean, and `AdsConsent.gatherConsent` is confirmed present in `react-native-google-mobile-ads` 16.5.0. But **the consent form itself was not displayed** - it needs a native build plus either an EEA IP or a debug-geography test device registered in AdMob. The flow is reviewed, not exercised. Worth running once on a real device before any release that serves ads in Europe.
- **UPDATE 2026-12-18, and it changes the conclusion: the form was never going to display, for anyone.** It was run with the geography forced to EEA, and AdMob answered `no form(s) configured for the input app ID`. **No consent message is published in the AdMob console**, so there is nothing for any build to show, and UMP's own `canRequestAds` came back **true** - meaning the pre-fix behaviour in the EEA was no form, no consent, ads served. The ad requests are now gated on that flag (two surfaces, not one: `InlineAd` **and** the `BannerAd` in `AppTabBar`), `delayAppMeasurementInit` is on, and the forced-geography affordance is checked in. The remaining step is in the AdMob console, not this repo. Full account in the MB-024 item.
- **UPDATE 2026-12-19: message published, form verified, blocker cleared.** The form displays on a forced-EEA device and ads hold off until it is answered. One correction worth carrying: `canRequestAds` returns **true whether the user accepts or declines** — it means "the consent question is settled", not "the user agreed", because a decline still permits non-personalized ads. The gate is about not requesting ads *before* the form is answered, which is what was actually broken.

**MB-025 fixed (2026-12-09), on `develop` only - not deployed. In scope under MB-042's "major bugs only" rule.**
- **The refresh that never happened.** The `jwt` callback compared `token.exp` - which is the **NextAuth session's** expiry, 30 days - against now, and then returned the token unchanged on both branches. So the API access token, which lasts 15 minutes, was never refreshed: after a quarter of an hour every call came back 401 and `SessionGuard` signed the user out. Web users were being logged out roughly four times an hour.
- **The expiry is now read off the access token itself** rather than assuming 15 minutes, so the number lives in one place (the API). We cannot verify the token - the secret is the API's - and do not need to; the API verifies it on every request, and all we want is when to refresh. Refresh fires a minute early so an in-flight request cannot race it.
- **The 401/403 rule from MB-019 applies here too**, deliberately: only the API actually rejecting the refresh token ends the session. A 500 or an unreachable API returns the token untouched and retries next request, because otherwise a brief outage logs out every web user at once.
- **Google sign-in had never worked.** It posted `{email, name}` to `/users/sync-google`; the route is `/auth/sync-google` and the API wants the Google **ID token**, which it verifies against its configured client ids (MB-047). It now sends `account.id_token`. **It must stay the token** - sending a bare email would let anyone who claims an address sign in as its owner, which is precisely what MB-047 exists to refuse.
- **Config step this exposes, not a code bug:** the web `GOOGLE_CLIENT_ID` must also appear in the API's `GOOGLE_CLIENT_IDS`, or the API rejects the token with 401 "Invalid Google token" - correctly. Documented in `movie-boxing/.env.example`. **Verified already satisfied in production on 2026-12-13:** the website service's `GOOGLE_CLIENT_ID` (`...vv3voe1`) is one of the two ids in the API service's `GOOGLE_CLIENT_IDS`, so no config change is needed - this sat on the pending list and was already done.
- **Verified against the live API:** the expiry is read correctly (15.0 minutes, matching what the API issues), a refresh returns a usable token (`/leagues/my` -> 200), the refresh token is preserved since the API does not rotate it, a dead refresh token sets `RefreshAccessTokenError`, a missing one does too, and an unparseable access token reads as "refresh needed" rather than being trusted. `next build` and `tsc` are both clean.
- **One measurement that looked like a bug and was not:** refreshing immediately after login returns a byte-identical token. A JWT is a pure function of its claims, and `iat`/`exp` are whole seconds - so same-second refreshes produce the same string. Three seconds later the expiry moves. Worth writing down so nobody else chases it.

**MB-023 fixed (2026-12-09), on `develop` only - not deployed. Anonymize, as decided.**
- **`DELETE /api/user`**, acting only on the authenticated caller - no id parameter, so there is no way to aim it at anyone else. Requires `confirm: "DELETE"` typed exactly, plus the current password when the account has one. A Google-only account has no password to check, so the access token is the only proof available; requiring one would lock those users out of closing their own account, which is the opposite of what the guideline asks.
- **What goes:** email, username and display name, replaced with unguessable placeholders (`deleted_<id>_<random>` and `deleted-<id>-<random>@deleted.invalid`); the password hash; every refresh token, so all devices sign out at once; pending verification codes and saved draft plans. Contact requests keep their text with the link to the person removed.
- **What stays, deliberately:** teams, picks and league memberships, now owned by a row called "Former Player". A hard delete would rewrite the standings and take films off the board for people who did not leave. **Verified**: closing an account that held five teams across five leagues left all five intact with their picks, and league 2 still loads with three teams and the right totals.
- **The privacy pages said more than the product did.** The web one promised deletion "on request" when there was no way to do it. Both now describe what actually happens, including the part people would otherwise be surprised by - that the teams stay, and why.
- **A side effect worth knowing about:** closing an account used to make the development database permanently un-seedable. The seed refuses to run if it finds a user outside `@seed.test`, and an anonymized account is `@deleted.invalid`, so it read our own tombstone as real data. `.invalid` is reserved by RFC 2606 and only our anonymizer writes one, so the guard now allows it. Hit this for real on 2026-12-09, testing the endpoint.
- **Verified:** 140 smoke assertions, up from 124. The new 16 cover every refusal path (unauthenticated, no confirmation, wrong-case confirmation, missing password, wrong password), that a refused deletion changes nothing, that the closed account cannot log in and its refresh tokens are dead, and that the league it played in survives with the departed owner shown as a former player.
- **Not handled, and filed as MB-055:** a league whose admin leaves still points at the tombstone, so nobody can administer it; the departing team's films stay on a dead roster instead of returning to the pool; and a deletion during a live draft goes through and leaves a seat nobody can use.

**MB-027 partly done (2026-12-09), on `develop` only - not deployed. The API is clean; the rest cannot be fixed by upgrading.**
- **API: 7 production advisories to 0**, including the critical `proxy-addr` - which matters more than usual this week, since MB-026's `trust proxy` setting runs through it. All seven were transitive with real fixes available, so `npm audit fix` resolved them with **no change to any direct dependency**: the lockfile moved, `package.json` did not. Verified after: build, 124 smoke assertions, 11 socket assertions, all green.
- **Web: 13 to 6**, criticals 3 to 2. The useful part was `next` 16.1.6 to **16.5.1**, which npm reports as `isSemVerMajor: false` - a minor upgrade that clears one critical and two highs (`postcss`, `sharp`). It typechecks and `next build` succeeds on it.
- **REVERTED on 2026-12-13: the mobile `npm audit fix` broke the app.** It nested `react-native` **0.86.3 inside** `react-native` 0.81.5, and Metro's codegen then died on `VirtualViewExperimentalNativeComponent.js`, a file that exists only in the newer copy: `Unable to determine event arguments for "onModeChange"`. The app would not start.
  - **It shipped because nothing checked it.** Typecheck, lint, 35 tests and CI all passed on the broken tree, because **none of them run Metro**. Only bundling does, and nothing bundled until the first attempt to put the app on a phone - eleven commits later. Every layer was verified except the one that builds the app.
  - **Bisected, not assumed:** `main` and `ad5131a` have no nested copy; `41509b2` and everything after it do. That commit touched only the lockfile, so `MovieBoxingApp/package-lock.json` was restored from `ad5131a` and reinstalled with `npm ci`. The API half of `41509b2` is untouched and still good.
  - **Fixed structurally:** `npx expo export --platform ios` is now a step in the mobile CI job - the only check there that exercises codegen. Verified locally first: a 7.13 MB bundle, exit 0.
  - **The honest cost:** mobile advisories go back to **71** (2 critical, 16 high, 53 moderate). The right trade; the app building is worth more than 18 fewer transitive advisories that npm cannot fix without downgrading the SDK.
- **What that pass had claimed - 68 to 53, and that is where it stops.** The remaining highs are all in the Expo toolchain, and npm's suggested remedies are **downgrades**: `expo` 54.0.38 to 52.0.49 (two SDK majors back), `socket.io-client` 4.8.4 to 4.2.0, `expo-router` 6.0.24 to a mis-tagged "58.0.35". `npm audit fix --force` here would wreck the app to satisfy a report. Several of the rest (`tar`, `image-size`, `postcss`, `brace-expansion`) are build-time only.
- **What is left needs a decision, not a command.** The two remaining web criticals are `next-auth` and `@auth/core`, both semver-major - and both are the packages **MB-025** is about and **MB-042** may retire. Upgrading them is the same piece of work as fixing web auth, so it should follow the keep-or-retire call rather than precede it.
- **Not done: Dependabot or Renovate.** Worth adding now that CI exists (MB-030), but a bot filing PRs against three lockfiles is only useful once someone has decided who triages them.

**MB-022 fixed (2026-12-09), on `develop` only - not deployed. It was two bugs, and the second one was invisible.**
- **The preference, as the item describes.** No client sent `ReleasePreference`, so search always filtered on the international date while the draft validated against the league's own `PreferredReleaseDate`. The API now reads the window *and* the preference off the league from `LeagueId`, so a client cannot widen its own search or drift out of step with the draft.
- **Demonstrated with a real film.** *Mission: Impossible - The Final Reckoning* is US 2025-05-23, international 2025-05-17. In a US-preference league starting 2025-05-18 it is draftable - and search used to hide it. Across 12 films checked, 8 had different dates under the two preferences, by up to 16 days.
- **There were THREE copies of the release-date logic**, not one missing parameter: search computed a date live, `getMovieData` computed one on insert, and the nightly sync recomputed one. Their fallback chains differed, so for a film with sparse release data they gave different answers. One shared `selectReleaseDates` now.
- **The second bug: every stored release date was a day early.** `new Date(usReleaseDate)` was passed for a Postgres `date` column, and node-postgres serialises a Date using the LOCAL calendar day - so on a US-timezone machine a TMDB date of `2026-12-18T00:00:00.000Z` was written as `2026-12-17`. Measured: **14 of 14 seeded films stored exactly one day early**, which is why search and the draft still disagreed even after unifying the logic. Railway runs in UTC, so production looked fine while any locally run seed or sync quietly poisoned the development database.
- The change-detection comparison in the nightly sync had the same flaw in the opposite direction (wrong for a *positive* UTC offset), so it now goes through the same helper as the write.
- **Verified:** 124 smoke assertions, up from 118. Reverting just the write fix turns the new date-agreement assertion red with `Avengers: Doomsday: 2026-12-18 vs 2026-12-17`. Before: 0 of 14 films agreed between search and storage; after: 14 of 14.
- **A note on MB-020:** its client-side `parseReleaseDateLocal` is robust to this either way, since it reads the first ten characters of whatever the API sends. But until this fix the API was sending a day-early date, so reminders were landing a day early for a second, unrelated reason.
- Filed **MB-053**: a film TMDB knows no date for is recorded as released today. All three copies did that; the behaviour is preserved rather than endorsed, and now says so in one place.

**MB-026 partly done (2026-12-09), on `develop` only - not deployed. Found something worse on the way: MB-052.**
- **Rate limiting is in** (`express-rate-limit`, `src/middleware/rateLimit.ts`), sized by what abuse *costs* rather than one global number: email-sending endpoints strictest (10 per 15 min), TMDB-backed search next (40/min), auth moderate (20/min), a generous 1000/min backstop over the rest.
- **The auth limiter counts FAILURES only.** A successful login is not abuse and should not spend a household's budget; a wrong password is the thing worth slowing. This makes the number a guess-rate cap instead of a cap on using the app.
- **`trust proxy` is set deliberately**, because the limiter keys on `req.ip`. Wrong in one direction and every user shares one bucket, so one noisy client throttles everybody; wrong in the other and a client spoofs `X-Forwarded-For` to dodge the limit. One hop when a platform is detected, none when run directly. It is printed at boot along with the CORS list and the socket mode.
- **CORS is an allowlist** (`CORS_ORIGINS`, defaulting to movieboxing.com), with localhost allowed outside production. **A request with no `Origin` is still allowed, and must be** - the native apps send none, and CORS does not apply to them at all. Refusing those would break every phone while protecting nobody.
- **Sockets:** the leftover `test_event` is gone; the handshake verifies a JWT when one is sent; `joinDraft` validates the id (`joinDraft({})` used to create a room literally named `league_[object Object]`), checks the league exists, and caps rooms per socket. Both clients now send their token.
- **The membership gate is BUILT AND TESTED but switched OFF** (`SOCKET_REQUIRE_AUTH`). The rooms carry `{lastPick, nextPick, isFinished}`, while a guest can already read a whole league over HTTP - which I took for a leak, proved live against a private drafted league, and filed as MB-052. **Grant closed that as intended**: "private" governs who may join, not who may look. So there is nothing for the gate to protect and it stays off **by design, not pending**; it is kept as a tested option in case leagues ever gain members-only content.
- **Verified live:** 118 smoke assertions (up from 110) and 11 socket assertions, all passing. With the gate turned on, 4 more pass: an anonymous handshake is rejected, an invalid token is rejected, a member joins, and a non-member is refused with `user 4 is not in league 1`.
- **Rate limiting is not a brute-force defence** and is not claimed as one - per-IP limiting cannot be, since attackers rotate IPs and an office NAT shares a bucket. Per-account lockout is **MB-051**.
- **The smoke suite now needs `RATE_LIMIT_AUTH_MAX=200`** to run, because it deliberately produces dozens of failed auth attempts. That is documented in its header. The limiter is still exercised, against the username-check endpoint, which has its own budget.

**MB-020 and MB-021 fixed (2026-12-09), on `develop` only - not deployed.**
- **MB-020 was three faults.** The blanket cancel is the one the item names: `updateTeamPickNotifications` cancelled *every* movie reminder and rescheduled one team's, so a user in three leagues kept only the last league they opened. `teamId` was already being written into each reminder's data - it just was not being read - so cancelling selectively needed no new tagging.
- The `{}` case from pull-to-refresh is fixed at both ends: the function returns early with no team id, and the call site no longer invents an empty team.
- **The "needs verification" note was right, and understated.** Release dates arrive from a Postgres `date` column as UTC midnight, so `new Date(...)` gave the evening *before* in any US timezone. A 4 July release scheduled its "day before at 9am" reminder on **2 July** - a day earlier than intended, two days before the film opened. `parseReleaseDateLocal` now reads the calendar parts off the string, which lands on the right day in any timezone.
- **Verified, and this time the client is actually tested.** 15 new tests. Against the old scheduler they fail 5 in UTC and **8 in `America/Los_Angeles`**, including `Expected: 4, Received: 3` for the release month and `Expected: 3, Received: 2` for the reminder day. The fixed version passes 15/15 in UTC, Los Angeles and Tokyo.
- **MB-021:** `Promise.all` over four endpoints meant one failure - trade history, say - left `leagueInfo` null while `if (loading || !leagueInfo)` kept the spinner up for ever, with an alert and no retry. Now `Promise.allSettled`: the league request is the only essential one, the other three degrade to empty tabs, and a genuine failure gets an error screen with Try Again. Partial failures are logged rather than alerted, because pull-to-refresh would pop an alert every time.
- **MB-021 is reviewed, not tested.** It is inline component logic and there is still no renderer in the test setup - the component-test gap already listed under MB-030.

**MB-030 started (2026-12-09), on `develop` only - not deployed. First tests and first CI in this repo.**
- **Every package typechecks green.** The 4 mobile errors are fixed: `renderItem` destructured an `array` property `FlatList` does not provide (so `totalTeams` always took its fallback - the branch was dead), `defaultType` was typed `string` and widened the preset union when used as an index, and `justifySpaceBetween` was not a style key at all.
- **`justifySpaceBetween` was REMOVED, not corrected.** React Native ignored the invalid key entirely, so deleting it keeps today's layout exactly. The backlog said it "should be `justifyContent`" - applying that would change the layout, which cannot be verified from here. If space-between was the intent, that is a deliberate visual change to make and look at.
- **A test runner, and tests for the session logic that had none.** `jest-expo` with the `@/*` alias mapped; `npm test` in `MovieBoxingApp`. 16 tests across `authEvents` and the API client, covering exactly what MB-019 changed: a 401 refreshes once and retries with the *new* token, a 403 or a missing token ends the session, **a 500 or a dropped network does not**, and concurrent 401s send one refresh. Plus `readBody` against JSON, plain text, empty and malformed bodies (MB-017).
- **The single-flight test was proved to discriminate:** commenting out the in-flight promise turns it red with `Expected: 1, Received: 4` - four screens, four refreshes, which is the race it was written for.
- **Mobile lint is at zero errors** (was 11) and is therefore *enforced* in CI. Fixed: the duplicate `LeagueData` interface (two declarations silently merged), 8 unescaped entities, and a `forwardRef` component with no display name.
- **CI:** `.github/workflows/ci.yml`, one job per package, each with its own lockfile cache. Enforced: API typecheck + build, mobile typecheck + lint + tests, web typecheck. Reported but not enforced: web lint, which has 52 errors (mostly `no-explicit-any`).
- **Web typechecking had a trap worth naming.** `tsconfig.json` includes `.next/types/**/*.ts`, which `next build` generates and wants checked - but stale output there reports errors for code that is not in the repository. A local checkout was reporting three missing modules for the pages MB-007 deleted while CI, with no `.next`, was clean. A source-only `tsconfig.typecheck.json` now makes the two agree.
- **The smoke suite is NOT in CI.** `scripts/smoke-p0.mjs` is the real integration suite (110 assertions against a live API and database), but it needs a Postgres it may wipe plus a TMDB key, so it cannot run on a pull request without secrets and a throwaway database. It stays a manual pre-deploy step. Standing up that database is the main thing left here, with web lint.

**Migrations 001 and 002 applied to production (2026-12-09).** All six checks returned zero rows immediately before applying, in the same psql session. The database now has `UQ_TeamMovies_League_Movie` and `UQ_TeamMovies_Team_Slot` (both `DEFERRABLE INITIALLY DEFERRED`) and `UQ_Users_Email` / `UQ_Users_Username` (immediate).

The deferred pair was then exercised on staging, which carries the identical constraints: a trade is proposed and accepted end to end. `acceptTrade` swaps the two movies with two separate UPDATEs, so between them the requested movie sits on **both** teams in the same league — a transient violation of `UQ_TeamMovies_League_Movie` that only survives because the constraint is deferred. The smoke suite now covers this (32 assertions), so making either constraint immediate would fail loudly rather than breaking trades in production. `assignMovie` and `replaceMovie` delete the slot before inserting inside a transaction, so neither constraint affects them.

To roll back:

```sql
ALTER TABLE "TeamMovies" DROP CONSTRAINT "UQ_TeamMovies_League_Movie";
ALTER TABLE "TeamMovies" DROP CONSTRAINT "UQ_TeamMovies_Team_Slot";
ALTER TABLE "Users" DROP CONSTRAINT "UQ_Users_Email";
ALTER TABLE "Users" DROP CONSTRAINT "UQ_Users_Username";
```

**MB-059 built (2026-12-14), on `develop` only - not deployed. The first auth
route added since MB-015, and the last dead end in the login flow.**
- **`POST /auth/forgot-password` and `POST /auth/reset-password`**, plus
  `app/(auth)/forgot-password.tsx` and a "Forgot Password?" link on `login.tsx`.
  A forgotten password was permanent before this: no self-service route, no
  admin tool, and - as MB-014's note claimed otherwise and MB-059 corrected - no
  email fallback either.
- **The code is typed into the app, not clicked in a link.** Same shape as the
  verification code the user has already met, so nothing waits on universal
  links being configured or on the legacy web app (MB-042). Eight characters
  from a 30-character alphabet, not six digits: a wrong verification code ticks
  an account as verified, a wrong *reset* code hands over the account, and the
  attempt counter lives in a column rather than in the `Map` that
  `VerificationCodes` uses and that empties on every deploy.
- **One answer for every outcome of `forgot-password`** - real address, unknown
  address, Google-only account, inside the cooldown, failed send. A different
  answer for any of them turns the endpoint into an account-enumeration oracle.
  The suite asserts the messages are byte-identical, not merely both 200.
- **A successful reset revokes every refresh token** (as MB-014 does for a
  change) and issues no replacement, since the caller has proved only that they
  can read the inbox. It also sets `IsVerified = TRUE`: redeeming an emailed
  code proves what `verify-email` proves, and without it an unverified account
  that forgot its password would reset successfully and still be refused at
  login with 403.
- **Verified:** migration `004` applied to the development database and checked
  structurally; the smoke suite went 152 → **176 assertions with 175 passing**
  (24 new, all green), and the API's unit tests 33 → **60**. The one failure is
  MB-022's TMDB date assertion, which compares a search for `Avengers` against
  the seeded movies and today has no overlap to compare - unrelated to this
  change and data-dependent by construction.
- **`PASSWORD_RESET_ECHO` is a local-only test affordance** and must never be
  set in a deployment: it returns the code to the caller so an HTTP-only suite
  can test a reset that works. Guarded three ways (flag, non-production
  `NODE_ENV`, loopback caller) and deliberately absent from `.env.example`.

## 2. Backlog

Priorities: **P0** security, data integrity, core-flow breakage, **or blocking the first App
Store submission** · **P1** functional bugs · **P2** maintainability and hardening · **P3**
cleanup and polish. Effort: S ≤ ½ day, M ≈ 1–2 days, L ≥ 3 days.

> **The meaning of P0 changed on 2026-12-17, at Grant's instruction: release blockers are
> now P0, not P1.** They were P1 before, which was fine while the app was TestFlight-only
> and nothing was blocked. Going to App Review makes the distinction matter, so the
> blockers were re-rated and two new ones filed. **The release gate is: every P0 clear.**
>
> The P0 items standing between here and submission are **MB-024**, **MB-056**, **MB-061**,
> **MB-062** and, in the other file, **UI-008** ([UI-BACKLOG.md](UI-BACKLOG.md)). *(UI-008
> went back to P1 on 2026-12-19; MB-024 and MB-056 are done. See the running count below.)* MB-061 was found
> on 2026-12-17 and was in neither backlog, because both are organised around defects and
> it is a policy gate: nothing is broken, the app is simply not allowed to ship as it is.
>
> **MB-024 is closed (2026-12-19).** It was the one of the five that could not be fixed
> from this repository: the 2026-12-18 run showed no consent message was published in
> AdMob, so no form could display for anyone. Grant published it, and the re-run shows the
> form appearing and ads holding off until it is answered. Grant dropped the P0 rating the
> same day, and the Android app ID that had kept the item part-done moved to **MB-065**
> (P4) once he confirmed Android is not planned - so this is 🟡 and done, not ◐.
>
> **Verifying MB-024's US-states message on 2026-12-19 turned up MB-063**, filed the same
> day: UMP reports `privacyOptionsRequirementStatus: REQUIRED` on both the EEA and the
> US-states path, and the app had no control that reopens the form. **Fixed the same day**
> and verified in all three geographies, so it is 🟡 rather than open - it needs a deploy
> like everything else on `develop`, not more work.
>
> **MB-056 is built as of 2026-12-19** and verified in all four states, including fail
> open. It ships inert and is armed from a Railway variable later - read the rollout note
> in the item before setting a floor.
>
> **BUILD 9 UPLOADED TO APP STORE CONNECT, 2026-12-21 21:15.** `1.0.0 (9)`, built from
> `develop` at `d895509` (identical in code to `main` at `d15bd09`), submission
> `55f710ff-90f6-46e1-b737-42b598750019`, status `finished` against ASC App ID
> `6762702231`. Confirmed the two ways failure mode 3 requires: the log carries
> `✔ Submitted your app to Apple App Store Connect!`, and `eas submit:list` independently
> reports `finished`.
>
> **Why build 9 exists.** One change over build 8: the draft search row printed
> `movie.release_date` raw, so a result read `2027-06-30T00:00:00.000Z`. Fixed in
> `a65c5d3`. Nothing else in the mobile app differs.
>
> **Verified before submitting**, since Apple can expire a TestFlight build but never
> delete one: entitlement `aps-environment: production` (not the APNs sandbox),
> `api.movieboxing.com` present in the binary with no development host, and
> `iPhone Distribution: MovieBoxing LLC (Z69ML3B3XS)`. The `.ipa` is kept outside the
> repo at `MovieBoxing Admin/builds/MovieBoxing-1.0.0-build9.ipa`.
>
> **The same three things remain Grant's**, in Apple's UI: the submit log again says
> *"No complete App Store Connect credentials, skipping TestFlight setup"*, so build 9 is
> uploaded but **not assigned to a TestFlight group**; export compliance if Apple asks
> despite `ITSAppUsesNonExemptEncryption: false`; and submitting for review. The age
> rating must come out **13+ or higher**, and App Privacy must declare **AdMob
> advertising data and ATT tracking**.
>
> **Still do not arm the version gate.** `MIN_SUPPORTED_BUILD` is unset on production and
> must stay that way until something newer than build 9 is on the store.

> **BUILD 8 UPLOADED TO APP STORE CONNECT, 2026-12-20 20:09.** `1.0.0 (8)`, built from
> `main` at `ab5a7e8`, submission `064b265f-a0b7-4430-8962-69d586934f8c`, status
> `finished` against ASC App ID `6762702231`. Confirmed two ways, because the runbook's
> failure mode 3 is that a submit which never reaches Apple still prints
> `✔ Uploaded to EAS Submit`: the log carries `✔ Submitted your app to Apple App Store
> Connect!`, and `eas submit:list` independently reports `finished`.
>
> **Build 7 was built and discarded**, never uploaded. It predated MB-068 and had no age
> gate on any sign-up path.
>
> **What the upload did NOT do.** The submit log says *"No complete App Store Connect
> credentials, skipping TestFlight setup"* - EAS uploaded the binary but did not assign
> it to a TestFlight group. That is a step in App Store Connect, and so is answering
> export compliance if Apple asks for it despite `ITSAppUsesNonExemptEncryption: false`,
> and so is actually submitting for review. All three are Grant's, in Apple's UI.
>
> **Do not arm the version gate yet.** `MIN_SUPPORTED_BUILD` is unset on production and
> must stay that way until something newer than build 8 is on the store; setting it now
> locks out every install. See MB-056's rollout note.
>
> **NO BLOCKERS LEFT. MB-062 closed 2026-12-20: `develop` is merged and production is
> running it.** Merge commit `d25dbcb`, 43 commits. Migrations 004 and 005 had been
> applied first, on 2026-12-19, because `deleteUser` reads `"AppleRefreshToken"` and
> code-before-migration would have 500'd account deletion.
>
> Checked **before** the push, the order `AGENTS.md` asks for: CI green on `develop`;
> mobile tsc clean both ways, eslint 73, 120 tests, `expo export` bundles; API tsc clean,
> 96 unit tests; P0 smoke 185/186. Verified **after** on `https://api.movieboxing.com`:
> `/api/config` answers 200 with zeros (the version gate is live and inert, as intended),
> Apple sign-in returns **401** to a forged token rather than 503, Google sign-in rejects
> one with 400, a bad login is 401, and league search, movies, check-username,
> forgot-password and reset-password all answer. **The version gate ships armed at zero -
> read MB-056's rollout note before setting a floor.**
>
> ~~**Four blockers: MB-056, MB-061, MB-062, UI-008.**~~ MB-061 works end to end on a device
> as of 2026-12-19 and is 🟡. It stays on this list for one remaining reason, which is
> not the sign-in: **Apple requires an app offering Sign in with Apple to revoke the token
> when the account is deleted**, and that is implemented but unconfigured - it needs the
> .p8 credentials. Everything else about MB-061 is done.

Status markers:

| Marker | Meaning |
|---|---|
| **✅** | fixed and live in **production** |
| **🟡** | fixed on **`develop`**, not in production yet — the code is written and verified, but no user is running it |
| **◐** | partly done, see the item for what is left |
| *(none)* | not started |

**Ordered by priority, highest first, then by ID.** Where a priority was re-rated the live value wins, so MB-049 (`~~P2~~ **P0**`) sorts as P0; a struck priority with no replacement is a closed item and keeps its original place.

**Everything that was 🟡 shipped to production on 2026-12-13.** `develop` merged to `main` as `afe4b46`, Railway deployed it, and the new routes answer (`POST /api/user/push-token` returns 401 rather than 404). Migration 003 had been applied beforehand. That cleared 21 markers at once, including MB-049, the P0 that had been written and waiting since 2026-12-09.

**Marker correction and the 1.0 release, 2026-12-22.** Everything still marked 🟡 above had
*already* reached `main` — with the `d25dbcb` and `ab5a7e8` merges on 2026-12-20, and in
build 8, uploaded 2026-12-21. The markers were simply never updated, so this file spent two
days claiming work was undeployed that was in fact live. They are now ✅. Checked against
production rather than inferred:

- Migrations **003, 004, 005 and 006 are all applied.** `Users."AgeConfirmedAt"` exists, on
  the expected 29 accounts. The header comment in `006_age_confirmation.sql` still read
  "NOT YET APPLIED anywhere" and was wrong; it has been corrected. **This is the one that
  mattered:** the 13+ code was already live on `main`, so had 006 genuinely been missing,
  every sign-up on production would have been failing.
- `GET /api/config` answers `{"minSupportedBuild":0,"recommendedBuild":0}` — MB-056's gate
  is live and **deliberately unarmed**, which is the correct state for 1.0. Do not arm it
  until something newer than build 9 is on the store.
- `POST /api/auth/forgot-password` returns 400 "Email is required." rather than 404, so
  MB-059 is genuinely reachable in production. That was MB-062's step 4.

**What this release actually changes.** `develop` → `main` carries **no API and no web
change** — production was already running that exact API code, so the Railway deploy is a
no-op in behaviour. The only code change is the draft search row's release-date formatting
(`a65c5d3`), which is mobile, plus this documentation. It reaches users through **build 9**,
not through the merge.

**✅ on a Mobile item means merged and in the submitted build — not in anyone's hands.**
1.0 has not cleared App Store review. Until it does, no mobile fix in this file is in front
of a single user, whatever its marker says.

A 🟡 item is not finished work. Anything marked 🟡 still needs a deploy, and some carry a deploy-order constraint (MB-014 in particular) — read the item before shipping it. As of 2026-12-09 the app is TestFlight-only, so MB-014's ordering constraint is informational rather than blocking; it becomes real at the first public release.

| ID | Pri | Area | Package | Title | Effort |
|---|---|---|---|---|---|
| MB-001 ✅ | P0 | Security | API | Roster endpoints lack authorization (`assign-movie`, `swap`) | S |
| MB-002 ✅ | P0 | Security | API | Trade proposals don't verify the proposer owns the team | S |
| MB-003 ✅ | P0 | Security | API | `startDraft` has no authorization or state check | S |
| MB-004 ✅ | P0 | Data integrity | API | Draft picks race: extra picks or duplicate movies | M |
| MB-005 ✅ | P0 | Security | API | Email verification can be bypassed and brute-forced | M |
| MB-006 ✅ | P0 | Bug | API | Google sign-up: infinite loop and every username set to `"0"` | S |
| MB-007 ✅ | P0 | Security | Web | TMDB bearer token hard-coded in client pages (rotate) | S |
| MB-008 ✅ | P0 | Security | API | Public ops/test endpoints (box-office sync, snapshot, profanity) | S |
| MB-024 ✅ | ~~P1~~ ~~**P0**~~ | Release | Mobile | AdMob consent (UMP/GDPR): form verified working on all three geographies 2026-12-19, ads gated until it is answered. **Closed** - the Android app ID left with MB-065 | M |
| MB-047 ✅ | P0 | Security | API | Google ID tokens accepted from any OAuth client (account takeover) | S |
| MB-049 ✅ | ~~P2~~ **P0** | Security | API | `login` resolved email OR username and trusted `rows[0]` (was still exploitable) | S |
| MB-056 ✅ | ~~P2~~ **P0** | Release | Mobile+API | Minimum-version gate **built and verified 2026-12-19**, both tiers. Ships INERT (`MIN_SUPPORTED_BUILD=0`); arm it only once a newer build is on the store | M |
| MB-061 ✅ | **P0** | Release | Mobile+API | Sign in with Apple - **working end to end on a device, 2026-12-19**. Still blocks release for ONE reason: revocation on deletion is unconfigured (needs the .p8) | M |
| MB-062 ✅ | **P0** | Release | API+Infra | The first public build needs `develop` in production. Migrations 004 and 005 applied 2026-12-19; **merged and deployed 2026-12-20** (`d25dbcb`, 43 commits), production verified live | S |
| MB-063 ✅ | ~~**P0**~~ | Release | Mobile | No way to reopen the consent form - **fixed same day**. "Privacy Options" row on the settings screen, shown only where UMP says REQUIRED | S |
| MB-068 ✅ | **P0** | Release | Mobile+API | The 13+ confirmation was a checkbox on ONE screen enforced by a client-side `if`; the two social sign-up paths never asked. **Fixed 2026-12-20**, server-side on all three. Migration 006 | M |
| MB-064 ✅ | **P1** | Auth | Mobile | The new-user username prompt was never reachable - the root layout redirected over it. MB-018 fixed the plumbing, not this. **Fixed and confirmed on a device 2026-12-19** | S |
| MB-009 ✅ | P1 | Data integrity | API | Trade accept didn't re-verify ownership; auto-decline crossed leagues | M |
| MB-010 ✅ | P1 | Data integrity | API+Mobile | Teams could join or leave mid-draft/season; roster settings editable after draft | M |
| MB-011 ✅ | P1 | Bug | API | League winner disagreed with the leaderboard; missed cron = league never ended | M |
| MB-012 ✅ | P1 | Security | API | `updateLeague` returned the join-password hash | S |
| MB-013 ✅ | P1 | Bug | API | Free-agent `Slot` was unbounded (roster could exceed its size) | S |
| MB-014 ✅ | P1 | Security | API+Mobile | Profile update: no current password, no username validation, no session revocation | M |
| MB-015 ✅ | P1 | Bug | API+Mobile | Mobile called nonexistent endpoints (`/auth/resend-code`, `/user/save-push-token`) | M |
| MB-016 ✅ | P1 | Bug | Mobile | Unverified users were stuck with no path to verify or resend | S |
| MB-017 ✅ | P1 | Bug | API+Mobile | Register screen showed "arena is unreachable" for every validation error | S |
| MB-018 ✅ | P1 | Bug | Mobile | Google new-user username prompt never showed | S |
| MB-019 ✅ | P1 | Bug | Mobile | Auth failure left app "logged in" without tokens; 5xx on refresh logged users out | S |
| MB-020 ✅ | P1 | Bug | Mobile | Release reminders are cancelled for every team except the last one viewed | S |
| MB-021 ✅ | P1 | Bug | Mobile | League screen spins forever if any one of 4 requests fails | S |
| MB-022 ✅ | P1 | Bug | API+clients | Movie search ignores league release-date preference | M |
| MB-023 ✅ | P1 | Release | API+Mobile | No in-app account deletion (App Store guideline 5.1.1(v)) | M |
| MB-025 ✅ | P1 | Bug | Web | Access token never refreshed → logout every ~15 min; Google sign-in broken | M |
| MB-026 ✅ | P1 | Security | API | No rate limiting; CORS `*`; unauthenticated socket rooms | M |
| MB-027 ✅ | P1 | Security | All | Dependency advisories (API at 0; mobile has no available fix, web majors in MB-054) | M |
| MB-048 ✅ | P1 | Data integrity | API | No unique constraint on `Users.Email` / `Users.Username` | M |
| MB-052 ✅ | ~~P1~~ | Security | API | A private league is readable by anyone - **intended**, closed 2026-12-09 | - |
| MB-059 ✅ | P1 | Release | API+Mobile | No password reset: a forgotten password locks the account out permanently | M |
| MB-028 | **P1** | Quality | API | Hard-coded `userId == 7` 403s. **Not cosmetic: it blocks the username prompt and team renaming for whoever is user 7**, hit for real on 2026-12-19 | S |
| MB-029 | P2 | Infra | API | No schema/migrations in repo; add DB constraints | L |
| MB-030 ◐ | P2 | Infra | All | No tests or CI; TypeScript and lint errors (CI + mobile green; **web lint and API tests left**) | L |
| MB-031 | P2 | Quality | API | No input-validation layer; inconsistent text vs JSON errors | L |
| MB-032 | P2 | Security | API | Auth hardening: refresh-token rotation and hashing, optional-auth 403, CSPRNG | M |
| MB-033 | P2 | Hardening | API | DB TLS verification off; no global error handler, helmet or graceful shutdown; noisy logs | M |
| MB-034 | P2 | Bug | API | TMDB fetch paths don't check `response.ok`; search fan-out cost | M |
| MB-035 | P2 | Perf | API | Unbounded/global queries (`getMovies`, stats ranking, leaderboard, search) | M |
| MB-036 | P2 | Bug | API | Cron timezone option unused; schedule differs from comments | S |
| MB-037 | P2 | Quality | Mobile | Centralize API config/client; merge `apiRequest`/`putRequest` | M |
| MB-038 | P2 | Quality | Mobile+Web | Split giant screens (1014- and 1294-line files) | L |
| MB-039 | P2 | Bug | Mobile | Smaller mobile bugs (draft search, ad leak, popup, comparisons) | M |
| MB-040 | P2 | Bug | API | Inconsistent release date (US vs international) across endpoints | S |
| MB-041 | P2 | Security | Web | Admin page gated client-side by a hard-coded email; refresh token sent to browser | S |
| MB-042 | P2 | Product | Web | Decide the web app's future (maintain parity vs retire) | S |
| MB-050 ✅ | P2 | Feature | API+Mobile | Server push notifications: release reminders, trade offers, draft turns | M |
| MB-051 | P2 | Security | API | No per-account lockout or captcha; rate limiting alone is not a brute-force defence | M |
| MB-069 | P2 | Correctness | API | `IsOver` is inverted: `(row.Foo \|\| row.foo) !== null` reads `true` for every league **without** a winner. Latent - nothing consumes the field yet | XS |
| MB-070 | P2 | Security | API | Rate limits are per-replica: `express-rate-limit`'s in-memory store is per process and the service runs more than one, so every configured limit is silently multiplied | S |
| MB-043 | P3 | Cleanup | All | Dead code and unused routes/helpers | S |
| MB-044 | P3 | Cleanup | Mobile | Unused dependencies and `app.json` tidy-up | S |
| MB-045 | P3 | Docs | Repo | Template READMEs; stale `AGENTS.md` | S |
| MB-046 | P3 | Cleanup | API | Column-casing fallbacks (`row.Foo \|\| row.foo`) everywhere | M |
| MB-053 | P3 | Bug | API | A film with no known release date is recorded as released today | S |
| MB-055 | P3 | Feature | API | Account deletion: admin handover, movies back to the pool, deletion during a draft | M |
| MB-057 | P3 | Chore | API | Push follow-ups: no receipts job, `NotificationLog` unbounded, no per-recipient throttle | S |
| MB-060 | P3 | Design | Mobile | The ads look out of place: fixed-size banner, capped-width card, styled as app UI | M |
| MB-054 | P4 | Chore | Web | Deferred web work: parity with mobile, verify flow, shared types, lint backlog | L |
| MB-058 ✅ | ~~P4~~ | Infra | All | `www.movieboxing.com` had no DNS record - fixed 2026-12-13, redirects to the apex | S |
| MB-065 | P4 | Release | Mobile | If Android is ever built: the AdMob `androidAppId` is the iOS one, and push needs FCM. Split from MB-024. **Nothing to do while Android is parked** | S |

## 3. Item details

### MB-001 · P0 · Roster endpoints lack authorization
- **Where:** `movie-boxing-api/src/controllers/teamControllers.ts:10` (`assignMovie`), `:446` (`swapMovies`); `src/routes/teamRoutes.ts:18,30`.
- **Problem:** `assignMovie` is documented as "Admin Manual Assignment" but never checks that the caller is the league admin. `swapMovies` has no ownership check, and its route has no `requireAuth`, so it works anonymously.
- **Scenario:** `POST /api/teams/swap {TeamId: <rival>, Slot1: 1, Slot2: 7}` with no token benches a rival's best starter. `POST /api/teams/assign-movie` from any account overwrites a rival's slot with any movie.
- **Fix:** Add `requireAuth` to both routes. In `assignMovie`, require `Leagues.AdminUserId = req.user.userId`. In `swapMovies`, require `Teams.OwnerUserId = req.user.userId`. Reuse `verifyTeamOwnership` from `src/utils/helpers.ts:9` (currently unused). Apply the same treatment to `/teams/replace` (`teamRoutes.ts:28`), which lacks `requireAuth`.

### MB-002 · P0 · Trade proposals don't verify the proposer
- **Where:** `movie-boxing-api/src/controllers/tradeController.ts:8-61`.
- **Problem:** `createTrade` never checks that `req.user` owns `ProposingTeamId`.
- **Scenario:** An attacker submits `ProposingTeamId = victim's team, TargetTeamId = attacker's team, OfferedMovieId = victim's top film, RequestedMovieId = attacker's worst film`, then accepts the trade as the target. The victim's movie is stolen.
- **Fix:** Require that the proposing team's `OwnerUserId` is the caller. Reject `ProposingTeamId === TargetTeamId`. Coerce body IDs with `Number()` before the `===` comparisons on lines 40-41.

### MB-003 · P0 · `startDraft` has no authorization or state check
- **Where:** `movie-boxing-api/src/controllers/draftController.ts:144-190`; `src/routes/draftRoutes.ts:14`.
- **Problem:** Any caller, including a guest, can start any league's draft, rewrite `DraftOrder`, and reset `DraftUsersTurn = 1` even after the draft has finished. Raw `error.message` is returned to the client (line 186). The admin-checked `updateDraftOrder` exists, but its route is commented out (`draftRoutes.ts:16`).
- **Scenario:** A non-member calls `/api/drafts/start {leagueId: 12}` on a league mid-season. The turn pointer resets and the draft UI reopens.
- **Fix:** Add `requireAuth` and an admin check. Refuse if `HasDrafted` or `IsDrafting`. Validate that `newOrder` covers exactly the league's teams with orders 1..N.

### MB-004 · P0 · Draft pick race condition
- **Where:** `movie-boxing-api/src/controllers/draftController.ts:25-115`.
- **Problem:** Turn, roster and duplicate validation run **before** `BEGIN`, with no row lock, and there's no DB uniqueness on `(LeagueId, MovieId)`.
- **Scenario:** A user double-taps "Draft" (or two requests arrive together). Both pass the turn check and both insert, so the user gets two picks and `DraftUsersTurn` advances only once. Two teams can also land the same movie.
- **Fix:** `BEGIN; SELECT … FROM "Leagues" WHERE "LeagueId"=$1 FOR UPDATE;` then validate and write inside the transaction. Add `UNIQUE ("LeagueId","MovieId")` and `UNIQUE ("TeamId","OrderDrafted")` on `TeamMovies` (see MB-029). Add `requireAuth` to the route (`req.user!` on line 11 throws for guests). Client side: disable the button while a pick is in flight.

### MB-005 · P0 · Email verification bypass and brute force
- **Where:** `movie-boxing-api/src/controllers/authController.ts:174-247` (register), `:252-283` (verifyEmail), `:17` (code generation).
- **Problem:** `register` issues a valid access and refresh token **before** verification, so unverified accounts can use every API. `verifyEmail` is unauthenticated, takes `{userId, code}`, and has no attempt limit, so the 6-digit space (900k) can be brute-forced within the 15-minute window. Codes come from `Math.random`.
- **Fix:** Don't issue tokens until verified, or reject unverified users in `requireAuth`. Add a per-user attempt counter and lockout plus IP rate limiting. Use `crypto.randomInt`. Invalidate old codes when a new one is sent. If sending the email fails after the insert (line 216), the user is orphaned; wrap the send in a transaction or allow resending (MB-015).

### MB-006 · P0 · Google sign-up loop and `"0"` usernames
- **Where:** `movie-boxing-api/src/controllers/authController.ts:334-344`.
- **Problem:** (1) The `while` loop always queries the same base username, so it **loops forever** (hammering the DB) when the email prefix is taken. (2) Line 344, `email.split('@')[0] + (usernameAddition > 0) ? String(usernameAddition) : ''`, parses as `(prefix + bool) ? … : ''` and always yields `String(usernameAddition)`, i.e. `"0"`. Every new Google user's username is `"0"`, and the second fails if `Username` is unique. `payload.email_verified` is never checked. The catch block (371) swallows errors without logging.
- **Fix:** Build the candidate as `` `${base}${n || ''}` `` and query that candidate. Cap the attempts. Check `email_verified`. Log errors. Then fix the client prompt (MB-018) so users pick a real username.

### MB-007 · P0 · TMDB token committed in web client code
- **Where:** `movie-boxing/app/leaderboard/page.tsx:7`, `app/release-order/page.tsx:8`, `app/leagues/old/page.tsx:11` (in git history since commit `9a3d245`).
- **Problem:** A TMDB API read-access bearer token ships in the client bundle and in the repo history. The same pages also call a Google Apps Script URL from the pre-API era.
- **Fix:** **Rotate the TMDB token now** (and check whether the API's `TMDB_API_KEY` is the same one). Delete these legacy pages (MB-043). Keep TMDB calls server-side only.

### MB-008 · P0 · Public ops and test endpoints
- **Where:** `movie-boxing-api/src/routes/movieRoutes.ts:17` (`/local-box-office-update`), `:21` (`/test-profane`); `src/routes/leagueRoutes.ts:36` (`/snapshot`).
- **Problem:** Anyone can trigger the full TMDB sync, which runs for minutes (300 ms per movie, serial) and burns the TMDB quota. Repeated calls run concurrently, a cheap denial of service. The snapshot trigger and the profanity tester are also public.
- **Fix:** Remove them, or put them behind an admin role check (server-side; see MB-041). Make the sync single-flight with a lock.

### MB-009 · P1 · Trade acceptance integrity
- **Where:** `movie-boxing-api/src/controllers/tradeController.ts:104-122`.
- **Problem:** At accept time, nothing re-verifies that each team still owns its movie, and the `UPDATE` row counts aren't checked. If the proposer dropped the offered movie (free agency or a cleared slot), the swap is one-sided, and a movie can end up on two teams. The "auto-decline conflicting trades" query matches `MovieId` **across all leagues**, so it declines unrelated trades elsewhere.
- **Fix:** Lock both `TeamMovies` rows `FOR UPDATE`, assert `rowCount === 1` for each update, and roll back otherwise. Scope the auto-decline to the same league. Also decline pending trades when a movie leaves a roster (`replaceMovie`, `clearRosterSlot`).
- **Done on `develop` (2026-12-09).** All of the above. A stale proposal is declined rather than left pending, and the two teams are re-checked for being in the same league. The league-scoped decline lives in `declinePendingTradesForMovies` and is shared by `acceptTrade`, `replaceMovie` and `clearRosterSlot`; the last of those now runs in a transaction and reports `declinedTrades` in its response.
- **The damage was worse than this item estimated.** Reproduced on the development API before the fix: the one-sided swap did not merely leave a movie on two teams - the target's requested movie was **destroyed**. Accepting a stale proposal returned 200, the target's movie 14 left the league entirely, and the target received movie 8, which had just been cleared off every roster. One movie vanished and one came back from nowhere.

### MB-010 · P1 · League lifecycle guards
- **Where:** `teamControllers.ts:96` (`createTeam`), `:167` (`deleteTeam`); `leagueController.ts:522` (`updateLeague`); mobile "leave league" at `MovieBoxingApp/src/components/FrontOfficeModal.tsx:236`.
- **Problem:** Teams can join while `IsDrafting`, which changes `TotalTeams` and breaks the snake-order math in `pickMovie`, or after the draft with an empty roster. Owners can delete teams mid-draft or mid-season. **Confirmed against the schema:** `TeamMovies` and `TradeProposals` have no foreign keys at all, so deleting a team silently leaves orphaned rows rather than erroring. Admins can change `StartingNumber`/`BenchNumber`/dates after the draft. There's no max-teams limit and no length limits on names.
- **Fix:** Define allowed transitions (open → drafting → active → finished) and enforce them in each endpoint. Disable the matching UI actions.
- **Done on `develop` (2026-12-09).** `leaguePhase` derives the phase from one league row and every affected endpoint asks it, rather than each reading `IsDrafting` / `HasDrafted` / `LeagueWinnerId` and reaching its own conclusion. `createTeam` and `deleteTeam` require the open phase; `updateLeague` freezes the roster shape, `StartDate` and `PreferredReleaseDate` once a draft has begun, and every date once the league is settled. Renaming is allowed in any phase. Added with it: a 20-team cap and a 2–100 character team name.
- `deleteTeam` also declines the team's pending trades and clears its `TeamMovies` in one transaction, since nothing has a foreign key pointing at `"Teams"` and a plain `DELETE` orphaned both. The foreign keys themselves are still MB-029.
- **Mobile:** the Front Office "Delete Team" button is disabled once the draft has started, with a line saying why.

### MB-011 · P1 · Winner calculation and end-of-league snapshots
- **Where:** `movie-boxing-api/src/services/leagueService.ts:7-16, 55-70`; `leagueController.ts:270-316` (leaderboard).
- **Problem:** The winner is the team with the highest `SUM(FrozenBoxOffice)` across **all** `TeamMovies`, bench included. The leaderboard ranks on **starters only**, using **live** `BoxOffice`. The crowned winner can differ from the leader shown in the app. The cron only snapshots leagues that ended exactly "yesterday", so a missed or failed run means the league never gets a winner.
- **Fix:** Use one scoring function (starters, frozen when available) shared by the leaderboard, stats and the winner. Select `EndDate < today AND LeagueWinnerId IS NULL` so missed runs catch up. Handle ties.
- **Done on `develop` (2026-12-09).** `LEAGUE_STANDINGS_SQL` is that one function, used verbatim by `getLeaderboard` and by the settle job. Ties are broken by released starters then `TeamId`, which makes the ordering total and the winner reproducible, and a broken tie is logged. The job's selection is now `"EndDate"::date < CURRENT_DATE AND "LeagueWinnerId" IS NULL`, so it catches up rather than needing to run on exactly the right night, and each league settles in its own transaction.
- **Caught in the act.** The seeded leagues are rigged so starters-only and bench-included disagree (admin 300 on starters, rival 770 with the bench). With the fixes stashed, the suite reports `the crowned winner IS the leaderboard leader -> winner=2 leader=1`: the app showed admin leading all season and the old job crowned rival.
- **Not done:** `getUserStats` in `userController.ts` still carries its own copy of the scoring rules. It already agrees with the new definition (starters, frozen when available), so it is not a live disagreement, but it is a third copy and should fold into `LEAGUE_STANDINGS_SQL`. Left out to keep this change reviewable; worth doing with MB-035.

### MB-012 · P1 · `updateLeague` leaks the password hash
- **Where:** `movie-boxing-api/src/controllers/leagueController.ts:662-668`.
- **Problem:** `RETURNING *` sends `JoinPasswordHash` to the client, which allows offline cracking of the league password.
- **Fix:** Return an explicit column list (or the `getLeagueInfo` shape).
- **Done on `develop` (2026-12-09).** `updateLeague` names its columns and returns `("JoinPasswordHash" IS NOT NULL) AS "isPrivate"`. `getLeague`, `getLeagueInfo` and `searchLeagues` select the hash but were already mapping it to `isPrivate` without returning it, and no client reads `JoinPasswordHash` at all, so `updateLeague` was the only leak and nothing client-side had to change.

### MB-013 · P1 · Free-agent slot unbounded
- **Where:** `movie-boxing-api/src/controllers/teamControllers.ts:326-440`.
- **Problem:** `Slot` isn't checked against `StartingNumber + BenchNumber`. Posting `Slot: 99` adds an extra movie instead of replacing one.
- **Fix:** Validate `1 ≤ Slot ≤ roster size`. Require the slot to be occupied, if replacement is the intended rule.
- **Done on `develop` (2026-12-09),** except the occupancy rule. `Slot` must be a whole number within `StartingNumber + BenchNumber`, which is what stops an out-of-range slot adding an extra movie. Occupancy is deliberately **not** required: `clearRosterSlot` lets an admin empty a slot, and requiring an occupant would leave no way to refill it. If replacement really is the intended rule, that is a product decision and wants the clear-slot flow rethought with it.
- Also reordered while here: the ownership check now runs before `getMovieData`, which inserts the TMDB record as a side effect. Previously a caller could make the API fetch and store arbitrary TMDB rows against a team they did not own.

### MB-014 · P1 · Profile update weaknesses
- **Where:** `movie-boxing-api/src/controllers/userController.ts:205`.
- **Problem:** The password changes without the current password, and existing refresh tokens stay valid. `updateUser` checks only for profanity — it skips the format, length and uniqueness rules that `register` applies (`authController.ts:236`).
- **Correction to the original review, and a live regression as of 2026-12-09.** This item first claimed a duplicate username "surfaces as a 500". That was wrong when written: with no unique constraint, `updateUser` *silently created a second account sharing the username* — which is what made the squatting attack in MB-048 possible. Now that `002` is applied, the claim is finally true: the write hits `UQ_Users_Username` or `UQ_Users_Email`, Postgres raises, and `updateUser`'s catch-all returns a bare **500 "Internal server error."**
- So the security hole is closed, but the error message is now wrong in a way a real user will hit by simply picking a taken username. The fix below changed from "nice to have" to user-facing.
- **Fix:** Require `currentPassword`. Delete the user's `RefreshTokens` on password change. Share one username/email validator between `register` and `updateUser` so a collision returns 409 with a clear message instead of 500. Catch the constraint violation (Postgres `23505`) as a backstop rather than letting it reach the generic handler.
- **Done on `develop` (2026-12-09), API and mobile.** All of the above, plus the username format and length rules the endpoint never had — which is what closes the MB-048 squatting attack, since a valid username cannot contain `@`. A password change revokes every refresh token and then issues the calling device a new one, so other devices are signed out and this one is not.
- **⚠️ Deploy order matters, but it is NOT binding today.** The API now rejects a password change that arrives without `currentPassword`. The build in testers' hands does not send it, so deploying the API before shipping an app build breaks password changes for anyone on the old build (400, surfaced as "Enter your current password to change it."). Display-name and username changes are unaffected, and so is the Google new-user username prompt, which sends a username only.
- **Grant confirmed 2026-12-09: the app is not publicly released.** It is on TestFlight with a handful of friends who can tolerate a few days of breakage, so **this ordering constraint is informational, not blocking** - deploy in whichever order suits. ~~Password reset by email is the fallback in the meantime either way.~~ **That was wrong - checked 2026-12-13 and there is no password reset at all.** The API exposes no such route (`login`, `register`, `sync-google`, `check-username`, `logout`, `refresh`, `verify-email`, `resend-code` and nothing else), and `forgot`/`password reset` match **zero** lines in either the API or the app. So there is no fallback: after this deploys, a TestFlight user on the old build who tries to change their password gets a bare "Technical Foul - Failed to update profile" and has no other route to one. Filed as **MB-059**, and **built on `develop` 2026-12-14** - so once the API deploys and an app build ships, the fallback this note originally assumed actually exists. The constraint becomes real at the first public App Store release, and **MB-056** is the item that gives it a lever instead of a warning.
- **Not changed:** the `userId == 7` naming block (MB-028) and the plain-text error bodies (MB-031) are both left alone; error bodies stay text because both mobile callers read the response with `response.text()`.

### MB-015 · P1 · Mobile calls endpoints that don't exist
- **Where:** `MovieBoxingApp/app/(auth)/register.tsx:177` → `/auth/resend-code`; `MovieBoxingApp/app/_layout.tsx:43` → `/user/save-push-token`. The API has `resendCode` (`authController.ts:288`), but it isn't routed, and there's no push-token endpoint or table.
- **Problem:** "Resend code" always shows "Sent!" (fetch doesn't throw on 404) and nothing is sent. Push tokens are never stored. Registration also runs once at launch, before login, and never again.
- **Fix:** Route `resendCode` with rate limits. Add a push-token endpoint and table if server push is planned; otherwise remove the call. Register the token after login and on token change.
- **Resend half done on `develop` (2026-12-09).** `/auth/resend-code` was routed in MB-005 with a 60-second cooldown, and the client now reports what the server actually said instead of always claiming "Sent!".
- **Push half resolved by dropping the call (2026-12-09), as Grant decided.** A push server is wanted eventually, but it does not exist in any form today - no endpoint, no table, no sender - so the client no longer calls into nothing. The feature itself is now tracked properly as **MB-050**.
- **What was kept, and why it matters:** `registerForPushNotificationsAsync` was the *only* place the app asked for notification permission, and the release reminders in `teamNotificationScheduler.ts` are local notifications that need it. Removing the whole function would have silently turned the reminders off. It is now `ensureNotificationPermissionAsync`: permission and the Android channel, no token.
- **A bug fell out of this.** The old function bailed out early on simulators with an `alert()`, because `getExpoPushTokenAsync` needs a physical device - which meant local reminders never got permission on a simulator either. That guard belonged around the token, not around permission, and went with it.

### MB-016 · P1 · Unverified users are stuck
- **Where:** `MovieBoxingApp/app/(auth)/login.tsx:55-90`; API `authController.ts:137-139`.
- **Problem:** Login returns 403 with `userId` for unverified users, but the app only shows the message. The verify screen is reachable only straight after registering. Re-registering returns 409.
- **Fix:** On a 403 with `userId`, route to the verify screen with a working resend (MB-015).
- **Done on `develop` (2026-12-09).** Login offers "Verify Now" on a 403 that carries a `userId` and pushes to `/register?verifyUserId=<id>`, which opens the existing verify step with a working resend. Cancel returns to login. The smoke suite now asserts the 403 carries that `userId`, since the client depends on it.

### MB-017 · P1 · Registration errors are misreported
- **Where:** `MovieBoxingApp/app/(auth)/register.tsx:116-140`; API `authController.ts:178-201` uses `res.send(text)`.
- **Problem:** The client calls `response.json()` on a text body. The parse throws, and the user sees "The arena is unreachable." for taken usernames, profanity and format errors.
- **Fix:** Return JSON `{message}` from the API (MB-031), and parse defensively on the client.
- **Done on `develop` (2026-12-09),** both halves. `register` returns `{ message }` and names the colliding `field`; the client reads bodies through `readBody`, which handles JSON or text. `apiRequest`/`putRequest` were given the same treatment, so a JSON error anywhere now reaches the user as its message rather than as raw JSON.
- `refresh` and `logout` still answer in text. Nothing reads their bodies, so it changes no behaviour; folding them in belongs to MB-031.

### MB-018 · P1 · Google new-user username prompt never shows
- **Where:** `MovieBoxingApp/app/(auth)/register.tsx:190-198`; `src/context/AuthContext.tsx:92-145`.
- **Problem:** `loginWithGoogle()` returns `void`, so `result.isNewUser` is always undefined and `needsGoogleUsername` is never set.
- **Fix:** Return `{isNewUser, username}` from `loginWithGoogle`. Prompt when the user is new.
- **Done on `develop` (2026-12-09).** It returns `{ isNewUser, username, cancelled }`; the API was already sending `isNewUser`, so this was purely the client discarding it. `cancelled` is separated out because a cancelled Google sheet and a failed one used to look the same to the caller.
- **Wider than the item said:** the same prompt was missing from the **login** screen, which creates an account on first Google sign-in exactly as register does. It now routes to the prompt too, via `/register?googleUsername=1&suggested=<placeholder>`, pre-filled with the API's generated username so the suggestion is already free.

### MB-019 · P1 · Session state out of sync on auth failure
- **Where:** `MovieBoxingApp/src/api/client.ts:174-180`; `src/context/AuthContext.tsx:58-60`.
- **Problem:** When refresh fails, `clearAuthAndRedirect` wipes SecureStore but leaves the React `session` intact. The UI stays "logged in" while every call goes out unauthenticated. Conversely, any non-OK refresh response at startup, including a 5xx during an outage, logs the user out. A 403 "Invalid session" from the API isn't handled.
- **Fix:** Have the client emit an event that `AuthProvider` listens to and calls `logout()`. Only log out on 401/403 from refresh. Single-flight concurrent refreshes.
- **Done on `develop` (2026-12-09),** all three. `src/utils/authEvents.ts` carries the one signal; `AuthProvider` subscribes and calls its own `logout()`, which is now `useCallback` and guarded against two concurrent runs. `refreshAccessToken()` in `src/api/client.ts` is shared by both request helpers and holds a single in-flight promise. 401/403 is terminal; a network error or any 5xx keeps the session.
- **Not covered by a test.** The mobile package has no test runner, so none of this is exercised - see MB-030. The server-side half of the contract is pinned in the smoke suite (refresh answers 401/403 for a dead token and never 5xx), which is what makes the client rule safe to rely on.

### MB-020 · P1 · Release reminders wiped across teams
- **Where:** `MovieBoxingApp/src/utils/teamNotificationScheduler.ts:14, 69-81`; `app/(tabs)/leagues/[id]/index.tsx:149`.
- **Problem:** `updateTeamPickNotifications` cancels **every** movie reminder before scheduling the current team's. A user in 3 leagues only gets reminders for the last league they opened. Pull-to-refresh in a league where the user has no team passes `{}`, which cancels everything. *Needs verification:* date-only UTC release dates may also fire a day early in US timezones.
- **Fix:** Tag reminders with `teamId` and cancel only that team's, or reschedule across all of the user's teams from `/teams/my-teams`.
- **Fixed on `develop` (2026-12-09).** Reminders already carried `teamId` in their data, so the fix was to read it: `cancelTeamPickNotifications(teamId?)` cancels one team's when given one and every team's when not (which is what logout wants). A team with no id returns early instead of reaching the blanket cancel, and the pull-to-refresh call site no longer passes `{}`.
- **The timezone note is confirmed and was worse than "a day early".** Dates arrive as UTC midnight from a `date` column; in any US timezone that parses as the previous evening, so a 4 July release reminded on 2 July. Reminders fired a day earlier than intended for every negative-offset user, which is most of them. `parseReleaseDateLocal` reads the Y-M-D off the string instead of trusting the instant.
- **15 tests**, including a legacy reminder with no `teamId` (cleared on any pass, or it would linger for ever) and the rule that reminders this app did not tag are never touched. The old code fails 8 of them in `America/Los_Angeles`.

### MB-021 · P1 · League screen spins forever on partial failure
- **Where:** `MovieBoxingApp/app/(tabs)/leagues/[id]/index.tsx:126-131, 311`.
- **Problem:** `Promise.all` over 4 endpoints. If any one fails (for example trade history), `leagueInfo` stays null and the spinner never ends. There's no retry.
- **Fix:** Use `Promise.allSettled`, render whatever loaded, and show an error state with retry.
- **Fixed on `develop` (2026-12-09).** `Promise.allSettled`, with the league request treated as the only essential one - release order, leaderboard and trade history degrade to empty tabs. `if (loading || !leagueInfo)` was one branch doing two jobs; it is now a spinner while loading and, separately, an error screen with Try Again and Go Back when there is nothing to show.
- Partial failures are logged, not alerted. The old code raised "Technical Foul" on any failure, and alerting on every partial refresh would be worse than the gap it reports.
- **Reviewed, not tested:** inline component logic, and nothing renders a screen in the test setup yet (see MB-030).

### MB-022 · P1 · Search ignores the league's release preference
- **Where:** API `movieController.ts:84` (defaults `ReleasePreference = 'in'`); mobile `app/(tabs)/leagues/[id]/draft/index.tsx:172`, `app/(tabs)/leagues/[id]/index.tsx:222`; web draft/league pages.
- **Problem:** No client sends `ReleasePreference`, so search filters by the international date while `pickMovie` validates by the league's preference (`draftController.ts:73`). In US-preference leagues, users see movies they can't draft and miss eligible ones. Mobile `index.tsx:222` also doesn't URL-encode `q`.
- **Fix:** Look up the league server-side from `LeagueId` (don't trust the client) and apply its preference. Encode the query.
- **Fixed on `develop` (2026-12-09).** `searchMovies` reads `StartDate`, `EndDate` and `PreferredReleaseDate` from the league; an unknown `LeagueId` is a 404 and a non-numeric one a 400. All four client call sites now send `LeagueId` and encode the query - the mobile draft screen sent no `LeagueId` at all, which also meant `OwnedBy` was never populated there.
- **One web call site had no `Content-Type` header**, so `express.json()` never parsed its body and the dates it sent were discarded outright: the admin search was filtering by nothing and returning every TMDB match. Fixed in passing.
- **The deeper cause was two bugs.** Three divergent copies of the release-date logic, now one `selectReleaseDates`; and every stored date written a day early, because a JS `Date` was passed for a `date` column (see the dated entry above for the measurement). Either alone was enough to make search and the draft disagree.

### MB-023 · P1 · No account deletion
- **Where:** No endpoint in the API and no UI in mobile or web.
- **Problem:** App Store guideline 5.1.1(v) requires in-app account deletion for apps that support account creation. This is also a privacy and GDPR expectation.
- **Fix:** Add `DELETE /api/user` (re-auth, cascade or anonymize teams and picks, revoke tokens) and a Settings entry. Update the privacy page.
- **Fixed on `develop` (2026-12-09), anonymizing** - Grant's call: *"Anonymize for now."* `DELETE /api/user` acts only on the caller, needs `confirm: "DELETE"` and the current password where one exists, strips every piece of personal data, revokes all refresh tokens, and leaves teams and picks owned by a "Former Player" row so other players keep their season.
- **Client:** a dedicated *Close Account* screen under Settings in its own "Danger Zone" section, deliberately apart from Log Out so the two cannot be misread for each other. A whole screen rather than an alert, because the action cannot be undone and the typed confirmation needs a text field that `Alert` only offers on iOS.
- **Both privacy policies updated.** The web page had been promising deletion on request with no way to do it.
- **The league-shaped consequences are MB-055**, not done here: admin handover, films back to the pool, and deletion during a live draft.

### MB-024 ✅ · ~~P1~~ ~~**P0**~~ · Ads, consent and permissions
- **Where:** `MovieBoxingApp/app/_layout.tsx:36-85`; `app.json` (`react-native-google-mobile-ads` plugin); `src/components/InlineAd.tsx`; `src/utils/notifications.ts:20`.
- **Problem:** There's no Google UMP consent flow, which is required to serve ads in the EEA and UK. `androidAppId` equals `iosAppId` (`~5384495053`); AdMob normally issues a separate ID per platform (*needs verification*). The ATT and push permission prompts both fire at first launch, before login and without context. `alert()` fires on every simulator launch.
- **Fix:** Integrate UMP (`AdsConsent`) before `mobileAds().initialize()`. Confirm the Android app ID in AdMob. Defer the push prompt until the user joins a league. Gate the simulator alert behind `__DEV__` or remove it.
- **Done on `develop` (2026-12-09):** UMP via `AdsConsent.gatherConsent()` ahead of ATT and ahead of `initialize()`; the ATT prompt and ads SDK deferred until there is a session; the notification prompt moved to joining or creating a league. The simulator `alert()` was already removed by MB-015.
- **The Android app ID is no longer part of this item.** It was the one thing keeping MB-024 open, and it is not iOS work at all - **split out as MB-065 (P4)** on 2026-12-19, when Grant confirmed Android is not planned for the foreseeable future. Keeping a finished iOS item open for a dependency of a platform nobody is building made the list read as though the consent work were unfinished, which it is not.
- **~~Not exercised~~ EXERCISED 2026-12-18, and the form does not exist.** See the run below. The consent flow is correct; there is nothing in the AdMob account for it to show.
- **Why the notification timing matters more than it looks:** iOS shows that prompt exactly once per install. Asking at first launch spent it before the user had any reason to agree, so a "no" there was permanent and silent.
- **Raised to P0 on 2026-12-17**, release-blocking. Not because the code is wrong - it reads correctly and it is on `develop` - but because **it has never been executed**. "Reviewed, not seen working" is not a state to take to a public release that serves ads in the EEA and UK, where the exposure is regulatory as well as App Review. It needs a native build and either an EEA IP or a device registered with a debug geography, run **once**, before submission. If that run is not going to happen, the honest alternative is to disable ads for 1.0 rather than ship an unexercised consent path.

**Run done 2026-12-18. It was not "unverified" — it cannot work as configured. Still P0, and the remaining step is not in this repo.**
- **The run needed no EEA IP and no trip.** `gatherConsent` takes a `debugGeography`, and the UMP SDK whitelists simulators automatically, so an iPad Pro simulator on a US connection was told it was in the EEA and went to fetch the real form. That is the whole affordance the item had been waiting on; it is now driven by `EXPO_PUBLIC_UMP_DEBUG_GEOGRAPHY` / `EXPO_PUBLIC_UMP_TEST_DEVICE_IDS` / `EXPO_PUBLIC_UMP_RESET` (see `.env.example` and `src/utils/adsConsentDebug.ts`), all three inert unless `__DEV__`, so a verification run leaves no diff to remember to revert.
- **What it returned:** `Failed to read publisher's account configuration; no form(s) configured for the input app ID. Received app ID: ca-app-pub-1695673969939729~5384495053`. **No GDPR message is published in the AdMob console for this app.** The code was never the blocker. A consent form that does not exist cannot be displayed by any build, and no change in this repository can create one — it is a step in AdMob's **Privacy & messaging** section, and only the account holder can do it.
- **That error is about the app, not about the EEA.** "No form(s) configured for the input app ID" means no message of any kind is published — so the US-states message that would make UMP fire in California is not there either. The consent path is currently inert *everywhere*, which also settles the question of whether excluding Europe makes it dead code: it is already dead, in the direction that costs rather than protects.
- **The flag said yes.** After the failure, UMP's stored answer was `canRequestAds: true` — with no message configured there is nothing to gate on, so the SDK waves ads through. Before today nothing read that flag anyway, so the EEA outcome was: no consent form, no consent collected, ads served. That is the regulatory exposure the item was raised for, and it was worse than "unexercised" described.
- **The answer was being thrown away, in two places.** `_layout.tsx` logged `canRequestAds` and moved on. `InlineAd` called `createForAdRequest` regardless — **and so did a second ad surface the item never mentioned**, the `BannerAd` in `AppTabBar`, which sits in the tab bar on *every* logged-in screen and was therefore the app's most frequent ad request. Both now read one gate (`src/utils/adsConsent.ts`), set once per session from what UMP reported. The gate starts shut, so a session that has not resolved consent requests nothing, and nothing is persisted, because Google's guidance is to re-gather every launch.
- **Consent failure no longer means "ads anyway".** The old catch said it was "continuing non-personalized", which nothing implemented. It now asks the SDK for the previous session's stored choice, as Google's guidance says to, and if even that fails the gate stays shut for the session.
- **`delayAppMeasurementInit` was never set.** Without it the SDK sends user-level event data at app start, before consent — which the SDK's docs call out specifically for EEA users. Now `true` in `app.json`; verified as `GADDelayAppMeasurementInit = <true/>` in the prebuilt `Info.plist` rather than taken on trust, since prebuild does not pass every key through (UI-008).
- **Verified end to end, both ways.** Forced-EEA native build on an iPad Pro 11-inch (M5) simulator, against the development API. With the gate forced shut: no banner, no inline ad, no stuck spinner, no empty slot — the tab bar reclaims its 65 pt and the dashboard reflows cleanly. Reverted: ads return. So the gate discriminates rather than merely being present. Mobile tests 77 → **85** (8 new, covering the gate's closed default, both transitions, subscribe/unsubscribe and a listener that unsubscribes mid-notification); `tsc` clean, `eslint` 0 errors with no new warnings, and the full Xcode build passes, which is the check `expo export` does not give (see the warning at the top of this file).
- **What is left, and it is Grant's to do:** publish a GDPR/EEA message in AdMob → Privacy & messaging for app ID `ca-app-pub-1695673969939729~5384495053`, decide whether a US-states message is also wanted, then re-run with `EXPO_PUBLIC_UMP_DEBUG_GEOGRAPHY=EEA` and confirm the form appears and that declining it suppresses ads. **Until that is published, "not releasing to Europe" is not a workaround, it is the only compliant option** — the app cannot ask for consent it has no form to ask with. Excluding EEA and UK territories narrows the exposure to users who travel, since UMP keys on where the device is rather than on the storefront, and it does not touch MB-056, MB-061, MB-062 or UI-008.

**Grant published the message. Re-run 2026-12-19: the form displays, and the release blocker is cleared.**
- **The form appears.** Forced EEA, same iPad Pro simulator: the Google-rendered TCF form comes up over the dashboard — 211 partners, "Manage options" / "Consent" — where the day before the same build got `no form(s) configured`. So the console side is done; nothing in the app changed between the two runs.
- **Both answers exercised, and the reset works.** Accept, and `gatherConsent` returns `OBTAINED`. Relaunch (`EXPO_PUBLIC_UMP_RESET=true` clears the stored choice), open "Manage options", leave every consent toggle off and confirm — also `OBTAINED`. The form reappears on each launch while the reset flag is set, so this is repeatable rather than a one-shot.
- **Correction to the entry above, and it matters for anyone reading this gate later: `canRequestAds` is not a record of whether the user agreed.** It came back **`true` on both paths** — accepting every purpose and declining every purpose. That is Google's design, not a bug: a decline still permits non-personalized ads, and the SDK applies that difference itself. The flag says whether the consent question has been *settled*; it is false while consent is required and not yet gathered. An earlier draft of this item, and the code comments written with it, described the gate as stopping ads for a user who declines. It does not, and should not. The comments have been corrected.
- **So the defect the gate actually fixes is ordering, and the logs now show it fixed.** Both ad surfaces mounted and requested as soon as the tabs rendered, while `gatherConsent` was still running — in the EEA, an ad requested before any consent state existed, with the form still on screen. The run confirms the new order: consent cleared → EEA forced → `consent status: OBTAINED` → SDK initialized → `[BannerAd] Ad loaded successfully`, in that sequence, and the screen behind the form carries no banner and no inline ad while it is up.
- **A free extra:** with ads loaded, AdMob's own native-ad validator overlay reports *"No implementation issues found"* for `InlineAd`, which is worth more than our own reading of the layout code.
- **CLOSED 2026-12-19, 🟡 on `develop`.** The reason MB-024 was raised to P0 on 2026-12-17 was that the consent path had never been executed. It has been executed since, against a real published message, on both answers and on all three geographies. Grant dropped the P0 rating and the Android app ID left with MB-065, so nothing remains: the item is fixed, not part-done. It is 🟡 rather than ✅ only because `develop` has not been merged to `main` - see MB-062.
- **~~Still worth deciding~~ Done: Grant published a US-states message, verified 2026-12-19.** Forced `REGULATED_US_STATE` on the same simulator: `status: NOT_REQUIRED | can request ads: true | form available: true`. All three are the right answers. `form available: true` is the one that proves the message is live — the same call errored outright two days earlier. `NOT_REQUIRED` is correct and not a failure: US state laws are opt-**out**, so nothing is shown at launch, ads load without interruption, and `[BannerAd] Ad loaded successfully` still lands after the consent step rather than before it. The ordering fix holds on this path too.
- **That run found MB-063**, which is the catch in the US-states message: it is only an opt-out if the user can reach it, and nothing in the app reopens the form. Filed separately, because it is not MB-024's defect — it predates all of this work and applies to the EEA path just as much.

### MB-068 ✅ · **P0** · The 13+ gate was decorative, and absent from two of three sign-ups

**Found and fixed 2026-12-20**, on `develop`, after Grant asked for an age gate before
uploading the first build. The useful finding was that one already existed and did almost
nothing.

**What was actually there.** `register.tsx` had a checkbox - *"I confirm that I am at
least 13 years old"* - and a client-side `if (!ageVerified)`. That was the whole gate.

- **`/auth/register` had no age check at all.** Grepped the entire auth controller: not
  one reference to age, birth or 13. Anything that was not that screen could register.
- **The Google and Apple paths never asked.** Both create the account on first sign-in,
  before the username prompt, with no age step anywhere in the flow. So the sign-up route
  the **App Store reviewer is most likely to take** - Sign in with Apple, the newest
  feature - had no age gate whatsoever. That, rather than the checkbox's wording, was the
  thing most likely to be noticed.

**The decision, which is Grant's and is worth recording with its trade-off.** He kept the
checkbox rather than moving to a date-of-birth picker. Checked first: there is no App
Store guideline requiring a date of birth for a 13+ app - Apple's mechanism is the age
rating (4+/9+/13+/16+/18+) - and collecting a DOB nobody needs cuts against data
minimisation. **The honest caveat:** the amended COPPA Rule, in force since 22 April
2026, says that where you age-screen it must be "neutral" and must not "encourage
visitors to falsify age information", and the FTC's stated example of a neutral screen is
an open date-of-birth entry. A box stating the answer you need is not that. This only
bites if MovieBoxing is child-directed or mixed-audience; a general-audience app is not
required to age-screen at all and must simply not acquire actual knowledge of under-13
users. **That is a question for a lawyer, not for this file.** If the answer comes back
"mixed audience", the upgrade is a date picker and the column added here already holds a
timestamp so the old answers can be told from the new.

**What changed.**

- **`src/utils/ageConfirmation.ts`** - one predicate, imported by all three creation
  paths. A module for six lines because this is precisely the shape of bug the repo keeps
  filing: MB-019 (the same header code drifting across three call sites) and MB-048
  (username rules that disagreed between `register` and `updateUser`). One copy cannot
  drift.
- **It fails closed, and that is the tested part.** Only a literal `true` passes. The
  string `"true"`, `1`, `"yes"`, `[]` and `{}` are all truthy, so `if (body.ageConfirmed)`
  would have waved every one of them through. **10 unit tests**, most of them pushing
  exactly those values.
- **Three gates, all guarding the CREATE.** `register` refuses outright; `sync-google`
  and `/apple` refuse only in the branch that inserts a new row, so **existing users sign
  in untouched** and nobody is asked their age twice.
- **403 with `code: AGE_CONFIRMATION_REQUIRED`.** The client keys on the code, not the
  prose, because rewording the message must not break the retry.
- **The social retry reuses the provider token.** `postSocialAuth` in `AuthContext.tsx`
  catches that one 403, asks, and resends the *same* token. Starting over would put a
  second Face ID sheet in front of someone who has just authorized the app, to answer a
  question that needed no provider at all. Apple identity tokens stay valid for minutes.
- **The prompt is a real question.** `src/utils/confirmAge.ts`, one copy of the wording
  for both screens, with an explicit Cancel. **5 mobile tests**, including that a way to
  decline exists - an age prompt whose only reachable answer is yes looks right on screen
  and confirms nothing.
- **Migration 006** adds `Users."AgeConfirmedAt"`, nullable, no backfill.

**Grandfathered on purpose, and this is the hole in the position.** The 29 production
accounts predate the question and have `AgeConfirmedAt` NULL. Grant chose the smaller
change; NULL honestly means "never asked" rather than a manufactured confirmation. **Do
not backfill these rows** - writing `NOW()` would invent a confirmation nobody gave. If
this is ever revisited the fix is a prompt at next launch.

**Old TestFlight builds can no longer register**, by design. The build uploaded
2026-12-13 sends no `ageConfirmed`, so `/register` refuses it with 403. That is the
correct outcome: a build with no age gate should not be creating accounts. Those testers
can still log in.

**Verified:** API tsc clean, **106 unit tests** (96 → 106); mobile tsc clean both ways,
eslint at the 73 baseline, **125 tests** (120 → 125); P0 smoke **194/195** against the
new code, with 9 new assertions covering the refusal, the code, the field, the truthy
values and that a refused sign-up does not consume the username. The one failure is the
pre-existing `Avengers` overlap assertion, unrelated and already recorded under MB-062.

### MB-069 · P2 · `IsOver` is true for every league that has no winner

**Found 2026-12-20** while reading league 1 to debug something else: the API returned
`"IsOver": true` for a league whose `LeagueWinnerId` is `null` in the database.

[`leagueController.ts:209`](../movie-boxing-api/src/controllers/leagueController.ts):

```ts
IsOver: (firstRow.LeagueWinnerId || firstRow.leaguewinnerid) !== null,
```

This is the MB-046 `row.Foo || row.foo` fallback meeting a legitimately-null column. With
no winner, `LeagueWinnerId` is `null`, so `||` falls through to the lowercase key, which
is `undefined` — and `undefined !== null` is **`true`**. The field therefore reports the
exact opposite of what it means, for every league still in progress.

**The fix is one character:** `!== null` → `!= null`. Loose `!=` treats `null` and
`undefined` alike. The very next line already does this —
`isPrivate: (...) != null` — so the correct form is sitting directly below the wrong one.

**Why this is P2 and not higher: nothing reads the field.** Grepped all three packages —
the only occurrence of `IsOver` anywhere is the line that produces it. The mobile app
never asks for it, and neither does the legacy web app. So it is wrong today but harmless
today, and the first consumer to use it would get the inverse of the truth.

That also makes it safe to fix: no caller depends on the broken behaviour.

**Worth checking the same pattern elsewhere when touching this file.** Grepped for other
`) !== null` comparisons over a `||` fallback and found none — this is the only instance.
But `WinnerId` on the line above has the same `||` fallback, and it returns `undefined`
rather than `null` for a winnerless league, which is a subtler version of the same thing.

- **Effort:** XS. One character, plus a test that a winnerless league reports `false`.

### MB-070 · P2 · Every rate limit is multiplied by the replica count

**Found 2026-12-22** by the P0 smoke suite, which has an assertion for exactly this and
had not been run against a deployed environment before:

```
FAIL  hammering an endpoint eventually returns 429  -> never limited in 45 requests
```

45 requests against `/auth/check-username`, whose budget is 30 a minute, and none was
refused.

**The limiter is working.** It emits correct headers — `ratelimit: "30-in-1min"; r=22;
t=48` — and the budget does descend. The problem is that there is more than one budget.
`express-rate-limit` defaults to a **`MemoryStore`, which lives in one process**, and the
Railway service runs multiple replicas. Each keeps its own counter for the same IP.

Traced directly. Forty requests, printing the `r` value each time:

```
29 28 27 29 28 26 25 24 27 23 26 25 24 23 22 21 20 19 18 17 16 22 21 20 15 14 19 18 13 17 12 11 16 15 14 10 13 12 9 8
```

That is not one descending series, it is **two interleaved** — two counters, reached by
turns as the load balancer alternates. Neither got to 30, so no request was ever refused.
**Production behaves the same way**, confirmed with the same probe against
`api.movieboxing.com`.

**So every number in `rateLimit.ts` means N times what it says**, where N is the replica
count. Today, with two:

| Limiter | Configured | Actually |
|---|---|---|
| `emailLimiter` | 10 / 15 min | 20 / 15 min |
| `authLimiter` | 20 / min (failures only) | 40 / min |
| `usernameCheckLimiter` | 30 / min | 60 / min |
| `searchLimiter` | 40 / min | 80 / min |
| `generalLimiter` | 1000 / min | 2000 / min |

**`emailLimiter` is the one that matters.** Its own comment says an unlimited email
endpoint "is somebody else's spam problem", and it is the only limiter that counts
successes precisely because the cost lands in a stranger's inbox. Doubling it doubles
how much mail an abuser can make the app send. The others are inconvenience; this one
reaches third parties.

**This does not weaken MB-026 as much as it looks**, and the file already says why: the
module's header states plainly that per-IP limiting "is NOT a password brute-force
defence" and points at **MB-051** for per-account lockout, which is still open. The
limits are a cost control and a scraper backstop, and they still work — just at twice
the stated rate. MB-026 stays ✅ on that reading; this item is the honest correction to
the numbers.

**Options, cheapest first:**

1. **Divide the configured limits by the replica count.** One env var per limiter, no new
   infrastructure. Fragile: scaling to three replicas silently loosens everything again,
   and nothing in the repo would say so.
2. **Document the real figures** and leave the code alone. Free, and the limits keep
   doing the job they were written for. Does nothing for `emailLimiter`.
3. **A shared store** (`rate-limit-redis` against a Railway Redis). The only option that
   is correct under any replica count, and the only one that makes `emailLimiter` mean
   what it says. Costs a service and a dependency.

**Recommendation: 3 for `emailLimiter` alone if a Redis is ever added for another reason;
otherwise 1 plus 2 now,** because the current state is the bad one — the numbers in the
file are wrong and nothing records it.

- **Do not read the smoke failure as a regression.** The assertion has probably been
  failing against deployed environments since MB-026 shipped; previous runs were against
  `localhost`, which is one process, where it passes. The suite was right and the
  deployment was never checked.
- **Effort:** S for options 1 and 2 together; M for 3.
- **Deferred past 1.0 by Grant, 2026-12-22.** Raised while build 9 was already on App
  Store Connect; he chose not to touch the API before the release. That is the lower-risk
  call — the fix is a behaviour change to a security control, and shipping one between an
  uploaded build and its review buys nothing the release needs. **The limits are weaker
  than this file says in the meantime**, `emailLimiter` most of all, so pick this up
  before anything raises the email volume.

### MB-066 · P1 · Demo data for the App Store reviewer account

**Script written, proven, and run against production 2026-12-19.**

Apple reject under Guideline 2.1 when an app looks empty, and App Store Connect has a
field for demo credentials precisely because reviewers need a working account. The
reviewer account on production is **UserId 21**.

- **`scripts/seed-reviewer.ts`** (`npm run seed:reviewer`). It is the opposite shape to
  `seed-dev.ts` **because it is meant to run against production**, and the difference is
  the whole point of a second script:
  - never truncates; never deletes a row it did not create
  - does not create the reviewer's account - that one is real and registered through the
    app; this only gives it something to look at
  - everything it creates is marked (`[Demo]` league names, `@reviewer.invalid`
    opponents), so a later run finds its own rows and nobody else's
  - writes nothing without `APPLY=1`; the default prints the plan and exits
  - `RESET=1` replaces its own data, `REMOVE_ONLY=1` takes it away and adds nothing
- **Opponents are fake, deliberately.** Dropping the reviewer into real users' leagues is
  worse in both directions: real users get a stranger in their league, and an outside
  reviewer sees real people's display names. `@reviewer.invalid` is RFC 2606 reserved, so
  no real person can ever be mailed at one and no real signup can collide.
- **Deletion is explicit and ordered**, not left to cascades, because MB-029 records that
  nothing references `"Teams"` by foreign key - dropping a league would otherwise strand
  its `"TeamMovies"` rows.
- **Proven against the development database**, then dev was restored with `seed:dev`:
  all three guards refuse (no id, bad id, unknown user); the dry run writes nothing;
  apply creates 2 leagues, 3 opponents and 16 picks; a second run refuses; `RESET=1`
  replaces cleanly; **zero orphans** on all three orphan checks; the four real seed users
  survive untouched.
- **`REMOVE_ONLY` exists because running the script found the need.** `seed-dev.ts`
  refuses while any user sits outside its email domain - which the demo opponents do - so
  without it a development database could not be restored after testing.
- **Reviewers test account deletion**, because Apple requires the app to offer it. If
  they delete the account this data goes with it and the account is gone: re-register and
  re-run. Worse, with Sign in with Apple, deleting without revoking locks that Apple ID
  out entirely (MB-061) - which is what the missing `.p8` below is for.

**~~BLOCKED~~ RUN AGAINST PRODUCTION 2026-12-19, at Grant's word.**

```bash
cd movie-boxing-api
REVIEWER_USER_ID=21 APPLY=1 railway run -e production --service "MovieBoxing API" -- npm run seed:reviewer
```

The service is **MovieBoxing API**, not `Postgres`: `railway run` injects the named
service's variables, and the connection details live on the API, which reads five `DB_*`
variables rather than a `DATABASE_URL`.

- **The dry run is what made this safe to do**, and it earned its place: it named the
  target before anything was written - `UserId 21 — Apple (@apple,
  appstorereviewer@gmail.com)` - which is the confirmation that a demo league was not
  about to be attached to a real person's account.
- **Result:** LeagueId **34** (`[Demo] Awards Season`, drafted) and **35**
  (`[Demo] Summer Blockbusters`, open), the reviewer owning "My Team" in both, with real
  box office on the starters (Spider-Man: Brand New Day $2.53B, The Odyssey $1.81B,
  Toy Story 5 $1.15B) so standings show figures rather than zeroes.
- **Blast radius, checked rather than assumed:** 3 demo opponents, 29 users total, the
  **7 non-demo leagues untouched**, and zero orphaned `Teams` or `TeamMovies`.

**A hole found by reading the join path AFTER the run, and closed.** League search is
`WHERE "LeagueName" ILIKE '%query%'` over **every** league, and `createTeam` skips the
password check entirely when `"JoinPasswordHash"` is NULL - which is what the script set.
The drafted league was protected by MB-010's phase gate, which refuses a join once a
league is past `open`, but **`[Demo] Summer Blockbusters` was joinable by any real user
who searched "summer"**, and they would then have appeared in the reviewer's league
mid-review. Both production leagues were given a `JoinPasswordHash` nobody holds, by
`UPDATE` rather than a delete-and-recreate so there was never a moment with the data
gone, and the script now does this for every league it creates. The reviewer is given
their team directly and never needs to join.

**Worth noting for the submission build:** without UI-012's fix the profile screen would
have shown "2 ACTIVE" above "No active leagues found" - this seed data would have been
invisible exactly where a reviewer looks for it. That fix must be in the build that
ships.

### MB-067 ◐ · ~~**P0**~~ · The Sign in with Apple key · ~~does not exist~~ **created, set and verified 2026-12-19**

**Found 2026-12-19 while trying to set `APPLE_TEAM_ID`, `APPLE_KEY_ID` and
`APPLE_PRIVATE_KEY` on production. They cannot be set, because two of the three values do
not exist anywhere yet.**

- The only `.p8` on Grant's Mac is `~/Documents/Private Keys/AuthKey_W62VRVXWU7.p8`, and
  it is the **App Store Connect API key** for uploading builds (BACKLOG line ~854). That
  is a **different kind of key** from the one Sign in with Apple needs. Using it would
  fail at Apple with `invalid_client`: App Store Connect keys authenticate to App Store
  Connect's API, while Sign in with Apple needs a key enabled for that service to sign the
  `client_secret` JWT sent to `appleid.apple.com`.
- `APPLE_TEAM_ID` is known - **`Z69ML3B3XS`** - but on its own it buys nothing:
  `isAppleServerConfigured()` requires team id, key id, private key **and** at least one
  audience, all four.
- **What Grant has to do**, and nobody else can, since it needs his Apple Developer
  account and the file downloads exactly once:
  1. developer.apple.com → Certificates, Identifiers & Profiles → **Keys** → **+**
  2. tick **Sign in with Apple**, configure it against the primary App ID
     `com.grantmoore.movieboxing`, and register
  3. download the `.p8` **once** and keep it beside the other one; note the **Key ID**
  4. then the three Railway production variables are `APPLE_TEAM_ID=Z69ML3B3XS`,
     `APPLE_KEY_ID=<the new key id>`, `APPLE_PRIVATE_KEY=<the .p8 contents>`
- **`APPLE_CLIENT_IDS` is the separate, more urgent one.** It is set on development and
  **not** on production. Without it the API still boots and serves everything - verified
  by running the new code with no Apple variables at all: health 200, `/api/config` 200,
  login 200, `version_gate=off`, and `/api/auth/apple` degrading to **503**. But a
  reviewer who taps "Sign in with Apple" against a production API without it gets that
  503, which is a rejection. It cannot be confirmed from outside until the merge lands,
  because the route 404s on `main` today; after deploying, this says which state it is in:

  ```bash
  curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.movieboxing.com/api/auth/apple \
    -H 'Content-Type: application/json' -d '{"identityToken":"not-a-jwt"}'
  # 404 = not deployed, 503 = APPLE_CLIENT_IDS missing, 401 = configured correctly
  ```

**RESOLVED for the server half, 2026-12-19.** Grant created the key; the three variables
are set on the production **MovieBoxing API** service and production came back healthy.

- **Key ID `255BZBG6W6`**, team `Z69ML3B3XS`, P-256, and confirmed to be a *different*
  file from the App Store Connect key - which was the trap this item was filed about.
- **Verified against Apple rather than assumed**, which matters because a Sign in with
  Apple key and an App Store Connect key are indistinguishable on disk: both are
  `AuthKey_<id>.p8` holding a PKCS#8 P-256 key. The only way to tell them apart is to
  make Apple judge one. Signing a `client_secret` with it and exchanging a deliberately
  bogus code returned:

  ```
  {"error":"invalid_grant","error_description":"The code has expired or has been revoked."}
  ```

  `invalid_grant` is the proof: Apple **accepted the client assertion** and rejected only
  the fake code. `invalid_client` would have meant the wrong key, a wrong key id or a
  wrong team id. This is the check to re-run if revocation ever starts failing.
- **The private key never passed through a terminal echo or a log**: it was piped from the
  file straight into `railway variables --set`.
- The `.p8` downloads exactly once and is currently at
  `~/Downloads/AuthKey_255BZBG6W6.p8`. It belongs beside the other one in
  `~/Documents/Private Keys/`, and it is **not** in this repository, which is public.

**~~STILL BLOCKING: `APPLE_CLIENT_IDS` is not set on production.~~ Set 2026-12-19.**
Production now holds all four: `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` and
`APPLE_CLIENT_IDS=com.grantmoore.movieboxing`, and the service came back healthy. The
fourth mattered more than the other three: `isAppleServerConfigured()` requires an
audience, and `verifyAppleIdentityToken` validates it, so without it **sign-in itself
fails**, not merely revocation.

**The configuration is done; it is unproven end to end on production, and cannot be
proven yet** - `/api/auth/apple` does not exist on `main`, so the route 404s until
MB-062 merges. The moment it does, this says which state it is in:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.movieboxing.com/api/auth/apple \
  -H 'Content-Type: application/json' -d '{"identityToken":"not-a-jwt"}'
# 404 = not deployed, 503 = a variable is missing, 401 = configured correctly
```

**Also settled while checking this:** the production API service reads its database
through five `DB_*` variables (`DB_HOST`, `DB_NAME`, `DB_PASSWORD`, `DB_PORT`, `DB_USER`),
not `DATABASE_URL`, and `src/config/db.ts` reads exactly those five. So MB-066's seed runs
against production as `railway run -e production --service "MovieBoxing API" -- ...` -
the **API** service, not `Postgres`, because `railway run` injects the named service's
variables and the connection details live on the API.


### MB-065 · P4 · Prerequisites if Android is ever built

**Split from MB-024 on 2026-12-19, when Grant confirmed Android is not planned for the
foreseeable future. P4 means parked by decision, as MB-054 does - not "small and
forgotten". There is nothing to do here until an Android build is actually wanted.**

Why it exists: MB-024 was finished iOS work being held open by a dependency belonging to
a platform nobody is building. That made a completed consent implementation read as
part-done. The Android pieces are real, but they are conditional, and they belong
together rather than scattered through items about other things.

- **The AdMob app ID is wrong, and verified wrong.** `MovieBoxingApp/app.json`:

  ```json
  "iosAppId":     "ca-app-pub-1695673969939729~5384495053",
  "androidAppId": "ca-app-pub-1695673969939729~5384495053",
  ```

  Byte-for-byte the same string. AdMob issues **one app ID per platform**, so this is the
  iOS ID in the Android slot. It is **completely inert today** - an iOS build never reads
  `androidAppId` - which is exactly why it can sit here safely, and also why it would not
  announce itself: the first Android build would simply fail to serve ads, or serve them
  against the wrong app's configuration, with nothing in the iOS work to suggest a cause.
  **Register the Android app in AdMob and use its own ID.**
- **The consent work does carry over.** UMP is cross-platform, so the gate in
  `src/utils/adsConsent.ts`, the ordering fix and the privacy-options control (MB-063) all
  apply to Android as they stand. The published AdMob messages, though, are configured per
  app ID - so a new Android app ID starts with **no messages published**, which is the
  state MB-024's 2026-12-18 run found and diagnosed. Expect it, rather than rediscovering
  it: see MB-024 for what that failure looks like.
- **Push needs FCM.** Android push *is* FCM, and only an APNs key has been set up (see
  MB-050). That is the other hard Android prerequisite and it is not small.
- **Nothing declares this project iOS-only.** `app.json` has no `platforms` key, so the
  Expo default stands and an `android` block is present. No build currently targets
  Android, but nothing stops one either - worth knowing before someone runs
  `expo run:android` and trusts what they see.
- **Not doing:** setting `platforms: ["ios"]` to make the parking explicit. It would be
  honest, but it is a change to shipping config for a documentation benefit, and this item
  is where that decision is now recorded instead.

### MB-025 · P1 · Web session and auth broken
- **Where:** `movie-boxing/auth.ts:114-130` (jwt callback), `:88` (Google `signIn`).
- **Problem:** The NextAuth session lasts 30 days, but the API access token expires after 15 minutes and is never refreshed. After 15 minutes every API call returns 401 and `SessionGuard` signs the user out. Google sign-in posts `{email, name}` to `${API_URL}/users/sync-google`; the real route is `/api/auth/sync-google` and expects a Google `token`, so web Google login always fails. *(Don't "fix" this by trusting a bare email: that would allow account takeover.)*
- **Fix:** Implement refresh in the `jwt` callback (set `token.error` on failure). Send `account.id_token` to `/api/auth/sync-google`.
- **Fixed on `develop` (2026-12-09).** The `jwt` callback now reads the access token's own `exp`, refreshes a minute before it, and sets `RefreshAccessTokenError` only when the API genuinely rejects the refresh token - a 5xx or an unreachable API keeps the session, matching the rule MB-019 established on mobile. Google sign-in sends `account.id_token` to `/auth/sync-google`.
- **In scope despite MB-042 deferring most web work:** this is the "major bug" test - users could not stay signed in for more than fifteen minutes, and Google sign-in never worked at all. Parity work and the lint backlog went to MB-054.
- ~~**Needs a config change to actually work in an environment**~~ - **already in place, checked 2026-12-13.** The website service's `GOOGLE_CLIENT_ID` is present in the API service's `GOOGLE_CLIENT_IDS` in production. Nothing to do.
- **Still outstanding for web auth:** `next-auth` and `@auth/core` are a major behind with critical advisories. That upgrade touches this same code and sits in **MB-054** with the rest of the deferred web work.

### MB-026 · P1 · Abuse controls: rate limiting, CORS, sockets
- **Where:** `movie-boxing-api/src/index.ts:25-32, 41`.
- **Problem:** There's no rate limiting on login, register, verify, check-username, contact or search. HTTP and socket CORS are `*`. Any client can `joinDraft` any league room, with no auth on the socket. A leftover `test_event` emit fires on every connection (line 39).
- **Fix:** Add `express-rate-limit` (strict on auth). Restrict origins to `movieboxing.com` (native apps don't need CORS). Authenticate the socket handshake with the JWT and check league membership before `join`.
- **Done on `develop` (2026-12-09):** rate limiting on all six named endpoint groups, a CORS allowlist shared by HTTP and sockets, the `test_event` emit removed, handshake JWT verification, and `joinDraft` validation + league-existence check + a per-socket room cap.
- **Deliberately NOT done, and NOT outstanding: the membership gate on `join`.** It is implemented and tested behind `SOCKET_REQUIRE_AUTH`, but left off, and **MB-052 settled that this is permanent** - league contents are public by choice, so the room has nothing members-only in it. The switch stays as a tested option; if leagues never gain private content, it and the membership branch in `authorizeJoin` can be deleted.
- **Marked 🟡, corrected from ◐ on 2026-12-09.** It was ◐ while the gate was "pending MB-052". Closing MB-052 as intended behaviour turned that from unfinished work into a decision, so there is nothing left in this item: rate limiting, the CORS allowlist, handshake verification, `joinDraft` validation, the room cap and the `test_event` removal are all done, and the one remaining line of the original fix is declined on purpose. Per-account lockout, which per-IP limiting cannot provide, is its own item (**MB-051**) rather than a missing piece of this one.
- **The `*` CORS was never the hole it looks like.** CORS stops a browser on another site reading responses with the user's cookies; it does not stop anyone calling the API directly, and the native apps are not subject to it. Worth fixing, but the JWT on each route is the actual gate.
- **Deploy note:** no client-side breakage. Both clients now send a socket token, which the server does not yet require, so the API and the apps can ship in either order.

### MB-027 · P1 · Dependency vulnerabilities
- **Where:** `npm audit --omit=dev` (see Appendix).
- **Problem:** Web has critical advisories in **direct** dependencies `next@16.1.6` and `next-auth`/`@auth/core`. The API has a critical transitive `proxy-addr` advisory and high ones in `socket.io`/`engine.io`/`ws`/`body-parser`. Mobile has 68, mostly in the Expo toolchain.
- **Fix:** Upgrade `next`, `next-auth` and `socket.io`. Run `npm audit fix` and re-test. Add Dependabot/Renovate.
- **Done on `develop` (2026-12-09):** API production advisories are at **0** (the critical `proxy-addr` included, which MB-026's `trust proxy` depends on), fixed entirely in the lockfile with no direct dependency touched. Web is 13 to 6 via `next` 16.1.6 to 16.5.1, a non-major upgrade that clears a critical and two highs; it builds. Mobile is 68 to 53.
- **Handed to MB-054, not blocked:** the last two web criticals are `next-auth` and `@auth/core`, both semver-major. MB-042 has since been decided - web is kept, not retired - so the question is no longer *whether* but *when*, and the upgrade touches the same code as MB-025. It is tracked in **MB-054** with the rest of the deferred web work and is no longer counted against this item.
- **Will not fix by upgrading:** mobile's remaining 53. npm's own suggestions are downgrades - `expo` to 52.0.49, `socket.io-client` to 4.2.0, `expo-router` to a mis-tagged 58.0.35 - so `--force` would take the app two Expo SDK majors backwards. They clear when Expo ships updated transitives; several are build-time only.
- **Dependabot added (2026-12-09)**, `.github/dependabot.yml`, which was the last thing outstanding here. **Now 🟡.** Read the row above carefully though: it does **not** mean zero advisories. It means every advisory that has an available fix has been taken, and the rest are tracked where they belong.
- **The three packages are configured differently on purpose**, because a bot that opens weekly PRs across three lockfiles gets muted within a month:
  - **API: full version updates**, weekly, minor and patch grouped into one PR, majors left ungrouped so each gets read. It is the server and the thing with real exposure.
  - **Mobile: security updates only** (`open-pull-requests-limit: 0`, which is GitHub's own documented way to do exactly that). Nearly everything there is pinned by the Expo SDK, and `expo install --fix` is what moves those - not a per-package PR. This session proved the danger: `npm audit`'s suggested "fixes" for this package were **downgrades**, including `expo` 54.0.38 to 52.0.49. A bot following that advice would walk the app two SDK majors backwards. **And then I took npm's advice for this package myself**, without `--force`, and broke the build - see MB-027 above. The argument for keeping a bot away from this package is no longer theoretical.
  - **Web: security updates only.** MB-042 settled that web gets functional and major-bug work only for now, so routine churn is noise, and its `next-auth`/`@auth/core` majors want doing by hand in MB-054 alongside MB-025's code.
  - **GitHub Actions: monthly, grouped.** This is how `actions/checkout` and `actions/setup-node` get security fixes; nothing else updates them.
- **13 ignore rules on mobile**, defensive rather than active (version updates are off), covering the Expo-coordinated set - `expo`, `expo-*`, `react-native`, `react`, `jest-expo`, `@expo/*` and the `~`-pinned `react-native-*` packages. They exist so that whoever raises that limit later does not discover the Expo problem the hard way. All 13 were checked against `package.json` and match a real direct dependency; a rule matching nothing was removed rather than left as decoration.
- **Repo toggles enabled 2026-12-09, on Grant's say-so.** Dependabot alerts and Dependabot security updates are both on and verified (`automated-security-fixes` reports `enabled=true paused=false`). The repository is public, so the dependency graph was already on; no further setting was needed.
- **READ THIS BEFORE BELIEVING THE SECURITY TAB.** Turning alerts on produced **172 open alerts** - 98 mobile, 57 web, 17 API - including a **critical `proxy-addr`** on the API, which this item says was fixed. Both statements are true, because they describe different commits. **GitHub scans the default branch, `main`.** `proxy-addr` is `2.0.7` there and `2.0.8` on `develop`; `origin/develop` is nine commits behind local `develop`, and none of this round's work has been pushed. Every number in this item is about `develop`. The alert count will fall when this is merged, and not before.
- **Alert counts will never match `npm audit --omit=dev` anyway**, even once merged: alerts cover devDependencies and count one per advisory per package, while the audit figures here deliberately excluded dev. The API's 17 alerts are 16 runtime plus one dev (`esbuild`); of those 16, the ones this item fixed are already gone on `develop`.
- **Security PRs are coming, and `open-pull-requests-limit: 0` does not stop them.** They have their own fixed limit of 10 per ecosystem. In theory the `ignore` rules constrain them - the options reference says "All options marked with a [shield] icon also change how Dependabot creates pull requests for security updates, except where `target-branch` is used", and `ignore` carries that icon while `open-pull-requests-limit` does not. **That is still UNTESTED here**, for the reason below.
- **I enabled the toggles before the config was live, and it cost six bad pull requests.** `.github/dependabot.yml` is committed on `develop` and has never been pushed. **Dependabot reads its configuration from the DEFAULT BRANCH**, so with `main` having no config file, enabling security updates set Dependabot running completely unconfigured. Within seconds it opened six PRs against `main`, including:
  - **#6: `expo` 54.0.37 to 58.1.2** - four SDK majors forward in one jump.
  - **#8: `expo-router` 6.0.24 to 58.0.35** - the same mis-tagged version `npm audit` had suggested, now confirmed to be a real published tag and not an npm display artefact.
  These are precisely the upgrades the mobile `ignore` rules exist to prevent, and they happened because the rules were not there to be read. **The ignore rules were never disregarded; they were never seen.** Whether they would have stopped these PRs is still an open question.
- **The order matters and I got it wrong:** get `dependabot.yml` onto the default branch FIRST, then enable the toggles. Enabling them while the config sits on a feature branch is the one sequence that guarantees Dependabot behaves as if you had configured nothing.
- **Resolved 2026-12-09, on Grant's instruction: security updates paused, the six PRs closed.**
  - **Dependabot security updates: OFF** (`automated-security-fixes` reports `enabled=false`). **Dependabot alerts: left ON deliberately** - that keeps the Security tab's visibility, which is the useful half, while stopping the PR stream, which was the harmful half. Alerts are still queryable via the API for triage.
  - **PRs #4-#9 closed**, each with a comment recording why so the record is legible later. #6 (`expo` to 58.1.2) and #8 (`expo-router` to 58.0.35) would have broken the app. #4, #5, #7 and #9 were reasonable bumps in themselves but patch `main`'s lockfile, which `develop` is 17 commits and one `npm audit fix` pass ahead of, so merging them buys conflicts and nothing else. Only PR #3 remains open.
- **This item is 🟡 in the strict sense of the marker: the config is written and committed on `develop`, and is in effect NOWHERE.** Dependabot cannot read it until it is on `main`, and security updates are deliberately off until then. Do not read 🟡 here as "Dependabot is running".
- **To turn it back on, in this order** - the order is the whole lesson from today:
  1. Merge `develop` into `main`, so `.github/dependabot.yml` is on the default branch where Dependabot reads it. Version updates for the API begin on the following Monday.
  2. Re-enable security updates: `gh api -X PUT repos/jgrantmoore/MovieBoxing/automated-security-fixes`.
  3. **Read the first batch of mobile security PRs by hand.** This is the open question the config comments flag: whether `ignore` rules constrain security PRs is documented only by an icon convention, and today's six PRs tested nothing because no config was live. If an Expo-pinned package still gets bumped with the config in place, the ignore rules do not cover security updates, and the remaining lever is leaving security updates off for mobile and triaging its alerts by hand.
- **Practical consequence worth acting on:** until `develop` is merged, Dependabot will raise security PRs against `main` for things already fixed here - `proxy-addr`, `next`, `body-parser`, `engine.io`. Merging first avoids reviewing the same upgrades twice.
- **What makes these PRs triageable** rather than guesswork is that CI (MB-030) now runs typecheck, lint and tests on each one. But the smoke suite is still not in CI, so a green API dependency PR is not proof the API behaves: run `npm run smoke:p0` by hand before merging anything touching `express`, `pg`, `socket.io` or `jsonwebtoken`.
- **Not counted as outstanding:** mobile's remaining advisories. There is no upgrade that fixes them, so leaving them is the only available action, not a deferred one. They clear when Expo ships updated transitives. Re-check after each SDK bump.

### MB-058 · P4 · `www.movieboxing.com` does not exist

- Found on 2026-12-11 while adding `applinks:www.movieboxing.com` to the app's associated domains, as Grant asked. `dig www.movieboxing.com` returns **no record**; `curl` says "Could not resolve host". The apex is fine - `movieboxing.com` resolves to Cloudflare and serves a valid `apple-app-site-association` with appID `Z69ML3B3XS.com.grantmoore.movieboxing`.
- **Three separate places already assume `www` works**, which is why this is worth a line rather than a shrug:
  1. `MovieBoxingApp/app.json` - `applinks:www.movieboxing.com`, added on request and **inert until DNS exists**: Apple cannot fetch an AASA from a host that does not resolve, so universal links from `www` URLs will simply open Safari. Harmless, just dead.
  2. `movie-boxing-api/src/middleware/corsOptions.ts` - the MB-026 allowlist includes `https://www.movieboxing.com`. Equally dead: no browser can ever send that Origin, because the host does not exist.
  3. Anything linking users to a `www` URL would fail outright, which is the only genuinely user-visible case.
- **The fix is one DNS record**, not a code change: a CNAME from `www` to the apex at Cloudflare. Everything above then starts working on its own, and the two config entries become correct rather than aspirational.
- **Or decide `www` is not wanted** and delete both config entries instead. Either is fine; what is not fine is leaving config that claims a host that is not there.

**RESOLVED 2026-12-13, live in production.** Grant chose the redirect and made both Cloudflare changes himself; this was never a code problem.

- **What is live:** a proxied `www` record (it resolves to the same Cloudflare addresses as the apex, and reports as `A` because Cloudflare flattens proxied CNAMEs), plus a Redirect Rule sending `www` to the apex with a 301.
- **Verified from the terminal, not from the dashboard:** `/` 301s to the apex; `/leagues/1` and `/profile/grant` 301 **with the path intact**; `?tab=roster&sort=gross` survives; and following the chain ends in a 200. The path check is the one that matters - a *Static* redirect instead of a *Dynamic* one looks perfect on the homepage while silently sending every deep link to `/`.
- **`applinks:www.movieboxing.com` has been REMOVED, and this is now a documented fact rather than my earlier guess.** Apple's "Supporting associated domains" says: "You must host the file using https:// with a valid certificate and with no redirects", and, directly on this case, "If your site uses multiple subdomains (such as example.com, www.example.com...), each requires its own entry in the Associated Domains Entitlement, and each must serve its own apple-app-site-association file." A 301 means `www` serves no file of its own, so the entry could never have validated. Adding it was my suggestion and it was wrong; the apex entry alone is correct.
- **The CORS entry for `www` was deliberately KEPT**, which reverses what I said when filing this. The distinction: `applinks:www` asserted something *impossible*, while the CORS entry is merely *dormant* - no page is served from `www`, so that Origin never arrives, but it costs nothing and means a future switch to a real `www` host works rather than failing in a way that reads like an API bug.
- **If `www` is ever promoted to a real host** (Railway custom domain + serving the app directly), then `applinks:www` becomes correct and should come back, because `www` would serve its own association file.

### MB-057 · P3 · Push notification follow-ups

- Split out of MB-050 on 2026-12-09, once the feature worked. None of these is urgent; all three are the kind of thing that is cheap now and annoying later.
- **No receipts job.** `checkExpoReceipts` in `pushService.ts` is written and correct but nothing calls it on a schedule. Token pruning therefore happens only on the immediate ticket error, which catches most dead tokens but not the ones Expo only reports asynchronously. Wire it to a daily cron over the ticket ids from the previous day.
- **`NotificationLog` grows without bound.** Nothing prunes it. Deleting rows older than a season is safe: every release key embeds a date, so an old row can never suppress a current notification. At this scale it is years away.
- **No per-recipient throttle.** Proposing and cancelling trades repeatedly would generate a push each time, since the dedupe key is the trade id and a new proposal is a new id. Not an abuse vector worth building for at this scale, but it is the obvious one. A cap of N `trade_offer` pushes per recipient per hour, read straight off `NotificationLog`, would do it.

### MB-059 · P1 · No password reset: a forgotten password is permanent

**Found 2026-12-13** while working out the production deploy order for MB-014, and it corrects a claim this document already made.

MB-014's note said the ordering constraint was tolerable because "password reset by email is the fallback". There is no such fallback. The API's complete auth surface is `login`, `register`, `sync-google`, `check-username`, `logout`, `refresh`, `verify-email`, `resend-code`. `forgot` and `password reset` match **zero** lines in the API and **zero** in the mobile app, which has only `login.tsx`, `register.tsx` and `privacy.tsx`.

**Consequences, in order of seriousness:**

1. **A user who forgets their password is locked out permanently.** There is no self-service recovery and no admin tool for it either. For a public release this is close to mandatory - it is the single most common support request any app with passwords receives.
2. **It removes the mitigation MB-014's deploy note relied on.** After the API deploys, a user on the old TestFlight build who tries to change their password sees `Technical Foul - Failed to update profile` (the old screen swallows the API's actual message, which MB-017 fixed only on `develop`) and has no other way to change it. Updating the app is the only remedy.
3. **Google-only accounts are unaffected**, since they have no `PasswordHash` and the check is `wantsPasswordChange && currentHash`.

**Fix:** a `POST /auth/forgot-password` issuing a single-use, expiring, hashed token by email, and `POST /auth/reset-password` consuming it, plus a "Forgot password?" link on `login.tsx`. The email path already exists for verification codes, so the sending half is solved. Revoke all `RefreshTokens` on a successful reset, as MB-014 already does for a password change.

**Not a blocker for this deploy** - it is a pre-existing gap, not something the deploy introduces. But it should be fixed before any public App Store release, and it means the MB-014 note's reasoning needs the correction above.

**BUILT 2026-12-14 (🟡 on `develop`), API and mobile.**

**The flow.** `POST /auth/forgot-password` takes an email and issues a single-use
code; `POST /auth/reset-password` takes the email, the code and the new password,
and consumes it. A new `app/(auth)/forgot-password.tsx` drives both halves from
one screen, reached by a **"Forgot Password?"** link under the password field on
`login.tsx`. No deep link and no web page is involved - the code is typed into
the app, the same way the verification code already is, so nothing depends on
universal links being configured or on the legacy web app (MB-042).

**The code is 8 characters, not 6 digits**, from a 30-character alphabet with
`I L O U 0 1` left out. That is just under 2^40, about a million times the
verification code's space. The reason for the difference: guessing a
verification code ticks an account as verified, guessing a *reset* code hands
over the account, and `VerificationCodes` guards its 5 attempts in a
module-level `Map` that empties on every deploy and is per-instance.
`"PasswordResets"."Attempts"` is a column for exactly that reason.

**What a successful reset does**, beyond setting the hash:
- **Revokes every refresh token**, as MB-014 does for a password change, so
  whoever drove the user to reset is signed out everywhere. Unlike MB-014 it
  issues **no replacement token**: that caller was already authenticated and
  this one has proved only that they can read the inbox, so they sign in afresh.
- **Sets `IsVerified = TRUE`.** Redeeming a code emailed to the address proves
  control of the address, which is all `verify-email` ever proved. Without this,
  an account that registered, never verified and then forgot its password would
  reset successfully and still be refused at login with 403 - a second dead end
  reached from the first.

**Account enumeration was the design constraint.** `forgot-password` returns the
same sentence for a real address, an unknown one, a Google-only account, a
request inside the cooldown and a failed send. Anything else makes it an oracle
for "does this address have an account", testable against any list. The smoke
suite asserts the two messages are byte-identical rather than merely both 200.

**Google-only accounts** have no `PasswordHash` to reset, so no code is issued.
They get an email saying to use Google instead - sent to the account holder, not
returned to the caller, so it reveals nothing to whoever typed the address.
Saying nothing at all would leave the owner waiting for an email that is never
coming.

**Stored hashed, as the item asked.** `"CodeHash"` is a SHA-256 hex digest;
the code itself lives in one email and nowhere else, so a database leak yields
nothing redeemable. Plain SHA-256 rather than bcrypt deliberately: the input is
40 bits of system randomness with a 15-minute life, not a human-chosen password,
and no sensible cost factor changes the arithmetic on 2^40. Lookup hashes the
submitted code and queries by digest, so no secret is ever string-compared.

**Limits.** `forgot-password` is on `emailLimiter` (it will mail an address the
caller merely typed) and shares that bucket with `resend-code` and
`contact/create`. `reset-password` is on `authLimiter`, which counts failures
only, so a user getting their own code right spends nothing. Plus a 60-second
per-account cooldown, one outstanding code per account, and a 5-attempt cap that
burns the code.

**Files:** `migrations/004_password_resets.sql`, `src/utils/passwordReset.ts`
(new), `src/utils/helpers.ts` (`validatePassword`),
`src/controllers/authController.ts`, `src/routes/authRoutes.ts`, `src/index.ts`,
`src/__tests__/passwordReset.test.ts` (new), `scripts/smoke-p0.mjs`,
`MovieBoxingApp/app/(auth)/forgot-password.tsx` (new),
`MovieBoxingApp/app/(auth)/login.tsx`.

The three email bodies now share one `emailShell` helper rather than a third
copy of forty lines of table markup. **The verification email's output is
unchanged** - verified by rendering it from `HEAD` and from the new code and
diffing the two: identical apart from two whitespace-only differences between
table rows, which no mail client can render. (The shell takes a `title` so that
email keeps `MovieBoxing Verification`, and the footer's `©` stayed a literal
character rather than becoming `&copy;`, so that the diff really is only
whitespace.)

**⚠️ `PASSWORD_RESET_ECHO` must never be set in a deployment.** A reset code
exists only in an inbox, and the smoke suite speaks HTTP only, so with the flag
set `forgot-password` returns the code as `devCode` and the suite can exercise a
reset that actually works. Three guards, because getting this wrong hands out
password resets: the flag must be `true`, `NODE_ENV` must not be `production`,
**and the caller must be on loopback** - a deployed API sits behind Railway's
proxy and never sees `127.0.0.1`, so even a mis-set flag gives a remote caller
nothing. It is deliberately **absent from `.env.example`**: copying that file is
precisely how `PUSH_DRY_RUN=true` silently disables production push, and this
flag must not repeat it. The API logs a warning at startup when it is set.

**Verified.** Migration `004` applied to the **development** database and
checked structurally (7 columns with types, the foreign key to `Users`, the
`UNIQUE` on `"CodeHash"`, both indexes). The smoke suite grew from 152 to
**176 assertions**; **175 pass** against the new code run locally against the
development database. 24 of those are new and all pass, covering both refusal
paths, enumeration-resistance (identical messages), a wrong code, a valid code
aimed at another account, a refused password not burning the code, single use,
session revocation, the attempt cap burning the code, and that a capped-out
reset leaves the account working. API unit tests went 33 → **60**, all passing.
Mobile: typecheck, lint, 45 tests and `expo export` all clean.

**The one failing assertion is not this change.** `the date search filters on
matches the stored date the draft checks` (MB-022) fails with *"no overlap to
compare"*: it searches TMDB for `Avengers` and compares the hits against the 20
seeded movies, and today TMDB returns `Avengers: Doomsday` while the seed's
"next 20 upcoming" window contains no Avengers film at all. `comparable.length`
is 0 whatever the code does. The assertion is **data-dependent and will keep
misreporting** whenever the search term and the seeded window do not overlap -
worth rewriting against a title the seed actually holds, but that is MB-022's
problem, not this one.

**Left to do:**
1. **Apply migration `004` to production.** Additive by construction - one
   `CREATE TABLE IF NOT EXISTS` and two indexes, in a transaction, no changes to
   existing tables. Not yet run anywhere but development.
2. **Deploy the API**, then re-run the suite against the development
   environment, then production.
3. **Ship an app build.** The link and the screen are useless until TestFlight
   has them. Note that this is also what MB-014's deploy note wanted as a
   fallback - once both are out, a user on an old build who breaks their
   password change has a real way back in.
4. **`register` and `updateUser` still enforce no password rule at all** -
   register checks only that the field is non-empty. `validatePassword` (8-200
   characters) is used by `reset-password` only, because adding a rule to those
   two changes endpoints the shipped app already calls. So an account can
   currently be registered with a password it could not reset to. Worth closing;
   deliberately not done here.
5. **Nothing prunes `"PasswordResets"`.** Same note as `NotificationLog`, and
   the `IX_PasswordResets_ExpiresAt` index is there for it. Years away at this
   scale; a daily delete of rows past their expiry would do it.

### MB-050 · P2 · Server push notifications don't exist

- **Context:** split out of MB-015 on 2026-12-09. The app used to POST its Expo push token to `/user/save-push-token` at every launch; that endpoint has never existed, so the call 404'd silently and the token was dropped. Grant confirmed a push server is wanted eventually, so the call was removed rather than left broken, and the feature is tracked here.
- **What exists today:** nothing server-side. Every notification is **local**, scheduled on the device by `MovieBoxingApp/src/utils/teamNotificationScheduler.ts` for the day before a movie releases. The API has no endpoint, no `UserPushTokens` table, and no code anywhere that sends a push.
- **What building it needs:**
  - a `UserPushTokens` table (`UserId`, `Token`, `Platform`, `CreatedAt`, `LastSeenAt`), unique on `Token`, with a migration in `movie-boxing-api/migrations/` and a foreign key to `"Users"` — the first table added since MB-029 was written, so add it with keys rather than inheriting that problem
  - `POST /api/user/push-token` behind `requireAuth`, upserting on `Token` and re-pointing a token that moved to a different account
  - deleting the user's tokens on logout, and on account deletion (MB-023)
  - something that actually sends: Expo's push API, driven by whatever event is worth a push (a trade proposed, the draft reaching your turn, a movie releasing)
- **Client work, both of which were wrong before and must not come back:** register the token **after login** and again when it changes, not once at launch before the user exists; and keep `getExpoPushTokenAsync`'s physical-device check around the token only. It used to wrap the whole function, which stopped local reminders getting permission on simulators.
- **Decide first whether a push is wanted at all.** The local reminders already cover the main case (your movie opens tomorrow), and server push mostly adds the social events — a trade offer, your draft turn. Worth confirming that is the value before building the table.
- **Related:** MB-015 (where this came from), MB-020 (the local reminders are buggy across teams), MB-024 (permission is requested at launch with no context), MB-029 (foreign keys), MB-023 (account deletion must clear tokens).

**BUILT 2026-12-09 (🟡 on `develop`).** Grant asked for release reminders to move server-side "in case something changes in between the user's app opens", plus the social notifications named above.

- **Why server-side release reminders are the right call, not just a preference.** The nightly TMDB sync already detects `hasUSReleaseDateChanged`, so the server learns on the night a film moves. A device that is not opened again keeps the OS notification it scheduled from stale data and fires on the wrong day. That gap cannot be closed on the client.
- **What it cost, and this was unavoidable:** the on-device scheduler fired at 9 AM *on the user's own clock*, for free. A cron tick happens at one instant worldwide. So `UserPushTokens` stores each device's IANA timezone and the job runs **hourly**, sending only to users whose own local time has reached the reminder hour. A daily tick could only ever be right for one timezone.
- **The local scheduler was NOT deleted.** Push is best-effort — no token, denied permission, a simulator, no network. The server is authoritative *when it has a token for that device*, and `teamNotificationScheduler.ts` stands down only then, falling back to local scheduling otherwise. It still cancels this team's stale local reminders before standing down, or a user who registered after scheduling some would be told twice for every release.
- **One notification per film per morning, not one per team.** Found by running it: the seed admin owns *Avengers: Doomsday* on three teams in three leagues, and the first version sent **three pushes for one film**. Each was individually correct — the lineup decision really is per league — but three buzzes is what makes people disable notifications. Candidates are now grouped by (user, film, date) into one message naming the leagues, with the single-league wording left byte-identical to what the device used so the common case did not silently reword.
- **The dedupe key carries the release date** (`release:<userId>:<movieId>:<date>`), which is the feature rather than an implementation detail: when a studio moves a film, the key changes and the user is told again. A key of user+movie alone would read as "already sent" and swallow exactly the correction this exists to deliver.
- **The snake-draft arithmetic was extracted, not copied.** `notifyDraftTurn` needs precisely the calculation `pickMovie` already used to verify a turn. Two copies would have been MB-022's fault again, so both now call `draftOrderForPickPosition` in `helpers.ts`.
- **A failing push never fails the thing that caused it.** Everything in `pushService.ts` swallows its own errors; the trade and draft hooks are called with `void` so neither a user's pick nor a trade proposal waits on a round trip to Expo.
- **Verified** (`npm run verify:push`, 22 assertions, `PUSH_DRY_RUN=true`): a film releasing tomorrow produces one reminder however many leagues it spans; a second run the same morning sends nothing; **a moved release date produces a second, corrected reminder**; nothing is sent at 3 AM local; a user with no device gets nothing; and over real HTTP, the *target* of a trade is notified while the proposer is not, and the *next* drafter is put on the clock. Plus 32 API unit tests (timezone arithmetic across DST, ticket-to-token mapping, chunking at 100) and 4 new mobile tests for the handoff. The smoke suite is 140 → **152**.
- **Discrimination checked:** dropping the date from the dedupe key, mis-mapping the ticket index, and swapping UTC calendar arithmetic for local-clock arithmetic each turn exactly one test red — the last only in a DST timezone, the same way MB-022's day-early bug hid on a UTC server.
- **NEEDS WORK ONLY GRANT CAN DO, and nothing is delivered until it is done:**
  1. ~~**An APNs key must be uploaded to Expo**~~ - **DONE 2026-12-13.** A `.p8` push key was generated and assigned to `com.grantmoore.movieboxing` under team `Z69ML3B3XS`. Expo now holds it, so the relay can authenticate to Apple. **FCM is not needed** while Android is parked (MB-065, which now holds the Android prerequisites) - Android push *is* FCM, so that becomes required only if Android ships.
     - **Two traps worth knowing, both hit on the way:** `eas-cli` 18.7.0 failed Apple login with "iTunes service key is empty", a stale-fastlane symptom; `npx -y eas-cli@latest` got straight through, so run the current CLI for anything touching Apple auth. Then key creation failed with "agree to the latest Program License Agreement" until that was accepted in the Apple Developer account - it blocks all credential creation and is unrelated to the tooling.
     - A `.p8` auth key is valid for **both** sandbox and production APNs and is stored once per project, so this one key covers development and release builds alike. What still differs per build is `aps-environment`, which decides which environment a given device token belongs to.

### Apple credentials on EAS, and when they expire

All four iOS credentials now live on EAS, set up 2026-12-13. **Written down here because the only other record is a terminal buffer**, and two of them expire on a date nobody will remember.

| Credential | Identifier | Expires | Notes |
|---|---|---|---|
| Push Key (APNs) | `38UTW5496W` | does not expire | Covers sandbox **and** production APNs |
| Distribution Certificate | serial `746939A7AE8C2B5D11F93935F07E5475` | **13 Dec 2027** | Signing identity for release builds |
| Provisioning Profile | `YYV97P7XC6` | **13 Dec 2027** | Dies with the certificate above |
| App Store Connect API Key | `W62VRVXWU7` | does not expire | Lets `eas submit` upload with **no Apple 2FA** |

Apple Team is `Z69ML3B3XS` (MovieBoxing LLC) throughout, which matches the `appID` prefix in the AASA file the live site serves.

- **The two 2027 expiries are a real trap.** A build that worked all year will fail a few days either side of 13 Dec 2027 with a signing error that reads like a configuration mistake. `eas credentials` regenerates both, but that needs an Apple login with 2FA, so it cannot be done by automation or by anyone without the Apple account.
- **The API Key's `.p8` downloads exactly once**, and App Store Connect will not show it again. It is at `~/Documents/Private Keys/AuthKey_W62VRVXWU7.p8` on Grant's Mac - **not in this repository, which is public.** If it is lost the key must be revoked and a new one made. EAS holds its own copy, so routine submits do not need the local file.
- **Two traps when setting these up**, both hit: `eas-cli` 18.7.0 fails Apple login with "iTunes service key is empty" (use `npx -y eas-cli@latest`), and the Apple Program License Agreement gate blocks all credential creation until accepted - it stopped the push key and is unrelated to tooling.

**TestFlight uploads are now unattended (2026-12-13).** First EAS build and submit: build 3 of `com.grantmoore.movieboxing` reached App Store Connect, EAS submission `97ac19c6` status `finished`. Three pieces make it need nothing from a human: the **API Key** authenticates with no 2FA, **`ascAppId: "6762702231"`** in `eas.json`'s `submit.production` names the destination app, and **`autoIncrement`** with `appVersionSource: "remote"` owns the build number. Every previous TestFlight build went through Xcode's Archive → Distribute, which is why EAS held no credentials and `submit:list` was empty until today.

- `ascAppId` is safe in a public repo: it is the number in every App Store URL (`apps.apple.com/.../id6762702231`), not a secret. The `.p8` is the secret and is not here.
- **`eas submit --non-interactive` fails without `ascAppId`** with "Set ascAppId in the submit profile (eas.json) or re-run this command in interactive mode", *after* uploading the archive to EAS's own staging - which reads like a successful upload in the log but never reaches Apple. Read past "Uploaded to EAS Submit" before believing a submit worked.
**Production push is verified end to end (2026-12-13).** The TestFlight build was installed on a real iPhone, registered its token against the **production** API (`grant`, UserId 1, `ios`, `America/New_York`), and a push sent through Expo's relay was **accepted by production APNs** - ticket `ok`, receipt `ok` - and **arrived on the handset**, confirmed by Grant. Every link in the chain now has evidence behind it: APNs key, token registration, recipient selection, dedupe, sandbox delivery and production delivery.

- **The token string is identical in both environments.** Expo tokens are per device per project, not per environment, so installing the TestFlight build re-registered the same `ExponentPushToken[…vA3Rz]` under production APNs. Consequence worth knowing: a development build on that same device will stop receiving pushes until it is reopened and re-registers, because Expo's mapping for that token now points at production.
- The production test deliberately went **straight through Expo's relay**, not by creating a trade on the production database. The selection logic (`notifyUser`, dedupe, grouping, recipient choice) is environment-independent and was already proven on development with 22 integration assertions; the only thing production could tell us was whether the **delivery path** works, and creating live data to learn that would have been a poor trade.
- **Local builds need `fastlane` and `cocoapods` on the machine**, which cloud builds do not. Installing fastlane via Homebrew pulled Ruby 4.0.10 alongside 4.0.2 and invalidated CocoaPods 1.16.2's gem tree (`Gem::MissingSpecError` on `ffi`); `brew reinstall cocoapods` fixed it. Also export `LANG=en_US.UTF-8` - CocoaPods aborts on an ASCII-8BIT locale, which is how a non-interactive shell runs by default.
  - **Expo Build is NOT required, checked 2026-12-11.** The setup docs say plainly: "you can use the `expo-notifications` library without Expo Build by building your project locally." This project is CNG - `ios/` and `android/` are generated and gitignored, and builds happen through `expo run:ios` on Grant's Mac - so the push service costs nothing and needs no cloud build. `eas credentials` is still required, and the docs say so for exactly this case: "If you are not using Expo Build, run `eas credentials` manually." That one Expo interaction is unavoidable, because Expo's relay needs the key to authenticate to Apple on our behalf.
  - **The iOS push entitlement is automatic - SETTLED, do not re-research.** This was flagged as unverified when the feature landed. The `expo-notifications` config plugin adds it during prebuild: `ios/MovieBoxing/MovieBoxing.entitlements` contains `aps-environment` = `development`, and `npx expo config --type introspect` reports the same. Nothing to enable by hand in Xcode.
  - ~~**Watch `aps-environment` on the first RELEASE build.**~~ - **SETTLED 2026-12-13. A production build carries `production`.** Read straight out of the signed binary rather than inferred from docs:

    ```
    codesign -d --entitlements :- Payload/MovieBoxing.app
      aps-environment:         production
      application-identifier:  Z69ML3B3XS.com.grantmoore.movieboxing
      associated-domains:      ["applinks:movieboxing.com"]
    ```

    So Expo's config plugin switches the entitlement by build profile: a `development` build gets the APNs sandbox, a `production` build gets production. Expo's own docs never say this (both the setup and what-you-need-to-know pages were checked), which is why it stayed an open question - the answer was in the artifact all along, and one `codesign -d` on the first release build settled what no amount of reading could.
  - **The same build confirmed two other things worth checking on any release artifact.** `https://api.movieboxing.com` is baked in with **no** trace of the development Railway host, so the `production` profile's `env` block did its job; and it is signed by `iPhone Distribution: MovieBoxing LLC (Z69ML3B3XS)`, the certificate created the same day. `codesign -dvvv` and a `grep` over the app bundle are cheap and catch a build pointed at the wrong API before it reaches testers.
  2. ~~**Run migration `003_push_notifications.sql`.**~~ - **APPLIED TO PRODUCTION 2026-12-13.** Run through `railway run -e production`, so the credentials stayed in the subprocess. Verified after by structure, not just existence: both tables, all 12 columns with types, both foreign keys to `Users`, both `UNIQUE` constraints, both indexes, and `Users` still at 26 rows. Additive by construction - 0 drops, 0 alters on existing tables, 0 deletes, `IF NOT EXISTS` throughout, in a transaction.
     - **Migrations 001 and 002 were confirmed applied first** (`UQ_TeamMovies_League_Movie`, `UQ_TeamMovies_Team_Slot`, `UQ_Users_Email`, `UQ_Users_Username`). A first probe reported one missing, which was a constraint name I wrote from memory rather than read from the migration - not a gap in production.
     - **The environment audit changed nothing, because the defaults are already right.** `PUSH_DRY_RUN` unset, so sends are live - note that `.env.example` sets it to `true`, so copying that file into a deployed environment would silently disable every push. `PUSH_REMINDER_HOUR` unset, defaulting to 9. `trust proxy` resolves to **1** from `RAILWAY_ENVIRONMENT_NAME`, correct for Railway's single proxy and exactly what MB-026's rate limiting keys on. `CORS_ORIGINS` unset, defaulting to the apex plus `www`, localhost admitted only outside production.
     - **The one variable still worth adding is `EXPO_ACCESS_TOKEN`** (unset). Without it, anyone who learns a device's push token can send to that device through Expo's relay. It has to be generated from the Expo account, so it is Grant's to add.
  3. ~~**A real device run.**~~ - **DONE 2026-12-13. A push reached a handset.** A development build on a physical iPhone registered a token (UserId 1, platform `ios`, timezone `America/New_York` - a real value, not the fallback), a live trade offer from `rival` created TradeId 1, the server wrote `trade_offer | user 1 | key trade_offer:1` to `NotificationLog`, and the notification arrived. **All three blockers are now cleared and the feature is proven end to end**: APNs key, token registration, recipient selection, delivery.
     - **Two traps for the next person testing this locally.** `expo run:ios` does NOT read `eas.json`, so without a `.env.local` the app silently points at **production** (`src/config.ts` falls back there deliberately). And the development database holds only the four `@seed.test` users, so logging in with a real account fails - use `admin` / `DevPassword123!`.
  4. **Draft turns are suppressed while that league's draft screen is open (2026-12-13).** The board updates live over the socket, so a banner on top of it says nothing new. `handleIncomingNotification` in `MovieBoxingApp/src/utils/notifications.ts` checks `kind === 'draft_turn'` against the league the draft screen registered through `setOpenDraftLeague`, and suppresses banner, sound and the Notification Center entry.
     - **Safe because the handler only runs in the foreground.** iOS presents notifications itself when the app is backgrounded and never consults the handler, so a turn arriving while the user is elsewhere is still delivered normally. The only case this can silence is the one where they are demonstrably watching.
     - **The `kind` check is load-bearing and nearly went untested.** `notifyTradeOffered` carries a top-level `leagueId`, so without that check a trade offer *in the league being drafted* would be silenced too. The first version of the test passed a trade payload with no `leagueId`, so removing the kind check left all ten tests green - it proved nothing. Rewritten against the server's real payload shapes, removing the check now fails. 10 tests, mobile suite 35 to 45.
- **Follow-ups split out as MB-057:** no receipts job, `NotificationLog` unbounded, no per-recipient throttle.

### MB-028 · **P1** · Personal jokes in production code  *(raised from P2 — it breaks a flow)*
- **Where:** `movie-boxing-api/src/controllers/userController.ts:224`,
  `teamControllers.ts:714` (`userId == 7` → 403 "Nick, you have lost … privileges");
  `utils/helpers.ts:166-175` (comment naming a person). Note the line numbers in the
  original entry were stale; these are current as of 2026-12-19.
- **Problem:** this was filed as a tidiness item, and it is not one. The check in
  `userController.ts` is:

  ```ts
  if ((userId == 7) && (name || username)) {
      return res.status(403).send("Nick, you have lost naming privileges.");
  }
  ```

  `PUT /user/update` with a username **is the new-user username prompt's save call**. So
  whoever holds `UserId 7` cannot complete onboarding: they pick a name, and the API
  refuses it with a stranger's name in the error. They also cannot rename a team.
- **This is not hypothetical.** Hit on 2026-12-19 on the development database while
  verifying MB-061/MB-064: the tester was assigned `UserId 7` and the username prompt
  refused to save. The joke is an **identity-based 403 on a sequence value** - it lands on
  whoever happens to be seventh, in whichever database, which is a different person in
  development and in production.
- **Fix:** remove both checks and the comment. If renaming ever needs restricting, it is a
  `CanRename` column or an admin tool, not a user id literal.
- **Check before shipping Apple sign-in to production:** who is `UserId 7` in the
  production database, and have they ever reported being unable to rename anything.

### MB-029 · P2 · Schema, migrations and constraints  *(started)*
- **Where:** The schema is now captured at `movie-boxing-api/migrations/000_baseline_schema.sql`, dumped from production. There is still no migration *runner* — files are applied by hand with `psql`.
- **What the baseline revealed:** the only constraints in the entire database are primary keys, one index on `ContactRequests."UserId"`, and two foreign keys (`VerificationCodes.UserId`, `ContactRequests.UserId`). No uniqueness on `Users.Email`/`Username` (MB-048) or `Movies.TMDBId`, and no foreign keys between leagues, teams, picks and trades.
- **Problem:** Correctness depends on constraints nobody can see. Several bugs above are only safe with uniqueness constraints.
- **Fix:** Introduce migrations (node-pg-migrate, Kysely, Drizzle…), dump the current schema as the baseline, then add `UNIQUE TeamMovies(LeagueId, MovieId)`, `UNIQUE TeamMovies(TeamId, OrderDrafted)`, `UNIQUE Teams(LeagueId, OwnerUserId)`, `UNIQUE Movies(TMDBId)`, `UNIQUE Users(Username)` and `UNIQUE Users(Email)`, plus FK `ON DELETE` rules. *Verify the existing constraints first.*

### MB-030 · P2 · Tests, CI and green builds
- **Where:** All packages. There are no test frameworks and no `.github/`.
- **Problem:** `tsc` fails in mobile with 4 errors (`app/(tabs)/leagues/[id]/index.tsx:543`, `app/(tabs)/leagues/create/index.tsx:72,73,198`; line 198 uses `justifySpaceBetween`, an invalid style key that should be `justifyContent`). Lint shows 11 errors in mobile (including the duplicate `LeagueData` at `src/types/league.ts:36,49`) and 71 in web.
- **Fix:** Fix the type and lint errors. Add a CI workflow (tsc + lint per package). Add API integration tests (supertest + a test Postgres) that start with the P0 authorization cases and draft/trade transactions.
- **Done on `develop` (2026-12-09):** all type errors across the three packages, all 11 mobile lint errors, a CI workflow with a job per package, and the first tests in the repo - 16 of them, on the session-handling logic from MB-019, which is where the gap was most expensive.
- **Still open, in the order I would take them:**
  1. **A CI Postgres for the smoke suite.** This is the big one. The suite - 140 assertions as of 2026-12-09, plus 11 socket ones - already covers the P0 authorization cases and the draft/trade transactions this item asks for - what it lacks is somewhere to run unattended. A `services: postgres` container plus `migrations/000_baseline_schema.sql` and the seed would do it; TMDB is the awkward part, though `seedSyntheticMovies` already exists as a fallback for exactly this.
  2. ~~**Web lint:** 52 errors.~~ **Moved to MB-054** (2026-12-09). MB-042 is decided - web keeps parity eventually but gets only functional and major-bug work for now, and a lint backlog is neither. CI reports it without blocking, which is the right place for it to sit.
  3. **Mobile warnings:** 71, largely unused variables and `==`. Harmless, and a `--max-warnings` ratchet in CI would stop them growing.
  4. **Component and screen tests.** All 31 mobile tests cover plain modules only; nothing renders a screen yet, which is why MB-021's and MB-024's client changes are reviewed rather than tested.
- **The first CI run earned its keep immediately (2026-12-13).** API and Mobile passed; **Web failed on something that passes on every developer machine** - `Cannot find module '@/public/images/Movies/boxingloveL.png'`. The images are committed and the case matches; the cause is that Next declares image modules through `next-env.d.ts`, which it GENERATES and this project gitignores. It exists wherever `next build` has run and does not exist in a fresh checkout. Fixed with `movie-boxing/types/next-images.d.ts`, carrying only `/// <reference types="next/image-types/global" />`.
  - **Committing `next-env.d.ts` would NOT have fixed it**, which is the obvious remedy and the wrong one: current Next writes `import "./.next/types/routes.d.ts"` into that file, so a checkout with no `.next` - exactly what CI is - would fail on that import instead. Verified by reproducing both failures locally: hiding `next-env.d.ts` produced the precise CI errors, and the new declaration is clean with both `next-env.d.ts` and `.next` removed.
  - This is the whole argument for CI in one example. The discrepancy was invisible to every local run and would have stayed invisible indefinitely.
- Supertest was deliberately **not** added. The smoke suite exercises the same endpoints over real HTTP against a real database, so a second harness asserting the same things in-process would be duplicated effort - the missing piece is CI infrastructure, not another test library.

### MB-031 · P2 · Input validation and error format
- **Where:** Every controller.
- **Problem:** Ad-hoc presence checks; no type or range validation (for example `createLeague` accepts any numbers or dates, and `EndDate < StartDate`). Errors are sometimes text and sometimes JSON, which breaks clients (MB-017).
- **Fix:** Add a zod schema per route, plus a middleware that returns `{error, message}` JSON consistently.

### MB-032 · P2 · Auth token hardening
- **Where:** `authController.ts:147-154, 430-459`; `middleware/auth.ts:37`.
- **Problem:** Refresh tokens are stored in plaintext and never rotated (30-day validity). `authenticateToken` returns 403 for a malformed or stale token even on guest-allowed routes, so a bad stored token breaks public pages. The login message for Google-only accounts reveals that an account exists (line 128).
- **Fix:** Store a SHA-256 of the refresh token, rotate on each refresh with reuse detection, treat invalid tokens on optional routes as guests, and use a generic login error.

### MB-033 · P2 · Server hardening and operations
- **Where:** `src/config/db.ts:7, 20`; `src/index.ts`; `src/utils/helpers.ts:183`.
- **Problem:** DB TLS runs with `rejectUnauthorized: false`. BIGINT is parsed with `parseInt` (precision loss above 2^53, low risk). There's no global error handler (Express 5 forwards async throws to the default handler), no `helmet`, no graceful shutdown of the pool and sockets, and `isProfane` logs every user-supplied string.
- **Fix:** Use the provider CA. Add an error middleware, helmet, and SIGTERM handling. Remove the debug logs and adopt a structured logger.

### MB-034 · P2 · TMDB robustness and cost
- **Where:** `utils/helpers.ts:92-164`; `movieController.ts:81-194`; `services/movieService.ts`.
- **Problem:** `createMovieFromTMDBId` never checks `response.ok`, so an invalid ID inserts a junk row or throws. `GET /movies/info?tmdb=true` lets anonymous users create Movies rows. Each search makes up to about 41 TMDB calls plus 20 DB queries, uncached. The nightly sync re-fetches every movie ever stored, serially.
- **Fix:** Check `ok` and 404s. Require auth for create-on-read. Cache search results. Batch the ownership lookup. Limit the sync to movies in active leagues or released in the last N months.

### MB-035 · P2 · Query performance and pagination
- **Where:** `movieController.ts:50` (`GET /movies` returns the whole table); `userController.ts:153-176` (RANK over every team globally); `leagueController.ts:292-301` (MVPPicks without a league filter), `:442` (search with no pagination; `%`/`_` not escaped).
- **Fix:** Filter before windowing, add pagination, escape LIKE wildcards, and add indexes as part of MB-029.

### MB-036 · P2 · Cron timezone
- **Where:** `movie-boxing-api/src/index.ts:63-72`.
- **Problem:** `cronOptions` (America/New_York) is defined but never passed. The jobs run at 03:00 and 04:05 **server time**, while the comments say 11 PM and 12:05 AM EST. Combined with the UTC "yesterday" math in `leagueService.ts:7-9`, snapshot timing is fragile.
- **Fix:** Pass `{ timezone: 'America/New_York' }` to `cron.schedule` and compute dates in that timezone (or make it date-agnostic, per MB-011).

### MB-037 · P2 · Mobile API layer
- **Where:** `MovieBoxingApp/src/api/client.ts` (two near-identical functions), with raw `fetch` to a hard-coded host in `AuthContext.tsx`, `login.tsx`, `register.tsx`, and the socket URL in `draft/index.tsx:152`.
- **Fix:** Use one `request()` with method and body options, read the base URL from `expo-constants` `extra` per EAS profile, and route all calls through it. Consider sharing request/response types with the API (types drift today: `userId` is a string on the client and a number on the server).

### MB-038 · P2 · Component size
- **Where:** `MovieBoxingApp/app/(tabs)/leagues/[id]/index.tsx` (1014 lines), `movie-boxing/app/leagues/[id]/page.tsx` (1294), `FrontOfficeModal.tsx` (457), `leagues/create/index.tsx` (459).
- **Fix:** Extract tab panels (Teams/Release/Leaderboard/Trades), a `useLeague(id)` data hook, and the sort/scoring utilities. Do this after tests exist (MB-030).

### MB-039 · P2 · Smaller mobile bugs
- `draft/index.tsx:169-177`: `setIsSearching(false)` runs synchronously, so the spinner never shows. No `.catch`, so the rejection is unhandled. Stale responses can overwrite newer ones.
- `draft/index.tsx:226`: the "You" badge compares number `===` string and never shows (line 92 handles this correctly with `String()`).
- `draft/index.tsx`: no refetch when the app returns to the foreground or the socket reconnects; no `connect_error` handling.
- `leagues/[id]/index.tsx:112-116`: the winner popup re-opens on every refresh. `:155` memo deps omit `session`. `:172/197`: double refetch.
- Fallback slot counts differ: Bench 3 (`leagues/[id]/index.tsx:257`) vs 2 (`draft/index.tsx:123`).
- `InlineAd.tsx:20-33`: `NativeAd` is never `destroy()`ed on unmount (memory leak in long lists).
- `(tabs)/_layout.tsx:31`: `TourGuideZone` wraps a `Tabs.Screen`, and expo-router expects `Screen` children (*needs verification*; tab options may be ignored).

### MB-040 · P2 · Release date inconsistency
- **Where:** `leagueController.ts:253` (always international), `teamControllers.ts:270` (always US), `replaceMovie` (always international), `pickMovie` (league preference).
- **Fix:** One helper, `effectiveReleaseDate(movie, league)`, used everywhere.

### MB-041 · P2 · Web admin and token exposure
- **Where:** `movie-boxing/app/admin/page.tsx:17, 27, 45`; `auth.ts:137`.
- **Problem:** The admin gate is client-side only and embeds the owner's personal email in the public bundle. `triggerApiAction` ignores its `endpoint` argument and `.json()`-parses a text response, so it always reports failure. The refresh token is copied into the browser-visible session (`session.refreshToken`). `leagues/[id]/page.tsx:405,496` calls `/teams/my-teams?id=…`, which ignores `id` and returns the caller's own teams.
- **Fix:** Add an `IsAdmin` user flag enforced server-side, keep tokens in the encrypted JWT only, and fix the admin refetch.

### MB-042 ✅ · P2 · Web app direction - DECIDED
- **Problem:** The web client duplicates the mobile features with its own bugs (MB-025, MB-041) and lags behind (no verify flow, broken Google login, `/leagues/*` gated by middleware so shared league links require a web login).
- **DECIDED 2026-12-09 (Grant): keep web at parity, but not now.** *"Only worry about keeping it functional in its current form and major bug fixes. Everything else for the web should go to its own priority to be handled way later."*
- **So the rule for web work from here:**
  - **In scope now:** keeping it working, and major functional bugs - a user cannot sign in, a page cannot load, data is shown wrong. MB-025 is in scope on that test; it logs everyone out every 15 minutes and Google sign-in never works at all.
  - **Deferred to P4:** feature parity with mobile, the verify flow, sharing types and logic with mobile, the lint backlog, and any refactor. These are now **MB-054**.
  - Parity is still the eventual intent, so nothing should be built in a way that makes it harder - but no parity work happens until it is picked up deliberately.

### MB-043 · P3 · Dead code
- Web: `app/leagues/old/`, `app/leaderboard/page.tsx`, `app/release-order/page.tsx` (Apps Script + TMDB token), `app/components/MovieCardOld.tsx`, `hooks/useDraftSocket.ts` + `@microsoft/signalr`, the duplicate next-auth type augmentation (`auth.ts:6-36` vs `types/next-auth.d.ts`).
- API: unused helpers `verifyTeamOwnership`, `checkMoviePickedInLeague`, `getTeamPickCount`, `getMovieIdByTMDBId` (`utils/helpers.ts`; reuse the first in MB-001); the unrouted `getContactRequests`; the stray `import { ref } from 'process'` (`authRoutes.ts:3`); the `GET /auth/login` stub (`authRoutes.ts:9`); `test_event`.

### MB-044 · P3 · Mobile dependencies and config
- Unused: `react-native-copilot` (replaced by `rn-tourguide`), `@shopify/flash-list`, `expo-haptics`, `expo-symbols`, `expo-web-browser`, `expo-image`; `expo-module-scripts` belongs in dev, or nowhere.
- `app.json`: `ios.buildNumber: "1.2.0"` is ignored with `appVersionSource: remote`; the `associatedDomains` entry is duplicated; the Android adaptive icon and notification color use the template `#E6F4FE`; "premeire" typo; `supportsTablet: true` requires iPad layouts and screenshots.

### MB-045 · P3 · Documentation
- Both READMEs are untouched templates. Document the architecture, env vars (`JWT_SECRET`, `DB_*`, `TMDB_API_KEY`, `RESEND_API_KEY`, `GOOGLE_WEB_CLIENT_ID`, `NEXT_PUBLIC_*`), local setup, and deploy.
- ~~`AGENTS.md` (untracked) describes a Movie Detail feature, `opencode.json`, and OpenWork tools that don't exist in this repo.~~ - **REWRITTEN 2026-12-13.** It is also **tracked**, not untracked; that part of this note was wrong.
  - **It was worse than stale, because a harness injects it as instructions that override default behaviour.** Verified before replacing: `MovieDetailView.tsx`, `opencode.json` and `openwork.json` do not exist, the route `app/(tabs)/movie/[id]/page.tsx` does not exist (it is a Next.js shape, not expo-router), and `openwork_docs_search` / `browser_observe` / `browser_act` are not tools in this project. Every agent that read it was being pointed at a feature nobody built.
  - Replaced with orientation that is checked rather than asserted: the three packages and their stacks, where the real documentation is, local commands **verified to exist in `package.json`**, and the traps that have actually cost time here (the `npm audit fix` nesting, `expo run:ios` silently targeting production, the four seed users, MixedCase columns, `.env.example` disabling push).
- **`docs/RELEASE.md` added 2026-12-13** - building the iOS app and shipping to TestFlight, with six failure modes recorded because none is guessable from its error text. The READMEs are still untouched templates.

### MB-046 · P3 · Column-casing fallbacks
- Patterns like `row.LeagueId || row.leagueid` appear throughout the API. Quoted identifiers always return the declared casing, so the fallbacks are noise and can mask real bugs (`0`/`false` fall through to `undefined`, e.g. `HasDrafted: false || undefined`).
- **Fix:** Drop the fallbacks, ideally alongside typed query results (MB-029/MB-031).

### MB-047 · P0 · Google ID tokens are accepted from any OAuth client

- **Where:** `movie-boxing-api/src/controllers/authController.ts:10` and the `verifyIdToken({ audience: process.env.GOOGLE_WEB_CLIENT_ID })` call in `syncGoogleUser`. Found while auditing Railway variables: **`GOOGLE_WEB_CLIENT_ID` is not set in the production environment**, so `audience` is `undefined`.
- **Problem:** `google-auth-library` skips the audience check entirely when it is undefined — `oauth2client.js` guards it with `if (typeof requiredAudience !== 'undefined' && requiredAudience !== null)`. The endpoint therefore accepts **any ID token signed by Google, issued to any OAuth client in the world**, and trusts its `email` claim.
- **Scenario:** A user signs into any unrelated app that uses Google Sign-In. That app (or anyone who obtains its ID tokens) POSTs the token to `/api/auth/sync-google`. The signature is genuinely Google's and the email matches the victim, so Movie Boxing issues that caller its own access and refresh tokens for the victim's account. Full account takeover, no password needed.
- **Fixed on `develop`:** `GOOGLE_CLIENT_IDS` (comma-separated, web + iOS) is passed to `verifyIdToken` as an array; with none configured the endpoint returns 503 and logs CRITICAL instead of verifying with no audience. Verification failures return 401, a missing token 400.
- **Production still needs the variable set before this deploys** — see the deploy-order box above. That ordering is the whole risk in this change.
- **Also:** `syncGoogleUser` only reads `email`; MB-006 added the `email_verified` check.

### MB-048 · P1 · `Users.Email` and `Users.Username` are not unique

- **Where:** `movie-boxing-api/migrations/000_baseline_schema.sql` — `"Users"` has a primary key on `"UserId"` and nothing else. Uniqueness is enforced only by the application, and only in `register` (`authController.ts:197`); `updateUser` (`userController.ts:205`) does not check at all.
- **Scenario:** An attacker calls `PUT /api/user/update` and sets their username to the victim's **email address**. `login` matches with `WHERE "Email" = $1 OR "Username" = $1` and then takes `rows[0]`, so the victim's own email can now resolve to the attacker's row and the victim's password stops working. Two accounts can also simply share a username.
- **Database half done:** `002` is applied in production and development; the three checks found no collisions. A second account can no longer take a username or email address.
- **Application half done (2026-12-09), on `develop`:** the collision message in **MB-014** and the `login` resolution in **MB-049**.
- **⚠️ Correction — the earlier claim here was wrong.** This item previously said neither leftover "is a security hole any more — the database refuses the duplicate either way." That is not what `002` does. `UQ_Users_Username` and `UQ_Users_Email` are two **single-column** constraints; neither ever compares `"Username"` against `"Email"`. Nothing in the database stopped one row's username from being another row's email address, which is precisely the squatting attack described above. The hole stayed open after `002` was applied.
- **Verified live on the development API before the fix:** `bench` (UserId 3) logged in and set its username to `admin@seed.test`, and the write returned **200**. `login` with `admin@seed.test` then matched two rows and returned whichever Postgres ordered first — on that run the real admin, but the query has no `ORDER BY`, so it is arbitrary. The username was restored and the database re-seeded straight afterwards. What actually closes this is the application half: the charset rule rejects any username containing `@`, and `login` now resolves one column.
- **Related:** this is also the missing database backstop for MB-006 and MB-014.

### MB-049 · P2 · `login` resolves email or username in one query and trusts `rows[0]`

- **Where:** `movie-boxing-api/src/controllers/authController.ts:163-165`:
  ```sql
  SELECT * FROM "Users" WHERE "Email" = $1 OR "Username" = $1
  ```
  followed by `const user = rows[0];`.
- **Problem:** One identifier is matched against two different columns, and if more than one row comes back the code takes whichever Postgres returned first — an arbitrary choice, with no ordering. There is no "ambiguous identifier" path at all.
- **Why it mattered:** this is the mechanism that made MB-048 exploitable. An attacker set their *username* to a victim's *email address*, the query matched both rows, and the victim's password was checked against the attacker's hash.
- **~~Why it is now P2, not P0~~ — this reasoning was wrong, and the item was never actually downgraded in substance.** It claimed `UQ_Users_Email` and `UQ_Users_Username` meant "a single identifier can no longer match two rows". They do not: both are single-column constraints and neither compares `"Username"` to `"Email"`, so an account could still take the victim's email address as its username and a single identifier still matched two rows. Confirmed against the development API on 2026-12-09 — the squatting write returned 200. The schema was never covering for this query.
- **Fix:** Resolve deliberately — treat an input containing `@` as an email and look it up in `"Email"` only, otherwise look up `"Username"` only. Keep it to a single row and reject anything else. Return the same generic failure for "no such user" and "wrong password", as it already does.
- **Done on `develop` (2026-12-09).** Exactly that: `authController.login` picks the column from whether the identifier contains `@`, and logs and refuses if the lookup ever returns more than one row. Paired with the username charset rule in MB-014, a username can no longer be email-shaped in the first place.
- **Related:** MB-048 (the constraints that currently cover for this), MB-014.

## 4. Recommended order

All ten P0s are fixed and **live in production** as of 2026-12-09, and so are the database constraints that back them. One P0-grade hole was found afterwards, while finishing MB-048: the single-column uniqueness constraints never closed the username-squats-an-email attack, and it was still live on 2026-12-09. It is fixed on `develop` (MB-014 + MB-049) and **not yet deployed**.

1. **The P0 round is closed.** All ten items are fixed and live in production, and the database constraints that back MB-004 and MB-048 are applied there.
2. **MB-014, MB-049 and the rest of MB-048 are done on `develop`** (2026-12-09) and waiting on a deploy. Read the deploy-order warning in MB-014 first: the API change needs an app build to go with it, or password changes break for people on the current store build. **MB-009, MB-010, MB-011, MB-012 and MB-013 are also done on `develop`** (2026-12-09), waiting on the same deploy. That clears every P1 on the API except MB-015 (which is half client-side). **MB-015 through MB-019 are done too**, which closes every P1 on the API *and* the client auth flow. What is left at P1 is the store-submission set: **MB-023** (account deletion, an App Store blocker), **MB-024** (ads consent), **MB-020** and **MB-021** (two mobile bugs), **MB-022**, **MB-025/MB-042** (decide the web app's future first), **MB-026**, **MB-027**. **MB-030** deserves to come early now: five of the last seven fixes were client-side and the mobile package has no test runner, so none of that work is exercised. Server push is no longer a bug but a feature nobody has built: **MB-050**.
3. **Before the next store submission:** MB-023, MB-024, MB-018, MB-019, MB-020, MB-021, MB-030 (at least a green tsc/lint CI).
4. **Then:** MB-022, MB-025/MB-042 (decide on web first), MB-026, MB-027, the remaining P2 items, then P3.

## Appendix: static-check results (2026-12-08)

| Check | API | Mobile | Web |
|---|---|---|---|
| `tsc --noEmit` | ✅ 0 errors | ❌ 4 errors | ✅ 0 errors |
| `npm run lint` | n/a (no lint script) | 82 problems (11 errors, 71 warnings) | 125 problems (71 errors, 54 warnings; 65 × `no-explicit-any`) |
| `npm audit --omit=dev` | 7 (1 critical, 4 high, 2 moderate) | 68 (2 critical, 17 high, 49 moderate) | 13 (3 critical, 6 high, 3 moderate, 1 low) |

Reproduce: run `npx tsc --noEmit`, `npm run lint` and `npm audit --omit=dev` inside each package directory.

Items marked *needs verification* depend on runtime state or the live DB schema, which isn't in the repo.

### MB-051 · P2 · No per-account lockout or captcha
- **Where:** `movie-boxing-api/src/controllers/authController.ts` (`login`), `src/middleware/rateLimit.ts`.
- **Problem:** MB-026 added per-IP rate limiting on failed auth attempts, which stops a naive script and nothing more. It is not a brute-force or credential-stuffing defence: an attacker rotates IPs to get a fresh budget each time, and conversely a shared office or campus NAT puts many innocent users in one bucket. There is no per-account failure counter, no temporary lockout, no captcha, and no notification to the account owner after a run of failures.
- **Fix:** Count failures per account as well as per IP, with a short lockout that grows on repetition, and a captcha after a threshold. Email the owner when their account is locked. Keep the per-IP limiter as the cheap first line.
- **Note:** `src/middleware/rateLimit.ts` says in its own comments that it is not this, so nobody reads those numbers as more protection than they are.

### MB-052 · ~~P1~~ · CLOSED, NOT A BUG · Private leagues are readable by anyone
- **Where:** `movie-boxing-api/src/routes/leagueRoutes.ts`; `getLeague`, `getLeagueInfo`, `getLeaderboard`, `getLeagueReleaseOrder`.
- **Problem:** The join password gates *joining* a league, not *reading* it. `GET /api/leagues?id=N` uses `authenticateToken` without `requireAuth`, so a guest is served the whole league; `/leaderboard` and `/release-order` have no auth middleware at all. **Confirmed live (2026-12-09)** against a private, drafted league: an anonymous request returned `isPrivate: true` together with all three teams, their owners' display names, and every pick title, plus the leaderboard with owner names. Nothing identifies the caller, so there is no audit trail either.
- **CLOSED 2026-12-09, working as intended.** Grant: *"Let people see private leagues. The 'private' moniker is only representative of who can join."* So `JoinPasswordHash` gates joining and nothing else, and a league's rosters, picks and standings are readable by anyone with the link whether it is private or not. The four endpoints are correct as they stand and the investigation above describes the feature, not a fault.
- **Kept on record because it is a reasonable thing to mistake for a bug.** Anyone auditing these routes will notice `authenticateToken` without `requireAuth` and reach for the same conclusion I did; this entry is here so they do not "fix" it.
- **What it settles elsewhere:** MB-026's `SOCKET_REQUIRE_AUTH` is off **by design, not pending**. There is no members-only content for a socket gate to protect, and requiring membership would only stop guests watching a draft they are welcome to watch. The switch and the membership branch in `authorizeJoin` are kept as a tested option in case that ever changes; if it never does, they can be deleted.
- **If this ever is revisited,** the thing to re-examine is not the rosters but the owners' display names and the absence of any audit trail on who read what - neither of which is a concern while the data itself is public by choice.

### MB-053 · P3 · A film with no known release date is recorded as released today
- **Where:** `movie-boxing-api/src/utils/helpers.ts` (`createMovieFromTMDBId`), `src/services/movieService.ts` (`syncMovieData`).
- **Problem:** `"USReleaseDate"` and `"InternationalReleaseDate"` are both `NOT NULL`, so when TMDB knows no release date at all the code substitutes `new Date()`. A film with an unknown release date is therefore recorded as having come out today, which makes it look released to scoring and to the draft's window check, and schedules a reminder for yesterday.
- **How it stands:** MB-022 consolidated three copies of this into one `selectReleaseDates`, which returns `null` when TMDB knows nothing. The today-fallback now lives at the two call sites that write to the table, so the behaviour is unchanged but visible in one place instead of three.
- **Fix:** Either make the columns nullable and teach scoring, the window check and the reminder scheduler to treat a null date as "not released and not draftable", or keep them NOT NULL and store a sentinel far in the future, which fails safe - unreleased, undraftable - instead of failing as "out today".
- **Low priority** because TMDB has a date for essentially everything the discover query returns; this is a correctness edge, not something users are hitting.

### MB-054 · P4 · Deferred web work
- **Context:** created 2026-12-09 when MB-042 was decided. Web keeps feature parity as an eventual goal, but for now takes only the work that keeps it functional plus major bug fixes. Everything else lives here until someone picks it up deliberately.
- **What is parked here:**
  - **Parity with mobile:** the email verification flow, the resend path, the Google new-user username prompt (MB-018's web half), and whatever else mobile gains while this sits.
  - **The lint backlog:** 52 errors, mostly `@typescript-eslint/no-explicit-any`. CI reports them without blocking, which is where they belong until this is picked up.
  - **Shared types and logic with mobile.** Both clients hand-roll the same league and team shapes; a shared package would stop them drifting, and is the thing most likely to pay for itself.
  - **`/leagues/*` is gated by middleware**, so a shared league link asks for a web login before showing anything - bad for the one thing web is uniquely good at.
  - **`next-auth` and `@auth/core` are both on semver-major-behind versions with critical advisories** (the remainder of MB-027). The upgrade belongs with this work, since it touches the same code MB-025 does.
- **Not parked here:** anything that stops web working. That stays at its own priority - see MB-042 for the test.

### MB-055 · P3 · Account deletion: the cases anonymizing postpones
- **Context:** created 2026-12-09 alongside MB-023, which deletes an account by anonymizing it. That satisfies the store requirement and the privacy expectation, and leaves the league-shaped questions for here. Grant's sketch, recorded as given:
- **Reassign the league admin when the admin leaves** - probably to the earliest-joining player. Today an anonymized admin keeps `AdminUserId`, so the league has an admin who is a tombstone: nobody can rename it, change its settings or start its draft.
- **Release the departing team's movies back into the pool**, so the rest of the league can draft or claim them instead of them sitting on a dead roster for the season.
- **Deletion during a draft should not simply proceed.** Refusing outright is drastic; deferring is kinder - accept the request, stop it blocking, and carry it out when the draft finishes. That needs somewhere to record a pending deletion and something to act on it.
- **Also worth deciding here:** whether a fully anonymized account should eventually be purged (a `DELETE` after N days with no league still running), and what happens to leagues where *every* member has left.
- **Why it is P3 and not higher:** the store requirement and the user's own privacy ask are met by MB-023. These are correctness and fairness problems for the *other* players in a league, and they only bite when someone actually leaves mid-season.

### MB-056 ✅ · ~~P2~~ **P0** · No minimum-version gate, and no way to reach an old build
- **Context:** filed 2026-12-09 at Grant's request, out of MB-014. That item needed the app build shipped before the API could tighten password changes, and there was no mechanism to require it - the only options were to wait for voluntary adoption or break the stragglers. This item is that missing mechanism.
- **Problem:** nothing in the app reports its version to the API, nothing asks whether it is still supported, and there is no blocking update prompt. Confirmed by search: no `minSupported`/`forceUpdate`/`minBuild` anywhere in `MovieBoxingApp`, no version header sent by `src/api/client.ts`, and nothing server-side reading one. **`expo-updates` is not installed either** and `app.json` has no `updates` key, so a published build cannot be changed over the air. An installed build is therefore unreachable by any means short of the user choosing to update from the App Store.
- **Why this is a one-way door, and the reason to do it before release:** a version gate only works if it is already in the build that needs gating. It cannot be added retroactively to copies already installed. Whatever ships as the first public build is the oldest version that can ever be told to update - every build older than the gate is permanently beyond reach.
- **Fix:**
  1. **A server endpoint** - extend `/health` or add `/config` - returning something like `{ minSupportedBuild, recommendedBuild, storeUrl }`. **Server-driven on purpose:** raising the floor must not itself require an app release, which would be circular.
  2. **A launch check** in `app/_layout.tsx`, next to the session and ads work, comparing the build number from `expo-constants` against `minSupportedBuild`.
  3. **Two tiers, not one.** A *recommended* update is a dismissable prompt; a *required* update is a blocking screen with a store link and no way past it. Most releases want the soft one; the hard one is for a change like MB-014's.
  4. **Send the build number on every request** (an `X-App-Version` header in `src/api/client.ts`). That makes server-side version-conditional behaviour possible at all, and makes client adoption measurable - which is what tells you when it is safe to tighten something. Note the limit: a header is self-reported and trivially spoofed, so it is a migration and telemetry tool, **never** a security control.
- **Design traps worth getting right the first time:**
  - **Fail open.** If the config request fails or times out, the app must start normally. A gate that blocks on a network error turns an API outage, or a flight with no signal, into an app that will not open.
  - **Compare build numbers, not version strings.** `app.json` currently carries `version: "1.0.0"` with `ios.buildNumber: "1.2.0"`, and `eas.json` sets `appVersionSource: "remote"`, so the build number is the thing EAS actually increments. Semver string comparison invites `1.10.0 < 1.9.0`.
  - **Cache the answer** so the check is not on the critical path of every cold start.
- **Related, deliberately not filed:** installing `expo-updates` would solve the other half of this - pushing JS-only fixes to installed builds without a store release, which would have made MB-014's ordering problem vanish. Different work, and Grant has not asked for it; noted here so the connection is not lost.
- **~~Why P2 and not P1:~~ raised to P0 on 2026-12-17, release-blocking.** The original reasoning was sound and has simply expired: nothing is broken today, and the app is on TestFlight with a few friends who can absorb a few days of breakage. That held while there was no public build. The moment one exists the item's own argument takes over - *"a version gate only works if it is already in the build that needs gating"* - and this stops being deferrable work and becomes a **one-way door**. Whatever ships as 1.0 is the oldest build that can ever be told to update. Skipping it does not postpone the cost; it permanently strands every 1.0 install beyond reach. This is the one P0 on the list that is not about what Apple will say.

**BUILT 2026-12-19, 🟡 on `develop`. Both tiers, verified in all four states on the
simulator against a live API. It ships INERT - see the rollout note at the end, which is
the part that can still go wrong.**
- **Three things in the item above were wrong or stale**, found before writing anything:
  - **`app.json` has no `ios.buildNumber`.** The item says `"1.2.0"`. `eas.json` sets
    `appVersionSource: "remote"`, so EAS owns the build number and app.json never sees
    it - `Constants.expoConfig?.ios?.buildNumber` is `undefined`. The running build's real
    value is `CFBundleVersion`, currently `1`.
  - **`expo-constants` deprecates its native version fields** in favour of
    `expo-application`, which was not installed. Added; checked for the MB-027 nesting
    trap (root `react-native` still 0.81.5, no second copy) and verified with a full
    native build, since `expo export` would not have caught a codegen break.
  - **`/health` could not safely carry this.** It is root-level, returns the plain string
    `Movie Boxing API is Live!`, and is what the platform healthcheck probes - turning it
    into JSON risks deploys being marked unhealthy. The config went in **`GET
    /api/config`** instead, which also sits under the `/api` prefix the app already uses
    and inherits `generalLimiter`.
- **The floor is a Railway environment variable**, matching `ADMIN_USER_IDS` and the rate
  limits. Raising it is a variable change plus a restart: no app release (which would be
  circular), no API deploy, and **no migration - MB-062's queue stays at 004 and 005**.
- **Every failure opens the gate.** Unset, a word, a decimal, a negative, a 502 HTML page
  where JSON was expected, a timeout, an unreadable local build number: all of them mean
  'ok'. This is the deliberate opposite of `parseAppleAudiences`, which fails *closed* -
  that one guards an auth boundary, where being wrong lets a stranger in. This one guards
  app startup, where being wrong means **every install refuses to open and the mechanism
  that would have reached them is the one that locked them out**.
- **The build number is compared as an integer, never as a version string.** Under string
  comparison `"1.10.0" < "1.9.0"`, which would block the newer build and admit the older
  one - the precise inversion of the point.
- **`X-App-Version` on every request**, via one shared header builder in
  `src/api/client.ts`. There were three copies of that header object (the refresh call and
  both `apiRequest` and `putRequest`); MB-019 is on record for what happened last time
  those two drifted. **It is telemetry and migration tooling, never a security control** -
  self-reported and trivially spoofed.
- **Verified on the simulator, all four states**, driven by restarting the API with
  different variables rather than by editing code:
  1. `version_gate=off` -> login screen, no gate, no prompt.
  2. `MIN_SUPPORTED_BUILD=2` against build 1 -> blocking screen. A left-edge back swipe
     changed nothing and the accessibility tree held **4 elements, all of them the gate** -
     which is the evidence that rendering it *in place of* the navigator rather than over
     it actually works.
  3. `RECOMMENDED_BUILD=2` -> dismissable prompt over a usable login screen; "Not Now"
     dismissed it for the session. **This launch also started from a cached *blocked*
     config and recovered**, which is the question that matters most: an app that has
     once been blocked can be un-blocked by changing the server alone.
  4. **Fail open**: simulator erased so no cache existed, API stopped, app launched - and
     went straight to Register. No gate, no hang. (Worth knowing: an app *uninstall* does
     not clear this, because SecureStore lives in the keychain and survives it. The device
     had to be erased to test the true first-launch case.)
- **Found and fixed in passing:** `ConfirmModal` declared `movie?: any` as optional and
  then read `movie.title` unguarded, so it crashed for any caller that did not pass a
  movie - which is every caller that is not the trade flow. Discovered by being the first
  such caller. Also removed a stray `console.log(movie)` that ran on every render.
- **Tests:** API 82 -> **96**, mobile 92 -> **110**, smoke 165 -> **170**. The unit tests
  are mostly one question asked of many bad inputs - *does this open the gate or close
  it?* - because that asymmetry is the whole design. One of them caught a wrong assertion
  of mine: at the floor with a higher recommended build the honest answer is
  'recommended', not 'ok'.
- **ROLLOUT, AND THIS IS THE DANGEROUS PART. Ship 1.0 with `MIN_SUPPORTED_BUILD` unset or
  0.** The gate goes out present but inert, and is armed later. Setting a floor at or
  above the build people are running blocks every one of them on next launch, with no way
  to reach them - the exact failure this item exists to prevent, and the one it is now
  capable of causing. Arming it is: confirm a newer build is on the store, set the
  variable, restart, verify against an older build.
- **Still true, and still not filed:** `expo-updates` would solve the other half - pushing
  JS fixes to installed builds without a store release. Not asked for.

### MB-060 · P3 · Design · The ads look out of place
- **Filed 2026-12-14 at Grant's request:** *"redesign the ads to look less weird."* Cosmetic, not
  a bug - nothing here is broken, the ads serve and the consent flow from MB-024 is in place. This
  is about how they sit in the app. **The specific complaint has not been pinned down yet** - the
  observations below are what reads as wrong from the code, not a diagnosis of what Grant is
  looking at. Ask which of these it is, or get a screenshot, before redesigning anything.
- **Where:** `MovieBoxingApp/src/components/InlineAd.tsx` (the native card),
  `src/components/AppTabBar.tsx:115-130` (the banner under the tab bar), and the two insertion
  points: `app/(tabs)/index.tsx:212` and `app/(tabs)/leagues/[id]/index.tsx:745`.
- **What looks wrong, from reading the code:**
  - **The banner is the fixed legacy 320x50**, not adaptive. `AppTabBar.tsx:123` passes
    `size={BannerAdSize.BANNER}` while `:27` requests `TestIds.ADAPTIVE_BANNER` in dev - so the
    development build asks for an adaptive unit and renders it at a fixed size. On a 430pt phone
    that is a 320pt strip centred in a full-width bar with dead gutters either side. This is the
    most likely source of "weird": `BannerAdSize.ANCHORED_ADAPTIVE_BANNER` fills the width.
  - **Its height is not reserved.** The wrapper has `paddingBottom: 10` and no minimum height, so
    the tab bar is one height before the ad loads and another after, and shorter again when a fill
    fails. Every screen above it shifts.
  - **The native card is the only thing in the app with a hard pixel cap.** `maxWidth: 380` at
    `InlineAd.tsx:58` is the sole `maxWidth`/`max-w-` in `app/` or `src/` outside one text clamp,
    so on a wide phone the ad is visibly narrower than every card around it.
  - **It is dressed as app UI.** The CTA uses the same `bg-red-600` and italic uppercase as the
    app's own primary buttons, inside the same `rounded-[24px] bg-neutral-900` card as real
    content. The amber `AD` badge is the only thing distinguishing it - which is both a design
    problem and, arguably, the more serious half of this item.
  - **AdChoices overlaps the header.** `adChoicesPlacement: TOP_RIGHT` is why the header carries
    `pr-9`. The hack works; it also means the headline has less room than it appears to.
  - **Text truncates.** `numberOfLines={1}` on the headline and `2` on the body cut most real ad
    copy mid-word.
  - **The loading state jumps twice.** A `py-6` spinner, then either a full card or `return null`.
  - **Density in a league.** `shouldShowAd` at `leagues/[id]/index.tsx:611` renders a card after
    every second team, so an eight-team league scrolls past four full-size native ads.
- **Worth doing at the same time:** `InlineAd` never calls `nativeAd.destroy()` on unmount, which
  is already filed as a line of **MB-039**. Anyone rewriting this component should take that with
  them rather than leave it behind.
- **Constraint on any redesign:** `NativeAdView` must stay a plain React Native view with no
  padding or background - the comment in the file explains why, and the current structure exists
  because the SDK mismeasures its bounds otherwise. Restyle the inner wrapper, not the boundary.
  Policy also requires the ad stay identifiable as an ad, so "less weird" cannot mean "less
  obviously an ad".
- **Why P3:** purely visual, on a TestFlight build with a handful of friends on it. Worth doing
  before any public release, since this is the first thing a new user sees on the home tab.

### MB-061 ✅ · **P0** · No Sign in with Apple, while Google sign-in ships
**Built and confirmed working on a physical iPhone, 2026-12-19. On `develop`, deployed to
the development API only. It stays a release blocker for exactly one reason, and it is
not the sign-in: revocation on deletion is unconfigured. See the end of the item.**
- **Option 1 taken** - Apple added alongside Google, not Google dropped.
- **API: `POST /api/auth/apple`.** Same response contract as `sync-google`, so the client
  treats the two identically and MB-018's new-user username prompt works for both.
  Verification is `jose` against Apple's JWKS, pinning `iss` to `https://appleid.apple.com`
  and `aud` to `APPLE_CLIENT_IDS`. **Fails closed with 503 when that list is empty**, as
  the Google path does, because MB-047 is this exact bug one provider over: a valid
  signature proves Apple issued the token, not that Apple issued it to *this* app.
- **The account key is Apple's `sub`, not the email** (migration `005`, new
  `Users."AppleUserId"` with a partial unique index). This is the one real departure from
  the Google path and it is deliberate: "Hide My Email" issues a per-app relay address,
  and the email claim is **absent from the token on every sign-in after the first**.
  Matching on email would work right up until either of those bit, and then handed the
  user a second, empty account. Email is still used once, to **link** an Apple sign-in to
  an existing account under a verified address.
- **The name is captured at creation or never.** Apple sends it to the client on first
  authorization only - never in the token, never again - so it is posted with the sign-in
  and written only when the row is created. An existing account's display name is not
  something an unauthenticated request gets to rewrite.
- **Revocation on account deletion is implemented** (Apple requires it): the authorization
  code is exchanged for a refresh token at first sign-in and stored in
  `Users."AppleRefreshToken"`, and `DELETE /api/user` revokes it. Three deliberate
  properties: it runs **after** the commit, it **cannot fail the deletion** (an
  unreachable Apple means a closed account and a loud log line, not a 500 telling someone
  their deletion failed when it did not), and deletion **clears `AppleUserId`** - leaving
  it would let the same Apple account sign straight back into the tombstone.
- **Mobile:** `expo-apple-authentication`, `usesAppleSignIn: true`, and the
  `com.apple.developer.applesignin` entitlement confirmed in the prebuilt
  `MovieBoxing.entitlements` rather than assumed. The button is **Apple's own component**,
  not a lookalike - Apple specifies the mark and wording and a hand-rolled copy is itself
  a rejection - and sits **above** Google, since 4.8 wants the privacy-preserving option
  at least as prominent. It is drawn from `AppleAuthentication.isAvailableAsync()`, so it
  is absent on Android and on iOS before 13 rather than present and broken.
- **Verified:** API tests 70 → **82** (12 new). They cover the audience parsing that *is*
  the security boundary and Apple's stringly-typed booleans - `email_verified` arrives as
  the **string** `"true"` in some flows, so a plain truthiness check reads `"false"` as
  true, and that is the claim the email-linking path trusts. Smoke 160 → **165**: a
  missing token is 400, a malformed one 401, and a structurally valid token claiming
  `admin@seed.test` but signed by the wrong key, or carrying another app's bundle id, is
  401 **and issues no session**. Migration `005` applied to the development database and
  checked structurally. The one smoke failure is MB-022's date assertion, which is
  data-dependent by construction and unrelated.
- **On the simulator:** the button renders, and tapping it hands off to iOS's own Sign in
  with Apple flow - which proves the entitlement and native module are wired, since
  nothing else produces that system sheet. The simulator is not signed in to an Apple
  Account, so the flow stops there; the failure path was improved as a result, because the
  first version said only "Could not finish signing in with Apple" and left the user with
  nothing to act on.
- **VERIFIED END TO END on 2026-12-19**, by Grant on a physical iPhone 16 Pro against the
  development API: a new account was created through Apple, the new-user username prompt
  appeared (after MB-064, which this test is what found), and the chosen username saved.
  The two console steps were done the same day - the **Sign in with Apple capability** is
  enabled on the App ID, and `APPLE_CLIENT_IDS` is set on the Railway **development**
  service. Production has neither; see MB-062.
- **Getting it onto a device took two things that are worth knowing.** Ticking the
  capability in the portal is not enough on its own: there were no cached provisioning
  profiles and `expo run:ios` does not pass `-allowProvisioningUpdates`, so Xcode had no
  way to create one and the build failed twice with "profile does not support the Sign In
  with Apple capability". Calling `xcodebuild` directly with that flag generated it:

  ```bash
  cd MovieBoxingApp/ios
  xcodebuild -workspace MovieBoxing.xcworkspace -scheme MovieBoxing -configuration Debug \
    -destination 'id=<device udid>' -allowProvisioningUpdates build
  ```

  And `EXPO_PUBLIC_*` values are inlined by **Metro at bundle time**, so a dev-client build
  serves whatever `.env.local` said when Metro **started**. Metro was running from before
  that file was pointed at the development API, so the first install on the phone would
  have talked to `localhost` - which on a phone is the phone. Restart Metro after changing
  `.env.local`, or the bug looks like it is in the code you just wrote.
- **STILL NOT verified, and it needs Grant:**
  1. **The exchange and revocation have never run.** They need `APPLE_TEAM_ID`,
     `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` (a .p8 from the developer portal). Without
     them sign-in works normally and deletion logs that revocation was skipped - so this
     is latent rather than broken, but it is the half Apple asks for and it is unproven.

     **It has a concrete user-visible cost, found on 2026-12-19 while setting up a test.**
     Apple sends the email claim on **first authorization only**. Delete an account here
     without telling Apple, and Apple still considers the app authorized: the next
     sign-in carries no email, matches no `AppleUserId`, and cannot create an account.
     The user is locked out of Apple sign-in entirely, and the only way back is to open
     **Settings › their name › Sign in with Apple › MovieBoxing › Stop Using Apple
     Account**. The error message used to say "please try again", which is advice that
     can never work - every retry takes the same branch - and now says that. This is not
     a hypothetical: it is what revocation exists to prevent, and it is reachable today
     by any user who deletes their account.
- **Done outside this repo on 2026-12-19:** the Sign in with Apple capability is enabled
  on the App ID, and `APPLE_CLIENT_IDS` is set on the Railway development service. A
  simulator Debug build does not enforce the entitlement; a device build and TestFlight
  do, which is why this only surfaced on the phone. **Production still needs
  `APPLE_CLIENT_IDS`** - without it the endpoint fails closed with 503, by design.
- **Deploy order now has two migrations, not one.** MB-062 says apply `004` before merging
  `develop`; it is `004` **and** `005`.


- **Filed 2026-12-17**, reviewing both backlogs for what blocks the first App Store
  submission. **It was in neither file**, and that is the interesting part: both are
  organised around things that are broken, and nothing here is broken. The app works. It
  is simply not allowed to ship in this shape.
- **Where:** `MovieBoxingApp/src/utils/googleAuth.ts`, `src/context/AuthContext.tsx`,
  `app/(auth)/login.tsx` ("CONTINUE WITH GOOGLE") and `app/(auth)/register.tsx`
  ("SIGN UP WITH GOOGLE").
- **Problem:** App Review guideline **4.8 (Login Services)** requires that an app using a
  third-party login service to set up or authenticate the primary account also offer an
  equivalent service that limits collection to name and email, lets the user keep the
  email private, and does not track. Sign in with Apple is the usual way to satisfy it.
  Confirmed absent by search on 2026-12-17: **no `expo-apple-authentication` dependency,
  no `usesAppleSignIn` in `app.json`, no `com.apple.developer.applesignin` entitlement,
  no reference anywhere in `src/` or `app/`.** Not partly done - absent.
- **The honest uncertainty.** 4.8 exempts apps that "use your company's own account setup
  and sign-in systems", and MovieBoxing does have its own email/password accounts. Some
  read that as covering this case. In practice Apple has enforced 4.8 against apps that
  offer a social login *alongside* their own, and the exemption is usually read as "your
  own system **instead of** a third party, not as well as". **Treat it as blocking.** The
  cost of being wrong in one direction is an afternoon's work; in the other it is a
  rejection and a resubmission.
- **Two ways out, and the cheap one is real:**
  1. **Add Sign in with Apple.** `expo-apple-authentication`, `usesAppleSignIn: true`, the
     capability on the App ID, and a `POST /api/auth/apple` verifying the identity token -
     the shape already exists for Google, and **MB-047 is the warning to read first**: that
     item is "Google ID tokens accepted from any OAuth client (account takeover)". The
     Apple equivalent is to verify `aud` against the bundle id and `iss` against Apple.
     Note Apple returns the user's name **only on the very first authorization**, so it has
     to be persisted then or it is gone.
  2. **Drop the Google buttons for 1.0** and ship email/password only, which removes the
     guideline from scope entirely, then add both properly in 1.1.
- **Do not** ship Google-only-plus-email and hope. That is the exact configuration the
  guideline is written about.

### MB-062 ✅ · **P0** · The first public build needs `develop` in production, migration first

**DONE 2026-12-20.** Merge commit `d25dbcb`, 43 commits, pushed to `main`, which is what
deploys production. Migrations 004 and 005 went first on 2026-12-19 for the ordering
reason below. Pre-push checks and post-deploy probes are recorded in the note at the top
of this file. One smoke assertion did not pass and was not a defect: it searches TMDB for
`Avengers` and no seeded movie is an Avengers title, so the comparison had nothing to
compare - the property it guards was verified separately against seven overlapping
titles, zero mismatches.

- **Filed 2026-12-17.** Not a defect - a release step with an ordering trap, filed so it
  cannot be forgotten at the moment it matters.
- **Problem:** `main` is **21 commits behind `develop`**, and production is built from
  `main`. The gap is not cosmetic. `main` has **no password-reset endpoints** (verified:
  `forgot-password` and `reset-password` appear in `origin/develop` under
  `src/controllers/authController.ts`, `src/routes/authRoutes.ts` and `src/index.ts`, and
  in `origin/main` not at all), while the shipped login screen carries a **FORGOT
  PASSWORD?** link. A build submitted against production therefore has a visible control
  that calls a route returning 404 - guideline 2.1, and a genuine user trap. See MB-059,
  which is 🟡 for exactly this reason.
- **The ordering trap:** **`004_password_resets.sql` exists on `develop` and not on
  `main`.** Apply it to the production database **before** merging, not after. `docs/
  BACKLOG.md` records the same sequence being followed for migration `003` at the
  2026-12-13 release; the code deploys the moment the merge lands, so a merge-first order
  leaves the API briefly running against a schema it expects columns from.
- **And the merge IS the deploy.** Railway is wired to the branches outside the repository:
  pushing `main` releases production with no further step. `AGENTS.md` records this under
  the things that catch people out. Run CI and `npm run smoke:p0` **before** the merge.
- **Order:**
  1. apply `004_password_resets.sql` to the production database;
  2. confirm CI green and the P0 smoke suite passing against the development API;
  3. merge `develop` into `main` and let Railway deploy;
  4. verify against production that `POST /api/auth/forgot-password` answers rather than
     404s - the same shape of check MB-049's release used;
  5. only then build and submit the app.
- **This also carries UI-001's standings fields into production.** They degrade safely if
  missing (the page draws no standing rather than a wrong one), so they are not themselves
  blocking - but they are part of what this merge ships, and the app build should be made
  **after** it, not before.

### MB-064 ✅ · **P1** · The username prompt MB-018 added could never be seen

**Fixed 2026-12-19, on `develop`.** Found while testing MB-061 on a real device, not by
reading the code.

- **Symptom:** sign in with Apple (or Google) as a brand-new user and you land straight in
  the app with a username you did not choose — `jgrantmoore17`, the placeholder the API
  derives from the email prefix.
- **MB-018 is not the bug, and is still fixed.** That item made `loginWithGoogle` return
  `isNewUser` instead of throwing it away, and both screens do the right thing with it:
  `register.tsx` shows the prompt in place, `login.tsx` pushes to
  `/register?googleUsername=1`. All of that works.
- **The cause is one line in `app/_layout.tsx`**, a routing effect that predates MB-018:

  ```ts
  } else if (session && inAuthGroup) {
    router.replace('/(tabs)');
  }
  ```

  The prompt lives in the `(auth)` group, and a successful sign-in *is* a session. So the
  effect fired on the same state change that was supposed to reveal the prompt, and
  replaced the route out from under it. The push from `login.tsx` was overridden; the
  in-place prompt on `register.tsx` was unmounted. **Both** entry points, **both**
  providers.
- **Why it survived MB-018:** the two pieces are correct in isolation and the failure only
  appears when a real sign-in creates a real account. Nothing in the 92-test mobile suite
  renders the root layout with a session mid-flight, and the manual check for MB-018 would
  have been done with an account that already existed — which takes the linking path,
  returns `isNewUser: false`, and *correctly* shows no prompt. The bug is invisible except
  on genuinely new accounts.
- **The evidence it was real**, from the development database after the MB-061 device
  test: `UserId 6`, username `jgrantmoore17`, `PasswordHash` null, `AppleUserId` set. An
  account created by Apple sign-in, carrying the placeholder username, whose owner was
  never asked.
- **Fix:** `AuthContext` now holds `usernameSetupPending`, set when either social sign-in
  reports `isNewUser`, and the layout stands down while it is set. It is cleared when the
  username is saved, when the user backs out of the prompt (they keep the account — they
  are only declining to rename it, and leaving the flag set would strand them in the auth
  group), and on logout.
- **Confirmed on a physical iPhone, 2026-12-19:** a new Apple account reached the username
  prompt and saved the chosen name. The save itself then hit **MB-028** - the tester was
  `UserId 7`, and a hard-coded joke 403s that exact call. Two unrelated defects stacked on
  one flow, and the second was only reachable once the first was fixed.
- **Not covered:** force-quitting while the prompt is open. The flag is in memory, so the
  next launch goes to the app with the placeholder name. Accepted rather than fixed —
  persisting it means another stored key and a migration path for it, and the escape
  hatch is the same one any user has, which is changing the name later.

**MIGRATIONS 004 AND 005 APPLIED TO PRODUCTION, 2026-12-19.** The merge itself is what
is left.

- **Checked before applying, in the same session** (the pattern 001/002 set): Postgres
  18.7, `PasswordResets` absent, `Users."AppleUserId"` and `"AppleRefreshToken"` absent,
  `UQ_Users_Email` present so the earlier migrations were in, 29 users.
- **The files were read and executed, not retyped.** BACKLOG line ~1042 records a false
  alarm caused by writing a constraint name from memory; this avoids that class of error
  entirely. There is still no migration runner (MB-046) and no psql on this machine, so
  they went through the API service's own pool via
  `railway run -e production --service "MovieBoxing API"`.
- **Verified afterwards:** `PasswordResets` has all seven columns, its primary key,
  `UQ_PasswordResets_CodeHash`, both indexes and `FK_PasswordResets_User`;
  `"AppleUserId"` (varchar, nullable) and `"AppleRefreshToken"` (text, nullable) exist
  with the partial unique index `UQ_Users_AppleUserId`; 29 users and 9 leagues intact.
- **The query that would have broken ran clean.** `deleteUser` reads
  `SELECT "PasswordHash", "AppleRefreshToken" FROM "Users"`, which is why the order
  matters - code before migration would have 500'd account deletion, the one feature
  Apple requires. Run against UserId 21 it now returns a row.
- **The deployed OLD code still works against the new schema**, which is the point of
  these two being additive: health 200, a bad login correctly 401, league search 200,
  `check-username` 200. (A first probe of `check-username` returned 404 because it is
  **POST**, not GET - my probe was wrong, not production.)

**What is left for MB-062:** merge `develop` to `main`, which Railway deploys on push.
Then the Apple configuration gets its first end-to-end proof via the 404/503/401 probe
recorded against MB-067.


### MB-063 ✅ · ~~**P0**~~ · No way to reopen the consent form, which Google says is required
**Fixed 2026-12-19, same day it was filed, on `develop` only - not deployed.**
- **A "Privacy Options" row on the settings screen**, directly under "Privacy Policy", calling `AdsConsent.showPrivacyOptionsForm()`. Verified opening the real Google form from that row, walking "Manage options" → "Confirm choices", and returning to settings with no error.
- **It appears only where Google asks for it, and that is tested in all three directions** rather than assumed from one run:

  | Forced geography | `privacy options` | Row |
  |---|---|---|
  | `EEA` | REQUIRED | shown |
  | `REGULATED_US_STATE` | REQUIRED | shown |
  | `OTHER` | NOT_REQUIRED | **hidden** |

  The third row is the one worth having: Google's guidance is not to offer the control where it is not required, so a test that only proved it appears would have missed half the requirement.
- **`privacyOptionsRequirementStatus` is carried the way `canRequestAds` is**, through `src/utils/adsConsent.ts`, rather than read a second time. One subscription wakes both values. The gate module still imports nothing from the ads SDK, which is what keeps it unit-testable.
- **The form's answer is written back.** `showPrivacyOptionsForm()` returns a fresh `AdsConsentInfo`, so both values are updated from it instead of going stale until the next launch.
- **Mobile tests 85 → 92.** Seven new, including that the two values are independent - they move together in the EEA and apart in a regulated US state, where ads are allowed with no form shown but the opt-out must still be reachable - and that the default is *not required*, since showing the row in the wrong place is its own failure.
- **A judgement call worth recording: the row is labelled "Privacy Options", not "Do Not Sell or Share My Personal Information".** One control serves both regions and that phrasing is wrong in the EEA, where it is a consent-withdrawal route. A business actually covered by CCPA may want the statutory wording, in which case the label needs to vary by region - `AdsConsent.getGdprApplies()` would distinguish them. Not done, because it is a decision about which law applies to this business rather than a defect.
- **Not verified:** whether the reopened form shows the user's previously stored choices. Reopening it after consenting showed the purpose toggles off, which may be how Google renders it or may mean the choice was not retained; telling the two apart needs `AdsConsent.getUserChoices()`. The control itself works either way, and this is Google's form rather than our code, but it should not be written down as checked when it was not.

### Original report
- **Where:** `MovieBoxingApp/app/(tabs)/profile/settings.tsx` (the natural home, next to the
  existing "Privacy Policy" row); `MovieBoxingApp/app/_layout.tsx` is where the status is read.
- **Found 2026-12-19**, while verifying the US-states message Grant had just published
  (MB-024). Not a regression and not caused by that work — it has been missing all along,
  and nothing surfaced it until the consent info was logged in full.
- **Problem:** UMP reports `privacyOptionsRequirementStatus: REQUIRED`, and the app offers
  no privacy options entry point. `grep` for `showPrivacyOptionsForm` across `app/` and
  `src/` returns nothing but the log line that found this. When the status is REQUIRED,
  Google requires a **persistent, user-reachable control** that reopens the form, and the
  EEA message itself tells the user one exists: *"Look for a link or button in the app menu
  to manage or withdraw consent in privacy and cookie settings."* There is no such button,
  so the form sends people looking for something that is not there.
- **It is REQUIRED on both paths, measured, not assumed:**
  - EEA: `status: OBTAINED | can request ads: true | form available: true | privacy options: REQUIRED`
  - Regulated US state: `status: NOT_REQUIRED | can request ads: true | form available: true | privacy options: REQUIRED`
- **Why this matters more on the US path than it looks.** A US-states message is an
  **opt-out**, not a gate: `status` is `NOT_REQUIRED`, nothing is shown at launch, and ads
  load immediately. The entry point *is* the mechanism — it is the only way a Californian
  user ever reaches "Do Not Sell or Share My Personal Information". Published without it,
  the message exists in the AdMob console and is unreachable in the app, which is close to
  the MB-024 failure in shape: a consent control that cannot be exercised.
- **On the EEA path it is the withdrawal route.** Consent that cannot be withdrawn as
  easily as it was given is the part of GDPR this control answers.
- **Fix:** add a row to the settings screen — labelled for what it does, e.g. "Privacy
  options" or "Do Not Sell or Share My Personal Information" — calling
  `AdsConsent.showPrivacyOptionsForm()`. Show it only when
  `privacyOptionsRequirementStatus === REQUIRED`, which means the status has to be carried
  out of `_layout.tsx` the way `canRequestAds` now is (`src/utils/adsConsent.ts`), rather
  than read again. Google's guidance is not to show the control where it is not required.
- **Effort:** S. One settings row, one field added to the existing gate module.
- **Rated P0 by the reviewer, not by Grant.** It is release-blocking on the same grounds
  MB-024 was: regulatory rather than App Review, and it is the control that makes the two
  published messages mean anything. Drop it to P1 if you disagree — but it should not ship
  unnoticed, and it is an hour of work.

# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Users

People who already follow the box office - who track opening weekends and
know what a film "should" make - playing a season-long game against a small
group they know. Confirmed by Grant 2026-12-14: the numbers themselves are the
draw, not the social novelty. The app is not publicly released; it is on
TestFlight with a handful of friends who can tolerate short periods of
breakage (backlog, confirmed 2026-12-09).

## Product Purpose

Draft upcoming films onto a roster and score them on what they actually earn.
A league drafts from a pool of films with known release dates inside a window;
each team carries starters and a bench; films score on box office as they open;
teams trade between releases; the league keeps standings.

## Positioning

**Season-long roster play**, confirmed by Grant 2026-12-14 as the thing a
box-office prediction game could not copy. The unit of play is a team managed
over months - starters, bench, trades, a draft board where films come off and
do not come back - not a call on one weekend. Prediction games resolve and
reset; this one accumulates.

## Operating Context

- Used in bursts around the release calendar: a live draft before a window
  opens, then checking in as films land and trading between them.
- Film data and release dates come from TMDB.
- Drafts run live over sockets; the draft screen is the one place several
  players are in the app at once.

## Capabilities and Constraints

- **Leagues** with a release window (`StartDate`/`EndDate`) and a release-date
  preference (US vs international) that governs both search and draft validation.
  Leagues are public or password-joined; league contents are readable by anyone
  by design (MB-052, closed as intended) - "private" governs who may join, not
  who may look.
- **Rosters** of starters plus a bench; **trades** between teams; **standings**
  and leaderboards; **push notifications** for release reminders, trade offers
  and draft turns.
- **Three packages, no monorepo tooling:** `MovieBoxingApp/` (Expo SDK 54,
  React Native 0.81, expo-router 6) is the product; `movie-boxing-api/`
  (Express 5, Postgres, TypeScript ESM) is the backend; `movie-boxing/`
  (Next.js 16) is a legacy web app.
- **Web parity is intended but not current.** Grant confirmed 2026-12-14 that
  design work leads on iOS and should stay portable to the web app. MB-042
  keeps that app but gives it functional and major-bug work only for now;
  the parity work itself is MB-054. So: design for iOS, do not design *only*
  for iOS.
- **Android is parked, not planned.** MB-024 records Grant's decision: *"I am
  not focused on Android right now and might never release to it."* Platform is
  therefore `ios`, not `adaptive`.
- **iPad is in, decided by Grant 2026-12-14.** Still `ios`, but not
  iPhone-only: the app already rotates and accepts Split View on iPad whatever
  `app.json` says, and neither is laid out for. Tracked as UI-008.
- **Ads are part of the product surface.** AdMob native cards on the home and
  league screens and a banner under the tab bar, behind UMP/GDPR consent
  (MB-024). Any redesign must keep an ad identifiable as an ad - this is
  policy, not taste. The ads' current appearance is an open complaint (MB-060).
- **Open, recorded in the backlog, not invented here:** there is no
  minimum-version gate, so installed builds cannot be told to update (MB-056),
  which constrains how fast any client-side change can be relied on.

## Brand Commitments

The name is MovieBoxing; `app.json` describes it as "Your premeire fantasy
movie league" (the typo is in the shipping config). The existing UI is a dark,
boxing-themed treatment - near-black surfaces, a red primary (`red-600`),
italic uppercase display type, and ring/fight language in copy ("Enter the
Ring", "Technical Foul", and in the transactional emails "SIGNING DAY" and
"NEW GAME PLAN"). **Recorded from the repository, not confirmed by Grant** -
treat it as the incumbent system rather than an endorsed one, and confirm
before either preserving or replacing it. No DESIGN.md exists; `/impeccable
document` is how the incumbent system would get recorded.

## Evidence on Hand

- A working product with real data: TMDB-backed film pools, live drafts,
  standings, transactional email, push notifications.
- The development database holds only four `@seed.test` users
  (`admin`, `rival`, `bench`, `drifter`). Real accounts do not exist there.
- **No testimonials, press, case studies, usage figures or comparative
  benchmarks exist.** None should be written. The TestFlight group is a handful
  of friends; there is no public launch to point at and no adoption number
  recorded anywhere in this repository.

## Product Principles

1. **The season is the unit, not the weekend.** Anything that makes a single
   release feel decisive works against the thing that makes this different.
2. **Numbers are the content.** The audience came for box office; show real
   figures plainly rather than abstracting them into points you have to decode.
3. **A draft board is shared state.** Several people are in it at once and
   films leave it permanently - it should read as live and as consequential.
4. **Ads sit inside the product and must not pretend to be it.** Identifiable
   as ads, and not styled as the app's own primary actions.
5. **Shipped builds are hard to reach.** With no version gate (MB-056), a
   design decision in a release lives on devices longer than you would like.

## Accessibility & Inclusion

No standard is recorded and no user needs have been stated. An audit has
since been run against the iOS HIG (2026-12-14, `.impeccable/audit/`), scoring
6/20; its findings are tracked as `UI-0NN` in `docs/UI-BACKLOG.md`, and four of
them are fixed on the leagues page only. `src/theme/tokens.ts` is the first
colour layer, carrying measured contrast ratios.

The `userInterfaceStyle: "automatic"` mismatch noted here was real and is
fixed - `app.json` now declares `dark`, matching the dark-only UI.

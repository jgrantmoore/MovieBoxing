# UI redesign backlog

Design and interface work, kept apart from [BACKLOG.md](BACKLOG.md) so that neither
buries the other. **`BACKLOG.md` remains the single source of truth for correctness** -
bugs, security, data integrity, release blockers. This file holds how the product looks,
reads and behaves.

> **~~One exception, from 2026-12-17: UI-008 (below) is now P0 and does block the release.~~ Back to P1 on 2026-12-19**, once width containment shipped and the rotation worry turned out to be a screenshot artifact rather than a defect - so nothing in this file blocks the release again. This file used to say that nothing in it blocked
> a release on its own, which was true until the question was asked directly. `app.json`
> sets `ios.supportsTablet: true`, so **Apple reviews the app on an iPad**, and iPad is
> where this file's work is least finished. A design item became a release gate because of
> a one-line build setting. Priorities here otherwise mean what they do in `BACKLOG.md`,
> where the full P0 list for the release lives.

Items are `UI-0NN`. Status markers match the main backlog: ✅ live in production,
🟡 fixed on `develop` only, ◐ partly done, none = not started.

> **Two ids were reused and were renumbered on 2026-12-22.** The P2 items *The guided
> tour points at an empty page* and *Chrome outranks content* had been filed as UI-012
> and UI-013, ids already held by the two P1 items above them, so each number named two
> different things. They are now **UI-025** and **UI-026**. The P1 UI-012 and UI-013 keep
> their numbers, so references to them elsewhere — `BACKLOG.md` cites UI-012's typo fix —
> still resolve. The critique ids (`F13`, `F15`) are unchanged and remain the link back to
> the saved reports.

**Where these came from.** Opened 2026-12-14 out of two passes over
`MovieBoxingApp/app/(tabs)/leagues/index.tsx`: an `/impeccable critique` (scored 17/40,
findings `F1`-`F22`) and an `/impeccable audit` against the iOS HIG (scored 6/20,
findings `A1`-`A17`). The original finding ids are kept in each item so the saved reports
in `.impeccable/critique/` and `.impeccable/audit/` stay traceable.

**Read the item before acting on the index row.** Two entries exist specifically because
the first diagnosis was wrong - see UI-004 and UI-016.

---

## 1. Index

| ID | P | Kind | Area | Summary | Size |
|---|---|---|---|---|---|
| UI-013 ✅ | P1 | Ads | Mobile | A network blip was reported with `console.error`, so testers got a red LogBox banner; the banner ad was a fixed 320×50 and the native card pinned to 380pt. **Fixed 2026-12-20** | M |
| UI-012 ✅ | P1 | Correctness | Mobile | Profile's league list never rendered - `RecenetLeagues` typo meant the empty state always won, beside a count that read the real field. **Fixed 2026-12-19** |  S |
| UI-008 ◐ | ~~**P0**~~ **P1** | Adaptivity | Mobile | **Apple reviews on iPad** (`supportsTablet: true`). Width containment done 2026-12-19; landscape and Split View handled, and rotation was never broken. What is left is design depth, not a blocker | M |
| UI-001 ✅ | P1 | Information | Mobile+API | Rank, league size and gap per league; also fixed a total that counted the bench | M |
| UI-002 ✅ | P1 | Clarity | Mobile | Was FOUR formatters, now one. Millions stays the unit by decision; sub-$1M still rounds away | S |
| UI-003 | P1 | State | Mobile | A finished league looks identical to a live one; `IsActive` is never drawn | S |
| UI-004 ◐ | P1 | Accessibility | Mobile | Dynamic Type bounded and 11pt floor taken on the leagues page; every other screen still breaks | M |
| UI-005 ◐ | P1 | Accessibility | Mobile | No VoiceOver labels anywhere except the leagues page | M |
| UI-006 ◐ | P1 | Accessibility | Mobile | Contrast failures; fixed on the leagues page, unaudited elsewhere | M |
| UI-007 | P1 | Conformance | Mobile | The sort control is a web dropdown: no outside-tap dismissal, shoves the page | S |
| UI-009 | P2 | Conformance | Mobile | No SF Symbols: a web icon set throughout, plus typed arrow glyphs as icons | M |
| UI-010 | P2 | Discoverability | Mobile | Card border colour is the only cue for release status, with no legend | S |
| UI-011 | P2 | Discoverability | Mobile | The horizontal roster gives no count and no explicit scroll affordance | S |
| UI-025 | P2 | Onboarding | Mobile | The guided tour points at an empty leagues page; its fixture data is dead code | S |
| UI-026 | P2 | Hierarchy | Mobile | ~340pt of chrome before the first league; sort outranks the content it sorts | M |
| UI-014 | P2 | Consistency | Mobile | Two identical grey buttons with different behaviour; three routes to one screen | S |
| UI-015 | P2 | Conformance | Mobile | No large-title behaviour; the title scrolls away and leaves nothing | S |
| UI-016 ◐ | P2 | Conformance | Mobile | Safe area: not a live defect, but the screen depends on a header it does not own | S |
| UI-017 | P2 | Theming | Mobile | Two grey families: a slate page against neutral cards | S |
| UI-018 | P2 | Conformance | Mobile | The tab bar is a custom surface with no system material | S |
| UI-019 | P2 | Motion | Mobile | Reduce Motion honoured on the leagues page only | S |
| UI-020 ✅ | P3 | Copy | Mobile | The roster badge said "Starts", which read as a verb; now "Starter" | XS |
| UI-021 | P3 | State | Mobile | A refresh signal blanks the whole screen and loses scroll position | S |
| UI-022 | P3 | Copy | Mobile | The empty state offers Search but not Create, inverting the emphasis above it | XS |
| UI-023 | P3 | Responsiveness | Mobile | `toggleBench` waits a hard-coded 300ms before collapsing | XS |
| UI-024 | P3 | Theming | Mobile | No token layer outside the leagues page; colour is a literal in every file | M |

Ads are **not** here: *"redesign the ads to look less weird"* is **MB-060** in the main
backlog, filed before this file existed. It is the one UI item that stayed there, because
it was already tracked and moving it would break the reference. Treat MB-060 and UI-010
as neighbours - both are about ads and cards reading as the same kind of object.

---

## 2. Item details

### UI-001 ✅ · P1 · The leagues page shows no standing
- **DONE 2026-12-17 on `develop`, commit `766c5ca`.** Critique F12. It reads
  `2ND OF 2 · $1.37B BEHIND` under the team total now, or `1ST OF 3 · LEADING` in the
  brand red when you lead.
- **It needed the API, as predicted.** `/teams/my-teams` returns only the caller's own
  teams, so the client had no idea what anyone else had scored. It now also sends `Rank`,
  `TiedCount`, `TeamCount`, `TotalRevenue` and `LeaderRevenue`.
- **The larger half was a correctness bug nobody had filed.** The page computed its own
  total: `OrderDrafted <= STARTING_SLOTS`, with `STARTING_SLOTS` hard-coded to 5. Both
  halves were wrong. Leagues carry `StartingNumber` and every seeded one is 3. And draft
  order is not the question - with 3 starters and 1 bench the bench pick is drafted 4th,
  `4 <= 5`, so **the bench counted toward the total**, and the same constant badged that
  bench card "STARTER". Seen on a device: Stale Season showed `$801.5M` including a
  `$61.5M` bench pick; it now shows `$740.0M` and the card reads BENCH. This is the
  `STARTING_SLOTS` finding that §4 listed as unfiled - **it is fixed, so it no longer
  needs an `MB-0NN`.**
- **MB-011 is why this mattered.** That item exists because the leaderboard and the winner
  once disagreed about what a team had scored, so the crowned winner could differ from the
  leader shown all season. It was fixed on the server and left live in the client. Total,
  sort, bench badge and rank now all come from the one definition.
- **The shared rule is kept shared by a test.** `LEAGUE_STANDINGS_SQL` is composed from
  fragments that `USER_LEAGUE_STANDINGS_SQL` reuses; the leaderboard and the winner both
  depend on it and **neither had any test**, so one now asserts the composed SQL is
  identical to the text it replaced, and others assert starters-only, frozen-first and the
  tie ordering.
- **One deliberate difference between the two queries.** The winner query breaks ties by
  `TeamId` so the result is reproducible - there a tie must become a decision. The display
  query must not: with `TeamId` in the ordering, `RANK` can never repeat a position, so
  three teams on nothing come back 1st, 2nd and 3rd and the page tells two of them they
  are losing a season that has not started. It ranks on revenue and released count, and
  reports `TiedCount` so the page can say "Tied 2nd of 6".
- **Nothing is shown while the leader is on zero.** Before any film opens there is no
  standing worth stating.
- **Deployed to Railway dev, 2026-12-17.** Pushing `develop` deploys the development API
  by itself - no manual step, nothing in CI, which only runs tests. Confirmed by asking
  the deployed API: it returns `Rank`, `TiedCount`, `TeamCount`, `TotalRevenue` and
  `LeaderRevenue`, and the app shows `2ND OF 3 · $338.7M BEHIND` with the header badge
  reading DEV rather than LOCAL. The local API on 7071 was only needed before the push.

### UI-002 ✅ · P1 · Four currency formatters, and two different zeros
- **DONE 2026-12-17 on `develop`, commit `f7ea28b`.** Critique F4.
- **It was four formatters, not two.** This item said two. `src/utils/formatCurrency.ts`
  had byte-identical copies inside `trades/index.tsx` and `ProfileView.tsx`, and
  `MovieCard.tsx` had a divergent `formatRevenue`. Three agreed with each other; the
  fourth was the damaging one, returning the literal `"$0.0"` for **any** value under a
  million - so a film that took $999,999 and one that took nothing rendered identically,
  neither carrying a unit. The shared one had the opposite flaw, rendering everything in
  millions so an empty team total read `"$0.0M"`, which looks like a broken figure rather
  than a zero.
- **Now one formatter:** `$1.92B` · `$12.3M` · `$0.5M` · `$0.0M`.
- **DECIDED 2026-12-17 (Grant): millions is the unit, up to a billion, and zero reads
  `$0.0M`.** A first pass shipped sub-million units - `$450K`, `$999`, `$0` - and a dash
  for a film that had not opened, splitting "earned nothing" from "not out yet". He saw it
  running on a device and chose the single unit instead; it was reverted in `15595be`.
  - **F4's complaint is narrower than F4 states, and the remainder is accepted.** F4 says
    a film that took $450,000 is indistinguishable from one that took nothing. That was
    true of `MovieCard`'s old `return "$0.0"`, which swallowed everything under a million,
    and it is **not** true of the millions formatter: $450,000 is `$0.5M` and $449,999 is
    `$0.4M`. One decimal of a million resolves to $100,000, so the actual floor is
    **$50,000** - below that, a figure rounds to `$0.0M` and does read as zero. For a
    box-office game that is a rounding error rather than a score, which is why it is
    accepted.
  - The reasoning is in the file rather than left to be rediscovered: one unit down every
    column means figures line up and compare without re-reading the suffix on each row,
    which on screens that are columns of box-office numbers is the stronger argument.
  - **Do not "fix" this again without asking.** The tests assert the decision, so
    reintroducing `$450K` or a bare `$0` fails in CI rather than on someone's phone.
- **It accepts numeric strings on purpose.** `BoxOffice` is `numeric(18,2)`, and
  node-postgres returns NUMERIC as a **string** unless a type parser is registered. One is,
  in the API's `config/db.ts` (OIDs 1700 and 20) - but these figures reach the app through
  untyped responses, so TypeScript cannot enforce that coupling, and a number-only
  formatter would have rendered every figure in the app as `—` if the parser were ever
  dropped, without failing a test. Reading raw rows confirmed the shape: `'100.00'`.
- **What the deduplication fixed for good:** the old split where the shared formatter said
  `$0.0M` and `MovieCard` said `$0.0` for the same zero, and the precision disagreement
  (three decimals on billions in three copies, two in the fourth). Those cannot come back
  from separate copies, because there are no separate copies.
- **Worth knowing for UI-001 and anything else that reads these figures:** the seeded
  films carry box office in literal dollars - `100.00`, `90.00` - not millions. Every one
  of them rendered `$0.0M`, so the development database could not show a non-zero figure
  on screen at all. **Fixed in the seed on 2026-12-17**: `seed-dev.ts` now writes real
  box office, so `SEED_TARGET=dev npm run seed:dev` gives you money to look at. Admin is
  deliberately 2nd of 3 in the mid-season leagues, so the standing shows a gap rather
  than "leading" everywhere, and every team's bench pick is its biggest film - if the
  bench is ever counted again, admin jumps to 1st and the error is visible on the page.
- **27 unit tests added**, where this had none. Two caught real bugs in the new code:
  999,999 formatted as thousands gave `$1000K` (now promoted to `$1.0M`), and `Number('')`
  is `0` rather than `NaN`, so a blank column rendered `$0`.

### UI-003 · P1 · A finished league looks live
- **Critique F6.** `IsActive` is in the payload for every team and is never rendered. The
  only reason a finished league reads as finished in the fixture data is that somebody
  typed "This league is over" into its name.
- **Fix:** a status badge, or group finished leagues into a separate quieter section.
  Grouping also relieves UI-026, since most users' finished leagues would stop competing
  for space with their live ones.

### UI-004 ◐ · P1 · Dynamic Type breaks every screen but one
- **Audit A2, and the diagnosis was wrong the first time.** The audit claimed text did not
  scale. It does - React Native scales every `fontSize` by default. Nothing *bounded* it,
  which is worse: at `accessibility-extra-large` the app does not render large, it breaks.
- **Measured on an iPhone 17 Pro:** "YOUR DASHBOARD" wrapped mid-word to "YOUR / DASH /
  BOAR / D"; the header logo was clipped with the DEV badge off-screen; the tab bar labels
  overlapped each other and grew down into the banner ad, where a mis-tap lands on an
  advert - an AdMob invalid-traffic risk as well as a usability one.
- **Done on `develop` (2026-12-14, commit 7a56a0c):** `src/theme/tokens.ts` caps scaling,
  and the leagues page and tab bar use it. The caps are on **geometry, not role** - one
  number for everything sharing the page column, so the type hierarchy holds at every size.
  An earlier attempt gave each role its own cap and inverted the hierarchy as text grew.
- **Still open:** every other screen. Home is the worst and is the first thing a user sees.
- **The iOS 11pt floor: TAKEN on this screen (2026-12-17, commit `4cf70aa`).** Nine labels
  on the leagues page and the movie card, plus the tab bar's two, went to `text-[11px]`.
  Reverted once in `7a56a0c` and re-applied after Grant confirmed that judgement was made
  on a stale simulator view.
  - **It survives accessibility sizing**, which was the real risk and the reason to
    measure: the caps are multipliers, so an 8px base raised to 11px lifts the ceiling
    from 12.8 to 17.6. At `accessibility-extra-large` the page still breaks "YOUR /
    LEAGUES" on a word boundary, the badges still fit, the tab bar's four labels still sit
    one line each, and nothing clips.
  - **The cost is narrower than the revert claimed.** That commit said card dates wrap and
    every card grows. Real films do not wrap - `NOV 5, 26`, `DEC 22, 26`, `DEC 23, 26` all
    fit one line at 11pt. Only the empty-slot placeholder "Release Date TBD" wraps, being
    three words in a 120pt card, and only undrafted slots show it. **That is a copy
    problem, not a sizing one**; "Date TBD" fits and says the same. Left alone because
    nobody asked for it - see UI-020 for why unasked copy changes get their own item.
- **Still open: every other screen is below the floor.** Raise them as screens are touched
  rather than in one sweep, and look at the result each time. `tokens.ts` says so at
  `MIN_FONT_SIZE`.

### UI-005 ◐ · P1 · VoiceOver has almost nothing to read
- **Audit A1.** `accessibilityLabel`, `accessibilityRole` and `accessibilityHint` returned
  **zero matches in every file** in `app/` and `src/` before this work. VoiceOver can
  traverse the app, but controls are announced as text rather than buttons, and a movie
  card reads as a loose run of title, date and figure.
- **Done on `develop`:** the leagues page controls are labelled, and `MovieCard` speaks one
  composed sentence that includes the release status its border only shows in colour -
  which is the only reason that status exists for a screen-reader user at all.
- **Still open:** every other screen, and the tab bar.

### UI-006 ◐ · P1 · Contrast failures
- **Audit A3.** Measured, not estimated. `#525252` "TEAM TOTAL" at **2.58:1**; an empty
  slot's `$0.0` at `#404040` at **1.73:1**, effectively invisible; `#737373` at 4.25:1;
  the brand red at 12px at 3.71:1. The large red team total passes at 4.18:1 because it
  qualifies as large text - the red is fine when it is big and fails when it is small.
- **Done on `develop`:** `src/theme/tokens.ts` carries corrected values with their measured
  ratios, applied to the leagues page, the movie card and the tab bar's inactive label.
- **Still open:** the rest of the app has never been measured.

### UI-007 · P1 · The sort control is a web dropdown
- **Critique F7 / audit A4.** A styled panel expanded in normal flow, so opening it shoves
  Search and Create down the page - despite the `z-50` and `shadow-2xl` that show an
  overlay was intended. No outside-tap dismissal: the only exits are picking an option or
  hitting the trigger again. Six options at once, past the four-item working-memory limit.
- **Fix:** an action sheet or `Menu`. Loses the styled panel; gains dismissal, correct
  layering and a control that behaves like the rest of the phone.
- **Depends on nothing, but note:** a real action sheet is a system surface, so it will
  render light until the app declares its appearance. That declaration landed in 7a56a0c
  (`userInterfaceStyle: "dark"`), so this is now unblocked.

### UI-008 ◐ · ~~P1~~ ~~**P0**~~ · **P1** · iPad gets a stretched phone, and it rotates
- **Audit A6.** `app.json` sets `ios.supportsTablet: true`, so the app installs on iPad as
  a first-class target, and the layout had no idea: a 24pt gutter and one narrow column
  down the middle of the screen.
- **Verified on an iPad Pro 11-inch (M4), 2026-12-14.** Earlier passes could not get at the
  device, so this was written and shipped unseen; it has now been run.
- **What works.** The column fix does what it claims. Measured off the device: content
  spans 680pt, exactly `CONTENT_MAX_WIDTH` 760 less two 40pt gutters, centred. The page no
  longer runs edge to edge.
- **What it does not fix.** It stops the page being wrong without making it right. The
  roster fills ~390pt of that 680pt column and leaves ~290pt empty to its right, because
  the cards are still 120pt phone cards - on iPhone the row is clipped and scrollable, on
  iPad it just stops. "View League" and "View Bench" stretch to the full 680pt, which is an
  odd shape for a button. It is a centred phone, which is the honest description.
- **The orientation claim in the first version of this item was WRONG.** It said
  `orientation: "portrait"` locks rotation. It does not, on iPad. Read from the built
  binary's `Info.plist` rather than from `app.json`:

      UISupportedInterfaceOrientations        Portrait, PortraitUpsideDown
      UISupportedInterfaceOrientations~ipad   Portrait, PortraitUpsideDown,
                                              LandscapeLeft, LandscapeRight
      UIRequiresFullScreen                    false

  Expo's prebuild writes all four orientations into the `~ipad` key regardless of
  `orientation`, because an iPad app that permits multitasking must accept them. So the
  single `portrait` setting applies to iPhone only, and **on iPad the app rotates into a
  landscape it was never laid out for, and can be dragged into Split View at arbitrary
  widths** - `UIRequiresFullScreen: false` confirms that from the shipped binary, not from
  an unset config key.
- **Check the Info.plist, not `app.json`.** The two disagree, and only one of them is what
  iOS reads.
- **DECIDED 2026-12-14: adapt iPad properly.** Grant wants iPad supported. The one-line
  `supportsTablet: false` escape is off the table, so this item is open work rather than
  an open question, and it is the larger version of the two:
  - size classes, a card that uses the width, and a league list that is not one centred
    phone column;
  - **landscape**, which the app already enters on iPad whatever `app.json` says;
  - **Split View** at arbitrary widths, which `UIRequiresFullScreen: false` already allows.
  Only the leagues page has any width awareness at all today. Every other screen is a
  fixed phone layout, so this is an app-wide item that happens to have started on one
  screen.
- **RAISED TO P0 ON 2026-12-17: this blocks the first App Store submission.** Not because
  the design is unfinished - plenty here is - but because `app.json` sets
  `ios.supportsTablet: true`, which means **a reviewer opens this on an iPad**, and the
  honest description above is "a centred phone" with landscape and Split View unhandled.
- **There is a one-line way out, and it deserves to be weighed rather than dismissed.**
  Setting `supportsTablet: false` removes the entire iPad review surface for 1.0 and the
  app ships iPhone-only. **Grant decided against that on 2026-12-14** and that decision
  stands as recorded - but it was taken as a question about whether to *support* iPad, not
  about what to submit first. Those are separable: iPhone-only for 1.0 does not retract
  wanting iPad, it sequences it. Doing the work properly and shipping both is the other
  answer, and it is a larger piece than anything else on the P0 list.
- **Whichever way: check the rotation finding below first.** If landscape genuinely does
  not lay out, the gap between "a centred phone" and "it does not work" is much larger
  than this item assumed when it was written.
- **THE ROTATION FINDING BELOW WAS AN ARTIFACT. Checked 2026-12-19 and it is wrong.**
  Landscape lays out correctly. What misled the 2026-12-17 pass is that **both the
  simulator screenshot and the accessibility tree report in the device's NATIVE
  coordinate space**, not the current interface orientation - so a correctly rotated app
  comes back drawn sideways in a still-portrait 907x1316 frame, with transposed element
  frames. It looks exactly like a layout failure.
  - **The control that settles it:** press Home while rotated and screenshot. The **iPad
    home screen renders sideways too**, in the same portrait canvas. SpringBoard
    unquestionably supports landscape, so the artifact is in the capture, not the app.
  - **The measurement that confirms the app is fine:** rotated, the "Sign in with Apple"
    button reports `57 x 1198`. Transposed, its long edge is 1198 = 1316 - 2x59 gutters,
    i.e. the layout has taken the **landscape** width. It re-flowed.
  - So landscape is **unstyled, not broken**, and the gap this item worried about -
    "if it is real then landscape is not merely unstyled, it does not lay out" - is not
    there. The work is presentation, which is a much smaller thing.
  - **Do not judge iPad orientation from a simulator screenshot or an a11y frame.**
    Compare proportions, or check a system app in the same orientation as a control.

- **~~Rotation did not re-lay-out at all~~, 2026-12-17 - SUPERSEDED, see above.** Checking the UI-001 header on an
  iPad Pro 11-inch (M5) simulator: after a quarter turn the app was DRAWN SIDEWAYS inside
  a still-portrait window rather than re-laid out. The accessibility tree kept reporting
  `screen 907x1316` and gave rotated frames - the league row came back 75 wide by 740
  tall - and terminating and relaunching the app while the device was rotated did not fix
  it. Turning back to portrait rendered correctly again, so nothing was left broken.
  **Not attributed**: this could be a simulator or Expo-dev-client artifact rather than
  the app, and it was not chased further. Worth being the first thing checked when the
  landscape work above starts, because if it is real then landscape is not merely
  unstyled - it does not lay out.

**WIDTH CONTAINMENT DONE 2026-12-19, on `develop`. Still ◐ - see what is and is not
fixed at the end.**
- **First, the rotation question this item said to settle before starting: settled, and
  the answer is that landscape was never broken.** See the correction above. That removes
  the larger of the two possible scopes.
- **What was actually wrong, measured:** every screen but the leagues page was a fixed
  phone layout. On an iPad in landscape the login card was **1198pt wide**. It is now
  **674pt**, centred with 321pt either side. The dashboard header went from spanning the
  display to a 680pt column with 288pt either side.
- **One shared hook, `src/hooks/useContentWidth.ts`**, holding what previously existed
  only as two local constants in `leagues/index.tsx`. It returns `columnStyle` (padding +
  cap + centring) for screens that need a gutter, and `columnBounds` (cap + centring
  only) for screens like the league arena that already pad their own rows - adding a
  gutter there would have doubled the padding **on iPhone**, which this item has no
  business changing. `ContentContainer` wraps the same thing for plain views.
- **`compactGutter` is a parameter, not a constant, and that is the point.** Screens did
  not agree on their phone padding - the dashboard is `px-3`, most others `px-6`. Quietly
  unifying them would have been a visual change to every iPhone screen smuggled in under
  an iPad item. Each screen passes what it already used.
- **Applied to every screen**: the four auth screens, the dashboard, trades, all four
  profile screens (two via `ProfileView`), both privacy screens (via `PrivacyView`),
  contact, and the five league screens. `+not-found` is a centred one-liner with nothing
  to contain. Modals, cards and the tab bar are deliberately left full-width.
- **Verified by measurement, not by eye** - necessary here, because screenshots of a
  rotated iPad lie:
  - iPad portrait: dashboard content 680pt, centred, 40pt gutters.
  - iPad landscape: dashboard 680pt centred with 288pt either side; login 674pt.
  - **iPhone unchanged.** The login screen's Apple button measures `99,1057,525,96` -
    byte-identical to before the change - and the dashboard still starts 12pt from the
    edge, its original `px-3`. That was the regression worth checking, because the change
    moves padding from the `ScrollView` onto its content container.
- **Found and fixed on the way:** `ConfirmModal` crashed for any caller that did not pass
  a `movie`, despite declaring it optional (see MB-056, which hit it first).
- **WHAT THIS DOES NOT DO.** It stops iPad looking broken; it does not make it look
  designed. The roster still fills ~390pt of the column and stops; cards are still 120pt
  phone cards; there is still no multi-column league list. The honest description is now
  "a well-presented phone layout" rather than "a stretched phone", which is a real
  improvement and is not the same as iPad-native.
- **DROPPED TO P1 by Grant, 2026-12-19.** It was raised to P0 because a reviewer opening
  this on an iPad would find landscape and Split View unhandled. Both are handled now -
  content is contained and centred at any width, which is what Split View needs - and the
  rotation worry was an artifact. What remains is design depth, which does not block a
  submission. **UI-008 no longer blocks the release.**


### UI-012 ✅ · P1 · The profile's league list never rendered, because of a typo

**Fixed 2026-12-19.** Spotted while verifying UI-008 on iPad: the profile read
**"CURRENT ARENAS · 5 ACTIVE"** directly above **"No active leagues found."**

- **Cause**, `src/components/ProfileView.tsx`, two lines apart:

  ```tsx
  {userInfo?.RecentLeagues?.length || 0} Active        // the count: correct
  ) : (userInfo?.RecenetLeagues?.length > 0) ? (       // the list: "Recenet"
  ```

  The count read the real field. The condition read a misspelt one, which is always
  `undefined`, and `undefined > 0` is `false` - so the empty state won **every time, for
  every user**. The `.map` below it used the correct spelling, so the moment the condition
  was fixed the list rendered.
- **It is not a display inconsistency, it is a dead feature.** Nobody has ever seen their
  leagues on the profile screen. The count sitting beside it is what made it look like a
  cosmetic mismatch rather than the whole section being broken.
- **Nothing caught it.** `tsc` cannot: `userInfo` is `useState<any>(null)`, so a
  misspelt property on it is `any`, and comparing `any > 0` is legal. There is no test
  that renders this screen (MB-030). A typed response shape would have caught it at the
  keystroke, which is the general argument for MB-046's direction.
- **Verified** on an iPhone 15 simulator against the development API: five leagues render
  with their ranks, matching the "5 ACTIVE" count that had been accusing them of not
  existing.
- **Fix also hardened the comparison** to `(userInfo?.RecentLeagues?.length ?? 0) > 0`,
  so the undefined case is explicit rather than relying on how `undefined` compares.

### UI-013 ✅ · P1 · Ads threw a red error banner, and sat wrong on every screen

**Fixed 2026-12-20.** Two complaints, one about the error testers kept seeing and one
about how the ads looked.

**THE ERROR.** Reproduced on an iPhone 15 simulator - a red LogBox banner reading
`Failed to load inline ad: Error: Error Domai...`, twice. Metro had the whole thing:

```
Error Domain=com.google.admob Code=2 "The network connection was lost."
```

- **AdMob code 2 is a network blip.** `InlineAd` reported it with `console.error`, which
  is what raises the **red** LogBox banner. A transient network failure was being
  presented as a crash.
- **`console.warn` is not the fix it looks like.** LogBox shows warnings too, in yellow,
  and there is no `LogBox.ignoreLogs` anywhere in this app - so the obvious change just
  recolours the banner. Quieting it properly means keeping an ordinary outcome out of
  LogBox entirely while staying loud about failures that mean something is broken.
- **`src/utils/adFailure.ts`** now decides which is which, by iOS `GADErrorCode`: no fill
  (1), network (2), server (3) and timeout (5) are routine and go to `console.log`;
  anything else - notably **invalid request (0)**, which means a wrong ad unit id and
  will never fix itself - keeps a `console.warn`. **10 unit tests**, built around the
  real message as Metro logged it.
- **A test caught a real bug in that code.** `summarizeAdError` took the first line to
  drop AdMob's `gad_response_info` dump, and that does not work: the dump starts on the
  **same** line, after `UserInfo={`. The cut had to be at the marker, not the newline.
- **One retry**, 4s apart. Without it a single blip meant no ad on that screen for the
  whole session, because the effect only re-runs when `canRequestAds` changes, which is
  roughly never.
- **Note for anyone re-reading this in a panic:** LogBox exists only in development. No
  App Store user has ever seen these banners. This was about the people testing the app.

**THE APPEARANCE.**
- **The banner: I changed it to `ANCHORED_ADAPTIVE_BANNER` and that was wrong, twice
  over.** Corrected the same day after Grant pointed it out.
  - **The 320×50 was deliberate, not stale.** He had sized it down so the display's
    **curved corners** did not clip it. Nothing in a simulator screenshot shows that -
    the capture has square corners - so from here the full-width banner looked fine. A
    screenshot is not the device.
  - **The real cause was never the size.** `useSafeAreaInsets()` was called on line 28 of
    `AppTabBar.tsx` and the result **never used**; the banner was laid out with a
    hardcoded `paddingBottom: 10`, which put it in the home-indicator strip and into the
    corner radius. It now pads by `Math.max(insets.bottom, 10)` and by
    `insets.left/right` plus a 12pt margin. That fixes the clipping structurally, so
    shrinking the ad is no longer load-bearing. (`eslint` warnings 74 → 73: `insets` had
    been sitting there unused.)
  - **Then that padding was itself too much, and Grant said so.** Padding by the *whole*
    `insets.bottom` - 34 on a modern iPhone - pushed the nav row 22pt up the screen, on
    a bar already taking 16% of it. The home indicator only occupies the last ~20pt, and
    the complaint being fixed was the banner meeting the corners **sideways**, which the
    horizontal margin is what actually solves. Now a flat 12pt where there is an inset
    at all. Measured: the nav row went from **136pt off the bottom back to 114**, within
    2pt of where it sat before any of this.
  - **The corners still clear at 12pt, by geometry rather than hope.** iPhone 15's corner
    radius is ~55pt, so 12pt above the bottom edge the curve reaches
    `55 - sqrt(55² - 43²) ≈ 21pt` in from the side. The banner's edge is at 36.5pt
    (320 centred in 393 with the 12pt margin), clearing it by ~16pt.
  - **Then the height.** Narrowing an anchored adaptive banner does **not** make it
    shorter: on iOS the slot takes its height from the device, not from the `width` prop.
    Passing `width={600}` on the iPad left it just as tall - measured against the
    accessibility tree, not assumed - and there is no height prop for an anchored banner.
  - **So: fixed sizes per width class.** `BANNER` (320×50) below 768pt, which is what
    Grant chose, and `FULL_BANNER` (468×60) at or above it. Both IAB standard, so
    inventory is not a concern. On the iPad that is **468×60 in place of ~834×90**.
  - **Measured after:** iPhone 320×50, centred, 36pt clear of each side and above the
    home indicator; iPad 468×60 centred with ~24pt below it.
- **The native card was pinned to 380pt.** Since UI-008 every screen draws into a centred
  column capped at 760, so on an iPad the ad sat visibly narrower than the cards above
  and below and read as something that had failed to lay out.
- **Getting the width right took three goes, and the middle one is worth recording.**
  Letting the card fill the column fixed the stranded look and overshot: 16:9 of the full
  width made the ad **41% of an iPad's screen** and pushed "Active Teams" off the bottom.
  Capping the media's *height* instead was worse again - `NativeMediaView` keeps the
  creative's own aspect ratio, so a short wide box drew the media against the left edge
  with a slab of dead card beside it. The answer was to cap the **card's** width at 560,
  which keeps the media box a true 16:9 so the media fills it.
- **The icon asset is now drawn** when the creative offers one. App-install ads carry one
  and content ads do not, so it is conditional; without it those cards looked bare beside
  the app's own movie cards, which all lead with artwork.
- **Removed the `[BannerAd] Ad loaded successfully` log.** The tab bar is on every
  logged-in screen, so it fired on every mount - 25 identical lines in one session, which
  is how a real message gets missed.

**The validator notice, chased down 2026-12-20.** Grant asked why he had stopped seeing
the "this layout works / doesn't work" popups, and said the complaint had sometimes been
**advertiser assets rendered outside the native ad view** - a policy matter, not a
cosmetic one. What was established:

- **It is not gone, and we had not silenced it.** It shows on the **league detail**
  screen, after scrolling - not on the dashboard, which is where it was being looked
  for. It currently reads **"No implementation issues found"**, green.
- **It is not ours to switch on or off.** It is the Google SDK's, a web overlay attached
  to `GADNativeAdView` (`native_ad_policy_validator_overlay_url`,
  `GADSettingsKeyShouldEnableNativeAdValidator` in the framework binary). The URL arrives
  **in the ad response**, so Google decides per request whether it appears. Nothing in
  `app.json` or `Info.plist` touches it.
- **The conditional icon was ruled out as the cause of the silence.** Restoring the old
  unconditional registration and relaunching did not bring the overlay back - but it did
  bring back an empty grey icon box on creatives with no icon, which is a plausible thing
  for the old "1 implementation issue" to have been about.
- **Every registered asset was measured, not eyeballed.** Temporary instrumentation
  reported each asset's window frame against the ad view's: headline, body, advertiser,
  call-to-action, icon and the media box were all **inside, with at least 15pt to
  spare** on every edge. Nothing escapes the bounds in the current layout.

**What changed as a result:** `removeClippedSubviews={true}` is gone from the teams
`FlatList` on the league detail screen. **This is a plausible mechanism removed, not a
confirmed diagnosis** - see the comment at the call site. The flag detaches offscreen
rows, those rows carry `<InlineAd />`, and `NativeAsset` registers asset views with the
SDK by pointer **once on mount with no cleanup**, so a detached row would leave the SDK
holding views no longer inside the `GADNativeAdView` - the shape of the complaint. But
**it was not reproduced**: with the flag back on and three teams the validator still
reported no issues, most likely because a list that short never clips. It is off on its
own merits anyway - React Native documents it as an Android optimisation and bug-prone
on iOS, it does not disable virtualisation, and this list is one row per team. The
library setting `removeClippedSubviews={false}` on `NativeAdView` itself shows it treats
this as a real hazard, though that only guards the ad view's own children.

**Still open:** nobody has read a failing verdict's **"See issues"** detail. If it goes
red again, tap it and record what it actually says before changing anything.

**The corner clipping itself is NOT verified from here**, and cannot be: the simulator
renders square corners. The safe-area padding is the right fix by construction and the
measurements above show the clearance, but confirming it needs a real device.

**Verified:** iPhone 15 and iPad Pro 11-inch, both in the running app. tsc clean both
ways, eslint at the 74 baseline, 120 tests, and `expo export` bundles. The iPhone's
layout is unchanged by the 560 cap, which cannot bind on a 393pt screen.

### UI-009 · P2 · No SF Symbols
- **Audit A5.** Icons come from `lucide-react-native`, a web icon set that neither aligns
  to the text baseline nor responds to Dynamic Type, so icons drift against their labels as
  text scales. Worse, the bench toggle uses typed arrow glyphs - `→ View Bench`,
  `← Hide Bench` - as iconography, and their direction is semantically odd: `→` to expand
  downward, `←` to collapse.
- **Fix:** `expo-symbols` on iOS; `chevron.down` / `chevron.up` for the toggle.
- **Scope warning:** lucide is used across the whole app, so this is a sweep, not a patch.

### UI-010 · P2 · Release status is colour-only, with no legend
- **Critique F3.** Green border = released, orange = opening within a month, neutral =
  later. It is a genuinely good idea and it is explained nowhere, which makes it recall
  rather than recognition, and invisible to a colourblind user.
- **Partial mitigation already shipped:** the status is now spoken in `MovieCard`'s
  accessibility label (UI-005), so screen-reader users get it. Sighted users still do not.
- **Fix:** a one-line key under the header - `● Released ● Opens soon ● Upcoming`.

### UI-011 · P2 · The roster gives no count and no scroll cue
- **Critique F2, softened after seeing it render.** The audit called this invisible; on
  device the row is clipped by the viewport edge, which does imply more content. So the
  affordance is weak rather than absent. What is genuinely missing is a count.
- **Fix:** `3 of 8` beside the team total, and let the last visible card peek deliberately
  rather than by accident of screen width.

### UI-025 · P2 · The guided tour points at an empty page
- **Critique F13.** `displayTeams` is set from a 130-line `DUMMY_TEAMS` fixture and then
  **never read** - the render uses `sortedTeams`. So a first-run user with no leagues sees
  the tooltip "This is your leagues page!" floating over "No leagues found."
- **Fix:** either render `displayTeams` while the tour runs, or delete both and let the
  tour point at the real empty state. Deleting also removes 130 lines of fixture data from
  the shipped bundle.

### UI-026 · P2 · Chrome outranks content
- **Critique F15.** Measured on an iPhone 17 Pro: roughly a third of the first screen is
  title, sort control and two buttons before the first league name appears. The sort
  control is a full-width card in prime position for a list that is usually two or three
  items long.
- **Fix:** collapse sort into the header, or hide it below three leagues. Pairs with
  UI-003's grouping and UI-015's large title.

### UI-014 · P2 · Two identical buttons, three routes to one screen
- **Critique F10.** "View League" and "View Bench" share a fill, weight and shape, differ
  only in border opacity, and do completely different things - one navigates away, one
  expands in place. "View League" is also the third route to the same destination, after
  the tappable header row and the card itself.
- **Fix:** differentiate the two by weight, and drop the redundant navigation.

### UI-015 · P2 · No large title
- **Audit A11.** "YOUR LEAGUES" is a `text-5xl` text node inside the scroll content. It
  scrolls away and leaves nothing behind - no collapse to inline, no nav bar - so once you
  scroll, the screen has no identity.

### UI-016 ◐ · P2 · Safe area: a dependency, not a defect
- **Audit A14, corrected by running the app.** The audit flagged this screen for having no
  safe-area wrapper, unlike `contact.tsx` and `PrivacyView.tsx`. On device the tab
  navigator's header **does** render and already supplies the top inset, so there is no
  live bug - and that also disproves MB-039's open question about whether `TourGuideZone`
  wrapping a `Tabs.Screen` causes the tab options to be ignored. It does not: title, icon
  and active state all appear.
- **Tried and reverted:** wrapping in `SafeAreaView edges={['top']}` added a *second* inset
  and pushed the title ~80pt down the page. react-navigation does not mark that inset
  consumed for this nested screen.
- **What remains:** the screen is safe because of a header it does not own. If
  `headerShown` is ever turned off for the leagues tab, the inset must be added in the same
  commit. The code says so at the point of use.

### UI-017 · P2 · Two grey families
- **Critique F11 / audit A13.** The page is `bg-slate-950` (`#020617`, blue-black) while
  every card is `neutral-900`/`neutral-800` (true grey). Subtle, but present wherever they
  meet. **Deliberately not fixed** when the tokens landed: Grant asked for the incumbent
  look to be preserved and frictions reported rather than silently corrected.

### UI-018 · P2 · The tab bar has no system material
- **Audit A12.** A hand-built bar with a flat `#020617` fill and a 1px border where iOS
  expects translucency. It exists to host the banner ad, which is a real reason - so this
  item is as much about whether that is the right home for the ad as about the material.
  See MB-060.

### UI-019 · P2 · Reduce Motion is honoured on one screen
- **Audit A8.** `useReducedMotion` and `AccessibilityInfo` appeared nowhere in the app.
  The leagues roster animated every card in on a 50ms stagger - a 400ms cascade of lateral
  movement per league, repeated on every bench toggle.
- **Done on `develop`:** the leagues roster crossfades when Reduce Motion is on.
- **Still open:** every other animated surface, and there are several.

### UI-020 · P3 · "Starts" reads as a verb
- **Critique F9.** The roster badge says `Starts`, which scans as a verb or a time rather
  than a position. "Starter" is the word the rest of the product uses.
- **DONE 2026-12-17, commit `4cf70aa`.** Changed, reverted in `7a56a0c` for widening the
  badge and for being outside the scope Grant had approved, then approved and re-applied.
  Checked on device at default and at `accessibility-extra-large`: the wider word fits the
  badge at both, including alongside the 11pt floor from UI-004 which landed with it.

### UI-021 · P3 · A refresh blanks the screen
- **Critique F14.** `if (loading) return <spinner>` replaces the whole page and loses
  scroll position whenever `refreshSignal` fires, where pull-to-refresh correctly keeps
  content in place.

### UI-022 · P3 · The empty state offers the wrong action
- **Critique F18.** It offers "Find a league →" and not Create, inverting the emphasis set
  directly above it, where Create is the one red button on the page.

### UI-023 · P3 · The bench toggle is dead under the thumb
- **Critique F20.** `toggleBench` awaits a hard-coded 300ms before collapsing, so the
  control does nothing visible for a third of a second. Drive it from the layout animation
  instead of a timer.

### UI-024 · P3 · No token layer outside the leagues page
- **Audit A7, partly.** Colour is a literal in whichever file uses it, which is why Dark
  Mode, Increased Contrast and any future light appearance are all blocked by the same
  missing piece. Sizes are literals too: fifteen-plus bracket values (`text-[8px]` …
  `text-[10px]`) chosen per spot, with no scale behind them.
- **Started on `develop`:** `src/theme/tokens.ts`, deliberately small - the leagues page
  and the movie card only. **Grow it as screens are touched rather than in one sweep.**
- `app.json` now declares `userInterfaceStyle: "dark"` instead of `"automatic"`, which was
  telling iOS the app adapts to light appearance when it does not.

---

## 3. Not in scope here

- **Performance** (audit A9, A10, A15, A16): the leagues page mounts every league and every
  poster at once with no virtualization, while three sibling screens already use
  `FlatList`; `expo-image` is installed and unused, so posters have no cache policy and a
  failed poster shows a silent black rectangle. Real, but correctness-adjacent - these
  belong in `BACKLOG.md` if anyone picks them up.
- **The four open functional findings** from the critique - the missing error state (a
  failed fetch renders as "No leagues found"), the hard-coded starter count that makes the
  team total wrong for any league not built on five starters, and the two debug-code
  removals - are correctness, not design. The first two are unfixed and belong in
  `BACKLOG.md`.

---

## 4. Working notes

Read this before picking up any item above. It is the stuff that is not in the code and
not derivable from it.

### Show Grant a running build, every time

**Any change to the UI ends with a build on a simulator that he can look at.** Not a
description, not a contrast ratio, not a screenshot in the transcript alone - a running
app. Say which build is on the device and when it was built.

This is not a nicety. On 2026-12-14 he looked at the simulator, disliked what he saw and
asked for a revert; the type-size revert in `7a56a0c` and its commit message both came out
of that. He later found the app on screen was not running the current code - he expected
the simulator to live update and it was not. UI-004 and UI-020 are being reopened as a
direct result.

**The MCP simulator build tool does not work in this project.** It fails in `ReactCodegen`
"Generate Specs" with `Cannot find module '@react-native/codegen'`, because it runs the
script with the Node binary's directory as the working directory - the require stack says
`/opt/homebrew/Cellar/node/.../bin/[eval]`. The same build from the project succeeds. Use:

```bash
cd MovieBoxingApp/ios
xcodebuild -workspace MovieBoxing.xcworkspace -scheme MovieBoxing \
  -configuration Debug -sdk iphonesimulator build
```

A few minutes cold. It writes to the default DerivedData, so the simulator picks it up.
A Metro-backed dev build is fine when only JS changed - but **confirm the app actually
took the change**, which is the whole lesson above.

### Don't trust the cheap checks

Each of these cost real time in December 2026:

- **`npx tsc --noEmit`, `eslint`, `jest` and CI all pass on a tree that cannot build.**
  That is MB-0NN history (`npm audit fix` nesting react-native 0.86.3 inside 0.81.5), and
  it repeated here.
- **`expo export` passing does not mean the native build passes.** It runs Metro, so it
  catches the hoisting class of break, but never the Xcode codegen phase.
- **`app.json` is not what iOS gets.** Read the built
  `ios/.../MovieBoxing.app/Info.plist`. `orientation: "portrait"` is portrait-only on
  iPhone and all four orientations on iPad (UI-008).
- **Contrast must be computed, not eyeballed.** Six of the nine pairs checked in December
  were mis-estimated before being computed, and one proposed replacement colour was still
  failing at 4.06:1.
- **Accessibility claims must be tested on a device.** The audit's headline finding - that
  text did not scale - was the opposite of the truth (UI-004), and its safe-area finding
  was not a defect at all (UI-016). Both were only settled by running the app.

### What "preserve the look" currently means

Grant asked for the incumbent dark/red/boxing treatment to be **kept**, with frictions
reported rather than silently corrected. That still holds, with two named exceptions he
has since approved: the 11pt type floor (UI-004) and the "Starter" badge copy (UI-020).
Everything else - the slate/neutral split (UI-017), the custom tab bar (UI-018), the red
itself - stays until he says otherwise. Report, don't fix.

### Running it

- Dev seed accounts only: `admin`, `rival`, `bench`, `drifter` (all `@seed.test`), password
  `DevPassword123!`. Real accounts do not exist in the development database.
- `MovieBoxingApp/.env.local` must set `EXPO_PUBLIC_API_URL`, or a local build silently
  talks to **production**. Check it before signing in, every time.
- The iPad simulator starts signed out even when the iPhone is signed in; they do not share
  storage.
- Tapping into a field on the iPad simulator sometimes needs a second tap before it takes
  focus - check for the caret before typing, or the text goes nowhere.

### Still unfiled

These are **not** in either backlog as items yet, and should be filed in `BACKLOG.md`
(not here - they are correctness, not design) when someone picks them up:

- **A failed leagues fetch renders as "No leagues found."** There is no error state, so an
  API outage is indistinguishable from an empty account.
- ~~**`STARTING_SLOTS = 5` is hard-coded**~~ — **FIXED 2026-12-17 in `766c5ca`**, as part
  of UI-001, because a server-computed rank beside a client-computed total would have
  contradicted itself on screen. It was worse than the one-line summary: not only was 5
  wrong where every league has 3, but `OrderDrafted` is not `IsStarting`, so the bench
  counted toward the total and was badged "STARTER". See UI-001.

- **"DASHBOARD" breaks mid-word at large Dynamic Type.** Seen on the Home screen at the
  `accessibility-large` content size on 2026-12-17, while checking something else: the red
  display word wraps to `DASHB` / `OARD`. The leagues page was given a `display` cap for
  exactly this class of break; Home's title appears not to have one. Not touched, because
  it was outside the header work that found it.

The error state is still unfiled too. Grant was told about it twice and has not asked for
it to be numbered, so both are recorded here rather than given an MB number by an agent.

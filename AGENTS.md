# MovieBoxing — orientation for agents

**This file replaced one that was fiction.** The previous version described a "Movie
Detail Page Feature" with `MovieDetailView.tsx`, a route at
`app/(tabs)/movie/[id]/page.tsx`, and an "OpenWork Setup" needing `openwork.json` and
`opencode.json`. **None of those files or routes exist**, and the tools it told agents to
use (`openwork_docs_search`, `browser_observe`, `browser_act`) are not in this project.
Because a harness injects this file as instructions that override default behaviour, that
content actively misdirected every agent that read it. MB-045 had it flagged as stale; it
was worse than stale. Checked and replaced 2026-12-13.

## What this repository is

Three packages, no monorepo tooling — each has its own `package.json` and lockfile:

| Path | What | Stack |
|---|---|---|
| `movie-boxing-api/` | The API. The real backend. | Express 5, Postgres, TypeScript ESM |
| `MovieBoxingApp/` | The iOS app. The product. | Expo SDK 54, React Native 0.81, expo-router 6 |
| `movie-boxing/` | Legacy web app. Functional/major-bug work only (MB-042). | Next.js 16 |

## Where the truth lives

- **`docs/BACKLOG.md`** is the single source of truth for what is broken, fixed, decided
  or deliberately not being done. Items are `MB-0NN`. **Read the item before acting on a
  one-line summary** — several entries exist to record that the original diagnosis was
  wrong. Status markers: ✅ live in production, 🟡 fixed on `develop` only, ◐ partly done,
  none = not started.
- **`docs/UI-BACKLOG.md`** is the same thing for design and interface work. Items are
  `UI-0NN`, same status markers. It exists so neither list buries the other; `BACKLOG.md`
  still owns correctness. Both carry entries recording that a first diagnosis was wrong.
- **`docs/RELEASE.md`** — building the iOS app and uploading to TestFlight, including six
  failure modes that are not guessable from their error messages.

## Local development

```bash
# API, against the Railway DEVELOPMENT database
cd movie-boxing-api
SEED_TARGET=dev npm run seed:dev
PORT=7071 ENABLE_CRON=false RATE_LIMIT_AUTH_MAX=200 PUSH_DRY_RUN=true npm run dev
SMOKE_BASE=http://localhost:7071/api npm run smoke:p0   # 152 assertions
npm test                                                 # 106 unit tests

# Mobile
cd MovieBoxingApp
npx tsc --noEmit && npx eslint . && npx jest              # 125 tests
npx expo export --platform ios                            # bundles — the only check that runs codegen
```

Development-database rows are free to add and remove; re-seed afterwards. **Production
never is.**

## Things that have caught people out

- **`npm audit fix` on `MovieBoxingApp` broke the app** by nesting `react-native` 0.86.3
  inside 0.81.5. Typecheck, lint, 45 tests and CI all passed on that tree, because only
  bundling runs Metro's codegen. Dependabot is deliberately security-only for this package.
  Run `expo export` before believing the mobile app builds.
- **`expo export` passing does not mean the native build passes.** It runs Metro, so it
  catches the hoisting class of break above, but it never runs the Xcode `ReactCodegen`
  "Generate Specs" phase, so a split `@react-native/*` tree can sail through it. For a
  dependency change, build the native app too:

  ```bash
  cd MovieBoxingApp/ios
  xcodebuild -workspace MovieBoxing.xcworkspace -scheme MovieBoxing \
    -configuration Debug -sdk iphonesimulator build
  ```

  Takes a few minutes cold, and is the only check that exercises codegen end to end.
- **`npx tsc --noEmit` passing locally does NOT mean the Mobile CI job passes.**
  `MovieBoxingApp/expo-env.d.ts` is **gitignored**, and it is what types
  `process.env.EXPO_PUBLIC_*`. Locally those read as `string | undefined`; in CI, where
  the file does not exist, they read as `any` — so `.map(x => ...)` over a value derived
  from one is an implicitly-typed parameter and `tsc` fails with TS7006 in CI only. This
  broke the build on 2026-12-19. Read env vars through a helper that returns `string`
  rather than touching `process.env` inline, and to check a change the way CI will:

  ```bash
  cd MovieBoxingApp
  mv expo-env.d.ts /tmp/ && npx tsc --noEmit; mv /tmp/expo-env.d.ts .
  ```

- **Building onto a physical device needs `-allowProvisioningUpdates`, which
  `expo run:ios --device` does not pass.** Enabling a capability in the Apple developer
  portal does not refresh the local profile, and if there are no cached profiles at all
  Xcode cannot create one from the Expo CLI - the build just fails with "Provisioning
  Profile ... does not support the X capability". Call xcodebuild directly, then install
  with `devicectl`:

  ```bash
  cd MovieBoxingApp/ios
  xcodebuild -workspace MovieBoxing.xcworkspace -scheme MovieBoxing -configuration Debug \
    -destination 'id=<udid>' -allowProvisioningUpdates build
  xcrun devicectl device install app --device <udid> <path to MovieBoxing.app>
  ```

  Entitlements are **not** enforced by a simulator build, only by a device or TestFlight
  build, so "it works on the simulator" says nothing about signing.
- **`EXPO_PUBLIC_*` is inlined by Metro when Metro starts, not when the app loads.** A
  dev-client build serves whatever `.env.local` said at that moment, so editing the file
  and reloading the app changes nothing - restart Metro. On a physical device this bites
  hard: a stale `localhost` points at the *phone*, and the resulting failure looks like a
  bug in whatever you just wrote. Cost an hour on 2026-12-19.
- **Read `ios/.../MovieBoxing.app/Info.plist`, not `app.json`, for what iOS actually gets.**
  Expo's prebuild does not pass every key through unchanged. `orientation: "portrait"`
  becomes portrait-only on iPhone but **all four orientations** in
  `UISupportedInterfaceOrientations~ipad` (UI-008), so the app rotates on iPad whatever
  `app.json` says.
- **`expo run:ios` ignores `eas.json`.** Without `MovieBoxingApp/.env.local` setting
  `EXPO_PUBLIC_API_URL`, `src/config.ts` falls back to **production**. A local build will
  quietly talk to the live API.
- **The development database holds only the four `@seed.test` users** (`admin`, `rival`,
  `bench`, `drifter`, password `DevPassword123!`). Real accounts do not exist there.
- **Postgres identifiers are quoted MixedCase**, and much of the code carries
  `row.Foo || row.foo` fallbacks (MB-046). Write new queries against the real column names
  — check `migrations/`, do not guess from a TypeScript interface.
- **Nothing in the schema references `"Teams"` by foreign key** (MB-029). New tables get
  proper foreign keys; migration `003` is the example.
- **`.env.example` sets `PUSH_DRY_RUN=true`.** Copying it into a deployed environment
  silently disables every push notification.
- **Pushing a branch deploys it.** `develop` deploys the development API, and `main`
  deploys production (`docs/BACKLOG.md` records the 2026-12-13 release that way). Railway
  does this on its own: there is no deploy step in `.github/workflows/ci.yml`, which only
  runs tests, and no `railway.json`, `Procfile` or `Dockerfile` in the repo to read it
  from - which is exactly why it is easy to assume a push is inert. It is not. Treat
  `git push origin develop` as a deploy of the development API, and check CI and the P0
  smoke suite BEFORE pushing rather than after.

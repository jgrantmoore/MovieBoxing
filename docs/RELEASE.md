# Releasing the iOS app to TestFlight

Written 2026-12-13, after doing it for the first time through EAS. Every command here
was run; every failure described actually happened. **Read the failure modes before
debugging anything** — not one of them is guessable from its error message.

Audience: whoever ships the next build, human or agent.

---

## The short version

From `MovieBoxingApp/`, with nothing to set up:

```bash
npx -y eas-cli@latest build -p ios --profile production --local --non-interactive --output /tmp/MovieBoxing.ipa
npx -y eas-cli@latest submit -p ios --profile production --path /tmp/MovieBoxing.ipa --non-interactive
```

**Both run unattended.** No Apple prompt, no 2FA, no Xcode. An agent can run them end to
end. Apple then processes the build for 5–10 minutes and emails Grant.

Use `npx -y eas-cli@latest`, never the globally installed `eas`. See failure mode 1.

---

## Why it needs nothing from a human

Three pieces, all set up 2026-12-13. Lose any one and the commands above start prompting.

| Piece | Where it lives | What it does |
|---|---|---|
| App Store Connect API Key `W62VRVXWU7` | On EAS | Authenticates to Apple **without 2FA**. This is the whole reason uploads can be automated. |
| `ascAppId: "6762702231"` | `eas.json`, `submit.production.ios` | Names the App Store Connect app record to attach the build to. |
| `appVersionSource: "remote"` + `autoIncrement` | `eas.json` | EAS owns the build number. Nothing in `app.json` needs touching, and two builds can never collide. |

Signing comes from EAS too: distribution certificate, provisioning profile and APNs push
key are all stored there. `docs/BACKLOG.md` under MB-050 lists them with identifiers and
**expiry dates** — two of them die 13 Dec 2027 and will fail a build with what looks like
a configuration error.

---

## Prerequisites for a **local** build

Cloud builds (drop `--local`) need none of this — Expo's builders have it. Local builds
need all of it on the machine:

| Tool | Check | Install |
|---|---|---|
| Xcode | `xcodebuild -version` | App Store |
| CocoaPods | `pod --version` must **exit 0** | `brew install cocoapods` |
| fastlane | `which fastlane` | `brew install fastlane` |

Also export `LANG=en_US.UTF-8` — see failure mode 2.

Local builds consume no EAS build quota and take 15–25 minutes. Cloud builds queue on the
free tier but need nothing installed. Either produces an identical `.ipa`.

---

## Verify the artifact before submitting

Three checks, about ten seconds, and they catch the mistakes that are expensive after
upload. Apple lets you *expire* a TestFlight build but never delete one.

```bash
cd /tmp && rm -rf inspect && mkdir inspect && cd inspect && unzip -q /tmp/MovieBoxing.ipa
APP=$(ls -d Payload/*.app | head -1)

# 1. Push environment. A release build MUST read "production".
codesign -d --entitlements :- "$APP" 2>/dev/null | plutil -convert json -o - -

# 2. The API it will talk to. Expect api.movieboxing.com and NO development host.
grep -rao "https://api\.movieboxing\.com" "$APP" | head -1
grep -rao "movieboxing-api-development" "$APP" | head -1   # must find nothing

# 3. Signing identity.
codesign -dvvv "$APP" 2>&1 | grep -E "^Authority|^TeamIdentifier"
```

A correct production build shows:

```
aps-environment:         production
application-identifier:  Z69ML3B3XS.com.grantmoore.movieboxing
Authority=iPhone Distribution: MovieBoxing LLC (Z69ML3B3XS)
TeamIdentifier=Z69ML3B3XS
```

Check 1 matters because the `development` profile produces `aps-environment: development`,
the APNs **sandbox**. A token minted in one environment is rejected by the other, so a
build with the wrong value has push that silently never arrives. Expo's docs do not
document this; the entitlement in the binary is the only reliable answer.

Check 2 matters because `EXPO_PUBLIC_API_URL` is inlined at **build** time. A build made
without the `production` profile points at the development Railway API or, worse,
defaults to production from `src/config.ts` while you believe it is pointed at dev.

---

## Failure modes

### 1. `Authentication with Apple Developer Portal failed! iTunes service key is empty`

The globally installed `eas-cli` is **18.7.0** and fails all Apple authentication. Use
`npx -y eas-cli@latest`. Do not upgrade the global install mid-task — a jump of ten major
versions is its own change. This is the single most likely thing to waste your time.

### 2. `Cocoapods is not available` / `Gem::MissingSpecError: Could not find 'ffi'`

CocoaPods is installed but its gem tree was built against a different Ruby. Homebrew
formulae that bundle Ruby invalidate each other: installing fastlane pulled Ruby 4.0.10
alongside 4.0.2 and broke CocoaPods 1.16.2 this way, so the fix for one failure caused
the next.

```bash
brew reinstall cocoapods
pod --version   # must exit 0
```

Separately, CocoaPods aborts with `Encoding::CompatibilityError ... ASCII-8BIT` when the
locale is not UTF-8, which is how a **non-interactive shell runs by default** even though
an interactive terminal is fine. Always `export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8`.

### 3. `Set ascAppId in the submit profile (eas.json)`

`eas submit --non-interactive` cannot discover the app record. The trap: it uploads the
archive to **EAS's own staging first** and only then fails, so the log reads
`✔ Uploaded to EAS Submit` and looks like success while **nothing reached Apple**.

> Read past "Uploaded to EAS Submit". A real submit says
> `✔ Submitted your app to Apple App Store Connect!`, and `eas submit:list` shows status
> `finished` with the ASC App ID.

### 4. `Credentials are not set up. Run this command again in interactive mode`

EAS has no distribution certificate or provisioning profile. Creating them needs an Apple
login **with 2FA**, so it cannot be automated and cannot be done by anyone without the
Apple account:

```bash
npx -y eas-cli@latest credentials -p ios
# → production → Build Credentials → "All: Set up all the required credentials"
```

Never choose a **Delete** option while navigating that menu. Deleting a distribution
certificate is account-wide, not project-scoped, and takes the provisioning profile with it.

### 5. `You currently don't have access to this membership resource… agree to the latest Program License Agreement`

Nothing to do with the tooling. Apple's licence agreement has changed and blocks **all**
credential creation until someone accepts it in the Apple Developer account. Retry after.

### 7. `Provisioning profile ... doesn't include the Sign In with Apple capability`

Hit on **2026-12-20**, on the first production build after MB-061 landed. The full pair:

```
Provisioning profile "*[expo] com.grantmoore.movieboxing AppStore 2026-12-14T02:54:20.189Z"
  doesn't include the Sign In with Apple capability.
  doesn't include the com.apple.developer.applesignin entitlement.
```

**Read the date in the profile name - it is the whole diagnosis.** The profile was minted
`2026-12-14`. Sign in with Apple was ticked on the App ID on `2026-12-19`. EAS stored a
profile from before the capability existed and reused it, because `--non-interactive`
with `Credentials source: remote` takes the stored profile as-is and does not revalidate
it against the app's entitlements.

**What is NOT wrong, so do not go looking:**

- The App ID. The capability **is** enabled in the portal (BACKLOG, MB-061, 2026-12-19).
- `app.json`. `usesAppleSignIn: true` is set.
- The entitlements. `ios/MovieBoxing/MovieBoxing.entitlements` carries
  `com.apple.developer.applesignin`, which is precisely why the build demands it.
- Any other capability. The 2026-12-13 release artifact already carried
  `associated-domains` and `aps-environment`, so those are on the App ID and in the old
  profile. `applesignin` is the only one that is new, so **one** regeneration is enough.

**Fix - regenerate the provisioning profile:**

```bash
cd MovieBoxingApp
npx -y eas-cli@latest credentials -p ios
```

→ **iOS** → **production** → **Build Credentials** → the option that sets up the
**Provisioning Profile**. EAS syncs capabilities from the entitlements when it mints a
new one, so the new profile picks up Apple sign-in. Then re-run the build unchanged.

Prefer the profile-only option over **"All: Set up all the required credentials"** when
only a capability has changed. "All" also touches the distribution certificate, and Apple
caps those at two per account - there is no reason to spend one here. And per failure
mode 4: **never** choose a Delete option in that menu; deleting a distribution
certificate is account-wide and takes the provisioning profile with it.

This step may or may not ask for Apple 2FA depending on what EAS can do with the stored
App Store Connect API key. Either way it is a person's job, not an agent's - the menu is
interactive and sits next to account-wide destructive options.

**The general rule:** adding any iOS capability invalidates the stored EAS provisioning
profile, and the failure appears at the *next* production build rather than when the
capability is added. Regenerate the profile in the same session you add a capability.

### 6. A build "succeeds" but produced nothing

Check how the command's exit code was captured. A wrapper ending in `echo` exits 0
whatever the build did:

```bash
#   WRONG — always exits 0
cmd > log 2>&1; echo "done" >> log
#   RIGHT
cmd > log 2>&1; EXIT=$?; echo "exit=$EXIT" >> log; exit $EXIT
```

---

## What still needs a person

- **Creating or regenerating signing credentials** — Apple 2FA. This includes refreshing
  the provisioning profile after adding a capability; see failure mode 7.
- **Accepting a new Program License Agreement.**
- **Export compliance**, if App Store Connect asks. `ITSAppUsesNonExemptEncryption` is
  `false` in `app.json`, which should pre-answer it.
- **Deciding to release a build to testers.** Uploading is reversible only by expiring.

## Related

- `docs/BACKLOG.md` → **MB-050** — credentials, expiry dates, the push architecture.
- `docs/BACKLOG.md` → **MB-024** — AdMob consent, still unverified on a device.
- `MovieBoxingApp/src/config.ts` — how a build chooses its API, and why a local
  `expo run:ios` without `.env.local` silently targets **production**.

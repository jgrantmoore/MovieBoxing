# App Store privacy answers

*Worked out 2026-12-21 against build 9 (`1.0.0 (9)`). These are the answers for App Store
Connect's **App Privacy** questionnaire.*

**You can change these answers at any time without shipping an app update**, so a mistake
here is recoverable — but a *wrong* answer is a misrepresentation to Apple about software
that is already uploaded, which is the part worth getting right the first time.

**Where these came from.** Not from memory and not from Google's docs page. Three sources,
in order of authority:

1. The database schema and the API controllers — what the app itself stores.
2. The sign-in scopes the app actually requests — not what the SDKs are capable of.
3. **The `PrivacyInfo.xcprivacy` manifests shipped inside the pods**, under
   `MovieBoxingApp/ios/Pods/`. This is what Apple itself reads, so it beats any
   documentation page, including Google's.

---

## Declare YES

| Data type | Linked to user | Used for tracking | Where it comes from |
|---|---|---|---|
| **Name** | Yes | No | Registration asks a first name; Apple sign-in requests `FULL_NAME`; Google requests `profile`. Stored as `Users."DisplayName"`. The contact form has its own Name field. |
| **Email Address** | Yes | No | `Users."Email"`, required and verified. Also the contact form. |
| **User ID** | Yes | No | `Users."UserId"`, `"Username"`, `"DisplayName"`. |
| **Customer Support** | Yes | No | `app/contact.tsx` posts Name, Email, Subject and Message to `ContactRequests`, tied to `"UserId"`. |
| **Other User Content** | Yes | No | League names, team names, rosters. |
| **Device ID** | Yes | **Yes** | Push tokens in `UserPushTokens."Token"`, **and the IDFA through AdMob**. |
| **Advertising Data** | Yes | No | AdMob. |
| **Product Interaction** | Yes | No | AdMob. |
| **Coarse Location** | Yes | No | AdMob and the UMP consent SDK — see below. |
| **Crash Data** | No | No | AdMob. |
| **Performance Data** | No | No | AdMob. |
| **Other Diagnostic Data** | No | No | AdMob. |

The linked/tracking columns for the AdMob rows are copied from its own manifest, not
inferred.

## Coarse Location is the one you would get wrong

**The app contains no location code at all** — no `expo-location`, no geolocation call
anywhere in `src/` or `app/`. Every instinct says answer no.

Answer **yes**. `Google-Mobile-Ads-SDK`'s manifest declares `CoarseLocation` with
`linked=true`, because it derives approximate location from the IP address. The UMP consent
SDK declares it too, for app functionality. Apple holds the developer responsible for the
practices of bundled third-party SDKs, so "we don't use location" is false about software
already inside build 9.

## Two judgement calls, recorded as judgements

**Search History → NO.** The draft screen searches movies, but the API proxies the query to
TMDB and stores nothing: there is no search-log table and no insert on that path. Apple's
definition of *collect* excludes data transmitted only for as long as needed to service a
real-time request, which this fits. Defensible, but it is a reading rather than a fact.
Declaring it costs nothing if a more conservative answer is ever wanted.

**League and team names → Other User Content, not Gameplay Content.** They are
user-generated, but the app's category is not Games. Either answer is honest.

## Declare NO

Phone Number · Physical Address · Other User Contact Info · Health · Fitness · Payment Info ·
Credit Info · Other Financial Info · **Precise Location** · Sensitive Info · Contacts ·
Emails or Text Messages · Photos or Videos · Audio Data · Gameplay Content · Browsing
History · Search History · Purchases · Other Usage Data · Environment Scanning · Hands ·
Head · Other Data

**Payment Info and Purchases are clean noes**: there is no IAP library and no payment code
in the project.

## Linked and tracking, per data type

Two questions App Store Connect asks for every type. The AdMob rows are read straight from
`Google-Mobile-Ads-SDK`'s `PrivacyInfo.xcprivacy`, which is Google's own declaration.

| Data type | Linked to identity | Used for tracking |
|---|:--:|:--:|
| Name | Yes | No |
| Email Address | Yes | No |
| User ID | Yes | No |
| Customer Support | Yes | No |
| Other User Content | Yes | No |
| **Device ID** | Yes | **Yes** |
| Advertising Data | Yes | No |
| Product Interaction | Yes | No |
| Coarse Location | Yes | No |
| Crash Data | **No** | No |
| Performance Data | **No** | No |
| Other Diagnostic Data | **No** | No |

**Device ID is the only type used for tracking**, and it is the reason the app shows an ATT
prompt at all. Everything the app stores itself — name, email, user id, support messages,
league and team names — is first-party, never shared for advertising, and so linked but not
tracking.

**The three diagnostics are the only unlinked types.** AdMob declares `CrashData`,
`PerformanceData` and `OtherDiagnosticData` with `linked=false`. Everything else it
collects — `DeviceID`, `AdvertisingData`, `ProductInteraction`, `CoarseLocation` — is
`linked=true`.

**Do not assume advertising data implies tracking.** Advertising Data and Product
Interaction are linked to identity but Google declares both `tracking=false`; only the
IDFA under `DeviceID` carries `tracking=true`. An earlier pass at this file had those two
marked as tracking, which was wrong and has been corrected — the manifest is the answer,
not the intuition that anything ad-related must be tracking.

## Purposes, per data type

App Store Connect asks this for every type ticked yes. `TPA` = Third-Party Advertising,
`DevAds` = Developer's Advertising or Marketing, `Analytics`, `Personal` = Product
Personalization, `AppFunc` = App Functionality.

| Data type | TPA | DevAds | Analytics | Personal | AppFunc |
|---|:--:|:--:|:--:|:--:|:--:|
| Name | | | | | ✓ |
| Email Address | | | | | ✓ |
| User ID | | | see note | | ✓ |
| Customer Support | | | | | ✓ |
| Other User Content | | | | | ✓ |
| Device ID | ✓ | see note | ✓ | | ✓ |
| Advertising Data | ✓ | see note | ✓ | | |
| Product Interaction | ✓ | see note | ✓ | | ✓ |
| Coarse Location | ✓ | see note | ✓ | | ✓ |
| Crash Data | | | ✓ | | |
| Performance Data | ✓ | see note | ✓ | | ✓ |
| Other Diagnostic Data | ✓ | see note | ✓ | | |

**Nothing is Product Personalization.** There is no recommendation engine, no personalised
feed, no suggested-movies logic. Nothing the app shows is tailored from collected data.

**Why Device ID, Product Interaction, Coarse Location and Performance Data carry App
Functionality as well as advertising uses:** they have two sources. Device ID is both the
push token in `UserPushTokens` (app functionality) *and* the IDFA through AdMob
(advertising). The other three are declared by the UMP consent SDK for `AppFunctionality`
on top of AdMob's advertising uses.

**Crash Data is Analytics only**, which reads oddly — crash reporting feels like app
functionality. It is Analytics because that is what AdMob's manifest declares, and AdMob is
the only thing collecting it: the project has no Sentry, Bugsnag, Crashlytics or any other
crash SDK.

**Email Address is App Functionality only, not Marketing.** Every email the API sends is
transactional — verification, password reset, and a notice that an account uses Google —
all from `verify@noreply.movieboxing.com`. There is no newsletter and no campaign. If
marketing email is ever added, this answer changes.

### The note: Developer's Advertising or Marketing

**Recommendation: leave it unticked.** Apple describes it as displaying first-party ads,
sending marketing communications, or sharing data with entities who will display *your*
ads. MovieBoxing does none of those — it displays other people's ads and sends no
marketing.

**But AdMob's manifest declares `DeveloperAdvertising`** on every type above, because the
SDK supports publishers who also run their own campaigns. Ticking it to match the manifest
exactly is defensible and costs nothing but a slightly broader public label. Under-declaring
is the risk that matters; this is the one place the two readings differ, so it is recorded
rather than silently decided.

The same applies to **User ID and Analytics**: `GoogleSignIn`'s manifest declares `UserID`
for `AppFunctionality` and `Analytics`. The app's own use is purely authentication.

## Do not declare straight from an SDK manifest

A manifest describes the **worst case across every configuration of that SDK**, not what
this app does with it. `GoogleSignIn`'s manifest lists **Phone Number** and
**Coarse Location**, but the app requests only the `profile` and `email` scopes
(`src/context/AuthContext.tsx`), so neither is collected and neither is declared.

Read the manifest, then check how the SDK is actually configured. Copying a manifest
wholesale over-declares, which is not safe either — it describes the app as doing things it
does not do.

## An inconsistency worth a decision, not a panic

`MovieBoxingApp/ios/MovieBoxing/PrivacyInfo.xcprivacy` declares:

```
NSPrivacyTracking        = false
NSPrivacyCollectedDataTypes = []   (empty)
```

Meanwhile `app/_layout.tsx` calls `requestTrackingPermissionsAsync()`, and the AdMob SDK
beside it declares `DeviceID` with `tracking=true`. Apple documents `NSPrivacyTracking` as
covering whether *the app or a third-party SDK* uses data for tracking, so a flat `false`
sits awkwardly next to an ATT prompt the app deliberately shows.

This is **not** necessarily a defect — each SDK carries its own flags and Apple composes
them into one report — but it should be a decision rather than something inherited.

**If it is ever changed:** that file is **generated by prebuild and is not tracked in git**,
so editing it directly will not survive. It needs `ios.privacyManifests` in `app.json`, and
therefore a new build.

## Re-checking this after a dependency change

Adding or upgrading an SDK can change the answers without touching a line of app code. To
re-derive them:

```bash
cd MovieBoxingApp
# every privacy manifest that ends up in the build
find ios -name "PrivacyInfo.xcprivacy"

# read one, with its tracking and linkage flags
plutil -convert json -o - <path to PrivacyInfo.xcprivacy>
```

Then confirm against the app's own behaviour — the schema in `movie-boxing-api/migrations/`
for what is stored, and the requested scopes for what the sign-in SDKs actually return.

## Related

- [RELEASE.md](RELEASE.md) — building and uploading.
- [BACKLOG.md](BACKLOG.md) — MB-024 (AdMob consent, UMP and ATT) and MB-068 (the 13+ gate)
  are the items behind most of the answers above.

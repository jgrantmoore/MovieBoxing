# App Review Information — the notes field

*Written 2026-12-21 for build 9 (`1.0.0 (9)`).*

App Store Connect → your app → the version → **App Review Information**. That section has
its own fields for **Sign-in required** (tick it), **User name**, **Password**, and your
first name, last name, phone and email — fill those in directly. The **Notes** box is
free text and takes what follows.

**Put the demo account's own username and password in the dedicated fields, not in Notes.**
Notes is stored as plain text and shown to anyone with access to the app record; the
credential fields exist precisely so the login is not sitting in a prose blob.

Paste everything between the lines, exactly as it is. It is deliberately plain text with
no Markdown, because the Notes box does not render any.

---

Thank you for reviewing MovieBoxing.

WHAT THE APP IS

MovieBoxing is a fantasy league played with theatrical films instead of athletes. Players
draft upcoming movies onto a team, and a film's box office revenue is that team's score.
Box office figures come from TMDB and refresh on a schedule, so a film that has not opened
yet correctly shows $0.0M. That is expected and is not missing or broken data.

DEMO ACCOUNT

The credentials provided above are a real, pre-populated account, so you do not need to
run a draft to see the app working. It is already a member of two leagues:

- "[Demo] Awards Season" is drafted and mid-season. Rosters, standings, box office totals
  and the trade flow are all live and populated here. This is the best place to start.
- "[Demo] Summer Blockbusters" has not been drafted, so the live draft flow is reachable
  from it.

The other team owners in both leagues are placeholder accounts created for this review.
They are not real users.

AGE CONFIRMATION (13+)

Sign-up asks the user to confirm they are at least 13 years old, on all three paths:
email registration, Google, and Sign in with Apple. Declining refuses to create the
account, and the API responds with HTTP 403. That is the age gate working as intended
rather than an error.

ACCOUNT DELETION

Profile, then Settings, then "Close Account".

It closes the account and anonymises the profile. The user's teams remain in their
leagues, shown as a former player, so the other players' league history and scoring stay
intact. Deleting the demo account also removes the two demo leagues described above; if
that happens and you would like them restored, please contact us using the details in
this section and we will re-provision them.

ADVERTISING AND CONSENT

The app shows ads through Google AdMob. Where it is required, a consent form appears on
first launch, and it can be reopened at any time from Profile, then Settings, then
"Privacy Options". The app also requests App Tracking Transparency permission. Declining
is fully supported and the app works normally without it.

---

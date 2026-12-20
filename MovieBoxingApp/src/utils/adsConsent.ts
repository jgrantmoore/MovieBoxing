/**
 * MB-024. Whether this session may request an ad.
 *
 * The UMP SDK gathers consent. It does not stop you asking for an ad
 * afterwards — that is the app's job, and the SDK's own documentation says so
 * outright: "The `AdsConsent` helper only provides you with the tools for
 * requesting consent, it is up to the developer to ensure the consent status
 * is reflected throughout the app."
 *
 * Before this module nothing reflected it. `app/_layout.tsx` logged
 * `canRequestAds` and moved on, and both ad surfaces requested an ad as soon
 * as they mounted. The consent flow was correct and its answer was discarded.
 *
 * Be precise about what the flag means, because it is easy to over-read
 * (measured on a forced-EEA device, 2026-12-18/19): `canRequestAds` is **not**
 * "the user agreed". Accepting the form and declining every purpose on it both
 * return `OBTAINED` with `canRequestAds: true`, because a decline still
 * permits non-personalized ads and the SDK handles that difference itself.
 * What the flag actually says is whether the consent question has been
 * *settled* — it is false while consent is required and not yet gathered.
 *
 * So this gate is about ordering, and the ordering was the bug: the tab bar
 * and the dashboard mounted their ads immediately while `gatherConsent` was
 * still running, so in the EEA an ad was requested before there was any
 * consent state at all.
 *
 * Two deliberate choices:
 *
 * - **The gate starts shut.** A session that has not yet resolved consent
 *   requests nothing. The cost is that an ad slot stays empty for the moment
 *   between sign-in and the SDK answering; the alternative is requesting an ad
 *   before knowing whether we are allowed to, which is the bug.
 * - **Nothing is persisted.** Google's guidance is to re-gather on every
 *   launch, because the answer can change — consent expires, a provider list
 *   changes, the user travels. A stored "yes" would outlive the consent it
 *   came from, so this lives in memory for exactly one app session.
 */

import { useSyncExternalStore } from 'react';

type Listener = () => void;

let canRequestAds = false;
let privacyOptionsRequired = false;
const listeners = new Set<Listener>();

function notify(): void {
  // Copied before iterating: a listener that unsubscribes while being notified
  // would otherwise mutate the set mid-loop.
  for (const listener of [...listeners]) listener();
}

/**
 * The current gate. Anything about to request an ad must check this first.
 */
export function getCanRequestAds(): boolean {
  return canRequestAds;
}

/**
 * Record what the UMP SDK reported. Called from the root layout once consent
 * has been gathered for this session.
 */
export function setCanRequestAds(next: boolean): void {
  if (next === canRequestAds) return;
  canRequestAds = next;
  notify();
}

/**
 * Whether Google requires this app to offer a control that reopens the consent
 * form (MB-063). Measured as REQUIRED on both the EEA and the regulated-US-state
 * paths, for different reasons: in the EEA it is how consent is withdrawn, and
 * under US state law it is the opt-out itself — nothing is shown at launch
 * there, so this control is the only route to it.
 *
 * It is false until consent has been gathered, so the row stays hidden rather
 * than flickering in; Google's guidance is not to offer the control where it is
 * not required.
 */
export function getPrivacyOptionsRequired(): boolean {
  return privacyOptionsRequired;
}

/** Record whether the privacy options control is required this session. */
export function setPrivacyOptionsRequired(next: boolean): void {
  if (next === privacyOptionsRequired) return;
  privacyOptionsRequired = next;
  notify();
}

/**
 * Subscribe to changes, in the shape `useSyncExternalStore` wants. Returns the
 * unsubscribe function. One subscription covers both values.
 */
export function subscribeToAdsConsent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The gate, for a component. Every ad surface in the app reads this — the
 * banner in the tab bar as well as the inline native ad — so there is one
 * answer rather than one per component that happened to remember to ask.
 */
export function useCanRequestAds(): boolean {
  return useSyncExternalStore(subscribeToAdsConsent, getCanRequestAds, getCanRequestAds);
}

/**
 * Whether to show the privacy options control, for a component. See
 * `getPrivacyOptionsRequired` for what it means.
 */
export function usePrivacyOptionsRequired(): boolean {
  return useSyncExternalStore(
    subscribeToAdsConsent,
    getPrivacyOptionsRequired,
    getPrivacyOptionsRequired,
  );
}

/**
 * Tests only. Module state outlives a single test, so each one starts here.
 */
export function resetAdsConsentForTests(): void {
  canRequestAds = false;
  privacyOptionsRequired = false;
  listeners.clear();
}

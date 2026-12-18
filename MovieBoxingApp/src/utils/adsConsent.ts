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
 * `canRequestAds` and moved on, and `InlineAd` called `createForAdRequest`
 * unconditionally, so a user in the EEA who was shown the form and declined
 * still had an ad request fired on their behalf. The consent flow was correct
 * and its answer was discarded.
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
const listeners = new Set<Listener>();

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
  // Copied before iterating: a listener that unsubscribes while being notified
  // would otherwise mutate the set mid-loop.
  for (const listener of [...listeners]) listener();
}

/**
 * Subscribe to changes, in the shape `useSyncExternalStore` wants. Returns the
 * unsubscribe function.
 */
export function subscribeToCanRequestAds(listener: Listener): () => void {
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
  return useSyncExternalStore(subscribeToCanRequestAds, getCanRequestAds, getCanRequestAds);
}

/**
 * Tests only. Module state outlives a single test, so each one starts here.
 */
export function resetAdsConsentForTests(): void {
  canRequestAds = false;
  listeners.clear();
}

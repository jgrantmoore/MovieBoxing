/**
 * MB-024. The ad-request gate.
 *
 * The bug this covers was not a wrong value, it was a value nobody read: the
 * consent flow worked and `canRequestAds` went to a console.log. So the thing
 * worth pinning is that the gate starts shut, that it carries the SDK's answer
 * to whoever is about to request an ad, and that it tells them when it changes.
 */
import {
  getCanRequestAds,
  getPrivacyOptionsRequired,
  resetAdsConsentForTests,
  setCanRequestAds,
  setPrivacyOptionsRequired,
  subscribeToAdsConsent,
} from '../utils/adsConsent';

describe('ads consent gate', () => {
  beforeEach(() => {
    resetAdsConsentForTests();
  });

  it('starts shut, so a session that has not resolved consent requests nothing', () => {
    expect(getCanRequestAds()).toBe(false);
  });

  it('opens when the SDK says ads may be requested', () => {
    setCanRequestAds(true);
    expect(getCanRequestAds()).toBe(true);
  });

  it('shuts again when consent is withdrawn', () => {
    setCanRequestAds(true);
    setCanRequestAds(false);
    expect(getCanRequestAds()).toBe(false);
  });

  it('notifies subscribers on a change', () => {
    const listener = jest.fn();
    subscribeToAdsConsent(listener);

    setCanRequestAds(true);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the value is unchanged', () => {
    const listener = jest.fn();
    subscribeToAdsConsent(listener);

    setCanRequestAds(false);

    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying once unsubscribed', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeToAdsConsent(listener);

    unsubscribe();
    setCanRequestAds(true);

    expect(listener).not.toHaveBeenCalled();
  });

  it('survives a listener that unsubscribes while being notified', () => {
    // useSyncExternalStore tears down subscriptions inside React's own render
    // work, so a listener unsubscribing mid-notification is reachable rather
    // than theoretical. Iterating the live set would skip the second listener.
    const second = jest.fn();
    const first = jest.fn(() => unsubscribeFirst());
    const unsubscribeFirst = subscribeToAdsConsent(first);
    subscribeToAdsConsent(second);

    expect(() => setCanRequestAds(true)).not.toThrow();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('reports the latest value to a listener reading it back', () => {
    // The point of the subscription: whoever is woken up reads the new answer,
    // not the one from before the form was shown.
    let seen: boolean | null = null;
    subscribeToAdsConsent(() => {
      seen = getCanRequestAds();
    });

    setCanRequestAds(true);

    expect(seen).toBe(true);
  });
});

/**
 * MB-063. The privacy options control. Google requires one wherever
 * `privacyOptionsRequirementStatus` is REQUIRED, which is both the EEA and
 * regulated US states — and asks that it NOT be offered elsewhere, so the
 * default matters as much as the transition.
 */
describe('privacy options requirement', () => {
  beforeEach(() => {
    resetAdsConsentForTests();
  });

  it('is not required until consent has been gathered, so the row stays hidden', () => {
    expect(getPrivacyOptionsRequired()).toBe(false);
  });

  it('turns on when UMP says the control is required', () => {
    setPrivacyOptionsRequired(true);
    expect(getPrivacyOptionsRequired()).toBe(true);
  });

  it('turns off again, so a user who no longer needs it loses the row', () => {
    setPrivacyOptionsRequired(true);
    setPrivacyOptionsRequired(false);
    expect(getPrivacyOptionsRequired()).toBe(false);
  });

  it('notifies on a change', () => {
    const listener = jest.fn();
    subscribeToAdsConsent(listener);

    setPrivacyOptionsRequired(true);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when unchanged', () => {
    const listener = jest.fn();
    subscribeToAdsConsent(listener);

    setPrivacyOptionsRequired(false);

    expect(listener).not.toHaveBeenCalled();
  });

  it('is independent of the ad gate', () => {
    // They move together in the EEA and apart in a regulated US state, where
    // ads are allowed with no form shown but the opt-out must still be
    // reachable. One must not imply the other.
    setPrivacyOptionsRequired(true);
    expect(getCanRequestAds()).toBe(false);

    setCanRequestAds(true);
    setPrivacyOptionsRequired(false);
    expect(getCanRequestAds()).toBe(true);
  });

  it('wakes one subscription for either value', () => {
    const listener = jest.fn();
    subscribeToAdsConsent(listener);

    setCanRequestAds(true);
    setPrivacyOptionsRequired(true);

    expect(listener).toHaveBeenCalledTimes(2);
  });
});

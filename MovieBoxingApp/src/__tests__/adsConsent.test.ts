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
  resetAdsConsentForTests,
  setCanRequestAds,
  subscribeToCanRequestAds,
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
    subscribeToCanRequestAds(listener);

    setCanRequestAds(true);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the value is unchanged', () => {
    const listener = jest.fn();
    subscribeToCanRequestAds(listener);

    setCanRequestAds(false);

    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying once unsubscribed', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeToCanRequestAds(listener);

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
    const unsubscribeFirst = subscribeToCanRequestAds(first);
    subscribeToCanRequestAds(second);

    expect(() => setCanRequestAds(true)).not.toThrow();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('reports the latest value to a listener reading it back', () => {
    // The point of the subscription: whoever is woken up reads the new answer,
    // not the one from before the form was shown.
    let seen: boolean | null = null;
    subscribeToCanRequestAds(() => {
      seen = getCanRequestAds();
    });

    setCanRequestAds(true);

    expect(seen).toBe(true);
  });
});

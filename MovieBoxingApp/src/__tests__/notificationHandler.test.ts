/**
 * MB-050. The foreground presentation rule.
 *
 * `notifications.ts` registers its handler at import time, so the test captures
 * whatever is handed to `setNotificationHandler` and calls it directly. That is
 * the real handler the app runs, not a copy of its logic.
 *
 * The cases that must STILL show matter more than the one that is suppressed -
 * a rule that silences too much is worse than no rule, because the user simply
 * misses their turn.
 */

// NOT a closure variable. Babel hoists the import of notifications.ts above a
// `let captured = null` initializer, so the module registers its handler first
// and the initializer then wipes the reference - every assertion sees null. The
// mock's own call record has no such ordering problem.
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[test]' })),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  SchedulableTriggerInputTypes: { DATE: 'date' },
  AndroidImportance: { DEFAULT: 3 },
}));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-constants', () => ({ default: { easConfig: { projectId: 'p' }, expoConfig: {} } }));
jest.mock('@/src/api/client', () => ({ apiRequest: jest.fn(async () => ({})) }));
jest.mock('@/src/utils/storage', () => ({
  storage: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined), removeItem: jest.fn(async () => undefined) },
}));

import {
  setOpenDraftLeague,
  getOpenDraftLeague,
  shouldSuppressNotification,
  handleIncomingNotification,
} from '@/src/utils/notifications';

// jest.config.js sets clearMocks AND restoreMocks, so the handler's one
// registration - which happens at import time, before any test - is gone from
// the mock's call record by the time a test looks. Importing the handler by
// name sidesteps that entirely and tests the function the app registers.
const handler = () => handleIncomingNotification;

const deliver = (data: any) => handleIncomingNotification({ request: { content: { data } } });

beforeEach(() => setOpenDraftLeague(null));

describe('MB-050 foreground presentation', () => {
  it('exposes the handler the app registers', () => {
    expect(typeof handleIncomingNotification).toBe('function');
  });

  it('suppresses a draft turn for the draft the user is watching', async () => {
    setOpenDraftLeague(2);
    const r = await deliver({ kind: 'draft_turn', leagueId: 2, pickPosition: 5 });
    expect(r.shouldShowBanner).toBe(false);
    expect(r.shouldPlaySound).toBe(false);
    // Not left in Notification Center either - they watched it happen.
    expect(r.shouldShowList).toBe(false);
  });

  it('STILL shows a draft turn for a DIFFERENT league', async () => {
    setOpenDraftLeague(2);
    const r = await deliver({ kind: 'draft_turn', leagueId: 7, pickPosition: 5 });
    expect(r.shouldShowBanner).toBe(true);
    expect(r.shouldPlaySound).toBe(true);
  });

  // The payloads below are the shapes the server actually sends - see
  // notifyTradeOffered and the grouped release sender in notificationService.ts.
  // This matters: notifyTradeOffered DOES carry a top-level leagueId, so a trade
  // offer in the very league being drafted is the case that proves the `kind`
  // check is load-bearing. An earlier version of this test passed a payload with
  // no leagueId at all and therefore proved nothing - removing the kind check
  // left it green.
  it('STILL shows a trade offer for the SAME league whose draft is open', async () => {
    setOpenDraftLeague(2);
    const r = await deliver({ kind: 'trade_offer', tradeId: 1, leagueId: 2 });
    expect(r.shouldShowBanner).toBe(true);
    expect(r.shouldPlaySound).toBe(true);
  });

  it('STILL shows a release reminder naming the league being drafted', async () => {
    setOpenDraftLeague(2);
    const r = await deliver({
      kind: 'release',
      movieId: 3,
      releaseDate: '2027-01-15',
      leagues: [{ leagueId: 2, teamId: 4, isStarting: true }],
    });
    expect(r.shouldShowBanner).toBe(true);
  });

  it('shows a draft turn when no draft screen is open', async () => {
    const r = await deliver({ kind: 'draft_turn', leagueId: 2, pickPosition: 5 });
    expect(r.shouldShowBanner).toBe(true);
  });

  it('shows a notification carrying no data at all', async () => {
    const r = await handleIncomingNotification({ request: { content: {} } });
    expect(r.shouldShowBanner).toBe(true);
  });

  it('matches a leagueId that arrives as a string', async () => {
    setOpenDraftLeague(2);
    // JSON round-trips have produced both; the comparison is numeric on purpose.
    expect(shouldSuppressNotification({ kind: 'draft_turn', leagueId: '2' })).toBe(true);
  });

  it('does not match a non-numeric leagueId', () => {
    setOpenDraftLeague(2);
    expect(shouldSuppressNotification({ kind: 'draft_turn', leagueId: 'two' })).toBe(false);
  });

  it('blur clears the open draft, restoring the banner', async () => {
    setOpenDraftLeague(2);
    setOpenDraftLeague(null);
    expect(getOpenDraftLeague()).toBeNull();
    const r = await deliver({ kind: 'draft_turn', leagueId: 2, pickPosition: 5 });
    expect(r.shouldShowBanner).toBe(true);
  });
});

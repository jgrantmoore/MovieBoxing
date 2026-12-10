import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { apiRequest } from '@/src/api/client';
import { storage } from '@/src/utils/storage';

// Configure how the app behaves when a notification is received while the app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/**
 * Ask for notification permission and set up the Android channel.
 *
 * Every notification this app sends is LOCAL — scheduled on the device by
 * `teamNotificationScheduler.ts` for the day before a movie releases. That
 * scheduling still needs permission, and this is the only place that asks
 * for it, so the release reminders depend on this function being called.
 *
 * MB-015 removed a token fetch from here that POSTed to a nonexistent
 * endpoint. MB-050 has since built the server, and token registration now
 * lives in `registerPushTokenAsync` below - separate from this function on
 * purpose, and honouring both of the constraints MB-015 wrote down:
 *   - the token is registered AFTER login, never at launch before a user
 *     exists;
 *   - the physical-device guard is around the TOKEN only, not around
 *     permission, because wrapping the whole function is what used to stop
 *     local reminders ever getting permission on a simulator.
 *
 * @returns true if notifications may now be scheduled.
 */
export async function ensureNotificationPermissionAsync(): Promise<boolean> {
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    console.log('Notification permission not granted; release reminders are off.');
    return false;
  }

  // Android needs an explicit channel or notifications arrive silently.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#dc2626',
    });
  }

  return true;
}

// ---------------------------------------------------------------------------
// MB-050: server push registration
// ---------------------------------------------------------------------------

/**
 * Set once a push token has been accepted by the server, and cleared on logout
 * or when registration fails.
 *
 * This is the handoff flag. Release reminders are scheduled in two places that
 * must never both fire: on the device by `teamNotificationScheduler.ts`, and on
 * the server by `notificationService.ts`. The server version is the one that
 * can react to a release date MOVING, so it wins whenever it is available - but
 * push is best-effort, and a user who denied permission, is on a simulator, or
 * whose registration failed would otherwise get nothing at all. So: this flag
 * set means the server has it; unset means fall back to local scheduling.
 */
const PUSH_REGISTERED_KEY = 'pushTokenRegistered';

export async function serverRemindersActive(): Promise<boolean> {
  try {
    return (await storage.getItemAsync(PUSH_REGISTERED_KEY)) === 'true';
  } catch {
    // If we cannot read the flag, assume the server does NOT have it. Getting
    // a duplicate reminder is a nuisance; getting none is a missed release.
    return false;
  }
}

/**
 * Fetches this device's Expo push token and registers it against the logged-in
 * user. Call AFTER login, and again if the token changes.
 *
 * Returns true if the server accepted a token. Never throws: a failure here
 * must leave the app working, just on local reminders.
 */
export async function registerPushTokenAsync(): Promise<boolean> {
  try {
    const granted = await ensureNotificationPermissionAsync();
    if (!granted) {
      await storage.deleteItemAsync(PUSH_REGISTERED_KEY);
      return false;
    }

    // THE GUARD BELONGS HERE, around the token only. `getExpoPushTokenAsync`
    // throws on a simulator; permission and local scheduling work fine there.
    if (!Device.isDevice) {
      console.log('Push tokens need a physical device; using local reminders here.');
      await storage.deleteItemAsync(PUSH_REGISTERED_KEY);
      return false;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as any).easConfig?.projectId;
    if (!projectId) {
      console.warn('No EAS projectId; cannot fetch a push token.');
      await storage.deleteItemAsync(PUSH_REGISTERED_KEY);
      return false;
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!token) {
      await storage.deleteItemAsync(PUSH_REGISTERED_KEY);
      return false;
    }

    // The timezone is why the server can send at 9 AM in the user's OWN
    // morning rather than 9 AM in one fixed place. Without it the server falls
    // back to Eastern, which is wrong for most of the world.
    let timeZone: string | undefined;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      timeZone = undefined;
    }

    await apiRequest('/user/push-token', {
      method: 'POST',
      body: JSON.stringify({
        token,
        platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : undefined,
        timeZone,
      }),
    });

    await storage.setItemAsync(PUSH_REGISTERED_KEY, 'true');
    await storage.setItemAsync('pushToken', token);
    return true;
  } catch (err) {
    console.warn('Push token registration failed; falling back to local reminders.', err);
    try {
      await storage.deleteItemAsync(PUSH_REGISTERED_KEY);
    } catch {
      /* nothing useful to do */
    }
    return false;
  }
}

/**
 * Unregisters this device on logout, so the next person to log in on this
 * handset does not receive pushes about the previous user's leagues.
 *
 * The server also re-points a token on registration, which covers the case
 * where this call never happens (a crash, no network). Both exist because
 * either one alone leaves a window.
 */
export async function unregisterPushTokenAsync(): Promise<void> {
  try {
    const token = await storage.getItemAsync('pushToken');
    if (token) {
      await apiRequest('/user/push-token', {
        method: 'DELETE',
        body: JSON.stringify({ token }),
      }).catch((err) => {
        // Logout must not fail because of this.
        console.warn('Could not unregister the push token:', err?.message ?? err);
      });
    }
  } catch (err) {
    console.warn('Push token unregistration failed:', err);
  } finally {
    try {
      await storage.deleteItemAsync(PUSH_REGISTERED_KEY);
      await storage.deleteItemAsync('pushToken');
    } catch {
      /* nothing useful to do */
    }
  }
}

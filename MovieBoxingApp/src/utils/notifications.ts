import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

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
 * MB-015. This used to also fetch an Expo push token and POST it to
 * `/user/save-push-token`, which does not exist: no endpoint, no table, and
 * nothing anywhere on the server that sends a push. The token was dropped on
 * the floor, so fetching it has been removed until there is a server to
 * receive it (tracked as MB-050).
 *
 * Two things to restore along with that server, both deliberate omissions
 * rather than oversights:
 *   - the token must be registered AFTER login, and again when it changes.
 *     The old call ran once at launch, before login, so the token was never
 *     tied to a user even if the endpoint had existed.
 *   - `getExpoPushTokenAsync` needs a physical device. That is why this
 *     function used to bail out on simulators with an `alert()` — which also
 *     meant local reminders never got permission there. The guard went with
 *     the token fetch; it belongs around the token, not around permission.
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

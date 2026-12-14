import * as Notifications from 'expo-notifications';
import { serverRemindersActive } from '@/src/utils/notifications';
import { LeagueTeam } from '@/src/types/league';

// Identifier prefix so we only cancel movie notifications, leaving other app reminders untouched
const NOTIFICATION_TAG_PREFIX = 'movie_pick_reminder_';

/**
 * Turn a release date into the local calendar day it falls on.
 *
 * MB-020. The API sends dates from a Postgres `date` column, which arrive as
 * UTC midnight ("2026-05-01T00:00:00.000Z"). `new Date(...)` on that gives
 * UTC midnight, which in every US timezone is the EVENING BEFORE — so the
 * "day before at 9am" worked out two days before the film actually opened.
 * Read the calendar parts off the string and build a local date from them,
 * which lands on the right day whatever the device's timezone.
 */
export function parseReleaseDateLocal(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;

  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (parts) {
    return new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  }

  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Reschedules the reminders for ONE team's movie picks.
 * Re-run this whenever the user opens the League page or modifies their team.
 */
export async function updateTeamPickNotifications(team: LeagueTeam): Promise<void> {
  try {
    const teamId = team?.TeamId;

    // MB-020. The league screen calls this with `{}` when the user has no team
    // in the league being viewed. That used to reach a blanket cancel and wipe
    // the reminders for every other team the user has. With no team there is
    // nothing to reschedule, so do nothing.
    if (teamId === undefined || teamId === null) return;

    // Cancel only THIS team's reminders. It used to cancel every movie
    // reminder the app had scheduled and then re-add one team's, so a user in
    // three leagues only ever had reminders for the last league they opened.
    await cancelTeamPickNotifications(teamId);

    // MB-050. The server now sends release reminders, and it is strictly better
    // at it: it recomputes from current data every hour, so a film that moves
    // from the 14th to the 21st gets a corrected reminder, while anything
    // scheduled here is frozen at whatever the date was when the app was last
    // opened. When the server has a token for this device, stand down - leaving
    // both on would notify twice for every release.
    //
    // The cancel above still runs first, on purpose: a user who had local
    // reminders scheduled BEFORE this version, or before they registered,
    // would otherwise keep firing them alongside the server's.
    if (await serverRemindersActive()) return;

    if (!team.Picks || team.Picks.length === 0) return;

    const now = new Date().getTime();

    for (const movie of team.Picks) {
      const releaseDate = parseReleaseDateLocal(movie.ReleaseDate);
      if (!releaseDate) continue;

      // Calculate "Day Before" at 9:00 AM local time
      const reminderDate = new Date(releaseDate);
      reminderDate.setDate(reminderDate.getDate() - 1);
      reminderDate.setHours(9, 0, 0, 0);

      // Only schedule if the reminder date/time is in the future
      if (reminderDate.getTime() > now) {
        const isStarter = movie.IsStarting ?? false;

        const title = isStarter
          ? `🎬 Starter Releasing Tomorrow: ${movie.Title}`
          : `🎬 Bench Pick Releasing Tomorrow: ${movie.Title}`;

        const body = isStarter
          ? `"${movie.Title}" hits theaters tomorrow! It's in your starting lineup and will count toward your box office gross.`
          : `"${movie.Title}" releases tomorrow. It's currently on your bench—swap it into your starting lineup if you want its gross!`;

        await Notifications.scheduleNotificationAsync({
          content: {
            title,
            body,
            sound: true,
            data: {
              type: NOTIFICATION_TAG_PREFIX,
              movieId: movie.MovieId,
              teamId,
              isStarting: isStarter,
            },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: reminderDate,
          },
        });
      }
    }
  } catch (error) {
    console.error('Failed to update team pick notifications:', error);
  }
}

/**
 * Cancels scheduled movie pick reminders.
 *
 * @param teamId cancel only this team's reminders. Omit to cancel every team's
 *   — correct on logout, wrong when rescheduling one team (MB-020).
 */
export async function cancelTeamPickNotifications(teamId?: number): Promise<void> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();

    for (const notification of scheduled) {
      const data = notification.content.data as { type?: string; teamId?: number } | undefined;
      if (data?.type !== NOTIFICATION_TAG_PREFIX) continue;

      // A reminder scheduled before teamId was recorded has none; treat those
      // as belonging to nobody in particular and clear them on any pass, or
      // they would linger forever.
      if (teamId !== undefined && data.teamId !== undefined && data.teamId !== teamId) continue;

      await Notifications.cancelScheduledNotificationAsync(notification.identifier);
    }
  } catch (error) {
    console.error('Failed to cancel existing pick notifications:', error);
  }
}

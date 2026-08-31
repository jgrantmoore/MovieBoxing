import * as Notifications from 'expo-notifications';
import { LeagueTeam, MoviePick } from '@/src/types/league'; // Adjust import path

// Identifier prefix so we only cancel movie notifications, leaving other app reminders untouched
const NOTIFICATION_TAG_PREFIX = 'movie_pick_reminder_';

/**
 * Reschedules all reminders for a team's movie picks.
 * Re-run this whenever the user opens the League page or modifies their team.
 */
export async function updateTeamPickNotifications(team: LeagueTeam): Promise<void> {
  try {
    // 1. Cancel previous movie-related notifications to avoid duplicates or outdated times
    await cancelTeamPickNotifications();

    if (!team.Picks || team.Picks.length === 0) return;

    const now = new Date().getTime();

    for (const movie of team.Picks) {
      if (!movie.ReleaseDate) continue;

      const releaseDate = new Date(movie.ReleaseDate);

      // 2. Calculate "Day Before" at 9:00 AM local time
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
              teamId: team.TeamId,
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
 * Cancels all previously scheduled movie pick notifications.
 */
export async function cancelTeamPickNotifications(): Promise<void> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    
    for (const notification of scheduled) {
      if (notification.content.data?.type === NOTIFICATION_TAG_PREFIX) {
        await Notifications.cancelScheduledNotificationAsync(notification.identifier);
      }
    }
  } catch (error) {
    console.error('Failed to cancel existing pick notifications:', error);
  }
}
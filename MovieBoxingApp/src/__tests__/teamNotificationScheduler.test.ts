/**
 * MB-020. Reminders used to be wiped across teams: opening one league
 * cancelled every reminder the app had and rescheduled only that league's,
 * so a user in three leagues kept reminders for whichever they opened last.
 */
import {
  updateTeamPickNotifications,
  cancelTeamPickNotifications,
  parseReleaseDateLocal,
} from '../utils/teamNotificationScheduler';
import { LeagueTeam } from '../types/league';

const TAG = 'movie_pick_reminder_';

// A stand-in for the OS notification store.
let mockScheduled: any[] = [];
let mockNextId = 1;

// MB-050. The scheduler now asks whether the SERVER is handling release
// reminders for this device, and stands down if it is. Mocked here rather than
// adding setNotificationHandler to the expo mock below: the real module calls
// that at import time, and this test has no business caring about it.
let mockServerActive = false;
jest.mock('@/src/utils/notifications', () => ({
  serverRemindersActive: jest.fn(async () => mockServerActive),
}));

jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getAllScheduledNotificationsAsync: jest.fn(async () => mockScheduled),
  cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
    mockScheduled = mockScheduled.filter(n => n.identifier !== id);
  }),
  scheduleNotificationAsync: jest.fn(async (req: any) => {
    const identifier = `n${mockNextId++}`;
    mockScheduled.push({ identifier, content: req.content, trigger: req.trigger });
    return identifier;
  }),
}));

const existing = (teamId: number | undefined, movieId: number, type = TAG) => ({
  identifier: `pre-${movieId}`,
  content: { data: teamId === undefined ? { type } : { type, teamId, movieId } },
});

// Far enough out that the reminder is always in the future.
const future = (daysAhead: number) => {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const team = (TeamId: number, picks: any[]): LeagueTeam =>
  ({ TeamId, Picks: picks } as LeagueTeam);

beforeEach(() => {
  // Default to "no push token", i.e. the local scheduler is in charge, which
  // is what every MB-020 test below assumes.
  mockServerActive = false;
});

const teamIdsIn = () => mockScheduled.map(n => n.content.data?.teamId);

beforeEach(() => {
  mockScheduled = [];
  mockNextId = 1;
});

describe('parseReleaseDateLocal (MB-020 day-early bug)', () => {
  // A Postgres `date` arrives as UTC midnight. new Date() on that is the
  // evening BEFORE in any US timezone, so "the day before at 9am" landed two
  // days before the film opened.
  it('reads a UTC-midnight timestamp as its own calendar day, locally', () => {
    const d = parseReleaseDateLocal('2026-05-01T00:00:00.000Z')!;
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(4); // May
    expect(d.getDate()).toBe(1);
    expect(d.getHours()).toBe(0);
  });

  it('reads a date-only string as that local day', () => {
    const d = parseReleaseDateLocal('2026-12-25')!;
    expect(d.getMonth()).toBe(11);
    expect(d.getDate()).toBe(25);
  });

  it('returns null for nothing and for nonsense', () => {
    expect(parseReleaseDateLocal(null)).toBeNull();
    expect(parseReleaseDateLocal(undefined)).toBeNull();
    expect(parseReleaseDateLocal('')).toBeNull();
    expect(parseReleaseDateLocal('not a date')).toBeNull();
  });

  it('passes a Date through', () => {
    const src = new Date(2026, 4, 1);
    expect(parseReleaseDateLocal(src)!.getTime()).toBe(src.getTime());
  });
});

describe('updateTeamPickNotifications (MB-020)', () => {
  // The headline bug.
  it('leaves OTHER teams reminders alone', async () => {
    mockScheduled = [existing(101, 1), existing(101, 2), existing(202, 3)];

    await updateTeamPickNotifications(team(202, [{ MovieId: 9, Title: 'Dune 3', ReleaseDate: future(30), IsStarting: true }]));

    // Team 101 kept both; team 202's old one was replaced by the new one.
    expect(mockScheduled.filter(n => n.content.data.teamId === 101)).toHaveLength(2);
    expect(mockScheduled.filter(n => n.content.data.teamId === 202)).toHaveLength(1);
    expect(mockScheduled.find(n => n.content.data.teamId === 202).content.data.movieId).toBe(9);
  });

  it('survives three leagues in a row, which is the case that was broken', async () => {
    const leagues = [
      team(1, [{ MovieId: 11, Title: 'A', ReleaseDate: future(20), IsStarting: true }]),
      team(2, [{ MovieId: 22, Title: 'B', ReleaseDate: future(25), IsStarting: true }]),
      team(3, [{ MovieId: 33, Title: 'C', ReleaseDate: future(30), IsStarting: false }]),
    ];
    for (const t of leagues) await updateTeamPickNotifications(t);

    expect(teamIdsIn().sort()).toEqual([1, 2, 3]);
  });

  // The pull-to-refresh path passes `{}` when the user has no team here.
  it('cancels nothing when handed a team with no id', async () => {
    mockScheduled = [existing(101, 1), existing(202, 2)];

    await updateTeamPickNotifications({} as LeagueTeam);

    expect(mockScheduled).toHaveLength(2);
  });

  it('schedules the reminder for 9am the day before, local time', async () => {
    await updateTeamPickNotifications(team(1, [{ MovieId: 5, Title: 'X', ReleaseDate: '2099-07-04', IsStarting: true }]));

    const when: Date = mockScheduled[0].trigger.date;
    expect(when.getMonth()).toBe(6);
    expect(when.getDate()).toBe(3); // the day before the 4th
    expect(when.getHours()).toBe(9);
    expect(when.getMinutes()).toBe(0);
  });

  it('does not schedule a reminder whose date has passed', async () => {
    await updateTeamPickNotifications(team(1, [{ MovieId: 5, Title: 'Old', ReleaseDate: '2020-01-01', IsStarting: true }]));
    expect(mockScheduled).toHaveLength(0);
  });

  it('skips picks with no release date', async () => {
    await updateTeamPickNotifications(team(1, [
      { MovieId: 1, Title: 'Unknown', ReleaseDate: null, IsStarting: true },
      { MovieId: 2, Title: 'Known', ReleaseDate: future(10), IsStarting: true },
    ]));
    expect(mockScheduled).toHaveLength(1);
    expect(mockScheduled[0].content.data.movieId).toBe(2);
  });

  it('says starter or bench in the title', async () => {
    await updateTeamPickNotifications(team(1, [
      { MovieId: 1, Title: 'Starter Film', ReleaseDate: future(10), IsStarting: true },
      { MovieId: 2, Title: 'Bench Film', ReleaseDate: future(11), IsStarting: false },
    ]));
    expect(mockScheduled.find(n => n.content.data.movieId === 1).content.title).toContain('Starter');
    expect(mockScheduled.find(n => n.content.data.movieId === 2).content.title).toContain('Bench');
  });

  it('clears a team whose roster is now empty', async () => {
    mockScheduled = [existing(101, 1), existing(202, 2)];
    await updateTeamPickNotifications(team(101, []));
    expect(teamIdsIn()).toEqual([202]);
  });
});

describe('cancelTeamPickNotifications (MB-020)', () => {
  it('with no team id, clears every movie reminder - the logout case', async () => {
    mockScheduled = [existing(101, 1), existing(202, 2), existing(303, 3)];
    await cancelTeamPickNotifications();
    expect(mockScheduled).toHaveLength(0);
  });

  it('never touches notifications this app did not tag', async () => {
    mockScheduled = [
      existing(101, 1),
      { identifier: 'other', content: { data: { type: 'draft_turn_reminder' } } },
      { identifier: 'untagged', content: {} },
    ];
    await cancelTeamPickNotifications();
    expect(mockScheduled.map(n => n.identifier)).toEqual(['other', 'untagged']);
  });

  // Reminders mockScheduled before teamId was recorded would otherwise never go.
  it('clears a legacy reminder that carries no team id', async () => {
    mockScheduled = [existing(undefined, 1), existing(202, 2)];
    await cancelTeamPickNotifications(101);
    expect(mockScheduled.map(n => n.content.data.teamId)).toEqual([202]);
  });
});

/**
 * MB-050: the handoff between local and server reminders.
 *
 * Both can schedule a "releases tomorrow" reminder, and both firing means the
 * user is told twice for every release. The server wins when it has a token,
 * because only it can react to a release date MOVING.
 */
describe('MB-050 local/server handoff', () => {
  it('schedules nothing when the server is handling reminders', async () => {
    mockServerActive = true;
    mockScheduled = [];
    await updateTeamPickNotifications(team(1, [
      { MovieId: 10, Title: 'Dune', ReleaseDate: future(10), IsStarting: true },
    ]));
    expect(mockScheduled).toHaveLength(0);
  });

  it('still clears reminders left over from before registration', async () => {
    // Someone who used an older build, or who registered a token after local
    // reminders were already scheduled, would otherwise keep firing them
    // alongside the server's. The cancel must happen BEFORE standing down.
    mockServerActive = true;
    mockScheduled = [existing(1, 10), existing(1, 11)];
    await updateTeamPickNotifications(team(1, [
      { MovieId: 10, Title: 'Dune', ReleaseDate: future(10), IsStarting: true },
    ]));
    expect(mockScheduled).toHaveLength(0);
  });

  it('leaves OTHER teams alone when standing down', async () => {
    // The MB-020 bug, in the new code path: standing down must not become a
    // blanket cancel.
    mockServerActive = true;
    mockScheduled = [existing(1, 10), existing(2, 20)];
    await updateTeamPickNotifications(team(1, [
      { MovieId: 10, Title: 'Dune', ReleaseDate: future(10), IsStarting: true },
    ]));
    expect(mockScheduled.map(n => n.content.data.teamId)).toEqual([2]);
  });

  it('schedules locally when the server has no token for this device', async () => {
    mockServerActive = false;
    mockScheduled = [];
    await updateTeamPickNotifications(team(1, [
      { MovieId: 10, Title: 'Dune', ReleaseDate: future(10), IsStarting: true },
    ]));
    expect(mockScheduled).toHaveLength(1);
  });
});

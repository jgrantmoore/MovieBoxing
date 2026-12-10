import jwt from 'jsonwebtoken';
import { type Socket } from 'socket.io';
import { pool } from '../config/db.js';

/**
 * MB-026. Socket handshake identity and join rules.
 *
 * `joinDraft` used to take any value and join `league_<that>` with no checks.
 * Three things were wrong with it, and one thing the item claims was not.
 *
 * WHAT WAS ACTUALLY WRONG
 *   1. No validation. `joinDraft({})` joined "league_[object Object]", and a
 *      loop could mint unbounded distinct rooms on one connection.
 *   2. No bound. One socket could join every room in the system.
 *   3. Nobody knew who was connected, so there was no way to gate anything
 *      later without a protocol change.
 *
 * WHAT THE ITEM CALLS A LEAK, AND WHY GATING IT ALONE WOULD BE THEATRE
 *   The rooms carry `draftUpdate` ({ lastPick, nextPick, isFinished }) and
 *   `draftStarted` ({ leagueId }). Meanwhile GET /api/leagues?id=N is a mixed
 *   route that hands a guest the whole league including every team's picks,
 *   and /leaderboard and /release-order have no auth at all. So the socket
 *   reveals strictly LESS than plain HTTP already does to anyone who asks.
 *
 *   Requiring membership to join a room would therefore buy no privacy while
 *   costing real behaviour: guests watching a public league's draft would stop
 *   getting live updates, and every already-shipped client - none of which
 *   sends a token - would lose them too.
 *
 *   The genuine question is whether a non-member should be able to read a
 *   private league at all. That is MB-052, and it has to be answered on the
 *   HTTP side first. The mechanism for gating sockets is built here and
 *   switches on with SOCKET_REQUIRE_AUTH=true once that is settled and clients
 *   have shipped a token.
 */

/** Env-overridable so the bound can be exercised in a test. */
const MAX_ROOMS_PER_SOCKET = (() => {
  const raw = Number(process.env.SOCKET_MAX_ROOMS);
  return Number.isInteger(raw) && raw > 0 ? raw : 20;
})();

export type SocketUser = { userId: number } | null;

/** Verify the handshake token if one was sent. Never throws. */
export const identifySocket = (socket: Socket): SocketUser => {
  const raw =
    (socket.handshake.auth && (socket.handshake.auth as any).token) ||
    socket.handshake.headers['authorization'];

  if (!raw || typeof raw !== 'string') return null;

  const token = raw.startsWith('Bearer ') ? raw.slice(7) : raw;
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('CRITICAL: JWT_SECRET missing; socket connections stay anonymous.');
    return null;
  }

  try {
    const decoded = jwt.verify(token, secret) as { userId: number };
    const userId = Number(decoded.userId);
    return Number.isInteger(userId) && userId > 0 ? { userId } : null;
  } catch {
    // An expired token on a long-lived socket is ordinary, not an attack.
    return null;
  }
};

/**
 * Handshake gate. Anonymous sockets are allowed unless SOCKET_REQUIRE_AUTH is
 * on; see the note above for why that is the default.
 */
export const socketAuthMiddleware = (socket: Socket, next: (err?: Error) => void) => {
  const user = identifySocket(socket);
  (socket.data as { user: SocketUser }).user = user;

  if (!user && process.env.SOCKET_REQUIRE_AUTH === 'true') {
    return next(new Error('Authentication required.'));
  }
  return next();
};

export type JoinRefusal = { ok: false; reason: string };
export type JoinApproval = { ok: true; room: string };

/**
 * Decide whether this socket may join a league's room.
 * Pure except for the league-existence lookup, so it can be tested directly.
 */
export const authorizeJoin = async (
  socket: Socket,
  rawLeagueId: unknown
): Promise<JoinApproval | JoinRefusal> => {
  const leagueId = Number(rawLeagueId);
  if (!Number.isInteger(leagueId) || leagueId <= 0) {
    return { ok: false, reason: `invalid league id: ${JSON.stringify(rawLeagueId)}` };
  }

  const room = `league_${leagueId}`;
  if (socket.rooms.has(room)) return { ok: true, room };

  // socket.rooms always contains the socket's own id, hence the -1.
  if (socket.rooms.size - 1 >= MAX_ROOMS_PER_SOCKET) {
    return { ok: false, reason: `room limit reached (${MAX_ROOMS_PER_SOCKET})` };
  }

  // Don't mint rooms for leagues that do not exist.
  const { rows } = await pool.query('SELECT 1 FROM "Leagues" WHERE "LeagueId" = $1', [leagueId]);
  if (rows.length === 0) return { ok: false, reason: `no such league: ${leagueId}` };

  if (process.env.SOCKET_REQUIRE_AUTH === 'true') {
    const user = (socket.data as { user: SocketUser }).user;
    if (!user) return { ok: false, reason: 'not authenticated' };

    // One round trip: either the league's admin, or someone with a team in it.
    const allowed = await pool.query(
      `SELECT 1
         FROM "Leagues" l
        WHERE l."LeagueId" = $1
          AND (l."AdminUserId" = $2
               OR EXISTS (SELECT 1 FROM "Teams" t
                           WHERE t."LeagueId" = l."LeagueId"
                             AND t."OwnerUserId" = $2))`,
      [leagueId, user.userId]
    );
    if (allowed.rows.length === 0) {
      return { ok: false, reason: `user ${user.userId} is not in league ${leagueId}` };
    }
  }

  return { ok: true, room };
};

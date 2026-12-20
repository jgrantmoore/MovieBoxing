import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import leagueRoutes from './routes/leagueRoutes.js';
import movieRoutes from './routes/movieRoutes.js';
import userRoutes from './routes/userRoutes.js';
import authRoutes from './routes/authRoutes.js';
import teamRoutes from './routes/teamRoutes.js';
import draftRoutes from './routes/draftRoutes.js';
import tradeRoutes from './routes/tradeRoutes.js';
import contactRoutes from './routes/contactRoutes.js';
import cron from 'node-cron';
import { syncMovieData } from './services/movieService.js';
import { snapshotEndingLeagues } from './services/leagueService.js';
import { sendReleaseReminders } from './services/notificationService.js';
import { corsOptions, isOriginAllowed, allowedOrigins } from './middleware/corsOptions.js';
import { socketAuthMiddleware, authorizeJoin, type SocketUser } from './middleware/socketAuth.js';
import {
    authLimiter,
    emailLimiter,
    usernameCheckLimiter,
    searchLimiter,
    generalLimiter,
} from './middleware/rateLimit.js';
import { readAppConfig, describeAppConfig } from './utils/appConfig.js';

const app = express();
const port = process.env.PORT || 3000;

// MB-026. The rate limiter keys on req.ip, which is only the real client when
// `trust proxy` matches the number of proxies in front of us. Railway puts
// exactly one there. Getting this wrong is quietly awful in both directions:
// too low and every user shares one bucket (one noisy client limits everybody),
// too high and a client can spoof X-Forwarded-For to dodge the limit entirely.
// So: trust one hop when a platform is detected, none when running directly.
const trustProxyHops = process.env.TRUST_PROXY_HOPS
    ? Number(process.env.TRUST_PROXY_HOPS)
    : (process.env.RAILWAY_ENVIRONMENT_NAME ? 1 : 0);
app.set('trust proxy', Number.isInteger(trustProxyHops) ? trustProxyHops : 0);

// Create the HTTP Server
const httpServer = createServer(app);

// Initialize Socket.io
export const io = new Server(httpServer, {
    cors: {
        // MB-026: was "*". Shares the HTTP allowlist so there is one answer to
        // "which origins may talk to this API".
        origin: (origin, callback) => callback(null, isOriginAllowed(origin ?? undefined)),
        methods: ["GET", "POST"],
        credentials: true,
    }
});

// MB-026: was cors() with no options, i.e. Access-Control-Allow-Origin: *.
app.use(cors(corsOptions));
app.use(express.json());

// MB-026. Abuse controls, mounted before the routers so they apply whatever
// the routers do. Order matters: the specific limiters must come first, since
// the general one would otherwise be the only thing an auth request meets.
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/verify-email', authLimiter);
app.use('/api/auth/sync-google', authLimiter);
app.use('/api/auth/apple', authLimiter);
app.use('/api/auth/resend-code', emailLimiter);
// MB-059. forgot-password sends mail, so it takes the email budget - and it is
// the one unauthenticated endpoint that will send to an address the caller
// merely typed, which is the definition of what emailLimiter is for.
// reset-password sends nothing but accepts a guessable code, so it takes the
// auth budget, which counts failures only: a user getting their own code right
// spends nothing, while someone working through the code space pays per miss.
app.use('/api/auth/forgot-password', emailLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/check-username', usernameCheckLimiter);
app.use('/api/contact/create', emailLimiter);
app.use('/api/movies/search', searchLimiter);
app.use('/api/movies/info', searchLimiter);
app.use('/api', generalLimiter);

// MB-026: verify the handshake token when one is sent, so we know who is on
// the other end. Anonymous sockets are still allowed unless
// SOCKET_REQUIRE_AUTH=true - see middleware/socketAuth.ts for why.
io.use(socketAuthMiddleware);

// Socket.io Connection Logic
io.on("connection", (socket) => {
    const user = (socket.data as { user: SocketUser }).user;
    console.log(`Socket connected: ${socket.id} (${user ? `user ${user.userId}` : 'anonymous'})`);

    // MB-026: the leftover `socket.emit("test_event", ...)` is gone.

    socket.on("joinDraft", async (leagueId) => {
        try {
            // MB-026: this used to join `league_${anything}` unchecked, so a
            // malformed id made junk rooms and one socket could join the lot.
            const decision = await authorizeJoin(socket, leagueId);
            if (!decision.ok) {
                console.warn(`Socket ${socket.id} refused joinDraft: ${decision.reason}`);
                socket.emit("joinDraftRefused", { leagueId, reason: decision.reason });
                return;
            }
            socket.join(decision.room);
            console.log(`Socket ${socket.id} joined ${decision.room}`);
        } catch (error: any) {
            console.error(`joinDraft failed for socket ${socket.id}: ${error.message}`);
            socket.emit("joinDraftRefused", { leagueId, reason: 'server error' });
        }
    });

    socket.on("disconnect", () => {
        console.log(`Socket disconnected: ${socket.id}`);
    });
});

// Routes
app.use('/api/leagues', leagueRoutes);
app.use('/api/movies', movieRoutes);
app.use('/api/user', userRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/drafts', draftRoutes);
app.use('/api/trades', tradeRoutes);
app.use('/api/contact', contactRoutes);

// Cron and Health Check

const cronOptions = {
  scheduled: true,
  timezone: "America/New_York"
};

// Set ENABLE_CRON=false in non-production environments so they don't duplicate
// the nightly TMDB sync or race production on the end-of-league snapshot.
if (process.env.ENABLE_CRON === 'false') {
    console.log('Cron: disabled (ENABLE_CRON=false)');
} else {
    //Runs at 11:00 PM EST every day to update movie data including box office
    cron.schedule('0 23 * * *', () => syncMovieData(), cronOptions);
    //Runs at 12:05 AM EST every day to snapshot box office for leagues that ended the previous day
    cron.schedule('5 0 * * *', () => snapshotEndingLeagues(), cronOptions);
    // MB-050: release reminders, HOURLY rather than once a day.
    //
    // Hourly is not belt-and-braces, it is the design. The job sends to users
    // whose own local time has just reached the reminder hour, which it reads
    // from the timezone stored with each push token - so a daily tick in one
    // timezone could only ever be correct for the users who happen to live in
    // it. It runs at :10 to stay clear of the 23:00 TMDB sync and the 00:05
    // snapshot, so a reminder is computed from a database that has already
    // taken that night's release-date changes.
    cron.schedule('10 * * * *', () => sendReleaseReminders(), cronOptions);
    console.log(`Cron: scheduled (timezone ${cronOptions.timezone})`);
}

app.get('/health', (req, res) => res.send('Movie Boxing API is Live!'));

/**
 * MB-056. What the app asks at launch to find out whether it is still
 * supported. Unauthenticated on purpose - a build old enough to be blocked may
 * well be too old to log in, and the gate has to work before any session
 * exists. Covered by generalLimiter via the `/api` mount above.
 *
 * NOT folded into /health, though the item suggested it: /health is
 * root-level, returns a plain string, and is what the platform healthcheck
 * probes. Turning it into JSON risks deploys being marked unhealthy for the
 * sake of saving one route.
 *
 * Read per request rather than cached at boot, so changing the variable and
 * restarting is the whole procedure - and so a running process never serves a
 * floor that someone has already changed.
 */
app.get('/api/config', (req, res) => res.json(readAppConfig()));

httpServer.listen(port, () => {
    // Log which environment and database this process is bound to, so a
    // misconfigured deploy is obvious in the first lines of the log.
    console.log(
        `Environment: name=${process.env.RAILWAY_ENVIRONMENT_NAME ?? 'local'} ` +
        `node_env=${process.env.NODE_ENV ?? 'unset'} ` +
        `db=${process.env.DB_HOST ?? 'unset'}:${process.env.DB_PORT ?? '?'}/${process.env.DB_NAME ?? '?'} ` +
        `admins=[${process.env.ADMIN_USER_IDS ?? ''}] ` +
        // MB-026: both of these are silent-failure territory, so say them out
        // loud at boot rather than discovering them from a support ticket.
        `cors=[${allowedOrigins().join(' ')}] ` +
        `trust_proxy=${app.get('trust proxy')} ` +
        `socket_auth_required=${process.env.SOCKET_REQUIRE_AUTH === 'true'} ` +
        // MB-050, same reasoning. Push has two silent-failure modes that look
        // identical from the outside - running in dry-run when it should be
        // live, and running live with no APNs/FCM credentials uploaded to Expo
        // - and in both cases users simply never hear anything. Say it at boot.
        `push=${process.env.PUSH_DRY_RUN === 'true' ? 'DRY-RUN (sends nothing)' : 'live'} ` +
        `expo_access_token=${process.env.EXPO_ACCESS_TOKEN ? 'set' : 'unset'} ` +
        `reminder_hour=${process.env.PUSH_REMINDER_HOUR ?? '9'} ` +
        // MB-056: a floor set too high blocks every install, and a floor left
        // unset silently gates nothing. Both are invisible until someone
        // notices, so say which one this process is running.
        `${describeAppConfig(readAppConfig())}`
    );
    console.log(`Server & Sockets running on port ${port}`);
});
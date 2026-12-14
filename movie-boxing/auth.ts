import NextAuth, { NextAuthOptions, DefaultSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import { JWT } from "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    accessToken?: string;    // Added ?
    refreshToken?: string;   // Added ?
    error?: "RefreshAccessTokenError";
    user: {
      id?: string;           // Added ?
      username?: string;
      displayName?: string;
    } & DefaultSession["user"];
  }

  interface User {
    id: string;              // id is usually required on User
    accessToken?: string;
    refreshToken?: string;
    username?: string;
    displayName?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string;
    refreshToken?: string;
    username?: string;
    displayName?: string;
    sub?: string;
    error?: "RefreshAccessTokenError";
  }
}

/**
 * MB-025. The server-side API base. API_URL is documented in .env.example as
 * origin + /api; NEXT_PUBLIC_API_URL is the same value and is the fallback so a
 * deployment that only set the public one still works.
 */
const apiBase = (): string | null =>
  process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || null;

/**
 * Read the expiry out of the API's access token without verifying it.
 *
 * We cannot verify it - the signing secret lives on the API - and we do not
 * need to: the API verifies it on every request. All we want is "when does
 * this stop working", so we know when to refresh. Reading `exp` off the token
 * beats assuming 15 minutes, because then the number only lives in one place.
 */
const accessTokenExpiresAt = (accessToken?: string): number | null => {
  const payload = accessToken?.split('.')[1];
  if (!payload) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    );
    return typeof decoded.exp === 'number' ? decoded.exp * 1000 : null;
  } catch {
    return null;
  }
};

/** Refresh a minute before expiry, so an in-flight request does not race it. */
const EXPIRY_SKEW_MS = 60_000;

/**
 * Exchange the refresh token for a fresh access token.
 *
 * The 401/403 rule is the same one the mobile client follows (MB-019), and for
 * the same reason: only the API actually rejecting the credentials means the
 * session is dead. A 500 or an unreachable API must NOT sign the user out -
 * that turns a brief outage into everybody having to log in again. On those we
 * return the token untouched and try again on the next request.
 */
const refreshAccessToken = async (token: JWT): Promise<JWT> => {
  const base = apiBase();
  if (!base) {
    console.error('MB-025: neither API_URL nor NEXT_PUBLIC_API_URL is set; cannot refresh.');
    return { ...token, error: 'RefreshAccessTokenError' };
  }
  if (!token.refreshToken) {
    return { ...token, error: 'RefreshAccessTokenError' };
  }

  try {
    const res = await fetch(`${base}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: token.refreshToken }),
    });

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ...token, error: 'RefreshAccessTokenError' };
      }
      console.warn(`MB-025: refresh got ${res.status}; keeping the session and retrying later.`);
      return token;
    }

    const data = await res.json();
    if (!data?.accessToken) {
      return { ...token, error: 'RefreshAccessTokenError' };
    }

    // The API does not rotate the refresh token, so keep the one we have.
    return { ...token, accessToken: data.accessToken, error: undefined };
  } catch (error) {
    console.warn('MB-025: refresh could not reach the API; keeping the session.', error);
    return token;
  }
};

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        username: { label: "Username", type: "text" },
        password: { label: "Password", type: "password" }
      },
      async authorize(credentials) {
        if (!credentials?.username || !credentials?.password) return null;

        try {
          const res = await fetch(`${process.env.NEXT_PUBLIC_LOGIN_URL}`, {
            method: 'POST',
            body: JSON.stringify({
              username: credentials.username,
              password: credentials.password,
            }),
            headers: { "Content-Type": "application/json" },
          });

          const data = await res.json();

          if (res.ok && data.accessToken) {
            return {
              id: String(data.userId),
              name: data.displayName,
              displayName: data.displayName,
              username: data.username,
              email: data.email,
              accessToken: data.accessToken,
              refreshToken: data.refreshToken,
            };
          }
          return null;
        } catch (error) {
          console.error("Auth error:", error);
          return null;
        }
      }
    })
  ],
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider === "google") {
        // MB-025. This posted { email, name } to /users/sync-google. Two
        // things were wrong: the route is /auth/sync-google, and the API wants
        // the Google ID TOKEN, which it verifies against its configured client
        // ids (MB-047). So web Google sign-in has never once worked.
        //
        // It must stay the id_token. Sending a bare email would let anyone
        // claiming an address sign in as its owner - the API refusing that is
        // the whole point of MB-047, not an inconvenience to work around.
        const base = apiBase();
        if (!base) {
          console.error('MB-025: neither API_URL nor NEXT_PUBLIC_API_URL is set; cannot sync Google sign-in.');
          return false;
        }
        if (!account.id_token) {
          console.error('MB-025: Google returned no id_token; refusing sign-in.');
          return false;
        }

        try {
          const res = await fetch(`${base}/auth/sync-google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: account.id_token }),
          });

          const data = await res.json();

          if (res.ok && data.accessToken) {
            user.accessToken = data.accessToken;
            user.refreshToken = data.refreshToken;
            user.id = String(data.userId);
            user.username = data.username;
            user.displayName = data.displayName;
            return true;
          }
          // The API says why, and it is nearly always one thing: this web
          // client's GOOGLE_CLIENT_ID is not in the API's accepted audiences.
          console.error(`MB-025: Google sync failed (${res.status}): ${data?.message ?? 'no message'}`);
          return false;
        } catch (error) {
          console.error('MB-025: Google sync could not reach the API.', error);
          return false;
        }
      }
      return true;
    },
    async jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.accessToken = user.accessToken;
        token.refreshToken = user.refreshToken;
        token.username = user.username;
        token.displayName = user.displayName;
        return token;
      }

      // MB-025. This used to compare `token.exp`, which is the NEXTAUTH
      // SESSION's expiry - 30 days - not the API access token's, which is 15
      // minutes. Both branches then returned the token unchanged, so nothing
      // was ever refreshed: after fifteen minutes every API call came back 401
      // and SessionGuard signed the user out. People were being logged out of
      // the web app four times an hour.
      const expiresAt = accessTokenExpiresAt(token.accessToken);
      if (expiresAt !== null && Date.now() < expiresAt - EXPIRY_SKEW_MS) {
        return token;
      }

      // Nothing to refresh with, and nothing expired either: leave it alone
      // rather than marking a session in error that may never need an API call.
      if (!token.accessToken && !token.refreshToken) {
        return token;
      }

      // Refresh does not rotate the refresh token, so two requests racing here
      // is wasteful but not harmful - the loser's result is simply discarded.
      return await refreshAccessToken(token);
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub as string;
        session.user.username = token.username as string;
        session.user.displayName = token.displayName as string;
        session.accessToken = token.accessToken as string;
        session.refreshToken = token.refreshToken as string;
        session.error = token.error; // Crucial for SessionGuard
      }
      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
};

export default NextAuth(authOptions);
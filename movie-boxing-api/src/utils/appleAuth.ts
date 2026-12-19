/**
 * Sign in with Apple — token verification, exchange and revocation (MB-061).
 *
 * **Read MB-047 before changing anything here.** That item is "Google ID tokens
 * accepted from any OAuth client (account takeover)": the API verified a
 * Google token's signature without pinning its audience, so a token issued to
 * any other Google app was accepted as proof of identity here. Apple's token
 * has exactly the same shape of hazard. A correctly signed Apple identity
 * token proves Apple issued it — not that Apple issued it *to this app*. Both
 * `iss` and `aud` are therefore checked, and the audience list is configuration
 * rather than a default, so a deployment that forgets it fails closed instead
 * of silently accepting everything.
 */
import { SignJWT, createRemoteJWKSet, jwtVerify, importPKCS8 } from 'jose';

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = `${APPLE_ISSUER}/auth/keys`;
const APPLE_TOKEN_URL = `${APPLE_ISSUER}/auth/token`;
const APPLE_REVOKE_URL = `${APPLE_ISSUER}/auth/revoke`;

/**
 * Bundle ids this API accepts tokens for. Comma-separated, because a second
 * target (an Android service id, a share extension) would need its own.
 * Public values — they ship inside the app bundle.
 */
export function parseAppleAudiences(raw: string): string[] {
    return raw
        .split(',')
        .map(id => id.trim())
        .filter(Boolean);
}

export const appleAudiences = parseAppleAudiences(process.env.APPLE_CLIENT_IDS || '');

if (appleAudiences.length === 0) {
    console.error(
        'CRITICAL: no Apple client ids configured. Set APPLE_CLIENT_IDS ' +
        '(comma-separated bundle ids). Sign in with Apple will be refused.'
    );
}

/**
 * Credentials for the *server* half of Sign in with Apple: exchanging an
 * authorization code and revoking a token. Sign-in itself does not need them,
 * so they are optional and their absence degrades one feature rather than
 * taking authentication down. `isAppleServerConfigured` says which.
 *
 * `APPLE_PRIVATE_KEY` is the contents of the .p8 downloaded from the Apple
 * developer portal. Railway's environment keeps newlines as the two characters
 * `\n`, so they are restored here; a key pasted with real newlines also works.
 */
const appleTeamId = process.env.APPLE_TEAM_ID?.trim() || '';
const appleKeyId = process.env.APPLE_KEY_ID?.trim() || '';
const applePrivateKey = (process.env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

export function isAppleServerConfigured(): boolean {
    return Boolean(appleTeamId && appleKeyId && applePrivateKey && appleAudiences.length > 0);
}

/**
 * Apple's public keys, fetched once and cached by `jose`, which also refetches
 * when it sees a `kid` it does not know. Apple rotates these.
 */
const appleJwks = createRemoteJWKSet(new URL(APPLE_KEYS_URL));

export interface AppleIdentity {
    /** Apple's stable per-user, per-team identifier. The account key. */
    sub: string;
    /** May be a private relay address, and absent on later sign-ins. */
    email: string | null;
    /** Apple sends these as strings or booleans depending on the flow. */
    emailVerified: boolean;
    isPrivateEmail: boolean;
}

/**
 * Apple sends some booleans as the strings "true" / "false" rather than as
 * JSON booleans, and not consistently between flows. A plain truthiness check
 * would read the string "false" as true, which would mark an unverified
 * address as verified — and that is the claim the email-linking path trusts.
 */
export function asAppleBoolean(value: unknown): boolean {
    return value === true || value === 'true';
}

/**
 * Map a verified token's claims onto the identity the rest of the API uses.
 * Separate from verification so it can be tested without Apple's keys.
 */
export function toAppleIdentity(payload: Record<string, unknown>): AppleIdentity {
    if (!payload.sub) throw new Error('Apple token carried no subject.');

    return {
        sub: String(payload.sub),
        email: typeof payload.email === 'string' ? payload.email : null,
        emailVerified: asAppleBoolean(payload.email_verified),
        isPrivateEmail: asAppleBoolean(payload.is_private_email),
    };
}

/**
 * Verify an identity token and return who it is about.
 *
 * Throws on anything suspect — bad signature, wrong issuer, an audience this
 * API does not serve, or an expired token. `jose` checks `exp` and `nbf` for
 * us as part of `jwtVerify`.
 */
export async function verifyAppleIdentityToken(identityToken: string): Promise<AppleIdentity> {
    if (appleAudiences.length === 0) {
        // Belt and braces: the caller is expected to check first and answer
        // 503, but this must never fall through to "verified" if it does not.
        throw new Error('Apple sign-in is not configured.');
    }

    const { payload } = await jwtVerify(identityToken, appleJwks, {
        issuer: APPLE_ISSUER,
        audience: appleAudiences,
    });

    return toAppleIdentity(payload as Record<string, unknown>);
}

/**
 * The client secret Apple wants for its token endpoints: a short-lived ES256
 * JWT signed with the .p8 key, naming the team as issuer and the app as
 * subject. Apple caps its lifetime at six months; minutes are plenty, since
 * one is minted per call.
 */
async function createAppleClientSecret(clientId: string): Promise<string> {
    const key = await importPKCS8(applePrivateKey, 'ES256');
    return new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', kid: appleKeyId })
        .setIssuer(appleTeamId)
        .setSubject(clientId)
        .setAudience(APPLE_ISSUER)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(key);
}

/**
 * Trade the authorization code the app collected for a refresh token.
 *
 * This exists only so the account can be revoked later: Apple requires an app
 * offering Sign in with Apple to revoke the token when the user deletes their
 * account, and revocation needs a token to revoke. Sign-in works whether or
 * not this succeeds, so every failure here is logged and swallowed by the
 * caller rather than failing the login.
 */
export async function exchangeAppleAuthorizationCode(
    code: string,
    clientId: string,
): Promise<string | null> {
    if (!isAppleServerConfigured()) return null;

    const body = new URLSearchParams({
        client_id: clientId,
        client_secret: await createAppleClientSecret(clientId),
        code,
        grant_type: 'authorization_code',
    });

    const response = await fetch(APPLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Apple code exchange failed (${response.status}): ${detail}`);
    }

    const json = (await response.json()) as { refresh_token?: string };
    return json.refresh_token ?? null;
}

/**
 * Revoke a refresh token, which signs the user out of this app at Apple's end
 * and is what Apple asks for when an account is deleted.
 */
export async function revokeAppleToken(refreshToken: string, clientId: string): Promise<void> {
    if (!isAppleServerConfigured()) {
        throw new Error('Apple server credentials are not configured.');
    }

    const body = new URLSearchParams({
        client_id: clientId,
        client_secret: await createAppleClientSecret(clientId),
        token: refreshToken,
        token_type_hint: 'refresh_token',
    });

    const response = await fetch(APPLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Apple revocation failed (${response.status}): ${detail}`);
    }
}

/** The bundle id to present to Apple's endpoints. The first configured one. */
export function primaryAppleClientId(): string {
    return appleAudiences[0] ?? '';
}

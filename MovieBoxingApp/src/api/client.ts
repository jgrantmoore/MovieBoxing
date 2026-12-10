import { storage } from '@/src/utils/storage';
import { API_BASE } from '@/src/config';
import { emitSessionExpired } from '@/src/utils/authEvents';

const BASE_URL = API_BASE;

/**
 * Read a response body once, whatever shape the server sent it in.
 *
 * MB-017. The API mixed JSON and bare text — and still does outside the auth
 * routes (MB-031) — while the screens called response.json() unconditionally.
 * On a text body that parse threw, the catch block ran, and the real reason
 * ("This fighter name is already taken.") was replaced by a connection error.
 *
 * Returns the parsed object when there is one, plus the best human-readable
 * message available, so callers never have to guess.
 */
export const readBody = async <T = any>(
  response: Response
): Promise<{ data: T | null; message: string | null }> => {
  let text = '';
  try {
    text = await response.text();
  } catch {
    return { data: null, message: null };
  }

  if (!text.trim()) return { data: null, message: null };

  try {
    const data = JSON.parse(text) as any;
    const message =
      typeof data?.message === 'string' ? data.message :
      typeof data?.error === 'string' ? data.error : null;
    return { data, message };
  } catch {
    // A plain text body. That IS the message.
    return { data: null, message: text };
  }
};

/**
 * Exchange the stored refresh token for a new access token.
 *
 * MB-019, two problems this fixes:
 *
 * 1. SINGLE FLIGHT. apiRequest and putRequest each had their own copy of this
 *    logic, so a screen firing four requests at once that all 401'd sent four
 *    refreshes. The loser of that race wrote a stale token back over the
 *    winner's. Concurrent callers now share one in-flight promise.
 *
 * 2. ONLY GIVE UP WHEN THE SERVER SAYS SO. Any non-OK response used to mean
 *    "log out", so a 500 or a blip during an outage signed people out and lost
 *    their refresh token in the process. 401/403 is the server rejecting the
 *    credentials and is terminal; anything else is this request's problem, not
 *    the session's, and the token is left alone to be retried.
 *
 * @returns the new access token, or null if it could not be obtained.
 */
let inFlightRefresh: Promise<string | null> | null = null;

const refreshAccessToken = async (): Promise<string | null> => {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async (): Promise<string | null> => {
    const refreshToken = await storage.getItemAsync('refreshToken');

    if (!refreshToken) {
      emitSessionExpired('no refresh token stored');
      return null;
    }

    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
    } catch (err) {
      // Offline or the server is unreachable. Keep the session.
      console.warn('Token refresh could not reach the server:', err);
      return null;
    }

    if (response.ok) {
      const { data } = await readBody<{ accessToken?: string }>(response);
      const accessToken = data?.accessToken;
      if (!accessToken) {
        console.warn('Refresh succeeded but returned no access token.');
        return null;
      }
      await storage.setItemAsync('accessToken', accessToken);
      return accessToken;
    }

    if (response.status === 401 || response.status === 403) {
      // The refresh token is invalid or expired. This one is terminal.
      emitSessionExpired(`refresh rejected with ${response.status}`);
      return null;
    }

    console.warn(`Token refresh failed with ${response.status}; keeping the session.`);
    return null;
  })();

  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
};

export const apiRequest = async <T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> => {
  // 1. Use the updated key name 'accessToken'
  let token = await storage.getItemAsync('accessToken');

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  let response = await fetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers
  });

  // 2. HANDLE 401 (Token Expired) - refresh once, then retry.
  if (response.status === 401) {
    const accessToken = await refreshAccessToken();

    if (accessToken) {
      response = await fetch(`${BASE_URL}${endpoint}`, {
        ...options,
        headers: { ...headers, Authorization: `Bearer ${accessToken}` },
      });
    }
    // No new token: fall through and let the 401 surface. refreshAccessToken
    // has already told AuthProvider if the session itself is finished.
  }

  // 4. Handle non-200 responses
  if (!response.ok) {
    // MB-017: a JSON error body should surface its message, not its braces.
    const { data, message } = await readBody(response);
    const error = new Error(message || `Request failed: ${response.status}`);
    (error as any).status = response.status;
    (error as any).body = data;
    throw error;
  }

  // Handle empty responses (like 204 No Content for logouts)
  if (response.status === 204) return {} as T;

  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    return response.json() as Promise<T>;
  }

  // Fallback for plain text responses
  const text = await response.text();
  return { message: text } as unknown as T;
};

export const putRequest = async <T = any>(
  endpoint: string,
  body?: any, // New parameter for the request payload
  options: RequestInit = {}
): Promise<T> => {
  // 1. Use the updated key name 'accessToken'
  let token = await storage.getItemAsync('accessToken');

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  // Convert the body object to a JSON string if provided
  const requestBody = body ? JSON.stringify(body) : undefined;

  let response = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'PUT',
    ...options,
    headers,
    body: requestBody // Attach to the initial request
  });

  // 2. HANDLE 401 (Token Expired) - refresh once, then retry.
  if (response.status === 401) {
    const accessToken = await refreshAccessToken();

    if (accessToken) {
      response = await fetch(`${BASE_URL}${endpoint}`, {
        method: 'PUT',
        ...options,
        headers: { ...headers, Authorization: `Bearer ${accessToken}` },
        body: requestBody,
      });
    }
  }

  // 4. Handle non-200 responses
  if (!response.ok) {
    // MB-017: a JSON error body should surface its message, not its braces.
    const { data, message } = await readBody(response);
    const error = new Error(message || `Request failed: ${response.status}`);
    (error as any).status = response.status;
    (error as any).body = data;
    throw error;
  }

  // Handle empty responses (like 204 No Content)
  if (response.status === 204) return {} as T;

  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    return response.json() as Promise<T>;
  }

  // Fallback for plain text responses
  const text = await response.text();
  return { message: text } as unknown as T;
};

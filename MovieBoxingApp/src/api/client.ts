import { storage } from '@/src/utils/storage';
import { API_BASE } from '@/src/config';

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

  // 2. HANDLE 401 (Token Expired)
  if (response.status === 401) {
    const refreshToken = await storage.getItemAsync('refreshToken');

    if (refreshToken) {
      try {
        // Attempt to get a new access token
        const refreshRes = await fetch(`${BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken })
        });

        if (refreshRes.ok) {
          const { accessToken } = await refreshRes.json();

          // Save the new token
          await storage.setItemAsync('accessToken', accessToken);

          // 3. RETRY the original request with the new token
          const retryHeaders: HeadersInit = {
            ...headers,
            Authorization: `Bearer ${accessToken}`,
          };

          response = await fetch(`${BASE_URL}${endpoint}`, {
            ...options,
            headers: retryHeaders
          });
        } else {
          // Refresh token is also dead, force logout
          await clearAuthAndRedirect();
        }
      } catch (e) {
        await clearAuthAndRedirect();
      }
    } else {
      await clearAuthAndRedirect();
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

  // 2. HANDLE 401 (Token Expired)
  if (response.status === 401) {
    const refreshToken = await storage.getItemAsync('refreshToken');

    if (refreshToken) {
      try {
        // Attempt to get a new access token
        const refreshRes = await fetch(`${BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken })
        });

        if (refreshRes.ok) {
          const { accessToken } = await refreshRes.json();

          // Save the new token
          await storage.setItemAsync('accessToken', accessToken);

          // 3. RETRY the original request with the new token
          const retryHeaders: HeadersInit = {
            ...headers,
            Authorization: `Bearer ${accessToken}`,
          };

          response = await fetch(`${BASE_URL}${endpoint}`, {
            method: 'PUT',
            ...options,
            headers: retryHeaders,
            body: requestBody // Make sure body is attached to the retry request too!
          });
        } else {
          // Refresh token is also dead, force logout
          await clearAuthAndRedirect();
        }
      } catch (e) {
        await clearAuthAndRedirect();
      }
    } else {
      await clearAuthAndRedirect();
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

// Helper to clean up on total failure
const clearAuthAndRedirect = async () => {
  await storage.deleteItemAsync('accessToken');
  await storage.deleteItemAsync('refreshToken');
  await storage.deleteItemAsync('userData');
  // Optional: You could use an Event Emitter or a global navigation ref 
  // to push to /login here.
};
import * as SecureStore from 'expo-secure-store';

const BASE_URL = 'https://api.movieboxing.com/api';

export const apiRequest = async <T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> => {
  // 1. Use the updated key name 'accessToken'
  let token = await SecureStore.getItemAsync('accessToken');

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
    const refreshToken = await SecureStore.getItemAsync('refreshToken');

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
          await SecureStore.setItemAsync('accessToken', accessToken);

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
    const errorText = await response.text();
    const error = new Error(errorText || `Request failed: ${response.status}`);
    (error as any).status = response.status;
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
  let token = await SecureStore.getItemAsync('accessToken');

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
    const refreshToken = await SecureStore.getItemAsync('refreshToken');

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
          await SecureStore.setItemAsync('accessToken', accessToken);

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
    const errorText = await response.text();
    const error = new Error(errorText || `Request failed: ${response.status}`);
    (error as any).status = response.status;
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
  await SecureStore.deleteItemAsync('accessToken');
  await SecureStore.deleteItemAsync('refreshToken');
  await SecureStore.deleteItemAsync('userData');
  // Optional: You could use an Event Emitter or a global navigation ref 
  // to push to /login here.
};
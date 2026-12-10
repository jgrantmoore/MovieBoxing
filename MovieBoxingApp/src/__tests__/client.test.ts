/**
 * MB-030 / MB-019. The session rules the client now enforces, which had no
 * way to be checked before: a dead token ends the session, a server fault
 * does NOT, and concurrent 401s share one refresh.
 */
import { readBody, apiRequest } from '../api/client';
import * as authEvents from '../utils/authEvents';

// The real module talks to expo-secure-store.
jest.mock('@/src/utils/storage', () => {
  const store = new Map<string, string>();
  return {
    storage: {
      getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
      setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
      deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
      __store: store,
    },
  };
});

jest.mock('@/src/config', () => ({ API_BASE: 'https://api.test/api' }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { storage } = require('@/src/utils/storage') as any;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain' } });

describe('readBody (MB-017)', () => {
  it('parses a JSON body and lifts out its message', async () => {
    const { data, message } = await readBody<any>(json({ message: 'taken', field: 'username' }, 409));
    expect(data).toEqual({ message: 'taken', field: 'username' });
    expect(message).toBe('taken');
  });

  // The bug this was written for: a text body used to throw inside
  // response.json() and the real reason was replaced by a network error.
  it('treats a plain text body as the message instead of throwing', async () => {
    const { data, message } = await readBody(text('This fighter name is already taken.', 409));
    expect(data).toBeNull();
    expect(message).toBe('This fighter name is already taken.');
  });

  it('survives an empty body', async () => {
    const { data, message } = await readBody(new Response(null, { status: 204 }));
    expect(data).toBeNull();
    expect(message).toBeNull();
  });

  it('survives a body that claims to be JSON but is not', async () => {
    const broken = new Response('{"oops', { status: 500, headers: { 'content-type': 'application/json' } });
    const { data, message } = await readBody(broken);
    expect(data).toBeNull();
    expect(message).toBe('{"oops');
  });

  it('falls back to an error field when there is no message', async () => {
    const { message } = await readBody(json({ error: 'nope' }, 400));
    expect(message).toBe('nope');
  });
});

describe('apiRequest session handling (MB-019)', () => {
  let expired: jest.SpyInstance;

  beforeEach(async () => {
    storage.__store.clear();
    await storage.setItemAsync('accessToken', 'stale-access');
    await storage.setItemAsync('refreshToken', 'good-refresh');
    expired = jest.spyOn(authEvents, 'emitSessionExpired').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('refreshes once on a 401 and retries the original request', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))      // original
      .mockResolvedValueOnce(json({ accessToken: 'fresh-access' }))  // refresh
      .mockResolvedValueOnce(json({ ok: true }));                    // retry
    global.fetch = fetchMock as any;

    await expect(apiRequest('/thing')).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await storage.getItemAsync('accessToken')).toBe('fresh-access');
    // The retry must carry the NEW token, not the stale one.
    expect((fetchMock.mock.calls[2][1] as any).headers.Authorization).toBe('Bearer fresh-access');
    expect(expired).not.toHaveBeenCalled();
  });

  it('ends the session when refresh is rejected with 403', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(text('Invalid or expired refresh token.', 403)) as any;

    await expect(apiRequest('/thing')).rejects.toThrow();
    expect(expired).toHaveBeenCalledTimes(1);
    expect(expired.mock.calls[0][0]).toContain('403');
  });

  it('ends the session when there is no refresh token at all', async () => {
    await storage.deleteItemAsync('refreshToken');
    global.fetch = jest.fn().mockResolvedValueOnce(new Response('', { status: 401 })) as any;

    await expect(apiRequest('/thing')).rejects.toThrow();
    expect(expired).toHaveBeenCalledWith('no refresh token stored');
  });

  // The regression that mattered most: an outage used to sign everybody out
  // AND throw away their refresh token.
  it('does NOT end the session when refresh fails with a 500', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(text('Refresh failed.', 500)) as any;

    await expect(apiRequest('/thing')).rejects.toThrow();
    expect(expired).not.toHaveBeenCalled();
    expect(await storage.getItemAsync('refreshToken')).toBe('good-refresh');
  });

  it('does NOT end the session when the network is down', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockRejectedValueOnce(new TypeError('Network request failed')) as any;

    await expect(apiRequest('/thing')).rejects.toThrow();
    expect(expired).not.toHaveBeenCalled();
    expect(await storage.getItemAsync('refreshToken')).toBe('good-refresh');
  });

  // Four screens hitting an expired token at once used to send four refreshes,
  // and the loser wrote a stale token over the winner's.
  it('sends ONE refresh for concurrent 401s', async () => {
    let refreshCalls = 0;
    global.fetch = jest.fn(async (url: any) => {
      const target = String(url);
      if (target.includes('/auth/refresh')) {
        refreshCalls++;
        await new Promise(r => setTimeout(r, 10));
        return json({ accessToken: 'fresh-access' });
      }
      const auth = 'stale';
      return auth === 'stale' && refreshCalls === 0
        ? new Response('', { status: 401 })
        : json({ ok: true });
    }) as any;

    await Promise.all([
      apiRequest('/a').catch(() => null),
      apiRequest('/b').catch(() => null),
      apiRequest('/c').catch(() => null),
      apiRequest('/d').catch(() => null),
    ]);

    expect(refreshCalls).toBe(1);
  });

  it('surfaces a JSON error body as its message, not its braces', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(json({ message: 'Slot must be between 1 and 4' }, 400)) as any;

    await expect(apiRequest('/thing')).rejects.toThrow('Slot must be between 1 and 4');
  });
});

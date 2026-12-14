import { onSessionExpired, emitSessionExpired } from '../utils/authEvents';

describe('authEvents (MB-019)', () => {
  it('delivers the reason to a subscriber', () => {
    const seen: string[] = [];
    const off = onSessionExpired(reason => seen.push(reason));

    emitSessionExpired('refresh rejected with 403');

    expect(seen).toEqual(['refresh rejected with 403']);
    off();
  });

  it('stops delivering once unsubscribed', () => {
    const seen: string[] = [];
    const off = onSessionExpired(reason => seen.push(reason));
    off();

    emitSessionExpired('after unsubscribe');

    expect(seen).toEqual([]);
  });

  it('delivers to every subscriber', () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = onSessionExpired(r => a.push(r));
    const offB = onSessionExpired(r => b.push(r));

    emitSessionExpired('both');

    expect(a).toEqual(['both']);
    expect(b).toEqual(['both']);
    offA();
    offB();
  });

  // A throwing listener must not stop the others, or one bad screen could
  // keep AuthProvider from ever logging out.
  it('keeps going when a listener throws', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const seen: string[] = [];
    const offBad = onSessionExpired(() => {
      throw new Error('listener blew up');
    });
    const offGood = onSessionExpired(r => seen.push(r));

    expect(() => emitSessionExpired('still delivered')).not.toThrow();
    expect(seen).toEqual(['still delivered']);

    offBad();
    offGood();
    consoleError.mockRestore();
  });
});

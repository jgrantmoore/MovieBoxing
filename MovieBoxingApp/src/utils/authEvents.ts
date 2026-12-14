/**
 * A one-signal event bus: "the session is gone, log out".
 *
 * MB-019. The API client cannot call `logout()` from AuthContext — the
 * context is React state and the client is a plain module, and importing the
 * context here would be a cycle. So it used to delete the three SecureStore
 * keys itself and return, which left the React `session` object intact: the
 * UI went on showing a logged-in user while every request left without a
 * token. The client now says what happened and `AuthProvider` decides,
 * through its own `logout()`, so storage and state can never disagree.
 */

type Listener = (reason: string) => void;

const listeners = new Set<Listener>();

/** Subscribe. Returns an unsubscribe function. */
export function onSessionExpired(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/**
 * The session can no longer be refreshed. Call this ONLY when the server has
 * actually rejected the credentials (401/403) — never on a network error or a
 * 5xx, or an outage would sign everybody out.
 */
export function emitSessionExpired(reason: string): void {
    if (listeners.size === 0) {
        console.warn(`Session expired (${reason}) with no listener; the UI may be stale.`);
    }
    for (const listener of listeners) {
        try {
            listener(reason);
        } catch (err) {
            console.error('Session-expired listener failed:', err);
        }
    }
}

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { storage } from '../utils/storage';
import { GoogleSignin, statusCodes } from '../utils/googleAuth';
import * as AppleAuthentication from 'expo-apple-authentication';
import { API_BASE } from '../config';
import { onSessionExpired } from '../utils/authEvents';
import { registerPushTokenAsync, unregisterPushTokenAsync } from '../utils/notifications';

interface User {
    userId: string;
    username: string;
    displayName: string;
    email: string;
}

/**
 * What Google sign-in tells the caller. MB-018: loginWithGoogle returned
 * void, so register.tsx's `result.isNewUser` was always undefined and the
 * username prompt for a brand-new Google account never appeared — people were
 * left with the placeholder derived from their email address.
 */
export interface GoogleLoginResult {
    isNewUser: boolean;
    username: string | null;
    cancelled: boolean;
}

interface AuthContextType {
    session: { accessToken: string; user: User } | null;
    loading: boolean;
    login: (accessToken: string, refreshToken: string, user: User) => Promise<void>;
    loginWithGoogle: () => Promise<GoogleLoginResult>;
    loginWithApple: () => Promise<GoogleLoginResult>;
    appleAuthAvailable: boolean;
    /**
     * True from the moment a social sign-in creates an account until the user
     * has picked a username. MB-064: the root layout sends a signed-in user
     * out of the (auth) group, which unmounted the prompt the instant the
     * session landed — so the prompt MB-018 added could never be seen. The
     * layout holds off while this is set.
     */
    usernameSetupPending: boolean;
    /** Called when the username has been chosen, or the user backed out. */
    finishUsernameSetup: () => void;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [session, setSession] = useState<{ accessToken: string; user: User } | null>(null);
    const [loading, setLoading] = useState(true);
    const [usernameSetupPending, setUsernameSetupPending] = useState(false);
    const finishUsernameSetup = useCallback(() => setUsernameSetupPending(false), []);
    // Guards against two concurrent logouts (say, an event and a button).
    const loggingOut = useRef(false);

    // MB-061. Sign in with Apple exists on iOS 13+ and nowhere else, so the
    // button is drawn from what the device reports rather than from
    // Platform.OS. On Android this stays false and no button appears, which
    // is also why guideline 4.8 is satisfied without an Android equivalent.
    const [appleAuthAvailable, setAppleAuthAvailable] = useState(false);

    useEffect(() => {
        let cancelled = false;
        AppleAuthentication.isAvailableAsync()
            .then((available) => { if (!cancelled) setAppleAuthAvailable(available); })
            .catch(() => { if (!cancelled) setAppleAuthAvailable(false); });
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        GoogleSignin.configure({
            webClientId: '1036192699896-i3buhij8mq2j8g06a9046t0pbvv3voe1.apps.googleusercontent.com',
            iosClientId: '1036192699896-3orvss0jdjti8occh5ktjnffev0fkm68.apps.googleusercontent.com',
            offlineAccess: true, 
            scopes: ['profile', 'email'], // Add this line
        });

        async function loadStorage() {
            try {
                const accessToken = await storage.getItemAsync('accessToken');
                const refreshToken = await storage.getItemAsync('refreshToken');
                const userData = await storage.getItemAsync('userData');

                if (!refreshToken || !userData) {
                    setLoading(false);
                    return;
                }

                const parsedUser = JSON.parse(userData);

                try {
                    const response = await fetch(`${API_BASE}/auth/refresh`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ refreshToken })
                    });

                    if (response.ok) {
                        const data = await response.json();
                        await storage.setItemAsync('accessToken', data.accessToken);
                        setSession({ accessToken: data.accessToken, user: parsedUser });
                    } else if (response.status === 401 || response.status === 403) {
                        // The server rejected the refresh token itself. Done.
                        await logout();
                    } else {
                        // MB-019. Any non-OK response used to log the user out,
                        // so a 500 or a bad gateway during an outage signed
                        // everyone out and discarded their refresh token. A
                        // server-side failure is not a sign-out: keep what we
                        // have and let the next request refresh.
                        console.warn(`Startup refresh failed with ${response.status}; keeping the stored session.`);
                        if (accessToken) {
                            setSession({ accessToken, user: parsedUser });
                        }
                    }
                } catch (refreshErr) {
                    console.error("Silent refresh failed network call:", refreshErr);
                    if (accessToken) {
                        setSession({ accessToken, user: parsedUser });
                    }
                }
            } catch (e) {
                console.error("Failed to load auth state", e);
            } finally {
                setLoading(false);
            }
        }
        loadStorage();
    }, []);

    /**
     * MB-050: register this device for push notifications once there is a
     * session, and only then.
     *
     * Deliberately an effect on `session` rather than a call inside login():
     * there are three ways a session appears - password login, Google login,
     * and the silent refresh on startup for someone who never logged out - and
     * a call in login() would miss the third, which is how most sessions
     * actually begin. MB-015's note was explicit that the old code registered
     * at launch BEFORE a user existed; this is the other half of fixing that.
     *
     * Keyed on the user id so switching accounts re-registers (the server then
     * re-points the token away from the previous account), while a mere token
     * refresh does not.
     */
    const pushRegisteredFor = useRef<string | null>(null);
    useEffect(() => {
        const userId = session?.user?.userId;
        if (!userId) {
            pushRegisteredFor.current = null;
            return;
        }
        if (pushRegisteredFor.current === userId) return;
        pushRegisteredFor.current = userId;
        // Not awaited: nothing in the app should wait on a push registration,
        // and it falls back to local reminders on any failure.
        void registerPushTokenAsync();
    }, [session]);

    const login = async (accessToken: string, refreshToken: string, user: any) => {
        try {
            const userString = JSON.stringify(user);
            await storage.setItemAsync('accessToken', accessToken);
            await storage.setItemAsync('refreshToken', refreshToken);
            await storage.setItemAsync('userData', userString);
            setSession({ accessToken, user });
        } catch (err) {
            console.error("storage Save Error:", err);
        }
    };

    /**
     * Handles the Google Sign-In flow and exchanges the Google ID Token
     * for a MovieBoxing session.
     */
    const loginWithGoogle = async (): Promise<GoogleLoginResult> => {
        try {
            await GoogleSignin.hasPlayServices();
            
            // Destructure data from Google sign-in result
            const { data } = await GoogleSignin.signIn();
            const idToken = data?.idToken;

            if (!idToken) throw new Error("No ID Token received from Google");

            // Exchange the Google Token for our own JWTs
            const response = await fetch(`${API_BASE}/auth/sync-google`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: idToken })
            });

            if (!response.ok) {
                const errorData = await response.text();
                throw new Error(errorData || "Failed to authenticate with backend");
            }

            const responseData = await response.json();

            /**
             * Mapping to match your new Backend response:
             * Your backend returns: { accessToken, refreshToken, userId, displayName, email, username }
             */
            const userPayload = {
                userId: responseData.userId,
                displayName: responseData.displayName,
                username: responseData.username,
                email: responseData.email
            };

            // Call your context's login function to save to storage and update state
            await login(
                responseData.accessToken, 
                responseData.refreshToken, 
                userPayload
            );

            // MB-018. The API has always said whether it just created this
            // account; this function used to throw the answer away. The
            // register screen needs it to offer a real username instead of the
            // placeholder built from the email prefix.
            const isNewUser = responseData.isNewUser === true;
            if (isNewUser) setUsernameSetupPending(true);

            return {
                isNewUser,
                username: responseData.username ?? null,
                cancelled: false,
            };

        } catch (error: any) {
            if (error.code === statusCodes.SIGN_IN_CANCELLED) {
                console.log("User cancelled Google Sign-in");
                return { isNewUser: false, username: null, cancelled: true };
            }
            if (error.code === statusCodes.IN_PROGRESS) {
                console.log("Sign in already in progress");
                return { isNewUser: false, username: null, cancelled: true };
            }
            console.error("Google Auth Error:", error);
            // Re-throw so the calling screen can catch it and show an Alert
            throw error;
        }
    };

    /**
     * MB-061. Sign in with Apple, required by App Review guideline 4.8 for any
     * app that offers a third-party login — which this one does, in the button
     * directly above.
     *
     * Returns the same shape as loginWithGoogle so the screens can treat the
     * two identically, including MB-018's new-user username prompt.
     */
    const loginWithApple = async (): Promise<GoogleLoginResult> => {
        try {
            const credential = await AppleAuthentication.signInAsync({
                requestedScopes: [
                    AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
                    AppleAuthentication.AppleAuthenticationScope.EMAIL,
                ],
            });

            if (!credential.identityToken) {
                throw new Error("No identity token received from Apple");
            }

            // `fullName` is populated on the FIRST authorization only. Apple
            // never sends it again — not in the token, not on a later sign-in
            // — so it goes to the API now or it is lost. The API ignores it
            // for an account that already exists, which is what stops an
            // unauthenticated request rewriting somebody's display name.
            const response = await fetch(`${API_BASE}/auth/apple`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    identityToken: credential.identityToken,
                    authorizationCode: credential.authorizationCode,
                    fullName: credential.fullName
                        ? {
                            givenName: credential.fullName.givenName,
                            familyName: credential.fullName.familyName,
                        }
                        : null,
                }),
            });

            if (!response.ok) {
                const errorData = await response.text();
                throw new Error(errorData || "Failed to authenticate with backend");
            }

            const responseData = await response.json();

            await login(responseData.accessToken, responseData.refreshToken, {
                userId: responseData.userId,
                displayName: responseData.displayName,
                username: responseData.username,
                email: responseData.email,
            });

            const isNewUser = responseData.isNewUser === true;
            if (isNewUser) setUsernameSetupPending(true);

            return {
                isNewUser,
                username: responseData.username ?? null,
                cancelled: false,
            };
        } catch (error: any) {
            // Apple reports a dismissed sheet as a thrown error rather than a
            // result, so this is the normal path for "changed my mind", not a
            // failure worth an alert.
            if (error.code === 'ERR_REQUEST_CANCELED' || error.code === 'ERR_CANCELED') {
                console.log("User cancelled Apple Sign-in");
                return { isNewUser: false, username: null, cancelled: true };
            }
            console.error("Apple Auth Error:", error);
            throw error;
        }
    };

    const logout = useCallback(async () => {
        if (loggingOut.current) return;
        loggingOut.current = true;
        // Nothing is pending once the session is going away; leaving it set
        // would pin the next arrival on the auth group.
        setUsernameSetupPending(false);
        try {
            // MB-050: unregister this device FIRST, while the access token is
            // still in storage - the endpoint is authenticated, so doing this
            // after the `finally` below would always fail with a 401. Without
            // it, the next person to log in on this handset inherits pushes
            // about the previous user's leagues until the server re-points the
            // token.
            await unregisterPushTokenAsync();

            const refreshToken = await storage.getItemAsync('refreshToken');

            // Logout from Google nativeside as well so they can switch accounts
            const currentUser = GoogleSignin.getCurrentUser();
            if (currentUser) {
                await GoogleSignin.signOut();
            }

            if (refreshToken) {
                await fetch(`${API_BASE}/auth/logout`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ refreshToken })
                });
            }
        } catch (e) {
            console.error("Server-side logout failed", e);
        } finally {
            await storage.deleteItemAsync('accessToken');
            await storage.deleteItemAsync('refreshToken');
            await storage.deleteItemAsync('userData');
            setSession(null);
            loggingOut.current = false;
        }
    }, []);

    // MB-019. The API client signals here instead of wiping storage behind our
    // back, so the stored tokens and this React state can never disagree —
    // which is what used to leave the UI logged in while every request went
    // out unauthenticated. Declared after logout so it can depend on it.
    useEffect(() => {
        return onSessionExpired((reason) => {
            console.log(`Session ended: ${reason}`);
            void logout();
        });
    }, [logout]);

    return (
        <AuthContext.Provider value={{ session, login, loginWithGoogle, loginWithApple, appleAuthAvailable, usernameSetupPending, finishUsernameSetup, logout, loading }}>
            {children}
        </AuthContext.Provider>
    );
}

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
};
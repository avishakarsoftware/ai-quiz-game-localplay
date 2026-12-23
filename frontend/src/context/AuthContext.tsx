/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { getUserProfile, getSessionToken, getDeviceId, SESSION_TOKEN_KEY, USER_PROFILE_KEY, type UserProfile } from '../utils/storage';
import { signInWithBackend, fetchUserProfile, signOut as storageSignOut } from '../utils/auth';
import { track, identify, resetIdentity } from '../utils/analytics';
import { iapLogIn, iapLogOut } from '../utils/iap';
import { ACCOUNT_SESSION_EXPIRED_EVENT, expireAccountSession } from '../utils/accountSession';

interface AuthState {
    user: UserProfile | null;
    loading: boolean;
    signIn: (provider: 'google' | 'apple', idToken: string) => Promise<void>;
    signOut: () => void;
}

const AuthContext = createContext<AuthState>({
    user: null,
    loading: true,
    signIn: async () => {},
    signOut: () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<UserProfile | null>(() => getSessionToken() ? getUserProfile() : null);
    const [loading, setLoading] = useState(!!getSessionToken());
    const generationRef = useRef(0);
    const observedTokenRef = useRef(getSessionToken());
    const iapTransitionRef = useRef<Promise<void>>(Promise.resolve());

    // Complete older native identity changes before the latest one, without allowing a queued
    // stale logout to replace the wallet selected by a newer login.
    const syncIAPIdentity = useCallback((userId: string | null, generation: number) => {
        iapTransitionRef.current = iapTransitionRef.current.catch(() => {}).then(async () => {
            if (generationRef.current !== generation) return;
            if (userId) await iapLogIn(userId);
            else await iapLogOut();
        }).catch(() => { /* best-effort SDK synchronization must not reject out of band */ });
    }, []);

    useEffect(() => {
        let cancelled = false;
        const discardCachedIdentity = (generation: number) => {
            setUser(null);
            resetIdentity();
            identify(getDeviceId(), { signed_in: false });
            syncIAPIdentity(null, generation);
            window.dispatchEvent(new CustomEvent('refresh-sparks'));
        };
        const validateCurrentSession = (discardCached: boolean) => {
            const requestToken = getSessionToken();
            const generation = ++generationRef.current;
            observedTokenRef.current = requestToken;
            if (discardCached) discardCachedIdentity(generation);
            if (!requestToken) {
                setUser(null);
                setLoading(false);
                if (!discardCached) identify(getDeviceId(), { signed_in: false });
                return;
            }
            setLoading(true);
            void fetchUserProfile(requestToken)
                .then(data => {
                    if (cancelled || generationRef.current !== generation || getSessionToken() !== requestToken) return;
                    if ('user' in data && data.user) {
                        setUser(data.user);
                        identify(data.user.id, { signed_in: true });
                        syncIAPIdentity(data.user.id, generation);
                    } else if ('unauthorized' in data) {
                        expireAccountSession(requestToken);
                    }
                    // Unavailability retains the credential, but never restores the old account
                    // UI after another tab changed identity.
                })
                .finally(() => {
                    if (!cancelled && generationRef.current === generation && getSessionToken() === requestToken) setLoading(false);
                });
        };
        const onSessionExpired = () => {
            const generation = ++generationRef.current;
            observedTokenRef.current = getSessionToken();
            discardCachedIdentity(generation);
            setLoading(false);
        };
        const onStorage = (event: StorageEvent) => {
            if (event.storageArea && event.storageArea !== window.localStorage) return;
            if (event.key !== null && event.key !== SESSION_TOKEN_KEY && event.key !== USER_PROFILE_KEY) return;
            const token = getSessionToken();
            // Ignore queued events for an identity already superseded in this tab, and the
            // second profile-removal event after a token removal has already signed us out.
            if (token === observedTokenRef.current && (event.key === SESSION_TOKEN_KEY || !token)) return;
            validateCurrentSession(true);
        };
        window.addEventListener(ACCOUNT_SESSION_EXPIRED_EVENT, onSessionExpired);
        window.addEventListener('storage', onStorage);
        validateCurrentSession(false);
        return () => {
            cancelled = true;
            // This counter intentionally invalidates pending async work, not a DOM ref.
            // eslint-disable-next-line react-hooks/exhaustive-deps
            ++generationRef.current;
            window.removeEventListener(ACCOUNT_SESSION_EXPIRED_EVENT, onSessionExpired);
            window.removeEventListener('storage', onStorage);
        };
    }, [syncIAPIdentity]);

    const signIn = useCallback(async (provider: 'google' | 'apple', idToken: string) => {
        try {
            const result = await signInWithBackend(provider, idToken);
            const generation = ++generationRef.current;
            observedTokenRef.current = getSessionToken();
            setUser(result.user);
            setLoading(false);
            // Tie analytics + RevenueCat purchases to the user wallet (distinct_id == backend wallet_id).
            if (result.user?.id) {
                identify(result.user.id, { signed_in: true, provider });
                syncIAPIdentity(result.user.id, generation);
            }
            window.dispatchEvent(new CustomEvent('refresh-sparks'));
            track('signed_in', { provider });
        } catch (err) {
            // Clean up any partial state from failed sign-in
            storageSignOut();
            const generation = ++generationRef.current;
            observedTokenRef.current = getSessionToken();
            setUser(null);
            setLoading(false);
            resetIdentity();
            identify(getDeviceId(), { signed_in: false });
            syncIAPIdentity(null, generation);
            window.dispatchEvent(new CustomEvent('refresh-sparks'));
            throw err;
        }
    }, [syncIAPIdentity]);

    const signOut = useCallback(() => {
        track('signed_out');
        storageSignOut();
        const generation = ++generationRef.current;
        observedTokenRef.current = getSessionToken();
        setUser(null);
        setLoading(false);
        resetIdentity();
        identify(getDeviceId(), { signed_in: false });
        syncIAPIdentity(null, generation);
        window.dispatchEvent(new CustomEvent('refresh-sparks'));
    }, [syncIAPIdentity]);

    return (
        <AuthContext.Provider value={{ user, loading, signIn, signOut }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    return useContext(AuthContext);
}

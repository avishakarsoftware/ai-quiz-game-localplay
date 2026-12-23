import { act, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from '../AuthContext';
import { clearAccountSession, getCheckoutPending, getDeviceId, getSavedOrganizerSession,
    getSessionToken, saveOrganizerSession, SESSION_TOKEN_KEY, USER_PROFILE_KEY,
    setCheckoutPending, setSessionToken, setUserProfile } from '../../utils/storage';
import type { FetchUserProfileResult } from '../../utils/auth';

const mocks = vi.hoisted(() => ({
    fetchUserProfile: vi.fn(), iapLogIn: vi.fn(), iapLogOut: vi.fn(),
}));
vi.mock('../../utils/auth', () => ({
    fetchUserProfile: mocks.fetchUserProfile, signInWithBackend: vi.fn(), signOut: vi.fn(),
}));
vi.mock('../../utils/iap', () => ({ iapLogIn: mocks.iapLogIn, iapLogOut: mocks.iapLogOut }));
vi.mock('../../utils/analytics', () => ({ track: vi.fn(), identify: vi.fn(), resetIdentity: vi.fn() }));

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}
function profile(id: string): FetchUserProfileResult {
    return { user: { id, provider: 'google' }, tokens: {} };
}
function Identity() {
    const { user, loading } = useAuth();
    return <><span data-testid="identity">{user?.id || 'anonymous'}</span><span data-testid="loading">{String(loading)}</span></>;
}
function storageChanged(key: string | null = SESSION_TOKEN_KEY) {
    window.dispatchEvent(new StorageEvent('storage', { key }));
}
async function mountAccount() {
    render(<AuthProvider><Identity /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('identity')).toHaveTextContent('account-a');
}

describe('cross-tab account identity lifecycle', () => {
    beforeEach(() => {
        localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks();
        mocks.iapLogIn.mockResolvedValue(undefined);
        mocks.iapLogOut.mockResolvedValue(undefined);
        mocks.fetchUserProfile.mockResolvedValue(profile('account-a'));
        setSessionToken('token-a');
        setUserProfile({ id: 'account-a', provider: 'google' });
    });

    it('clears an already-mounted stale identity on another tab expiration without clearing recovery', async () => {
        const device = getDeviceId();
        setCheckoutPending('pending-checkout');
        saveOrganizerSession({ roomCode: 'ROOM12', organizerToken: 'organizer-proof' });
        sessionStorage.setItem('player-session', 'seat-proof');
        sessionStorage.setItem('draft', 'unsaved');
        await mountAccount();
        act(() => { clearAccountSession(); storageChanged(); storageChanged(USER_PROFILE_KEY); });
        expect(screen.getByTestId('identity')).toHaveTextContent('anonymous');
        expect(screen.getByTestId('loading')).toHaveTextContent('false');
        expect(getSessionToken()).toBeNull();
        expect(getDeviceId()).toBe(device);
        expect(getCheckoutPending()).toEqual({ pending: true, sessionId: 'pending-checkout' });
        expect(getSavedOrganizerSession()?.organizerToken).toBe('organizer-proof');
        expect(sessionStorage.getItem('player-session')).toBe('seat-proof');
        expect(sessionStorage.getItem('draft')).toBe('unsaved');
        await waitFor(() => expect(mocks.iapLogOut).toHaveBeenCalledTimes(1));
        expect(mocks.fetchUserProfile).toHaveBeenCalledTimes(1);
    });

    it('discards the old profile immediately and validates the exact replacement token', async () => {
        await mountAccount();
        const next = deferred<FetchUserProfileResult>();
        mocks.fetchUserProfile.mockReturnValueOnce(next.promise);
        act(() => { setSessionToken('token-b'); storageChanged(); });
        expect(screen.getByTestId('identity')).toHaveTextContent('anonymous');
        expect(screen.getByTestId('loading')).toHaveTextContent('true');
        expect(mocks.fetchUserProfile).toHaveBeenLastCalledWith('token-b');
        await act(async () => next.resolve(profile('account-b')));
        expect(screen.getByTestId('identity')).toHaveTextContent('account-b');
        expect(getSessionToken()).toBe('token-b');
        await waitFor(() => expect(mocks.iapLogIn).toHaveBeenLastCalledWith('account-b'));
    });

    it('does not restore an old identity while replacement validation is unavailable', async () => {
        await mountAccount();
        mocks.fetchUserProfile.mockResolvedValueOnce({ unavailable: true });
        await act(async () => { setSessionToken('token-b'); storageChanged(); });
        expect(screen.getByTestId('identity')).toHaveTextContent('anonymous');
        expect(getSessionToken()).toBe('token-b');
    });

    it('ignores an older response after successive external account replacements', async () => {
        await mountAccount();
        const b = deferred<FetchUserProfileResult>(); const c = deferred<FetchUserProfileResult>();
        mocks.fetchUserProfile.mockReturnValueOnce(b.promise).mockReturnValueOnce(c.promise);
        act(() => { setSessionToken('token-b'); storageChanged(); });
        act(() => { setSessionToken('token-c'); storageChanged(); });
        await act(async () => c.resolve(profile('account-c')));
        await act(async () => b.resolve({ unauthorized: true }));
        expect(screen.getByTestId('identity')).toHaveTextContent('account-c');
        expect(getSessionToken()).toBe('token-c');
    });

    it('uses a generation guard even when a token string is reused after logout', async () => {
        const old = deferred<FetchUserProfileResult>(); const fresh = deferred<FetchUserProfileResult>();
        mocks.fetchUserProfile.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
        render(<AuthProvider><Identity /></AuthProvider>);
        act(() => { clearAccountSession(); storageChanged(); });
        act(() => { setSessionToken('token-a'); storageChanged(); });
        await act(async () => fresh.resolve(profile('account-a-refreshed')));
        await act(async () => old.resolve({ unauthorized: true }));
        expect(screen.getByTestId('identity')).toHaveTextContent('account-a-refreshed');
        expect(getSessionToken()).toBe('token-a');
    });

    it('never applies a cold response after another tab removes the credential', async () => {
        const old = deferred<FetchUserProfileResult>(); mocks.fetchUserProfile.mockReturnValueOnce(old.promise);
        render(<AuthProvider><Identity /></AuthProvider>);
        act(() => { clearAccountSession(); storageChanged(null); });
        await act(async () => old.resolve(profile('account-a')));
        expect(screen.getByTestId('identity')).toHaveTextContent('anonymous');
        expect(screen.getByTestId('loading')).toHaveTextContent('false');
    });

    it('ignores unrelated storage and queued token events already superseded locally', async () => {
        await mountAccount();
        act(() => { storageChanged('checkout_pending'); storageChanged(SESSION_TOKEN_KEY); });
        expect(screen.getByTestId('identity')).toHaveTextContent('account-a');
        expect(mocks.fetchUserProfile).toHaveBeenCalledTimes(1);
    });

    it('revalidates profile changes without trusting another tab cached profile as identity', async () => {
        await mountAccount();
        const next = deferred<FetchUserProfileResult>(); mocks.fetchUserProfile.mockReturnValueOnce(next.promise);
        act(() => { setUserProfile({ id: 'unverified-cache', provider: 'apple' }); storageChanged(USER_PROFILE_KEY); });
        expect(screen.getByTestId('identity')).toHaveTextContent('anonymous');
        expect(mocks.fetchUserProfile).toHaveBeenLastCalledWith('token-a');
        await act(async () => next.resolve(profile('account-a')));
        expect(screen.getByTestId('identity')).toHaveTextContent('account-a');
    });

    it('serializes native wallet transitions so an old logout cannot finish after the new login', async () => {
        await mountAccount();
        const logout = deferred<void>(); mocks.iapLogOut.mockReturnValueOnce(logout.promise);
        const next = deferred<FetchUserProfileResult>(); mocks.fetchUserProfile.mockReturnValueOnce(next.promise);
        await act(async () => { setSessionToken('token-b'); storageChanged(); });
        await waitFor(() => expect(mocks.iapLogOut).toHaveBeenCalledTimes(1));
        await act(async () => next.resolve(profile('account-b')));
        expect(mocks.iapLogIn).not.toHaveBeenCalledWith('account-b');
        await act(async () => logout.resolve());
        await waitFor(() => expect(mocks.iapLogIn).toHaveBeenLastCalledWith('account-b'));
    });

    it('contains the last best-effort native SDK rejection without changing verified auth', async () => {
        await mountAccount();
        await waitFor(() => expect(mocks.iapLogIn).toHaveBeenLastCalledWith('account-a'));
        mocks.iapLogIn.mockRejectedValueOnce(new Error('Synthetic SDK unavailable'));
        mocks.fetchUserProfile.mockResolvedValueOnce(profile('account-b'));
        await act(async () => { setSessionToken('token-b'); storageChanged(); });
        await waitFor(() => expect(mocks.iapLogIn).toHaveBeenLastCalledWith('account-b'));
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByTestId('identity')).toHaveTextContent('account-b');
        expect(getSessionToken()).toBe('token-b');
    });
});

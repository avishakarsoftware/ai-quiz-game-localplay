import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider, useAuth } from '../AuthContext';
import { expireAccountSession } from '../../utils/accountSession';
import { act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getUserProfile: vi.fn(),
    getSessionToken: vi.fn(),
    getDeviceId: vi.fn(() => 'test-device-id'),
    storageSignOut: vi.fn(),
    clearAccountSession: vi.fn(),
    signInWithBackend: vi.fn(),
    fetchUserProfile: vi.fn(),
    iapLogIn: vi.fn(),
    iapLogOut: vi.fn(),
    track: vi.fn(),
    identify: vi.fn(),
    resetIdentity: vi.fn(),
}));

vi.mock('../../utils/storage', () => ({
    getUserProfile: mocks.getUserProfile,
    getSessionToken: mocks.getSessionToken,
    getDeviceId: mocks.getDeviceId,
    clearAccountSession: mocks.clearAccountSession,
    SESSION_TOKEN_KEY: 'revelry_session_token',
    USER_PROFILE_KEY: 'revelry_user_profile',
}));

vi.mock('../../utils/auth', () => ({
    signInWithBackend: mocks.signInWithBackend,
    fetchUserProfile: mocks.fetchUserProfile,
    signOut: mocks.storageSignOut,
}));

vi.mock('../../utils/iap', () => ({
    iapLogIn: mocks.iapLogIn,
    iapLogOut: mocks.iapLogOut,
}));

vi.mock('../../utils/analytics', () => ({
    track: mocks.track,
    identify: mocks.identify,
    resetIdentity: mocks.resetIdentity,
}));

function Harness() {
    const { user, loading, signIn, signOut } = useAuth();
    return (
        <>
            <span>{user?.email || 'anonymous'}</span>
            <span data-testid="auth-loading">{String(loading)}</span>
            <button type="button" onClick={() => { void signIn('google', 'id-token').catch(() => {}); }}>Sign in</button>
            <button type="button" onClick={signOut}>Sign out</button>
        </>
    );
}

describe('AuthProvider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getUserProfile.mockReturnValue(null);
        mocks.getSessionToken.mockReturnValue(null);
        mocks.storageSignOut.mockImplementation(() => {});
        mocks.clearAccountSession.mockImplementation(() => mocks.getSessionToken.mockReturnValue(null));
        mocks.signInWithBackend.mockResolvedValue({
            user: { id: 'user-1', provider: 'google', email: 'avi@example.com' },
            session_token: 'session-1',
        });
    });

    it('refreshes sparks after sign-in and sign-out', async () => {
        const user = userEvent.setup();
        const refresh = vi.fn();
        window.addEventListener('refresh-sparks', refresh);

        render(<AuthProvider><Harness /></AuthProvider>);

        await user.click(screen.getByRole('button', { name: /sign in/i }));
        await waitFor(() => expect(screen.getByText('avi@example.com')).toBeInTheDocument());

        expect(mocks.iapLogIn).toHaveBeenCalledWith('user-1');
        expect(refresh).toHaveBeenCalledTimes(1);

        await user.click(screen.getByRole('button', { name: /sign out/i }));

        expect(mocks.storageSignOut).toHaveBeenCalledTimes(1);
        expect(mocks.iapLogOut).toHaveBeenCalledTimes(1);
        expect(mocks.resetIdentity).toHaveBeenCalledTimes(1);
        expect(mocks.identify).toHaveBeenLastCalledWith('test-device-id', { signed_in: false });
        expect(refresh).toHaveBeenCalledTimes(2);

        window.removeEventListener('refresh-sparks', refresh);
    });

    it('clears analytics identity when a cached session is rejected', async () => {
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('expired-token');
        mocks.fetchUserProfile.mockResolvedValue({ unauthorized: true });
        render(<AuthProvider><Harness /></AuthProvider>);
        await waitFor(() => expect(mocks.resetIdentity).toHaveBeenCalledTimes(1));
        expect(mocks.identify).toHaveBeenLastCalledWith('test-device-id', { signed_in: false });
        expect(mocks.iapLogOut).toHaveBeenCalledTimes(1);
        expect(mocks.clearAccountSession).toHaveBeenCalledTimes(1);
        expect(mocks.storageSignOut).not.toHaveBeenCalled();
    });

    it('handles a warm expiration without explicit sign-out or waiting for remount', async () => {
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('old-session');
        mocks.fetchUserProfile.mockResolvedValue({ user: { id: 'old-user', email: 'old@example.com' } });
        render(<AuthProvider><Harness /></AuthProvider>);
        await waitFor(() => expect(mocks.fetchUserProfile).toHaveBeenCalledTimes(1));
        act(() => { expect(expireAccountSession('old-session')).toBe(true); });
        expect(screen.getByText('anonymous')).toBeInTheDocument();
        expect(mocks.clearAccountSession).toHaveBeenCalledTimes(1);
        expect(mocks.storageSignOut).not.toHaveBeenCalled();
    });

    it('ignores cold validation that completes after a newer sign-in', async () => {
        let finish!: (value: { unauthorized: true }) => void;
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('old-session');
        mocks.fetchUserProfile.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        render(<AuthProvider><Harness /></AuthProvider>);
        await userEvent.setup().click(screen.getByRole('button', { name: /sign in/i }));
        mocks.getSessionToken.mockReturnValue('new-session');
        await act(async () => { finish({ unauthorized: true }); });
        expect(screen.getByText('avi@example.com')).toBeInTheDocument();
        expect(mocks.clearAccountSession).not.toHaveBeenCalled();
    });

    it('keeps cold cached identity on network/server unavailability', async () => {
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('old-session');
        mocks.fetchUserProfile.mockResolvedValue({ unavailable: true });
        render(<AuthProvider><Harness /></AuthProvider>);
        await waitFor(() => expect(mocks.fetchUserProfile).toHaveBeenCalledTimes(1));
        expect(screen.getByText('old@example.com')).toBeInTheDocument();
        expect(mocks.clearAccountSession).not.toHaveBeenCalled();
    });

    it('finishes loading after local sign-in while cold validation is pending', async () => {
        let finish!: (value: { unauthorized: true }) => void;
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('old-session');
        mocks.fetchUserProfile.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        mocks.signInWithBackend.mockImplementation(async () => {
            mocks.getSessionToken.mockReturnValue('new-session');
            return { user: { id: 'new-user', email: 'new@example.com' }, session_token: 'new-session' };
        });
        render(<AuthProvider><Harness /></AuthProvider>);
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('true');
        await userEvent.setup().click(screen.getByRole('button', { name: /sign in/i }));
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
        expect(screen.getByText('new@example.com')).toBeInTheDocument();
        await act(async () => finish({ unauthorized: true }));
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
        expect(screen.getByText('new@example.com')).toBeInTheDocument();
    });

    it('finishes loading after local sign-out while cold validation is pending', async () => {
        let finish!: (value: { user: { id: string; email: string } }) => void;
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('old-session');
        mocks.fetchUserProfile.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        mocks.storageSignOut.mockImplementation(() => { mocks.getSessionToken.mockReturnValue(null); });
        render(<AuthProvider><Harness /></AuthProvider>);
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('true');
        await userEvent.setup().click(screen.getByRole('button', { name: /sign out/i }));
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
        expect(screen.getByText('anonymous')).toBeInTheDocument();
        await act(async () => finish({ user: { id: 'old-user', email: 'old@example.com' } }));
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
        expect(screen.getByText('anonymous')).toBeInTheDocument();
    });

    it('finishes loading after failed local sign-in while cold validation is pending', async () => {
        let finish!: (value: { user: { id: string; email: string } }) => void;
        mocks.getUserProfile.mockReturnValue({ id: 'old-user', email: 'old@example.com' });
        mocks.getSessionToken.mockReturnValue('old-session');
        mocks.fetchUserProfile.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        mocks.storageSignOut.mockImplementation(() => { mocks.getSessionToken.mockReturnValue(null); });
        mocks.signInWithBackend.mockRejectedValue(new Error('Sign-in rejected'));
        render(<AuthProvider><Harness /></AuthProvider>);
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('true');
        await userEvent.setup().click(screen.getByRole('button', { name: /sign in/i }));
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
        expect(screen.getByText('anonymous')).toBeInTheDocument();
        await act(async () => finish({ user: { id: 'old-user', email: 'old@example.com' } }));
        expect(screen.getByTestId('auth-loading')).toHaveTextContent('false');
        expect(screen.getByText('anonymous')).toBeInTheDocument();
    });

    it('returns purchases and spark display to the device wallet after a failed sign-in', async () => {
        mocks.signInWithBackend.mockRejectedValue(new Error('Sign-in rejected'));
        const refresh = vi.fn();
        window.addEventListener('refresh-sparks', refresh);
        function FailedSignInHarness() {
            const { user, signIn } = useAuth();
            return <button onClick={() => { void signIn('google', 'bad-token').catch(() => {}); }}>
                {user ? 'signed in' : 'Try sign-in'}
            </button>;
        }
        try {
            render(<AuthProvider><FailedSignInHarness /></AuthProvider>);
            await userEvent.setup().click(screen.getByRole('button', { name: 'Try sign-in' }));
            await waitFor(() => expect(mocks.iapLogOut).toHaveBeenCalledTimes(1));
            expect(mocks.storageSignOut).toHaveBeenCalledTimes(1);
            expect(mocks.identify).toHaveBeenLastCalledWith('test-device-id', { signed_in: false });
            expect(refresh).toHaveBeenCalledTimes(1);
        } finally {
            window.removeEventListener('refresh-sparks', refresh);
        }
    });
});

import { apiFetch } from '../api';
import { ACCOUNT_SESSION_ERROR_HEADER, ACCOUNT_SESSION_EXPIRED_CODE, ACCOUNT_SESSION_EXPIRED_EVENT } from '../accountSession';
import { getCheckoutPending, getDeviceId, getSavedOrganizerSession, getSessionToken, getUserProfile,
    saveOrganizerSession, setCheckoutPending, setSessionToken, setUserProfile } from '../storage';

function rejected(status = 401, marker: string | null = ACCOUNT_SESSION_EXPIRED_CODE): Response {
    return new Response(JSON.stringify({ detail: marker === ACCOUNT_SESSION_EXPIRED_CODE
        ? 'Your session has expired. Please sign in again.' : marker }), {
        status, headers: marker ? { [ACCOUNT_SESSION_ERROR_HEADER]: marker } : {},
    });
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

describe('account-session response boundary', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        vi.restoreAllMocks();
        setSessionToken('old-account-session');
        setUserProfile({ id: 'account', provider: 'google' });
    });

    it('expires a warm account once without clearing device, checkout, room or player recovery', async () => {
        const deviceId = getDeviceId();
        setCheckoutPending('synthetic-checkout');
        saveOrganizerSession({ roomCode: 'ROOM12', organizerToken: 'organizer-proof' });
        localStorage.setItem('player_session', 'player-recovery');
        sessionStorage.setItem('draft', 'unsaved-draft');
        const expired = vi.fn();
        window.addEventListener(ACCOUNT_SESSION_EXPIRED_EVENT, expired);
        const first = deferred<Response>();
        const second = deferred<Response>();
        globalThis.fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        try {
            const responses = [apiFetch('/tokens/balance'), apiFetch('/quiz-packs', { method: 'POST' })];
            first.resolve(rejected());
            second.resolve(rejected());
            await Promise.all(responses);
            expect(getSessionToken()).toBeNull();
            expect(getUserProfile()).toBeNull();
            expect(expired).toHaveBeenCalledTimes(1);
            expect(getDeviceId()).toBe(deviceId);
            expect(getCheckoutPending()).toEqual({ pending: true, sessionId: 'synthetic-checkout' });
            expect(getSavedOrganizerSession()?.organizerToken).toBe('organizer-proof');
            expect(localStorage.getItem('player_session')).toBe('player-recovery');
            expect(sessionStorage.getItem('draft')).toBe('unsaved-draft');
            expect(fetch).toHaveBeenCalledTimes(2); // No guest retry, including the write.
        } finally {
            window.removeEventListener(ACCOUNT_SESSION_EXPIRED_EVENT, expired);
        }
    });

    it.each([[401, null], [401, 'room_expired'], [403, ACCOUNT_SESSION_EXPIRED_CODE],
        [410, null], [500, ACCOUNT_SESSION_EXPIRED_CODE], [503, null]] as const)(
        'keeps account on unrelated status/marker %s %s', async (status, marker) => {
            globalThis.fetch = vi.fn().mockResolvedValue(rejected(status, marker));
            await apiFetch('/integrations/revelry/launch-token/resolve');
            expect(getSessionToken()).toBe('old-account-session');
            expect(getUserProfile()?.id).toBe('account');
        });

    it('keeps account on network failure', async () => {
        globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('offline'));
        await expect(apiFetch('/tokens/balance')).rejects.toThrow('offline');
        expect(getSessionToken()).toBe('old-account-session');
    });

    it('ignores a late expired response after a newer sign-in', async () => {
        const response = deferred<Response>();
        globalThis.fetch = vi.fn().mockReturnValue(response.promise);
        const pending = apiFetch('/tokens/balance');
        setSessionToken('new-account-session');
        setUserProfile({ id: 'new-account', provider: 'apple' });
        response.resolve(rejected());
        await pending;
        expect(getSessionToken()).toBe('new-account-session');
        expect(getUserProfile()?.id).toBe('new-account');
    });

    it.each([
        { 'X-Session-Token': 'another-session' },
        { 'x-session-token': 'another-session' },
        new Headers({ 'x-session-token': 'another-session' }),
        [['x-session-token', 'another-session']],
    ] as HeadersInit[])('does not expire an account when the request used another explicit credential (%s)', async (headers) => {
        globalThis.fetch = vi.fn().mockResolvedValue(rejected());
        await apiFetch('/tokens/balance', { headers });
        const supplied = new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers);
        expect(supplied.get('X-Session-Token')).toBe('another-session');
        expect(getSessionToken()).toBe('old-account-session');
    });

    it('preserves anonymous requests without inventing an account expiration', async () => {
        localStorage.removeItem('revelry_session_token');
        const expired = vi.fn();
        window.addEventListener(ACCOUNT_SESSION_EXPIRED_EVENT, expired);
        globalThis.fetch = vi.fn().mockResolvedValue(rejected());
        try {
            await apiFetch('/tokens/balance');
            expect(expired).not.toHaveBeenCalled();
        } finally {
            window.removeEventListener(ACCOUNT_SESSION_EXPIRED_EVENT, expired);
        }
    });
});

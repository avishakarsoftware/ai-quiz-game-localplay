import { render, screen, act, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode } from 'react';
import { AVATAR_EMOJIS } from '../../types';

// Mock react-router-dom before importing PlayerPage
const routeState = vi.hoisted(() => ({ query: '', code: '' }));
vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return { ...actual, useSearchParams: () => [new URLSearchParams(routeState.query), vi.fn()], useParams: () => ({ code: routeState.code || undefined }) };
});

vi.mock('../../components/PodiumInviteCta', () => ({
    default: () => <div data-testid="podium-invite" />,
}));

vi.mock('../../utils/sound', () => ({
    soundManager: {
        play: vi.fn(),
        vibrate: vi.fn(),
        muted: false,
        hapticsSelect: vi.fn(),
        hapticsCorrect: vi.fn(),
        hapticsWrong: vi.fn(),
    },
}));

vi.mock('../../utils/analytics', () => ({
    track: vi.fn(),
}));

vi.mock('../../components/AnimatedNumber', () => ({
    default: ({ value }: { value: number }) => <span>{value}</span>,
}));

vi.mock('../../components/Fireworks', () => ({
    default: () => <div data-testid="fireworks" />,
}));

vi.mock('../../components/BonusSplash', () => ({
    default: ({ onComplete }: { onComplete: () => void }) => (
        <div data-testid="bonus-splash">
            <button onClick={onComplete}>dismiss</button>
        </div>
    ),
}));

vi.mock('../../components/LeaderboardBarChart', () => ({
    default: () => <div data-testid="leaderboard-chart" />,
}));

class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static instances: MockWebSocket[] = [];
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    readyState = 1;
    close = vi.fn();
    send = vi.fn();
    url: string;
    constructor(url: string) {
        this.url = url;
        MockWebSocket.instances.push(this);
    }
}

vi.stubGlobal('WebSocket', MockWebSocket);

import PlayerPage from '../PlayerPage';

function getLatestWs(): MockWebSocket {
    return MockWebSocket.instances[MockWebSocket.instances.length - 1];
}

function simulateWsMessage(msg: Record<string, unknown>) {
    const ws = getLatestWs();
    act(() => { ws.onmessage?.({ data: JSON.stringify(msg) }); });
}

/** Fill in Game PIN and nickname, then click Join. Uses fireEvent (synchronous). */
function fillAndJoin(roomCode: string, nickname: string) {
    const inputs = screen.getAllByRole('textbox');
    // Game PIN input
    fireEvent.change(inputs[0], { target: { value: roomCode } });
    // Nickname input
    fireEvent.change(inputs[1], { target: { value: nickname } });
    // Click Join
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
}

describe('PlayerPage', () => {
    beforeEach(() => {
        routeState.query = '';
        routeState.code = '';
        window.history.replaceState({}, '', '/join');
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) }));
        vi.useFakeTimers();
        MockWebSocket.instances = [];
        sessionStorage.clear();
        localStorage.clear();
    });

    it('auto-rejoins a saved room under the application StrictMode wrapper', () => {
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'token' }));
        render(<StrictMode><PlayerPage /></StrictMode>);
        act(() => { vi.advanceTimersByTime(100); });
        expect(MockWebSocket.instances).toHaveLength(1);
        act(() => { getLatestWs().onopen?.(); });
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', players: [] });
        const firstSocket = getLatestWs();
        firstSocket.readyState = MockWebSocket.CLOSING;
        act(() => { window.dispatchEvent(new Event('focus')); });
        expect(MockWebSocket.instances).toHaveLength(1);
        firstSocket.readyState = 3; // WebSocket.CLOSED
        act(() => { firstSocket.onclose?.(); vi.advanceTimersByTime(2000); });
        expect(MockWebSocket.instances).toHaveLength(2);
        act(() => { getLatestWs().onopen?.(); });
        expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({
            type: 'JOIN', nickname: 'Alice', session_token: 'token',
        });
    });

    it('keeps the wake-opened managed socket and earned points when delayed autojoin fires', () => {
        routeState.query = 'session_id=managed-bob&party_id=party-bob';
        window.history.replaceState({}, '', `/join?${routeState.query}`);
        sessionStorage.setItem('localplay_session', JSON.stringify({
            roomCode: 'ROOM42', nickname: 'Bob', team: 'Blue', avatar: '🦊',
            sessionToken: 'bob-runtime', hostAppSessionId: 'managed-bob',
            hostAppContainerId: 'party-bob',
            hostAppReturnUrl: 'https://app.revelryapp.me/party/party-bob/games/join',
            savedAt: Date.now(),
        }));

        render(<PlayerPage />);
        // A browser wake can run before the mount effect's 100 ms autojoin.
        act(() => { window.dispatchEvent(new Event('pageshow')); });
        expect(MockWebSocket.instances).toHaveLength(1);
        const firstSocket = getLatestWs();
        firstSocket.readyState = MockWebSocket.CONNECTING;
        act(() => {
            for (const event of ['focus', 'pageshow', 'online', 'focus', 'pageshow', 'online']) {
                window.dispatchEvent(new Event(event));
            }
        });
        expect(MockWebSocket.instances).toHaveLength(1);
        expect(firstSocket.close).not.toHaveBeenCalled();
        firstSocket.readyState = MockWebSocket.OPEN;
        act(() => { firstSocket.onopen?.(); });
        expect(JSON.parse(firstSocket.send.mock.calls[0][0])).toMatchObject({
            type: 'JOIN', nickname: 'Bob', team: 'Blue', avatar: '🦊', session_token: 'bob-runtime',
        });
        const questionSnapshot = {
            type: 'RECONNECTED', game_type: 'quiz', state: 'QUESTION',
            session_token: 'bob-runtime', has_answered: true,
            question: { id: 1, text: 'Which option?', options: ['A', 'B', 'C', 'D'] },
            question_number: 1, total_questions: 1, time_limit: 45, time_remaining: 30,
            players: [], leaderboard: [{ nickname: 'Bob', score: 0 }],
        };
        simulateWsMessage(questionSnapshot);
        expect(screen.getByText('Answer received')).toBeInTheDocument();
        simulateWsMessage({ type: 'ANSWER_RESULT', correct: true, points: 65, streak: 1, multiplier: 1 });
        expect(screen.getByText('+65')).toBeInTheDocument();

        act(() => { vi.advanceTimersByTime(150); });
        // If a replacement was wrongly opened, model its real reconnect reply:
        // it must not erase the result already received on the accepted socket.
        if (getLatestWs() !== firstSocket) {
            act(() => { getLatestWs().onopen?.(); });
            simulateWsMessage({ ...questionSnapshot, leaderboard: [{ nickname: 'Bob', score: 65 }] });
        }
        expect.soft(MockWebSocket.instances).toHaveLength(1);
        expect.soft(firstSocket.close).not.toHaveBeenCalled();
        expect(screen.getByText('+65')).toBeInTheDocument();
    });

    it('recovers the exact managed player seat after launch expiry and keeps its return destination', () => {
        routeState.query = 'session_id=managed-1&party_id=party-1&launch_token=expired';
        window.history.replaceState({}, '', `/join?${routeState.query}`);
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: 'Red', avatar: '🐶', sessionToken: 'runtime-token', hostAppSessionId: 'managed-1', hostAppContainerId: 'party-1', hostAppReturnUrl: 'https://app.revelryapp.me/party/party-1/games/join' }));

        render(<StrictMode><PlayerPage /></StrictMode>);
        act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
        expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Alice', team: 'Red', avatar: '🐶', session_token: 'runtime-token' });
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'runtime-token', players: [] });
        expect(window.location.search).toBe('?session_id=managed-1&party_id=party-1');
        expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
        simulateWsMessage({ type: 'ROOM_CLOSED' });
        expect(screen.getByRole('button', { name: 'Back to Revelry Games' })).toBeInTheDocument();
        expect(sessionStorage.getItem('localplay_session')).toBeNull();
        expect(localStorage.getItem('localplay_session')).toBeNull();
        const count = MockWebSocket.instances.length;
        act(() => { getLatestWs().onclose?.(); vi.advanceTimersByTime(6000); });
        expect(MockWebSocket.instances).toHaveLength(count);
    });

    it.each([
        'session_id=another-session&party_id=party-1',
        'session_id=managed-1&party_id=another-party',
        'session_id=managed-1&party_id=party-1&room=NEW123',
    ])('does not recover a mismatching managed player binding (%s)', (query) => {
        routeState.query = query;
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'runtime-token', hostAppSessionId: 'managed-1', hostAppContainerId: 'party-1' }));
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(150); });
        expect(MockWebSocket.instances).toHaveLength(0);
        expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    });

    it('accepts the same managed room after normalizing a lowercase route code', () => {
        routeState.query = 'session_id=managed-1&party_id=party-1&room=room42';
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'runtime-token', hostAppSessionId: 'managed-1', hostAppContainerId: 'party-1' }));
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
        expect(getLatestWs().url).toContain('/ws/ROOM42/');
        expect(JSON.parse(getLatestWs().send.mock.calls[0][0]).session_token).toBe('runtime-token');
    });

    it.each(['not-json', 'null', '42', '"player"', '[]'])('does not treat malformed local player storage as a managed seat (%s)', (raw) => {
        routeState.query = 'session_id=managed-1&party_id=party-1';
        localStorage.setItem('localplay_session', raw);
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(150); });
        expect(MockWebSocket.instances).toHaveLength(0);
        expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
    });

    it('preserves legacy standalone recovery from local storage without host-app bindings', () => {
        routeState.query = 'room=ROOM42';
        localStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'standalone-token' }));
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
        expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Alice', session_token: 'standalone-token' });
        expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
    });

    it('does not silently reuse a managed seat from a standalone room link', () => {
        routeState.query = 'room=ROOM42';
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'managed-token', hostAppSessionId: 'managed-1', hostAppContainerId: 'party-1' }));
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(150); });
        expect(MockWebSocket.instances).toHaveLength(0);
        expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
    });

    it('accepts a legacy service resolver without inventing a party binding', async () => {
        routeState.query = 'session_id=legacy-managed&launch_token=legacy';
        window.history.replaceState({}, '', `/join?${routeState.query}`);
        vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
            ? { ok: true, json: async () => ({ session_id: 'legacy-managed', room_code: 'ROOM42', launch_context: {}, return_url: 'https://app.revelryapp.me/party/party-legacy/games/join' }) } as Response
            : { ok: false, json: async () => ({}) } as Response);
        await act(async () => { render(<PlayerPage />); });
        fireEvent.change(screen.getByTestId('player-nickname-input'), { target: { value: 'Alice' } });
        fireEvent.click(screen.getByTestId('player-join-button'));
        act(() => { getLatestWs().onopen?.(); });
        simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'legacy-runtime' });
        expect(window.location.search).toBe('?session_id=legacy-managed');
        const saved = JSON.parse(sessionStorage.getItem('localplay_session')!);
        expect(saved.hostAppSessionId).toBe('legacy-managed');
        expect(saved.hostAppContainerId || '').toBe('');
    });

    describe('managed room target binding', () => {
        it('supports the backend tokenless embed room link through join, reconnect, and saved-seat remount', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const firstPage = render(<PlayerPage />);
            expect(screen.getByPlaceholderText('Game PIN')).toHaveValue('ROOM42');
            fireEvent.change(screen.getByTestId('player-nickname-input'), { target: { value: 'Alice' } });
            fireEvent.change(screen.getByPlaceholderText('Team name (optional)'), { target: { value: 'Red Comets' } });
            fireEvent.click(screen.getByRole('button', { name: '🦊' }));
            fireEvent.click(screen.getByTestId('player-join-button'));
            expect(MockWebSocket.instances).toHaveLength(1);
            const firstSocket = getLatestWs();
            expect(firstSocket.url).toContain('/ws/ROOM42/');
            act(() => { firstSocket.onopen?.(); });
            expect(JSON.parse(firstSocket.send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Alice', team: 'Red Comets', avatar: '🦊', session_token: '' });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'public-embed-runtime' });
            const assertPublicReceipt = () => {
                for (const storage of [sessionStorage, localStorage]) {
                    const receipt = JSON.parse(storage.getItem('localplay_session')!);
                    expect(receipt).toMatchObject({ roomCode: 'ROOM42', nickname: 'Alice', team: 'Red Comets', avatar: '🦊', sessionToken: 'public-embed-runtime' });
                    expect(Object.keys(receipt).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
                }
                expect(window.location.search).toBe('?room=ROOM42&embed=1');
            };
            assertPublicReceipt();
            firstSocket.readyState = 3;
            act(() => { firstSocket.onclose?.(); vi.advanceTimersByTime(2000); });
            expect(MockWebSocket.instances).toHaveLength(2);
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Alice', team: 'Red Comets', avatar: '🦊', session_token: 'public-embed-runtime' });
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'public-embed-runtime', players: [] });
            assertPublicReceipt();

            firstPage.unmount();
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(150); });
            expect(MockWebSocket.instances).toHaveLength(3);
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Alice', team: 'Red Comets', avatar: '🦊', session_token: 'public-embed-runtime' });
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'QUESTION', session_token: 'public-embed-runtime', has_answered: true, question: { id: 1, text: 'Capital?', options: ['Paris', 'Rome'] }, time_limit: 20, time_remaining: 10 });
            expect(screen.getByText('Answer received')).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /Paris/ })).toBeNull();
            expect(getLatestWs().send.mock.calls.map(([raw]) => JSON.parse(raw)).some((message) => message.type === 'ANSWER')).toBe(false);
            assertPublicReceipt();
            expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
            simulateWsMessage({ type: 'PODIUM', leaderboard: [{ nickname: 'Alice', score: 65 }] });
            expect(screen.queryByTestId('podium-invite')).toBeNull();
        });

        describe.each([false, true])('public entry with embedded=%s', (embedded) => {
            it.each([
                { hostAppSessionId: 'foreign-session', hostAppContainerId: 'foreign-party', hostAppReturnUrl: 'https://app.revelryapp.me/party/foreign-party/games/join' },
                { hostAppContainerId: 'foreign-party' },
                { hostAppReturnUrl: 'https://app.revelryapp.me/party/foreign-party/games/join' },
                { hostAppSessionId: '' },
                { hostAppSessionId: null },
                { hostAppContainerId: '' },
                { hostAppContainerId: null },
                { hostAppReturnUrl: '' },
                { hostAppReturnUrl: null },
            ])('ignores prior scoped metadata and permits a new credentialless public join (%j)', (hostFields) => {
                routeState.query = `room=ROOM42${embedded ? '&embed=1' : ''}`;
                window.history.replaceState({}, '', `/join?${routeState.query}`);
                const expectedQuery = window.location.search;
                const receipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped player', team: 'Scoped team', avatar: '🐶', sessionToken: 'foreign-scoped-runtime', savedAt: Date.now(), ...hostFields });
                for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', receipt);
                const firstPage = render(<PlayerPage />);
                act(() => { vi.advanceTimersByTime(200); });
                expect(MockWebSocket.instances).toHaveLength(0);
                expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
                expect(screen.getByPlaceholderText('Team name (optional)')).toHaveValue('');
                fireEvent.change(screen.getByTestId('player-nickname-input'), { target: { value: 'New public player' } });
                fireEvent.change(screen.getByPlaceholderText('Team name (optional)'), { target: { value: 'Public team' } });
                fireEvent.click(screen.getByRole('button', { name: '🦊' }));
                fireEvent.click(screen.getByTestId('player-join-button'));
                expect(MockWebSocket.instances).toHaveLength(1);
                act(() => { getLatestWs().onopen?.(); });
                expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', team: 'Public team', avatar: '🦊', session_token: '' });
                expect(sessionStorage.getItem('localplay_session')).toBe(receipt);
                expect(localStorage.getItem('localplay_session')).toBe(receipt);
                simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'new-public-runtime' });
                const assertNewPublicSeat = () => {
                    for (const storage of [sessionStorage, localStorage]) {
                        const saved = JSON.parse(storage.getItem('localplay_session')!);
                        expect(saved).toMatchObject({ roomCode: 'ROOM42', nickname: 'New public player', team: 'Public team', avatar: '🦊', sessionToken: 'new-public-runtime' });
                        expect(Object.keys(saved).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
                    }
                    expect(window.location.search).toBe(expectedQuery);
                };
                assertNewPublicSeat();
                const socketCount = MockWebSocket.instances.length;
                const acceptedSocket = getLatestWs();
                acceptedSocket.readyState = 3;
                act(() => { acceptedSocket.onclose?.(); vi.advanceTimersByTime(2000); });
                expect(MockWebSocket.instances).toHaveLength(socketCount + 1);
                act(() => { getLatestWs().onopen?.(); });
                expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', team: 'Public team', avatar: '🦊', session_token: 'new-public-runtime' });
                simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'new-public-runtime', players: [] });
                assertNewPublicSeat();
                firstPage.unmount();
                render(<PlayerPage />);
                act(() => { vi.advanceTimersByTime(150); });
                expect(MockWebSocket.instances).toHaveLength(socketCount + 2);
                act(() => { getLatestWs().onopen?.(); });
                expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', team: 'Public team', avatar: '🦊', session_token: 'new-public-runtime' });
                simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'new-public-runtime', players: [] });
                assertNewPublicSeat();
            });

            it('leaves a same-nickname public join credentialless and obeys the server nickname rejection', () => {
                routeState.query = `room=ROOM42${embedded ? '&embed=1' : ''}`;
                window.history.replaceState({}, '', `/join?${routeState.query}`);
                const expectedQuery = window.location.search;
                const receipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped player', team: 'Scoped team', avatar: '🐶', sessionToken: 'foreign-scoped-runtime', hostAppSessionId: 'foreign-session', hostAppContainerId: 'foreign-party', savedAt: Date.now() });
                for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', receipt);
                render(<PlayerPage />);
                act(() => { vi.advanceTimersByTime(200); });
                expect(MockWebSocket.instances).toHaveLength(0);
                expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
                fillAndJoin('ROOM42', 'Scoped player');
                expect(MockWebSocket.instances).toHaveLength(1);
                act(() => { getLatestWs().onopen?.(); });
                expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Scoped player', session_token: '' });
                expect(sessionStorage.getItem('localplay_session')).toBe(receipt);
                simulateWsMessage({ type: 'ERROR', message: 'Nickname is taken' });
                expect(screen.getByText('That nickname is taken — try a different one.')).toBeInTheDocument();
                expect(screen.queryByText('Reconnecting...')).toBeNull();
                expect(sessionStorage.getItem('localplay_session')).toBe(receipt);
                expect(localStorage.getItem('localplay_session')).toBe(receipt);
                act(() => { getLatestWs().onclose?.(); vi.advanceTimersByTime(3000); });
                expect(MockWebSocket.instances).toHaveLength(1);
                expect(window.location.search).toBe(expectedQuery);
            });
        });

        it('restores the winning public sessionStorage seat despite a lower-priority stale scoped localStorage record', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const publicReceipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Public Alice', team: 'Red', avatar: '🦊', sessionToken: 'public-priority-runtime', savedAt: Date.now() });
            const staleScopedReceipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped Bob', team: 'Blue', avatar: '🐶', sessionToken: 'scoped-low-priority-runtime', hostAppSessionId: 'foreign-session', hostAppContainerId: 'foreign-party', savedAt: Date.now() });
            sessionStorage.setItem('localplay_session', publicReceipt);
            localStorage.setItem('localplay_session', staleScopedReceipt);
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(150); });
            expect(MockWebSocket.instances).toHaveLength(1);
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Public Alice', team: 'Red', avatar: '🦊', session_token: 'public-priority-runtime' });
            expect(sessionStorage.getItem('localplay_session')).toBe(publicReceipt);
            expect(localStorage.getItem('localplay_session')).toBe(staleScopedReceipt);
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'public-priority-runtime', players: [] });
            expect(JSON.parse(sessionStorage.getItem('localplay_session')!)).toMatchObject({ nickname: 'Public Alice', sessionToken: 'public-priority-runtime' });
            expect(JSON.parse(sessionStorage.getItem('localplay_session')!).hostAppSessionId).toBeUndefined();
            expect(window.location.search).toBe('?room=ROOM42&embed=1');
        });

        it('ignores a winning scoped receipt and public fallback until a deliberate new public join is accepted', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const scopedReceipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped Bob', team: 'Blue', avatar: '🐶', sessionToken: 'scoped-priority-runtime', hostAppSessionId: 'foreign-session', hostAppContainerId: 'foreign-party', savedAt: Date.now() });
            const publicFallback = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Public Alice', team: 'Red', avatar: '🦊', sessionToken: 'public-fallback-runtime', savedAt: Date.now() });
            sessionStorage.setItem('localplay_session', scopedReceipt);
            localStorage.setItem('localplay_session', publicFallback);
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(150); });
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
            expect(screen.getByPlaceholderText('Team name (optional)')).toHaveValue('');
            fillAndJoin('ROOM42', 'New public player');
            expect(MockWebSocket.instances).toHaveLength(1);
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: '' });
            expect(sessionStorage.getItem('localplay_session')).toBe(scopedReceipt);
            expect(localStorage.getItem('localplay_session')).toBe(publicFallback);
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'new-public-priority-runtime' });
            for (const storage of [sessionStorage, localStorage]) {
                const saved = JSON.parse(storage.getItem('localplay_session')!);
                expect(saved).toMatchObject({ roomCode: 'ROOM42', nickname: 'New public player', sessionToken: 'new-public-priority-runtime' });
                expect(Object.keys(saved).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
            }
            expect(window.location.search).toBe('?room=ROOM42&embed=1');
        });

        it('refuses the ordinary fallback credential behind a malformed scoped primary but accepts a deliberate new seat', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const scopedPrimary = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped player', team: 'Scoped team', avatar: '🐶', sessionToken: 'ignored-scoped-runtime', hostAppSessionId: null, savedAt: Date.now() });
            const publicFallback = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Fallback Alice', team: 'Fallback team', avatar: '🦊', sessionToken: 'ignored-fallback-runtime', savedAt: Date.now() });
            sessionStorage.setItem('localplay_session', scopedPrimary);
            localStorage.setItem('localplay_session', publicFallback);
            const firstPage = render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(150); });
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
            expect(screen.getByPlaceholderText('Team name (optional)')).toHaveValue('');
            fillAndJoin('ROOM42', 'Fallback Alice');
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Fallback Alice', session_token: '' });
            simulateWsMessage({ type: 'ERROR', message: 'Nickname is taken' });
            expect(screen.getByText('That nickname is taken — try a different one.')).toBeInTheDocument();
            expect(sessionStorage.getItem('localplay_session')).toBe(scopedPrimary);
            expect(localStorage.getItem('localplay_session')).toBe(publicFallback);
            act(() => { vi.advanceTimersByTime(2000); });
            expect(MockWebSocket.instances).toHaveLength(1);
            fillAndJoin('ROOM42', 'New public player');
            expect(MockWebSocket.instances).toHaveLength(2);
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: '' });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'new-own-runtime' });
            for (const storage of [sessionStorage, localStorage]) {
                const saved = JSON.parse(storage.getItem('localplay_session')!);
                expect(saved).toMatchObject({ roomCode: 'ROOM42', nickname: 'New public player', sessionToken: 'new-own-runtime' });
                expect(Object.keys(saved).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
            }
            firstPage.unmount();
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(150); });
            expect(MockWebSocket.instances).toHaveLength(3);
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: 'new-own-runtime' });
            expect(window.location.search).toBe('?room=ROOM42&embed=1');
        });

        it('warns when a blocked malformed scoped primary prevents public-seat restoration despite a successful local write', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const scopedPrimary = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped player', team: 'Scoped team', avatar: '🐶', sessionToken: 'ignored-scoped-runtime', hostAppSessionId: null, savedAt: Date.now() });
            sessionStorage.setItem('localplay_session', scopedPrimary);
            const setItem = sessionStorage.setItem.bind(sessionStorage);
            const blockedPrimary = vi.spyOn(sessionStorage, 'setItem').mockImplementation((key: string, value: string) => {
                if (key === 'localplay_session') throw new DOMException('Storage denied', 'SecurityError');
                setItem(key, value);
            });
            try {
                const firstPage = render(<PlayerPage />);
                fillAndJoin('ROOM42', 'New public player');
                act(() => { getLatestWs().onopen?.(); });
                expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: '' });
                simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'new-unpersisted-public-runtime' });
                expect(blockedPrimary).toHaveBeenCalledWith('localplay_session', expect.any(String));
                expect(sessionStorage.getItem('localplay_session')).toBe(scopedPrimary);
                expect(JSON.parse(localStorage.getItem('localplay_session')!)).toMatchObject({ nickname: 'New public player', sessionToken: 'new-unpersisted-public-runtime' });
                expect(Object.keys(JSON.parse(localStorage.getItem('localplay_session')!)).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
                expect(screen.getByTestId('player-session-persistence-warning')).toBeVisible();
                const acceptedSocket = getLatestWs();
                acceptedSocket.readyState = 3;
                act(() => { acceptedSocket.onclose?.(); vi.advanceTimersByTime(2000); });
                expect(MockWebSocket.instances).toHaveLength(2);
                act(() => { getLatestWs().onopen?.(); });
                expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: 'new-unpersisted-public-runtime' });
                simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'new-unpersisted-public-runtime', players: [] });
                expect(screen.getByTestId('player-session-persistence-warning')).toBeVisible();
                firstPage.unmount();
                render(<PlayerPage />);
                act(() => { vi.advanceTimersByTime(150); });
                expect(MockWebSocket.instances).toHaveLength(2);
                expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
                expect(screen.getByPlaceholderText('Team name (optional)')).toHaveValue('');
                expect(sessionStorage.getItem('localplay_session')).toBe(scopedPrimary);
                expect(window.location.search).toBe('?room=ROOM42&embed=1');
            } finally {
                blockedPrimary.mockRestore();
            }
        });

        it('preserves ignored scoped storage when a public room closes before accepting the new seat', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const ignoredReceipt = JSON.stringify({
                roomCode: 'ROOM42', nickname: 'Scoped player', team: 'Scoped team', avatar: '🐶',
                sessionToken: 'ignored-scoped-runtime', hostAppSessionId: 'foreign-session',
                hostAppContainerId: 'foreign-party',
                hostAppReturnUrl: 'https://app.revelryapp.me/party/foreign-party/games/join',
                savedAt: Date.now(),
            });
            for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', ignoredReceipt);
            render(<PlayerPage />);
            expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
            fillAndJoin('ROOM42', 'New public player');
            expect(MockWebSocket.instances).toHaveLength(1);
            const pendingSocket = getLatestWs();
            act(() => { pendingSocket.onopen?.(); });
            expect(JSON.parse(pendingSocket.send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: '' });
            // No JOINED_ROOM or RECONNECTED has accepted this public identity.
            simulateWsMessage({ type: 'ROOM_CLOSED', message: 'The host ended this public room.' });
            expect(sessionStorage.getItem('localplay_session')).toBe(ignoredReceipt);
            expect(localStorage.getItem('localplay_session')).toBe(ignoredReceipt);
            expect(screen.getByText('The host ended this public room.')).toBeInTheDocument();
            expect(pendingSocket.close).toHaveBeenCalledTimes(1);
            act(() => {
                pendingSocket.onclose?.();
                window.dispatchEvent(new Event('pageshow'));
                window.dispatchEvent(new Event('online'));
                vi.advanceTimersByTime(6000);
            });
            expect(MockWebSocket.instances).toHaveLength(1);
            expect(window.location.search).toBe('?room=ROOM42&embed=1');
        });

        it('clears its accepted public receipt and stops retries when that room closes', () => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const ignoredReceipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Scoped player', team: 'Scoped team', avatar: '🐶', sessionToken: 'ignored-scoped-runtime', hostAppSessionId: 'foreign-session', hostAppContainerId: 'foreign-party', savedAt: Date.now() });
            for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', ignoredReceipt);
            render(<PlayerPage />);
            fillAndJoin('ROOM42', 'New public player');
            const acceptedSocket = getLatestWs();
            act(() => { acceptedSocket.onopen?.(); });
            expect(JSON.parse(acceptedSocket.send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New public player', session_token: '' });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'new-public-runtime' });
            for (const storage of [sessionStorage, localStorage]) {
                const receipt = JSON.parse(storage.getItem('localplay_session')!);
                expect(receipt).toMatchObject({ roomCode: 'ROOM42', nickname: 'New public player', sessionToken: 'new-public-runtime' });
                expect(Object.keys(receipt).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
            }
            simulateWsMessage({ type: 'ROOM_CLOSED', message: 'The host ended this public room.' });
            expect(sessionStorage.getItem('localplay_session')).toBeNull();
            expect(localStorage.getItem('localplay_session')).toBeNull();
            expect(acceptedSocket.close).toHaveBeenCalledTimes(1);
            act(() => {
                acceptedSocket.onclose?.();
                for (const event of ['focus', 'pageshow', 'online']) window.dispatchEvent(new Event(event));
                vi.advanceTimersByTime(6000);
            });
            expect(MockWebSocket.instances).toHaveLength(1);
            expect(window.location.search).toBe('?room=ROOM42&embed=1');
        });

        it.each(['party_id', 'external_container_id'])('requires scoped authority when an explicit %s accompanies an embed room link', (partyKey) => {
            routeState.query = `room=ROOM42&embed=1&${partyKey}=party-1`;
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const receipt = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: 'Red', avatar: '🐶', sessionToken: 'public-runtime', savedAt: Date.now() });
            for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', receipt);
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(200); });
            expect(MockWebSocket.instances).toHaveLength(0);
            if (screen.queryByTestId('player-join-button')) fillAndJoin('ROOM42', 'New public player');
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(sessionStorage.getItem('localplay_session')).toBe(receipt);
            expect(localStorage.getItem('localplay_session')).toBe(receipt);
            expect(window.location.search).toBe(`?room=ROOM42&embed=1&${partyKey}=party-1`);
        });

        it.each([MockWebSocket.CONNECTING, MockWebSocket.OPEN])('keeps one socket for repeated same-target manual joins while readyState=%s', (readyState) => {
            routeState.query = 'room=ROOM42&embed=1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            render(<PlayerPage />);
            fillAndJoin('ROOM42', 'Alice');
            expect(MockWebSocket.instances).toHaveLength(1);
            const firstSocket = getLatestWs();
            firstSocket.readyState = readyState;
            if (readyState === MockWebSocket.OPEN) act(() => { firstSocket.onopen?.(); });
            for (let repeat = 0; repeat < 3; repeat += 1) fireEvent.click(screen.getByTestId('player-join-button'));
            expect(MockWebSocket.instances).toHaveLength(1);
            expect(firstSocket.close).not.toHaveBeenCalled();
            if (readyState === MockWebSocket.CONNECTING) {
                firstSocket.readyState = MockWebSocket.OPEN;
                act(() => { firstSocket.onopen?.(); });
            }
            expect(firstSocket.send).toHaveBeenCalledTimes(1);
            expect(JSON.parse(firstSocket.send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Alice', session_token: '' });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'one-public-runtime' });
            expect(JSON.parse(sessionStorage.getItem('localplay_session')!)).toMatchObject({ roomCode: 'ROOM42', nickname: 'Alice', sessionToken: 'one-public-runtime' });
        });

        it('permits deliberate standalone manual retargeting while another room socket is connecting', () => {
            routeState.query = 'room=ROOM42';
            render(<PlayerPage />);
            fillAndJoin('ROOM42', 'Alice');
            const firstSocket = getLatestWs();
            firstSocket.readyState = MockWebSocket.CONNECTING;
            fillAndJoin('OTHER9', 'Bob');
            expect(MockWebSocket.instances).toHaveLength(2);
            expect(firstSocket.close).toHaveBeenCalledTimes(1);
            expect(getLatestWs().url).toContain('/ws/OTHER9/');
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'Bob', session_token: '' });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'retargeted-public-runtime' });
            expect(JSON.parse(sessionStorage.getItem('localplay_session')!)).toMatchObject({ roomCode: 'OTHER9', nickname: 'Bob', sessionToken: 'retargeted-public-runtime' });
        });

        it('rejects a changed managed PIN before opening a foreign socket or rebinding its receipt', async () => {
            routeState.query = 'session_id=managed-1&party_id=party-1&launch_token=fresh';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const oldReceipt = JSON.stringify({
                roomCode: 'OLD123', nickname: 'Old player', team: 'Old team', avatar: '🐶',
                sessionToken: 'old-runtime', hostAppSessionId: 'old-session',
                hostAppContainerId: 'old-party', savedAt: Date.now(),
            });
            for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', oldReceipt);
            vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
                ? { ok: true, json: async () => ({ session_id: 'managed-1', external_container_id: 'party-1', room_code: 'ROOM42' }) } as Response
                : { ok: false, json: async () => ({}) } as Response);
            await act(async () => { render(<PlayerPage />); });
            expect(screen.getAllByRole('textbox')[0]).toHaveValue('ROOM42');
            // Programmatic input mutation deliberately bypasses readOnly UI.
            fillAndJoin('OTHER9', 'New player');
            expect.soft(MockWebSocket.instances).toHaveLength(0);
            // An erroneous foreign socket must not be allowed to rewrite the
            // managed receipt or consume the original launch on acceptance.
            if (MockWebSocket.instances.length) {
                act(() => { getLatestWs().onopen?.(); });
                simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'foreign-runtime' });
            }
            expect.soft(sessionStorage.getItem('localplay_session')).toBe(oldReceipt);
            expect.soft(localStorage.getItem('localplay_session')).toBe(oldReceipt);
            expect(window.location.search).toContain('launch_token=fresh');
        });

        it('refuses a mutated managed PIN before the saved-seat autojoin can open a foreign room', () => {
            routeState.query = 'session_id=managed-1&party_id=party-1';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const receipt = JSON.stringify({
                roomCode: 'ROOM42', nickname: 'Alice', team: 'Red', avatar: '🐶',
                sessionToken: 'saved-runtime', hostAppSessionId: 'managed-1',
                hostAppContainerId: 'party-1', savedAt: Date.now(),
            });
            for (const storage of [sessionStorage, localStorage]) storage.setItem('localplay_session', receipt);
            render(<PlayerPage />);
            fillAndJoin('OTHER9', 'New player');
            act(() => { vi.advanceTimersByTime(200); });
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(sessionStorage.getItem('localplay_session')).toBe(receipt);
            expect(localStorage.getItem('localplay_session')).toBe(receipt);
            expect(window.location.search).toBe('?session_id=managed-1&party_id=party-1');
            expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
        });

        it('cannot retarget an accepted managed receipt when the join form reopens after a kick', async () => {
            routeState.query = 'session_id=managed-1&party_id=party-1&launch_token=fresh';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
                ? { ok: true, json: async () => ({ session_id: 'managed-1', external_container_id: 'party-1', room_code: 'ROOM42' }) } as Response
                : { ok: false, json: async () => ({}) } as Response);
            await act(async () => { render(<PlayerPage />); });
            fillAndJoin('ROOM42', 'Alice');
            act(() => { getLatestWs().onopen?.(); });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'accepted-runtime' });
            const receipt = sessionStorage.getItem('localplay_session');
            expect(JSON.parse(receipt!)).toMatchObject({ roomCode: 'ROOM42', nickname: 'Alice', sessionToken: 'accepted-runtime', hostAppSessionId: 'managed-1' });
            expect(window.location.search).not.toContain('launch_token');
            simulateWsMessage({ type: 'KICKED' });
            fillAndJoin('OTHER9', 'New player');
            expect(MockWebSocket.instances).toHaveLength(1);
            expect(MockWebSocket.instances.every((ws) => ws.url.includes('/ws/ROOM42/'))).toBe(true);
            expect(sessionStorage.getItem('localplay_session')).toBe(receipt);
            expect(localStorage.getItem('localplay_session')).toBe(receipt);
        });

        it('still permits an ordinary standalone PIN edit without carrying the old room credential', () => {
            routeState.query = 'room=ROOM42';
            sessionStorage.setItem('localplay_session', JSON.stringify({
                roomCode: 'ROOM42', nickname: 'Alice', team: 'Red', avatar: '🐶',
                sessionToken: 'standalone-old-runtime', savedAt: Date.now(),
            }));
            render(<PlayerPage />);
            fillAndJoin('OTHER9', 'New player');
            expect(MockWebSocket.instances).toHaveLength(1);
            expect(getLatestWs().url).toContain('/ws/OTHER9/');
            act(() => { getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ type: 'JOIN', nickname: 'New player', session_token: '' });
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'standalone-new-runtime' });
            act(() => { vi.advanceTimersByTime(200); });
            expect(MockWebSocket.instances).toHaveLength(1);
            expect(JSON.parse(sessionStorage.getItem('localplay_session')!)).toMatchObject({ roomCode: 'OTHER9', nickname: 'New player', sessionToken: 'standalone-new-runtime' });
            expect(JSON.parse(sessionStorage.getItem('localplay_session')!).hostAppSessionId).toBeUndefined();
        });
    });

    describe('guarded adoption of an actual dfcb player record', () => {
        const key = 'localplay_session';
        const returnUrl = 'https://app.revelryapp.me/party/party-1/games/join';
        const fullQuery = 'session_id=managed-1&party_id=party-1&launch_token=fresh';
        const validResolve = { session_id: 'managed-1', external_container_id: 'party-1', room_code: 'ROOM42', return_url: returnUrl };

        // Exact dfcb savePlayerSession output. session_token belongs to the
        // WebSocket protocol; it is not the old browser-storage field name.
        function legacyRecord(overrides: Record<string, unknown> = {}) {
            return { roomCode: 'ROOM42', nickname: 'Alice', team: 'Red Comets', avatar: '🐶', sessionToken: 'earned-legacy-runtime', savedAt: Date.now(), ...overrides };
        }

        function storeLegacy(overrides: Record<string, unknown> = {}) {
            const payload = JSON.stringify(legacyRecord(overrides));
            sessionStorage.setItem(key, payload);
            localStorage.setItem(key, payload);
            return payload;
        }

        function setLocation(query = fullQuery) {
            routeState.query = query;
            routeState.code = '';
            window.history.replaceState({}, '', `/join?${query}`);
        }

        function mockResolver(response: Record<string, unknown> = validResolve, status = 200) {
            vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
                ? { ok: status === 200, status, json: async () => response } as Response
                : { ok: false, status: 401, json: async () => ({}) } as Response);
        }

        async function openFresh(response: Record<string, unknown> = validResolve, query = fullQuery) {
            setLocation(query);
            mockResolver(response);
            let rendered!: ReturnType<typeof render>;
            await act(async () => { rendered = render(<PlayerPage />); });
            act(() => { vi.advanceTimersByTime(200); });
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
            expect(screen.getByPlaceholderText('Team name (optional)')).toHaveValue('');
            return rendered;
        }

        function joinByNameOnly(name = 'Alice') {
            // Deliberately leave fresh team/avatar defaults untouched. Choosing
            // the old values here would hide a real migration identity loss.
            fireEvent.change(screen.getByTestId('player-nickname-input'), { target: { value: name } });
            fireEvent.click(screen.getByTestId('player-join-button'));
            act(() => { getLatestWs().onopen?.(); });
            return JSON.parse(getLatestWs().send.mock.calls[0][0]);
        }

        it.each([
            { label: 'party-bound resolver', response: validResolve, query: fullQuery, party: 'party-1' },
            { label: 'legacy service resolver', response: { session_id: 'managed-1', room_code: 'ROOM42', launch_context: {}, return_url: returnUrl }, query: 'session_id=managed-1&launch_token=fresh', party: '' },
        ])('fresh validated $label plus manual same nickname offers the existing credential and original identity', async ({ response, query, party }) => {
            const raw = storeLegacy();
            const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
            try {
                await openFresh(response, query);
                const defaultAvatar = AVATAR_EMOJIS[Math.floor(0.5 * AVATAR_EMOJIS.length)];
                expect(defaultAvatar).not.toBe('🐶');
                expect(screen.getByRole('button', { name: defaultAvatar })).toHaveStyle({ transform: 'scale(1.15)' });
                const join = joinByNameOnly();
                expect(screen.getByRole('button', { name: '🐶' })).toHaveStyle({ transform: 'scale(1.15)' });
                expect(screen.getByPlaceholderText('Team name (optional)')).toHaveValue('Red Comets');
                expect(join).toMatchObject({ type: 'JOIN', nickname: 'Alice', team: 'Red Comets', avatar: '🐶', session_token: 'earned-legacy-runtime' });
                expect(sessionStorage.getItem(key)).toBe(raw);
                expect(window.location.search).toContain('launch_token=fresh');
                simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'earned-legacy-runtime', players: [] });
                const adopted = JSON.parse(sessionStorage.getItem(key)!);
                expect(adopted).toMatchObject({ roomCode: 'ROOM42', nickname: 'Alice', team: 'Red Comets', avatar: '🐶', sessionToken: 'earned-legacy-runtime', hostAppSessionId: 'managed-1', hostAppReturnUrl: returnUrl });
                expect(adopted.hostAppContainerId || '').toBe(party);
                expect(window.location.search).not.toContain('launch_token');
            } finally { random.mockRestore(); }
        });

        it('does not offer or autojoin the old seat while the fresh resolver is still pending', async () => {
            storeLegacy();
            setLocation();
            let release!: (response: Response) => void;
            const pending = new Promise<Response>((resolve) => { release = resolve; });
            vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
                ? pending : { ok: false, json: async () => ({}) } as Response);
            render(<PlayerPage />);
            act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(500); });
            expect(screen.getByText('Opening game...')).toBeInTheDocument();
            expect(MockWebSocket.instances).toHaveLength(0);
            await act(async () => { release({ ok: true, json: async () => validResolve } as Response); });
            expect(screen.getByTestId('player-nickname-input')).toHaveValue('');
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(joinByNameOnly().session_token).toBe('earned-legacy-runtime');
        });

        it('candidate to actual dfcb writer projection to candidate requires a new validated link before preserving the same seat', async () => {
            const first = await openFresh();
            expect(joinByNameOnly().session_token).toBe('');
            simulateWsMessage({ type: 'JOINED_ROOM', game_type: 'quiz', session_token: 'one-earned-seat' });
            const bound = JSON.parse(sessionStorage.getItem(key)!);
            expect(bound.hostAppSessionId).toBe('managed-1');
            first.unmount();

            // Project exactly the six fields written by dfcb's real serializer.
            // Root's browser compatibility test runs the compiled old writer.
            const oldWriterOutput = {
                roomCode: bound.roomCode, nickname: bound.nickname, team: bound.team,
                avatar: bound.avatar, sessionToken: bound.sessionToken, savedAt: Date.now(),
            };
            for (const storage of [sessionStorage, localStorage]) storage.setItem(key, JSON.stringify(oldWriterOutput));
            expect(Object.keys(oldWriterOutput).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
            const oldCount = MockWebSocket.instances.length;
            setLocation('session_id=managed-1&party_id=party-1');
            const tokenless = render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(500); });
            expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
            expect(MockWebSocket.instances).toHaveLength(oldCount);
            tokenless.unmount();
            MockWebSocket.instances = [];

            await openFresh(validResolve, 'session_id=managed-1&party_id=party-1&launch_token=fresh-again');
            expect(joinByNameOnly().session_token).toBe('one-earned-seat');
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'one-earned-seat', players: [] });
            const readopted = JSON.parse(sessionStorage.getItem(key)!);
            expect(readopted).toMatchObject({ roomCode: oldWriterOutput.roomCode, nickname: oldWriterOutput.nickname, team: oldWriterOutput.team, avatar: oldWriterOutput.avatar, sessionToken: 'one-earned-seat', hostAppSessionId: 'managed-1', hostAppContainerId: 'party-1', hostAppReturnUrl: returnUrl });
            expect(readopted.savedAt).toBeGreaterThanOrEqual(oldWriterOutput.savedAt);
            expect(window.location.search).not.toContain('launch_token');
        });

        it.each([401, 403])('an invalid or expired fresh launch (%s) cannot bypass resolution with an old credential', async (status) => {
            storeLegacy();
            setLocation();
            mockResolver({}, status);
            await act(async () => { render(<PlayerPage />); });
            act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(6000); });
            expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
            expect(screen.queryByTestId('player-join-button')).toBeNull();
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(window.location.search).toContain('launch_token=fresh');
        });

        it.each([
            { session_id: 'another-session', external_container_id: 'party-1', room_code: 'ROOM42' },
            { session_id: 'managed-1', external_container_id: 'another-party', room_code: 'ROOM42' },
            { session_id: 'managed-1', external_container_id: 'party-1', room_code: 'ROOM42', launch_context: { external_container_id: 'another-party' } },
        ])('a resolver with mismatched requested bindings cannot enable legacy adoption (%j)', async (response) => {
            storeLegacy();
            setLocation();
            mockResolver(response);
            await act(async () => { render(<PlayerPage />); });
            act(() => { vi.advanceTimersByTime(500); });
            expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(window.location.search).toContain('launch_token=fresh');
        });

        it('does not offer a valid old token for another resolved room', async () => {
            storeLegacy({ roomCode: 'OLD123' });
            await openFresh();
            const join = joinByNameOnly();
            expect(getLatestWs().url).toContain('/ws/ROOM42/');
            expect(join.session_token).toBe('');
        });

        it('an explicit requested room mismatch cannot be overridden by matching old room metadata', async () => {
            storeLegacy();
            setLocation(`${fullQuery}&room=OTHER1`);
            mockResolver();
            await act(async () => { render(<PlayerPage />); });
            act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(500); });
            expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
            expect(MockWebSocket.instances).toHaveLength(0);
        });

        it('does not offer a valid old token when the user manually chooses another nickname', async () => {
            storeLegacy();
            await openFresh();
            expect(joinByNameOnly('Bob').session_token).toBe('');
        });

        it.each([
            { hostAppSessionId: 'another-session' },
            { hostAppContainerId: 'party-1' },
            { hostAppReturnUrl: returnUrl },
            { hostAppSessionId: 'managed-1' },
            { hostAppSessionId: 'another-session', hostAppContainerId: 'another-party' },
            { organizerId: 'not-a-dfcb-player-field' },
            { teamId: 'not-a-dfcb-player-field' },
        ])('partial, mismatched, or unknown host metadata is not a legacy adoption candidate (%j)', async (extra) => {
            storeLegacy(extra);
            await openFresh();
            expect(joinByNameOnly().session_token).toBe('');
        });

        it.each([undefined, '', '   '])('a legacy record without a usable token (%s) cannot turn nickname collision into recovery', async (sessionToken) => {
            storeLegacy({ sessionToken });
            await openFresh();
            expect(joinByNameOnly().session_token).toBe('');
            simulateWsMessage({ type: 'ERROR', message: 'Nickname is taken' });
            const count = MockWebSocket.instances.length;
            act(() => { getLatestWs().onclose?.(); vi.advanceTimersByTime(6000); });
            expect(MockWebSocket.instances).toHaveLength(count);
            expect(window.location.search).toContain('launch_token=fresh');
        });

        it.each(['missing', 'zero', 'expired', 'future'])('a %s legacy timestamp cannot qualify', async (age) => {
            const savedAt = age === 'missing' ? undefined : age === 'zero' ? 0
                : age === 'expired' ? Date.now() - 13 * 60 * 60 * 1000 : Date.now() + 60 * 1000;
            storeLegacy({ savedAt });
            await openFresh();
            expect(joinByNameOnly().session_token).toBe('');
        });

        it('a tokenless managed URL cannot adopt a metadata-free old seat', () => {
            storeLegacy();
            setLocation('session_id=managed-1&party_id=party-1');
            render(<PlayerPage />);
            act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(6000); });
            expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
            expect(MockWebSocket.instances).toHaveLength(0);
            expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
        });

        it('does not treat the offered legacy token as a newly issued RECONNECTED credential', async () => {
            storeLegacy();
            await openFresh();
            expect(joinByNameOnly().session_token).toBe('earned-legacy-runtime');
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', players: [] });
            expect(window.location.search).toContain('launch_token=fresh');
            for (const storage of [sessionStorage, localStorage]) {
                const raw = storage.getItem(key);
                const stored = raw ? JSON.parse(raw) : null;
                expect(stored?.hostAppSessionId === 'managed-1' && stored?.sessionToken === 'earned-legacy-runtime').toBe(false);
            }
        });
    });

    it.each([
        { session_id: 'managed-1', room_code: 'ROOM42', launch_context: {} },
        { session_id: 'another-session', external_container_id: 'party-1', room_code: 'ROOM42' },
        { session_id: 'managed-1', external_container_id: 'party-1', room_code: 'ROOM42', launch_context: { external_container_id: 'another-party' } },
    ])('does not join a resolver response with missing or contradictory requested bindings (%j)', async (response) => {
        routeState.query = 'session_id=managed-1&party_id=party-1&launch_token=fresh';
        vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
            ? { ok: true, json: async () => response } as Response
            : { ok: false, json: async () => ({}) } as Response);
        await act(async () => { render(<PlayerPage />); });
        expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
        expect(MockWebSocket.instances).toHaveLength(0);
        expect(sessionStorage.getItem('localplay_session')).toBeNull();
    });

    it.each(['query', 'path'])('rejects a resolved room that contradicts the explicit %s room', async (location) => {
        routeState.query = 'session_id=managed-1&party_id=party-1&launch_token=fresh';
        if (location === 'path') routeState.code = 'NEW123';
        else routeState.query += '&room=NEW123';
        vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
            ? { ok: true, json: async () => ({ session_id: 'managed-1', external_container_id: 'party-1', room_code: 'ROOM42' }) } as Response
            : { ok: false, json: async () => ({}) } as Response);
        await act(async () => { render(<PlayerPage />); });
        expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
        expect(MockWebSocket.instances).toHaveLength(0);
        expect(sessionStorage.getItem('localplay_session')).toBeNull();
    });

    it('consumes a player launch token only after a runtime seat is issued, then resumes on reload', async () => {
        routeState.query = 'session_id=managed-new&launch_token=fresh';
        window.history.replaceState({}, '', `/join?${routeState.query}`);
        vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
            ? { ok: true, json: async () => ({ session_id: 'managed-new', external_container_id: 'party-new', room_code: 'NEW123', return_url: 'https://app.revelryapp.me/party/party-new/games/join' }) } as Response
            : { ok: false, json: async () => ({}) } as Response);
        let rendered!: ReturnType<typeof render>;
        await act(async () => { rendered = render(<PlayerPage />); });
        expect(window.location.search).toContain('launch_token=fresh');
        fireEvent.change(screen.getByTestId('player-nickname-input'), { target: { value: 'Alice' } });
        fireEvent.click(screen.getByTestId('player-join-button'));
        act(() => { getLatestWs().onopen?.(); });
        expect(window.location.search).toContain('launch_token=fresh');
        simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime-token' });
        expect(window.location.search).toBe('?session_id=managed-new&party_id=party-new');
        expect(JSON.parse(sessionStorage.getItem('localplay_session')!)).toMatchObject({ hostAppSessionId: 'managed-new', hostAppContainerId: 'party-new', hostAppReturnUrl: 'https://app.revelryapp.me/party/party-new/games/join' });
        rendered.unmount();
        routeState.query = window.location.search.slice(1);
        vi.mocked(fetch).mockClear();
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
        expect(JSON.parse(getLatestWs().send.mock.calls[0][0])).toMatchObject({ nickname: 'Alice', session_token: 'issued-runtime-token' });
        expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
    });

    it('retains only terminal return metadata across reload and never reopens the closed seat', () => {
        routeState.query = 'session_id=managed-closed&party_id=party-closed';
        window.history.replaceState({}, '', `/join?${routeState.query}`);
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'runtime-token', hostAppSessionId: 'managed-closed', hostAppContainerId: 'party-closed', hostAppReturnUrl: 'https://app.revelryapp.me/party/party-closed/games/join' }));
        const rendered = render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'runtime-token', players: [] });
        simulateWsMessage({ type: 'ROOM_CLOSED' });
        rendered.unmount();
        const count = MockWebSocket.instances.length;
        vi.mocked(fetch).mockClear();

        render(<StrictMode><PlayerPage /></StrictMode>);
        act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(6000); });
        expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Back to Revelry Games' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
        expect(MockWebSocket.instances).toHaveLength(count);
        expect(sessionStorage.getItem('localplay_session')).toBeNull();
        expect(localStorage.getItem('localplay_session')).toBeNull();
        expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
        const retained = sessionStorage.getItem('localplay_host_app_return') || localStorage.getItem('localplay_host_app_return');
        expect(JSON.parse(retained!)).toMatchObject({ hostAppSessionId: 'managed-closed', hostAppContainerId: 'party-closed', hostAppReturnUrl: 'https://app.revelryapp.me/party/party-closed/games/join' });
        expect(retained).not.toContain('runtime-token');
        expect(retained).not.toContain('ROOM42');
        expect(retained).not.toContain('Alice');
    });

    it('drops a credential-bearing return destination immediately when a managed room closes', () => {
        routeState.query = 'session_id=managed-unsafe&party_id=party-unsafe';
        window.history.replaceState({}, '', `/join?${routeState.query}`);
        const saved = JSON.stringify({ roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'runtime-token', hostAppSessionId: 'managed-unsafe', hostAppContainerId: 'party-unsafe', hostAppReturnUrl: 'https://app.revelryapp.me/party/party-unsafe/games?launch_token=exchange-secret' });
        sessionStorage.setItem('localplay_session', saved);
        localStorage.setItem('localplay_session', saved);
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'runtime-token', players: [] });
        simulateWsMessage({ type: 'ROOM_CLOSED' });

        expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Back to Revelry Games' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
        for (const storage of [sessionStorage, localStorage]) {
            expect(storage.getItem('localplay_session')).toBeNull();
            expect(storage.getItem('localplay_host_app_return')).toBeNull();
        }
    });

    describe('managed seat persistence verification', () => {
        const runtimeKey = 'localplay_session';
        const warningId = 'player-session-persistence-warning';
        const warning = 'This browser could not save your seat. Keep this page open; refreshing may lose your place. Reopen the game from Revelry if needed.';
        const binding = {
            roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶',
            hostAppSessionId: 'persist-managed', hostAppContainerId: 'persist-party',
            hostAppReturnUrl: 'https://app.revelryapp.me/party/persist-party/games/join',
        };

        afterEach(() => { vi.restoreAllMocks(); });

        async function openFreshManagedPlayer() {
            routeState.query = 'session_id=persist-managed&party_id=persist-party&launch_token=fresh';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            vi.mocked(fetch).mockImplementation(async (url) => String(url).includes('launch-token/resolve')
                ? { ok: true, json: async () => ({ session_id: binding.hostAppSessionId, external_container_id: binding.hostAppContainerId, room_code: binding.roomCode, return_url: binding.hostAppReturnUrl }) } as Response
                : { ok: false, json: async () => ({}) } as Response);
            let rendered!: ReturnType<typeof render>;
            await act(async () => { rendered = render(<PlayerPage />); });
            fireEvent.change(screen.getByTestId('player-nickname-input'), { target: { value: binding.nickname } });
            fireEvent.click(screen.getByTestId('player-join-button'));
            act(() => { getLatestWs().onopen?.(); });
            return rendered;
        }

        function overrideRuntimeWrite(storage: Storage, replacement: (raw: string) => string | null) {
            const setItem = storage.setItem.bind(storage);
            vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
                if (key !== runtimeKey) return setItem(key, value);
                const changed = replacement(value);
                if (changed !== null) setItem(key, changed);
            });
        }

        function expectUnverifiedSeatRemainsOpen() {
            expect(new URLSearchParams(window.location.search).get('launch_token')).toBe('fresh');
            expect(screen.getByTestId(warningId)).toHaveTextContent(warning);
            expect(screen.getByTestId(warningId)).toHaveAttribute('role', 'status');
            expect(screen.getByRole('heading', { name: "You're in!" })).toBeInTheDocument();
            expect(getLatestWs().close).not.toHaveBeenCalled();
        }

        it.each(['SecurityError', 'QuotaExceededError'])('retains the exchange token when both runtime writes throw %s', async (name) => {
            await openFreshManagedPlayer();
            for (const storage of [sessionStorage, localStorage]) {
                overrideRuntimeWrite(storage, () => { throw new DOMException('Runtime storage denied', name); });
            }
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });
            expectUnverifiedSeatRemainsOpen();
            expect(sessionStorage.getItem(runtimeKey)).toBeNull();
            expect(localStorage.getItem(runtimeKey)).toBeNull();
        });

        it('does not treat successful writes as verified when both readbacks throw', async () => {
            await openFreshManagedPlayer();
            const rawReaders = [sessionStorage.getItem.bind(sessionStorage), localStorage.getItem.bind(localStorage)];
            for (const storage of [sessionStorage, localStorage]) {
                const getItem = storage.getItem.bind(storage);
                vi.spyOn(storage, 'getItem').mockImplementation((key) => {
                    if (key === runtimeKey) throw new DOMException('Runtime readback denied', 'SecurityError');
                    return getItem(key);
                });
            }
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });
            expectUnverifiedSeatRemainsOpen();
            for (const read of rawReaders) expect(JSON.parse(read(runtimeKey)!).sessionToken).toBe('issued-runtime');
        });

        it('retains the exchange token when writes silently do nothing and readback is null', async () => {
            await openFreshManagedPlayer();
            for (const storage of [sessionStorage, localStorage]) overrideRuntimeWrite(storage, () => null);
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });
            expectUnverifiedSeatRemainsOpen();
            expect(sessionStorage.getItem(runtimeKey)).toBeNull();
            expect(localStorage.getItem(runtimeKey)).toBeNull();
        });

        it.each(['malformed', 'token', 'party', 'session', 'room', 'nickname', 'savedAt'])('refuses %s runtime readback instead of trusting the accepted in-memory seat', async (changed) => {
            await openFreshManagedPlayer();
            for (const storage of [sessionStorage, localStorage]) {
                overrideRuntimeWrite(storage, (raw) => {
                    if (changed === 'malformed') return 'not-json';
                    const saved = JSON.parse(raw);
                    if (changed === 'token') saved.sessionToken = 'different-runtime';
                    if (changed === 'party') saved.hostAppContainerId = 'different-party';
                    if (changed === 'session') saved.hostAppSessionId = 'different-session';
                    if (changed === 'room') saved.roomCode = 'NEW123';
                    if (changed === 'nickname') saved.nickname = 'Mallory';
                    if (changed === 'savedAt') saved.savedAt -= 1;
                    return JSON.stringify(saved);
                });
            }
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });
            expectUnverifiedSeatRemainsOpen();
        });

        it('does not consume a new-session token when valid stale sessionStorage shadows verified localStorage', async () => {
            const stale = JSON.stringify({ ...binding, hostAppSessionId: 'old-managed', hostAppContainerId: 'old-party', sessionToken: 'old-runtime', savedAt: Date.now() });
            sessionStorage.setItem(runtimeKey, stale);
            await openFreshManagedPlayer();
            overrideRuntimeWrite(sessionStorage, () => { throw new DOMException('Session storage is read-only', 'SecurityError'); });
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });

            expectUnverifiedSeatRemainsOpen();
            expect(sessionStorage.getItem(runtimeKey)).toBe(stale);
            expect(JSON.parse(localStorage.getItem(runtimeKey)!)).toMatchObject({ hostAppSessionId: binding.hostAppSessionId, hostAppContainerId: binding.hostAppContainerId, sessionToken: 'issued-runtime' });
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'issued-runtime', players: [] });
            expectUnverifiedSeatRemainsOpen();
        });

        it('does not accept localStorage hidden behind a stale same-session token', async () => {
            await openFreshManagedPlayer();
            const stale = JSON.stringify({ ...binding, sessionToken: 'old-runtime', savedAt: Date.now() });
            sessionStorage.setItem(runtimeKey, stale);
            overrideRuntimeWrite(sessionStorage, () => null);
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });
            expectUnverifiedSeatRemainsOpen();
            expect(sessionStorage.getItem(runtimeKey)).toBe(stale);
            expect(JSON.parse(localStorage.getItem(runtimeKey)!).sessionToken).toBe('issued-runtime');
        });

        it.each(['session', 'local'])('consumes after exact durable readback with only %s storage available', async (available) => {
            const rendered = await openFreshManagedPlayer();
            const unavailable = available === 'session' ? localStorage : sessionStorage;
            const durable = available === 'session' ? sessionStorage : localStorage;
            overrideRuntimeWrite(unavailable, () => { throw new DOMException('Unavailable storage', 'SecurityError'); });
            const getItem = unavailable.getItem.bind(unavailable);
            vi.spyOn(unavailable, 'getItem').mockImplementation((key) => {
                if (key === runtimeKey) throw new DOMException('Unavailable storage', 'SecurityError');
                return getItem(key);
            });
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'issued-runtime' });
            expect(new URLSearchParams(window.location.search).has('launch_token')).toBe(false);
            expect(screen.queryByTestId(warningId)).toBeNull();
            expect(JSON.parse(durable.getItem(runtimeKey)!)).toMatchObject({ roomCode: binding.roomCode, nickname: binding.nickname, hostAppSessionId: binding.hostAppSessionId, hostAppContainerId: binding.hostAppContainerId, sessionToken: 'issued-runtime' });

            rendered.unmount();
            routeState.query = window.location.search.slice(1);
            vi.mocked(fetch).mockClear();
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0]).session_token).toBe('issued-runtime');
            expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('launch-token/resolve'))).toBe(false);
        });

        it('keeps a rotated reconnect token in memory without counting it as persisted, then clears terminal state', () => {
            routeState.query = 'session_id=persist-managed&party_id=persist-party&launch_token=fresh';
            window.history.replaceState({}, '', `/join?${routeState.query}`);
            const previous = JSON.stringify({ ...binding, sessionToken: 'previous-runtime', savedAt: Date.now() });
            sessionStorage.setItem(runtimeKey, previous);
            localStorage.setItem(runtimeKey, previous);
            render(<PlayerPage />);
            act(() => { vi.advanceTimersByTime(100); getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0]).session_token).toBe('previous-runtime');
            for (const storage of [sessionStorage, localStorage]) overrideRuntimeWrite(storage, () => null);
            simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', session_token: 'rotated-runtime', players: [] });
            expectUnverifiedSeatRemainsOpen();
            expect(JSON.parse(sessionStorage.getItem(runtimeKey)!).sessionToken).toBe('previous-runtime');
            expect(JSON.parse(localStorage.getItem(runtimeKey)!).sessionToken).toBe('previous-runtime');

            act(() => { getLatestWs().onclose?.(); vi.advanceTimersByTime(2000); getLatestWs().onopen?.(); });
            expect(JSON.parse(getLatestWs().send.mock.calls[0][0]).session_token).toBe('rotated-runtime');
            expect(new URLSearchParams(window.location.search).get('launch_token')).toBe('fresh');
            simulateWsMessage({ type: 'ROOM_CLOSED' });
            expect(screen.queryByTestId(warningId)).toBeNull();
            expect(screen.getByText('Game Unavailable')).toBeInTheDocument();
            expect(sessionStorage.getItem(runtimeKey)).toBeNull();
            expect(localStorage.getItem(runtimeKey)).toBeNull();
            const count = MockWebSocket.instances.length;
            act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(6000); });
            expect(MockWebSocket.instances).toHaveLength(count);
        });
    });

    it('wake reconnect cancels a scheduled retry and ignores callbacks from the replaced socket', () => {
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        const first = getLatestWs();
        act(() => { first.onopen?.(); });
        simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'token' });
        act(() => { first.onclose?.(); });
        act(() => { window.dispatchEvent(new Event('focus')); });
        const replacement = getLatestWs();
        act(() => { replacement.onopen?.(); });
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LOBBY', players: [] });
        act(() => {
            first.onclose?.();
            first.onmessage?.({ data: JSON.stringify({ type: 'KICKED' }) });
            vi.advanceTimersByTime(2500);
        });
        expect(MockWebSocket.instances).toHaveLength(2);
        expect(screen.queryByText('You joined from another device')).toBeNull();
        expect(screen.queryByText('Reconnecting...')).toBeNull();
    });

    it('keeps a kicked tab from reclaiming the active tab on wake', () => {
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        const ws = getLatestWs();
        simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'token' });
        simulateWsMessage({ type: 'KICKED' });
        act(() => { ws.onclose?.(); window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(3000); });
        expect(MockWebSocket.instances).toHaveLength(1);
        expect(screen.getByText('You joined from another device')).toBeInTheDocument();
    });

    it('does not autojoin a different room using an old room credential', () => {
        sessionStorage.setItem('localplay_session', JSON.stringify({ roomCode: 'OLD123', nickname: 'Alice', team: '', avatar: '🐶', sessionToken: 'old-token' }));
        routeState.query = 'room=NEW123';
        render(<PlayerPage />);
        act(() => { vi.advanceTimersByTime(150); });
        expect(MockWebSocket.instances).toHaveLength(0);
        fireEvent.click(screen.getByRole('button', { name: 'Join' }));
        act(() => { getLatestWs().onopen?.(); });
        expect(JSON.parse(getLatestWs().send.mock.calls[0][0]).session_token).toBe('');
    });

    it('restores podium scores and rank after refreshing', () => {
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'PODIUM', leaderboard: [{ nickname: 'Alice', score: 321 }, { nickname: 'Bob', score: 120 }], team_leaderboard: [] });
        expect(screen.getByText('321')).toBeInTheDocument();
        expect(screen.getByText('Bob')).toBeInTheDocument();
    });

    it('restores a closed round answer and ranking after refreshing', () => {
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'LEADERBOARD', answer: 1, answer_text: 'Paris', leaderboard: [{ nickname: 'Alice', score: 321 }] });
        expect(screen.getByText('Round complete')).toBeInTheDocument();
        expect(screen.getByText('Paris')).toBeInTheDocument();
        expect(screen.getByText('#1')).toBeInTheDocument();
    });

    it('does not offer a second answer after reconnecting an answered question', () => {
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        simulateWsMessage({ type: 'RECONNECTED', game_type: 'quiz', state: 'QUESTION', has_answered: true, question: { id: 1, text: 'Capital?', options: ['Paris', 'Rome'] }, time_limit: 20, time_remaining: 10 });
        expect(screen.getByText('Answer received')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Paris/ })).toBeNull();
    });

    it('clears old generic prompt content when replay starts before the new sync', () => {
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        simulateWsMessage({ type: 'GENERIC_PROMPT_SYNC', game_type: 'hot_takes', generic_prompt: { phase: 'GENERIC_CHOICE', mode: 'choice_vote', round_count: 1, prompt: { prompt: 'Old private party prompt', options: ['Yes', 'No'] } } });
        expect(screen.getByText('Old private party prompt')).toBeInTheDocument();
        simulateWsMessage({ type: 'ROOM_RESET', game_type: 'hot_takes', players: [] });
        simulateWsMessage({ type: 'GAME_STARTING', game_type: 'hot_takes' });
        expect(screen.queryByText('Old private party prompt')).toBeNull();
        expect(screen.getByText('Waiting for the room')).toBeInTheDocument();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([false, true])('shows the referral offer only on a standalone podium (embedded=%s)', (embedded) => {
        routeState.query = embedded ? 'embed=1&session_id=managed-cta&party_id=party-cta' : '';
        if (embedded) sessionStorage.setItem('localplay_session', JSON.stringify({
            roomCode: 'ROOM42', nickname: 'Alice', team: '', avatar: '🐶',
            sessionToken: 'session', hostAppSessionId: 'managed-cta',
            hostAppContainerId: 'party-cta', savedAt: Date.now(),
        }));
        render(<PlayerPage />);
        fillAndJoin('ROOM42', 'Alice');
        act(() => { getLatestWs().onopen?.(); });
        simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'session' });
        simulateWsMessage({ type: 'PODIUM', leaderboard: [{ nickname: 'Alice', score: 10 }] });
        if (embedded) expect(screen.queryByTestId('podium-invite')).toBeNull();
        else expect(screen.getByTestId('podium-invite')).toBeInTheDocument();
    });

    // --- Session Token (Fix 1) ---

    describe('Session Token', () => {
        it('getSavedSession includes sessionToken', () => {
            sessionStorage.setItem('localplay_session', JSON.stringify({
                roomCode: 'ABCD',
                nickname: 'Alice',
                team: '',
                avatar: '🐶',
                sessionToken: 'tok_123',
            }));

            const raw = sessionStorage.getItem('localplay_session');
            const session = JSON.parse(raw!);
            expect(session.sessionToken).toBe('tok_123');
        });

        it('getSavedSession returns undefined sessionToken when not set', () => {
            sessionStorage.setItem('localplay_session', JSON.stringify({
                roomCode: 'ABCD',
                nickname: 'Alice',
                team: '',
                avatar: '🐶',
            }));

            const raw = sessionStorage.getItem('localplay_session');
            const session = JSON.parse(raw!);
            expect(session.sessionToken).toBeUndefined();
        });

        it('JOIN message includes session_token from saved session', () => {
            // Set the session before rendering so getSavedSession can find it on join
            sessionStorage.setItem('localplay_session', JSON.stringify({
                roomCode: 'ABCD',
                nickname: 'Alice',
                team: '',
                avatar: '🐶',
                sessionToken: 'tok_saved',
            }));

            render(<PlayerPage />);

            // The auto-join timer fires after 100ms — advance past it
            act(() => { vi.advanceTimersByTime(150); });

            const ws = getLatestWs();
            expect(ws).toBeDefined();

            // Trigger onopen to send JOIN
            act(() => { ws.onopen?.(); });

            expect(ws.send).toHaveBeenCalled();
            const sentData = JSON.parse(ws.send.mock.calls[0][0]);
            expect(sentData.type).toBe('JOIN');
            expect(sentData.session_token).toBe('tok_saved');
        });

        it('JOINED_ROOM stores session token in sessionStorage', () => {
            render(<PlayerPage />);

            fillAndJoin('TEST', 'Bob');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            // Simulate JOINED_ROOM with session_token
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'tok_new_456' });

            const raw = sessionStorage.getItem('localplay_session');
            expect(raw).not.toBeNull();
            const session = JSON.parse(raw!);
            expect(session.sessionToken).toBe('tok_new_456');
        });
    });

    // --- Nickname is taken error ---

    describe('Nickname Taken Error', () => {
        it('nickname is taken error returns to JOIN state', () => {
            render(<PlayerPage />);

            fillAndJoin('ROOM', 'TakenName');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            // Simulate the error
            simulateWsMessage({ type: 'ERROR', message: 'Nickname is taken' });

            // Should show the friendly error on the JOIN screen
            expect(screen.getByText('That nickname is taken — try a different one.')).toBeInTheDocument();
            // Should still be on JOIN (join button visible)
            expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
        });

        it('retries instead of clearing the session when our own reconnect races "Nickname is taken"', () => {
            render(<PlayerPage />);

            // A real established session (has a sessionToken) for this room+nickname.
            sessionStorage.setItem('localplay_session', JSON.stringify({
                roomCode: 'ROOM',
                nickname: 'TakenName',
                team: '',
                avatar: '🐶',
                sessionToken: 'tok_existing_123',
            }));

            fillAndJoin('ROOM', 'TakenName');
            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            simulateWsMessage({ type: 'ERROR', message: 'Nickname is taken' });

            // Stale-connection race during our own reconnect: keep the session and
            // retry rather than bouncing the player back to JOIN.
            expect(sessionStorage.getItem('localplay_session')).not.toBeNull();
            expect(screen.getByText('Reconnecting...')).toBeInTheDocument();
        });

        it('nickname taken clears saved session', () => {
            render(<PlayerPage />);

            // Set a session to be cleared
            sessionStorage.setItem('localplay_session', JSON.stringify({
                roomCode: 'ROOM',
                nickname: 'TakenName',
                team: '',
                avatar: '🐶',
            }));

            fillAndJoin('ROOM', 'TakenName');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            simulateWsMessage({ type: 'ERROR', message: 'Nickname is taken' });

            expect(sessionStorage.getItem('localplay_session')).toBeNull();
        });
    });

    describe('Answer reveal', () => {
        it('shows the correct answer on RESULT when the player did not answer', () => {
            render(<PlayerPage />);
            fillAndJoin('ROOM', 'Eve');
            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'tok' });
            simulateWsMessage({
                type: 'QUESTION',
                question: { text: 'Capital of France?', options: ['London', 'Paris', 'Rome', 'Berlin'] },
                question_number: 1,
                total_questions: 3,
                time_limit: 20,
            });
            // Round ends without an answer from this player.
            simulateWsMessage({ type: 'QUESTION_OVER', answer: 1, answer_text: 'Paris', leaderboard: [], is_final: false });

            expect(screen.getByText("Time's up!")).toBeInTheDocument();
            const answer = screen.getByText('Paris');
            expect(answer.tagName).toBe('STRONG');
            expect(answer.parentElement?.textContent).toContain('Correct answer:');
        });
    });

    // --- 50/50 Reconnect (Fix 2) ---

    describe('50/50 Reconnect', () => {
        it('RECONNECTED with remove_indices restores hidden options', () => {
            render(<PlayerPage />);

            fillAndJoin('ROOM', 'Eve');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            // Simulate RECONNECTED with question state including remove_indices
            simulateWsMessage({
                type: 'RECONNECTED',
                session_token: 'tok_reconnect',
                state: 'QUESTION',
                question: { id: 1, text: 'What is 2+2?', options: ['1', '2', '3', '4'] },
                question_number: 1,
                total_questions: 5,
                time_limit: 15,
                remove_indices: [0, 2],
                power_ups: { double_points: true, fifty_fifty: false },
                is_bonus: false,
            });

            // Answer buttons for indices 0 and 2 should be disabled (hidden-option class)
            const answerButtons = screen.getAllByRole('button').filter(btn =>
                btn.classList.contains('answer-btn')
            );

            // Buttons at hidden indices should be disabled
            expect(answerButtons[0]).toBeDisabled();
            expect(answerButtons[2]).toBeDisabled();
            // Buttons at non-hidden indices should be enabled
            expect(answerButtons[1]).not.toBeDisabled();
            expect(answerButtons[3]).not.toBeDisabled();
        });

        it('RECONNECTED restores power_ups state', () => {
            render(<PlayerPage />);

            fillAndJoin('ROOM', 'Eve');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            // Simulate RECONNECTED with 50/50 already used but double_points still available
            simulateWsMessage({
                type: 'RECONNECTED',
                session_token: 'tok_reconnect',
                state: 'QUESTION',
                question: { id: 1, text: 'What is 2+2?', options: ['1', '2', '3', '4'] },
                question_number: 1,
                total_questions: 5,
                time_limit: 15,
                power_ups: { double_points: true, fifty_fifty: false },
                is_bonus: false,
            });

            // double_points button should exist, fifty_fifty should not
            expect(screen.getByText('2x Points')).toBeInTheDocument();
            expect(screen.queryByText('50/50')).not.toBeInTheDocument();
        });

        it('RECONNECTED stores session token', () => {
            render(<PlayerPage />);

            fillAndJoin('ROOM', 'Eve');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });

            simulateWsMessage({
                type: 'RECONNECTED',
                session_token: 'tok_reconnected_789',
                state: 'LOBBY',
                question_number: 0,
                total_questions: 5,
            });

            const raw = sessionStorage.getItem('localplay_session');
            expect(raw).not.toBeNull();
            const session = JSON.parse(raw!);
            expect(session.sessionToken).toBe('tok_reconnected_789');
        });
    });

    // --- Room Closed ---

    describe('Room Closed', () => {
        it('ROOM_CLOSED returns to JOIN with error message', () => {
            render(<PlayerPage />);

            fillAndJoin('ROOM', 'Alice');

            const ws = getLatestWs();
            act(() => { ws.onopen?.(); });
            simulateWsMessage({ type: 'JOINED_ROOM', session_token: 'tok1' });

            // Room is closed by host
            simulateWsMessage({ type: 'ROOM_CLOSED' });

            expect(screen.getByText('The host ended this game session.')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
        });
    });
});

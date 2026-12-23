import { expect, type Browser, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';

// Independent copy of the frozen recovery transport fixture. The original eight
// browser cases stay unchanged except their separately requested commerce guard.
// No backend/provider connections: all APIs and application WebSockets are mocks.
export type Json = Record<string, any>;
export type Phase = 'LOBBY' | 'QUESTION' | 'LEADERBOARD' | 'PODIUM' | 'CLOSED';
export type Identity = { nickname: string; team: string; avatar: string; token: string; points: number; launch: string };
export type Seat = Identity & { sessionId: string; partyId: string; roomCode: string; answered: boolean; score: number; attempts: number; scored: boolean };
export type Connection = { socket: WebSocketRoute; nickname?: string; closed: boolean };
export type Client = { identity: Identity; context: BrowserContext; page: Page };

export const ROOM = 'ROOM42';
export const SESSION = 'managed-session-one';
export const PARTY = 'party-one';
export const ANNOUNCEMENT = 'Mock standalone announcement';
export const QUESTION = { id: 1, text: 'Which answer belongs to this fixture?', options: ['Fixture answer A', 'Fixture answer B', 'Fixture answer C', 'Fixture answer D'] };
export const IDENTITIES: Identity[] = [
    { nickname: 'Alice QA', team: 'Red Comets', avatar: '🐶', token: 'mock-runtime-alice', points: 120, launch: 'mock-one-shot-alice' },
    { nickname: 'Bob QA', team: 'Blue Moons', avatar: '🦊', token: 'mock-runtime-bob', points: 65, launch: 'mock-one-shot-bob' },
];

export class PersistentRoom {
    readonly origin: string;
    roomCode: string = ROOM;
    sessionId: string = SESSION;
    partyId: string = PARTY;
    rotateOnReconnect: { nickname: string; token: string } | null = null;
    phase: Phase = 'LOBBY';
    seats = new Map<string, Seat>();
    active = new Map<string, Connection>();
    joins: Array<{ identity: string; message: Json; reconnect: boolean }> = [];
    answers: Array<{ identity: string; message: Json }> = [];
    violations: string[] = [];
    errors: string[] = [];
    unexpectedRequests: string[] = [];
    forbiddenManagedCommerce: string[] = [];
    externalAttempts: string[] = [];
    blockedAnalyticsAttempts: Array<{ method: string; origin: string; category: string; aborted: true }> = [];
    resolverCalls: string[] = [];
    sessionCreationAttempts: string[] = [];
    launchesExpired = false;
    legacyResolverContext = false;
    serviceResolverWithoutContext = false;
    omitIssuedToken = false;

    constructor(origin: string) { this.origin = origin; }

    returnUrl() { return `${this.origin}/qa/host-return?party_id=${this.partyId}&tab=games`; }

    currentSeats() { return [...this.seats.values()].filter((seat) => seat.sessionId === this.sessionId); }

    leaderboard() {
        return this.currentSeats().sort((a, b) => b.score - a.score).map(({ nickname, avatar, score }) => ({ nickname, avatar, score }));
    }

    roster() { return this.currentSeats().map(({ nickname, avatar }) => ({ nickname, avatar, status: 'connected' })); }

    send(connection: Connection, message: Json) {
        if (!connection.closed) connection.socket.send(JSON.stringify(message));
    }

    broadcast(message: Json) { for (const connection of this.active.values()) this.send(connection, message); }

    snapshot(seat: Seat): Json {
        return {
            type: 'RECONNECTED', game_type: 'quiz', state: this.phase, session_token: seat.token,
            players: this.roster(), leaderboard: this.leaderboard(), team_leaderboard: [],
            question_number: 1, total_questions: 1, question: QUESTION,
            time_limit: 45, time_remaining: 38, has_answered: seat.answered,
            answer: 0, answer_text: QUESTION.options[0], score: seat.score,
            power_ups: { double_points: false, fifty_fifty: false },
        };
    }

    attach(socket: WebSocketRoute, identity: Identity) {
        const connection: Connection = { socket, closed: false };
        socket.onClose(() => {
            connection.closed = true;
            if (connection.nickname && this.active.get(connection.nickname) === connection) this.active.delete(connection.nickname);
        });
        socket.onMessage((raw) => {
            let message: Json;
            try { message = JSON.parse(String(raw)); }
            catch { this.violations.push('Non-JSON client protocol message'); return; }
            if (message.type === 'PING') { this.send(connection, { type: 'PONG' }); return; }
            if (message.type === 'JOIN') {
                if (this.phase === 'CLOSED') { this.send(connection, { type: 'ERROR', message: 'Room not found' }); return; }
                if (message.nickname !== identity.nickname || message.team !== identity.team || message.avatar !== identity.avatar) {
                    this.violations.push(`${identity.nickname}: identity changed in JOIN`);
                    this.send(connection, { type: 'ERROR', message: 'Nickname is taken' });
                    return;
                }
                const saved = this.seats.get(identity.nickname);
                if (saved && message.session_token !== saved.token) {
                    this.violations.push(`${identity.nickname}: reconnect did not present its own runtime token`);
                    this.send(connection, { type: 'ERROR', message: 'Nickname is taken' });
                    return;
                }
                if (!saved && message.session_token) this.violations.push(`${identity.nickname}: first join unexpectedly supplied a runtime token`);
                if (saved && saved.sessionId !== this.sessionId) {
                    this.violations.push(`${identity.nickname}: cross-session runtime reuse`);
                    return;
                }
                if (saved && this.rotateOnReconnect?.nickname === identity.nickname) {
                    saved.token = this.rotateOnReconnect.token;
                    this.rotateOnReconnect = null;
                }
                const seat = saved || { ...identity, sessionId: this.sessionId, partyId: this.partyId, roomCode: this.roomCode, answered: false, score: 0, attempts: 0, scored: false };
                this.seats.set(identity.nickname, seat);
                connection.nickname = identity.nickname;
                this.active.set(identity.nickname, connection);
                this.joins.push({ identity: identity.nickname, message: { ...message }, reconnect: Boolean(saved) });
                this.send(connection, saved ? this.snapshot(seat) : {
                    type: 'JOINED_ROOM', game_type: 'quiz', room_code: this.roomCode,
                    session_token: this.omitIssuedToken ? '' : identity.token,
                    players: this.roster(), power_ups: { double_points: false, fifty_fifty: false },
                });
                this.broadcast({ type: 'PLAYER_JOINED', players: this.roster() });
                return;
            }
            if (message.type === 'ANSWER') {
                // Every attempt is counted BEFORE validity checks. A second
                // ANSWER is a failure, never a silently deduplicated success.
                this.answers.push({ identity: identity.nickname, message: { ...message } });
                const seat = this.seats.get(identity.nickname);
                if (seat) seat.attempts += 1;
                if (!seat || this.phase !== 'QUESTION' || seat.answered || message.answer_index !== 0) {
                    this.violations.push(`${identity.nickname}: duplicate, invalid, or out-of-phase ANSWER`);
                    this.send(connection, { type: 'ERROR', message: 'Answer rejected' });
                    return;
                }
                // Acceptance and scoring are separate transitions so reload is
                // tested both before ACK and after ANSWER_RESULT.
                seat.answered = true;
                return;
            }
            this.violations.push(`${identity.nickname}: unexpected protocol ${message.type}`);
        });
    }

    question() {
        this.phase = 'QUESTION';
        this.broadcast({ type: 'QUESTION', game_type: 'quiz', question: QUESTION, question_number: 1, total_questions: 1, time_limit: 45 });
    }

    score() {
        for (const seat of this.currentSeats()) {
            if (!seat.answered || seat.scored) throw new Error('Mock scoring requires exactly one accepted answer per seat');
            seat.score += seat.points;
            seat.scored = true;
            const connection = this.active.get(seat.nickname);
            if (connection) this.send(connection, { type: 'ANSWER_RESULT', correct: true, points: seat.points, streak: 1, multiplier: 1 });
        }
    }

    results() {
        this.phase = 'LEADERBOARD';
        this.broadcast({ type: 'QUESTION_OVER', game_type: 'quiz', answer: 0, answer_text: QUESTION.options[0], leaderboard: this.leaderboard() });
    }

    podium() {
        this.phase = 'PODIUM';
        this.broadcast({ type: 'PODIUM', game_type: 'quiz', leaderboard: this.leaderboard(), team_leaderboard: [], superlatives: [] });
    }

    close() {
        this.phase = 'CLOSED';
        this.broadcast({ type: 'ROOM_CLOSED', message: 'The host ended this game session.' });
    }

    async disconnect(nickname: string) {
        const connection = this.active.get(nickname);
        if (!connection) throw new Error('No accepted connection to interrupt');
        connection.closed = true;
        this.active.delete(nickname);
        await connection.socket.close({ code: 1001, reason: 'Mock transport interruption' });
    }

    async context(browser: Browser, identity: Identity, expectedMode: 'managed' | 'standalone'): Promise<Client> {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
        await context.route('**/*', async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== this.origin) {
                // Production builds retain gamma's analytics inputs. Every
                // external request is aborted; classify only known SDK routes
                // separately without storing project keys, queries or bodies.
                const events = url.origin === 'https://us.i.posthog.com' && request.method() === 'POST' && url.pathname === '/e/';
                const flags = url.origin === 'https://us.i.posthog.com' && request.method() === 'POST' && url.pathname === '/flags/';
                const config = url.origin === 'https://us-assets.i.posthog.com' && request.method() === 'GET' && /^\/array\/[^/]+\/config(?:\.js)?$/.test(url.pathname);
                await route.abort('blockedbyclient');
                if (events || flags || config) {
                    this.blockedAnalyticsAttempts.push({ method: request.method(), origin: url.origin, category: events ? 'events' : flags ? 'flags' : 'remote-config', aborted: true });
                } else this.externalAttempts.push(`${request.method()} ${url.origin}${url.pathname}`);
                return;
            }
            const json = (body: Json, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
            // This expectation comes from test setup, never URL state or the
            // product classifier. GET balance/entitlement/referral/badge paths
            // can provision wallets or grant rewards, so verbs do not exempt
            // them. Keep this check ahead of every allow/fulfill handler.
            const commercePath = /^\/(?:tokens?(?:\/|$)|wallet[^/]*(?:\/|$)|checkout(?:\/|$)|purchases?(?:\/|$)|entitlements?(?:\/|$)|payments?(?:\/|$)|billing(?:\/|$)|sparks?(?:\/|$)|gifts?(?:\/|$)|referrals?(?:\/|$)|achievements(?:\/|$)|stats(?:\/|$)|ads?(?:\/|$)|webhook\/(?:stripe|revenuecat)(?:\/|$))/.test(url.pathname)
                || /^\/room\/[^/]+\/invite(?:\/|$)/.test(url.pathname);
            if (expectedMode === 'managed' && commercePath) {
                this.forbiddenManagedCommerce.push(`${request.method()} ${url.pathname}`);
                await json({ detail: 'Managed contexts must never request standalone wallet/commerce APIs' }, 403);
                return;
            }
            if (url.pathname === '/qa/host-return') {
                await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Mock host return</title><h1>Returned to host party</h1>' });
                return;
            }
            if (url.pathname === '/config.json' || url.pathname === '/config/public') {
                await json({ version: 1, operations: { maintenance: false, kill_switch: false }, announcements: [{ id: 'mock-announcement', text: ANNOUNCEMENT, type: 'info', dismissible: false }], feature_flags: { show_upgrade_button: true, referral_enabled: true, gifting_enabled: true, achievements_enabled: true } });
                return;
            }
            if (url.pathname === '/catalog') { await json({ games: [{ id: 'quiz', title: 'Quiz', launchable: true }] }); return; }
            if (expectedMode === 'standalone' && request.method() === 'GET' && url.pathname === '/tokens/balance') { await json({ balance: 0, has_purchased: false, daily_bonus_available: false, cost_generate: 1, cost_room: 10 }); return; }
            if (expectedMode === 'standalone' && request.method() === 'GET' && url.pathname === '/referral/code') {
                await json({ code: 'QAONLY', share_url: `${this.origin}/?ref=QAONLY`, reward: 10 });
                return;
            }
            if (expectedMode === 'standalone' && request.method() === 'GET' && url.pathname === '/achievements') {
                await json({ badges: [], earned_count: 0 });
                return;
            }
            if (url.pathname === '/stats' && request.method() === 'GET') {
                await json({ available: true, games_hosted: 0, players_entertained: 0, distinct_games_played: 0, favorite_game_type: '', favorite_game_title: '', last_played_at: 0, by_game_type: [] });
                return;
            }
            if (url.pathname === '/integrations/revelry/launch-token/resolve') {
                this.resolverCalls.push(identity.nickname);
                if (this.launchesExpired || url.searchParams.get('launch_token') !== identity.launch) {
                    await json({ detail: 'Mock launch credential expired' }, 401);
                    return;
                }
                if (this.serviceResolverWithoutContext) {
                    // Exact older service-launched resolver contract: the
                    // session is known, but no party identity was returned.
                    await json({ session_id: this.sessionId, room_code: this.roomCode, game_type: 'quiz', return_url: this.returnUrl(), launch_context: {} });
                    return;
                }
                const launchContext = { host_app: 'revelry', external_container_type: 'party', external_container_id: this.partyId, return_url: this.returnUrl() };
                await json({ session_id: this.sessionId, room_code: this.roomCode, game_type: 'quiz', return_url: this.returnUrl(), launch_context: launchContext, ...(this.legacyResolverContext ? {} : { host_app: 'revelry', external_container_type: 'party', external_container_id: this.partyId }) });
                return;
            }
            if (request.method() !== 'GET' || /^\/(?:integrations\/revelry\/.*(?:start|sessions)|rooms|create-room|quiz\/import)(?:\/|$)/.test(url.pathname)) {
                this.sessionCreationAttempts.push(`${request.method()} ${url.pathname}`);
                await json({ detail: 'No API mutation is allowed in this transport mock' }, 405);
                return;
            }
            const staticPath = /^\/(?:@|src\/|node_modules\/|assets\/|icons\/|sounds\/|audio\/|fonts\/)/.test(url.pathname)
                || /^\/join(?:\/[^/]+)?$/.test(url.pathname)
                || /^\/(?:favicon\.[^/]+|manifest\.(?:json|webmanifest)|sw\.js)$/.test(url.pathname);
            if (staticPath) { await route.continue(); return; }
            this.unexpectedRequests.push(`${request.method()} ${url.pathname}`);
            await json({ detail: 'Unmocked path is blocked; no backend exists' }, 404);
        });
        // Never connectToServer(). Vite's local control socket gets a no-op
        // handshake so its reconnect poller cannot reload the page mid-test;
        // application sockets use only the persistent in-memory room protocol.
        await context.routeWebSocket('**/*', async (socket) => {
            const url = new URL(socket.url());
            const expectedOrigin = this.origin.replace(/^http/, 'ws');
            if (url.origin === expectedOrigin && url.pathname.startsWith(`/ws/${this.roomCode}/`)) this.attach(socket, identity);
            else if (url.origin === expectedOrigin && url.pathname === '/') {
                socket.onMessage(() => {});
                socket.send(JSON.stringify({ type: 'connected' }));
            }
            else {
                if (url.origin !== expectedOrigin) this.externalAttempts.push(`WebSocket ${url.origin}${url.pathname}`);
                await socket.close({ code: 1008, reason: 'Only the local mock room is allowed' });
            }
        });
        const page = await context.newPage();
        page.on('pageerror', (error) => this.errors.push(error.message));
        return { identity, context, page };
    }
}

export function baseOrigin(baseURL: string | undefined) {
    const url = new URL(baseURL || 'http://127.0.0.1:5173');
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Loopback-only mock browser test');
    return url.origin;
}

export async function saved(client: Client) {
    return client.page.evaluate(() => {
        const raw = sessionStorage.getItem('localplay_session') || localStorage.getItem('localplay_session');
        return raw ? JSON.parse(raw) : null;
    });
}

export function assertClean(room: PersistentRoom) {
    expect(room.violations, 'Every invalid/duplicate protocol attempt is retained').toEqual([]);
    expect(room.errors, 'Actual React page errors').toEqual([]);
    expect(room.externalAttempts, 'No external HTTP/WebSocket request is permitted').toEqual([]);
    expect(room.unexpectedRequests, 'All APIs must be explicitly mocked').toEqual([]);
    expect(room.forbiddenManagedCommerce, 'Managed contexts must never provision/read standalone wallets or commerce').toEqual([]);
    expect(room.sessionCreationAttempts, 'Reload may not create/restart a session').toEqual([]);
}

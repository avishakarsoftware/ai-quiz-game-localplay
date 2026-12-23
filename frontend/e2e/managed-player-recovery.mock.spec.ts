import { expect, test, type Browser, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Real browser reloads of the actual React app. Only HTTP/WebSocket transport
 * is mocked. Room state lives in Node and survives page destruction/reload.
 * Positive cases never seed or modify player/session storage: JOINED_ROOM issues
 * the runtime seat and the product must persist and recover it itself.
 * No backend, provider, external HTTP/WebSocket connection, or real credential.
 */
type Json = Record<string, any>;
type Phase = 'LOBBY' | 'QUESTION' | 'LEADERBOARD' | 'PODIUM' | 'CLOSED';
type Identity = { nickname: string; team: string; avatar: string; token: string; points: number; launch: string };
type Seat = Identity & { answered: boolean; score: number; attempts: number; scored: boolean };
type Connection = { socket: WebSocketRoute; nickname?: string; closed: boolean };
type Client = { identity: Identity; context: BrowserContext; page: Page };

const ROOM = 'ROOM42';
const SESSION = 'managed-session-one';
const PARTY = 'party-one';
const ANNOUNCEMENT = 'Mock standalone announcement';
const QUESTION = { id: 1, text: 'Which answer belongs to this fixture?', options: ['Fixture answer A', 'Fixture answer B', 'Fixture answer C', 'Fixture answer D'] };
const IDENTITIES: Identity[] = [
    { nickname: 'Alice QA', team: 'Red Comets', avatar: '🐶', token: 'mock-runtime-alice', points: 120, launch: 'mock-one-shot-alice' },
    { nickname: 'Bob QA', team: 'Blue Moons', avatar: '🦊', token: 'mock-runtime-bob', points: 65, launch: 'mock-one-shot-bob' },
];

class PersistentRoom {
    readonly origin: string;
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
    scoreOnNextRejoin = false;
    expectTokenlessCollision = false;
    closeBeforeJoinAck = false;
    preAcceptanceCloses = 0;
    rejectedJoins: Array<{ nickname: string; had_session_token: boolean }> = [];

    constructor(origin: string) { this.origin = origin; }

    returnUrl() { return `${this.origin}/qa/host-return?party_id=${PARTY}&tab=games`; }

    leaderboard() {
        return [...this.seats.values()].sort((a, b) => b.score - a.score).map(({ nickname, avatar, score }) => ({ nickname, avatar, score }));
    }

    roster() { return [...this.seats.values()].map(({ nickname, avatar }) => ({ nickname, avatar, status: 'connected' })); }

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
                if (this.closeBeforeJoinAck) {
                    this.preAcceptanceCloses += 1;
                    this.send(connection, { type: 'ROOM_CLOSED', message: 'The host ended the room before this new seat was accepted.' });
                    return;
                }
                const saved = this.seats.get(identity.nickname);
                if (saved && message.session_token !== saved.token) {
                    if (this.expectTokenlessCollision && !message.session_token) {
                        this.rejectedJoins.push({ nickname: String(message.nickname), had_session_token: false });
                    } else this.violations.push(`${identity.nickname}: reconnect did not present its own runtime token`);
                    this.send(connection, { type: 'ERROR', message: 'Nickname is taken' });
                    return;
                }
                if (!saved && message.session_token) this.violations.push(`${identity.nickname}: first join unexpectedly supplied a runtime token`);
                const seat = saved || { ...identity, answered: false, score: 0, attempts: 0, scored: false };
                this.seats.set(identity.nickname, seat);
                connection.nickname = identity.nickname;
                this.active.set(identity.nickname, connection);
                this.joins.push({ identity: identity.nickname, message: { ...message }, reconnect: Boolean(saved) });
                this.send(connection, saved ? this.snapshot(seat) : {
                    type: 'JOINED_ROOM', game_type: 'quiz', room_code: ROOM,
                    session_token: this.omitIssuedToken ? '' : identity.token,
                    players: this.roster(), power_ups: { double_points: false, fifty_fifty: false },
                });
                this.broadcast({ type: 'PLAYER_JOINED', players: this.roster() });
                if (saved && this.scoreOnNextRejoin) {
                    this.scoreOnNextRejoin = false;
                    this.score();
                }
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
        for (const seat of this.seats.values()) {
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

    async context(browser: Browser, identity: Identity, expectedMode: 'managed' | 'embedded-public' | 'standalone'): Promise<Client> {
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
            if (expectedMode !== 'standalone' && commercePath) {
                this.forbiddenManagedCommerce.push(`${request.method()} ${url.pathname}`);
                await json({ detail: 'Managed contexts must never request standalone wallet/commerce APIs' }, 403);
                return;
            }
            if (url.pathname === '/qa/host-return') {
                await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Mock host return</title><h1>Returned to host party</h1>' });
                return;
            }
            // Exact tokenless public player redirect emitted by backend
            // launch_session_route. This does not mint scoped credentials.
            if (request.method() === 'GET' && url.pathname === `/sessions/${SESSION}/join`) {
                const target = new URL('/join', this.origin);
                target.searchParams.set('room', ROOM);
                if (url.searchParams.get('embed') === '1') target.searchParams.set('embed', '1');
                await route.fulfill({ status: 302, headers: { Location: target.pathname + target.search, 'Cache-Control': 'no-store' }, body: '' });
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
                    await json({ session_id: SESSION, room_code: ROOM, game_type: 'quiz', return_url: this.returnUrl(), launch_context: {} });
                    return;
                }
                const launchContext = { host_app: 'revelry', external_container_type: 'party', external_container_id: PARTY, return_url: this.returnUrl() };
                await json({ session_id: SESSION, room_code: ROOM, game_type: 'quiz', return_url: this.returnUrl(), launch_context: launchContext, ...(this.legacyResolverContext ? {} : { host_app: 'revelry', external_container_type: 'party', external_container_id: PARTY }) });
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
            if (url.origin === expectedOrigin && url.pathname.startsWith(`/ws/${ROOM}/`)) this.attach(socket, identity);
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

function baseOrigin(baseURL: string | undefined) {
    const url = new URL(baseURL || 'http://127.0.0.1:5173');
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Loopback-only mock browser test');
    return url.origin;
}

async function join(client: Client, room: PersistentRoom, mode: 'managed' | 'standalone' = 'managed', extra = '') {
    const query = mode === 'managed'
        ? `session_id=${SESSION}&party_id=${PARTY}&launch_token=${client.identity.launch}${extra}`
        : `room=${ROOM}`;
    await client.page.goto(`${room.origin}/join?${query}`);
    await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
    await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
    await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
    await client.page.getByTestId('player-join-button').click();
    await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
    if (mode === 'managed') await expect.poll(() => new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
}

async function saved(client: Client) {
    return client.page.evaluate(() => {
        const raw = sessionStorage.getItem('localplay_session') || localStorage.getItem('localplay_session');
        return raw ? JSON.parse(raw) : null;
    });
}

async function assertSeat(client: Client, room: PersistentRoom, managed = true) {
    const identity = client.identity;
    expect(await saved(client)).toMatchObject({ roomCode: ROOM, nickname: identity.nickname, team: identity.team, avatar: identity.avatar, sessionToken: identity.token, ...(managed ? { hostAppSessionId: SESSION, hostAppContainerId: PARTY, hostAppReturnUrl: room.returnUrl() } : {}) });
    const last = room.joins.filter((item) => item.identity === identity.nickname).at(-1);
    expect(last?.message).toMatchObject({ nickname: identity.nickname, team: identity.team, avatar: identity.avatar, session_token: identity.token });
}

async function assertManagedChrome(page: Page) {
    await expect(page.getByTitle('Menu', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Get Sparks', exact: true })).toHaveCount(0);
    await expect(page.getByText(ANNOUNCEMENT, { exact: true })).toHaveCount(0);
    await page.evaluate(() => {
        const event = new Event('beforeinstallprompt');
        Object.assign(event, { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }), platforms: ['web'] });
        window.dispatchEvent(event);
        return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await expect(page.getByText('Install Revelry Games', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Game alerts', { exact: true })).toHaveCount(0);
}

function assertClean(room: PersistentRoom) {
    expect(room.violations, 'Every invalid/duplicate protocol attempt is retained').toEqual([]);
    expect(room.errors, 'Actual React page errors').toEqual([]);
    expect(room.externalAttempts, 'No external HTTP/WebSocket request is permitted').toEqual([]);
    expect(room.unexpectedRequests, 'All APIs must be explicitly mocked').toEqual([]);
    expect(room.forbiddenManagedCommerce, 'Managed contexts must never provision/read standalone wallets or commerce').toEqual([]);
    expect(room.sessionCreationAttempts, 'Reload may not create/restart a session').toEqual([]);
}

async function withPlayers(browser: Browser, origin: string, action: (room: PersistentRoom, clients: Client[]) => Promise<void>, options: { standalone?: boolean; legacyResolver?: boolean } = {}) {
    const room = new PersistentRoom(origin);
    room.legacyResolverContext = Boolean(options.legacyResolver);
    const clients: Client[] = [];
    try {
        for (const identity of IDENTITIES) {
            const client = await room.context(browser, identity, options.standalone ? 'standalone' : 'managed');
            clients.push(client);
            // Alice reproduces fullscreen/embed=false (no embed marker), while
            // Bob exercises the issuer's new embedded-link contract, embed=1.
            await join(client, room, options.standalone ? 'standalone' : 'managed', identity.nickname.startsWith('Bob') ? '&embed=1' : '');
        }
        expect(room.seats.size).toBe(2);
        expect(room.joins.filter((item) => !item.reconnect)).toHaveLength(2);
        await action(room, clients);
        assertClean(room);
    } finally {
        await Promise.all(clients.map((client) => client.context.close()));
    }
}

async function reloadBoth(room: PersistentRoom, clients: Client[], view: 'lobby' | 'question' | 'answered' | 'results' | 'podium', expectedScore: (identity: Identity) => number) {
    const joinsBefore = room.joins.length;
    const resolvesBefore = room.resolverCalls.length;
    const answerCountBefore = room.answers.length;
    const firstJoinCount = room.joins.filter((item) => !item.reconnect).length;
    for (const client of clients) {
        await client.page.reload({ waitUntil: 'domcontentloaded' });
        if (view === 'lobby') await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        if (view === 'question') {
            await expect(client.page.getByText(QUESTION.text, { exact: true })).toBeVisible();
            await expect(client.page.getByRole('button', { name: 'A Fixture answer A', exact: true })).toBeEnabled();
        }
        if (view === 'answered') {
            await expect(client.page.getByRole('heading', { name: 'Answer received', exact: true })).toBeVisible();
            await expect(client.page.locator('.answer-btn')).toHaveCount(0);
            await client.page.keyboard.press('Enter');
        }
        if (view === 'results') {
            await expect(client.page.getByRole('heading', { name: 'Round complete', exact: true })).toBeVisible();
            await expect(client.page.locator('.answer-btn')).toHaveCount(0);
            const rank = client.identity.nickname === IDENTITIES[0].nickname ? '#1' : '#2';
            await expect(client.page.getByText(rank, { exact: true })).toBeVisible();
            for (const identity of IDENTITIES) {
                await expect(client.page.getByText(identity.nickname, { exact: true }).first()).toBeVisible();
                await expect(client.page.getByText(String(identity.points), { exact: true }).first()).toBeVisible();
            }
        }
        if (view === 'podium') {
            await expect(client.page.getByRole('heading', { name: 'Final Results', exact: true })).toBeVisible();
            await expect(client.page.locator('.podium-1 .podium-name')).toHaveText(IDENTITIES[0].nickname);
            await expect(client.page.locator('.podium-1 .podium-score')).toHaveText(String(IDENTITIES[0].points));
            await expect(client.page.locator('.podium-2 .podium-name')).toHaveText(IDENTITIES[1].nickname);
            await expect(client.page.locator('.podium-2 .podium-score')).toHaveText(String(IDENTITIES[1].points));
        }
        await assertSeat(client, room);
        await assertManagedChrome(client.page);
        expect(room.seats.get(client.identity.nickname)?.score).toBe(expectedScore(client.identity));
    }
    expect(room.joins, 'Exactly one replacement connection per reloaded player').toHaveLength(joinsBefore + 2);
    expect(room.joins.filter((item) => !item.reconnect)).toHaveLength(firstJoinCount);
    expect(room.resolverCalls).toHaveLength(resolvesBefore);
    expect(room.answers).toHaveLength(answerCountBefore);
    expect(room.seats.size).toBe(2);
}

test('two independently joined players survive real reloads through lobby, question, accepted/scored answer, results and podium', async ({ browser, baseURL }) => {
    await withPlayers(browser, baseOrigin(baseURL), async (room, clients) => {
        room.launchesExpired = true;
        await test.step('lobby: restore both exact seats without resolving expired ingress', () => reloadBoth(room, clients, 'lobby', () => 0));
        await test.step('managed install and notification prompts remain suppressed beyond the seven-second notification timer', async () => {
            await Promise.all(clients.map((client) => client.page.waitForTimeout(7200)));
            for (const client of clients) await assertManagedChrome(client.page);
        });
        room.question();
        for (const client of clients) await expect(client.page.getByText(QUESTION.text, { exact: true })).toBeVisible();
        await test.step('unanswered: preserve the question and allow each first answer', () => reloadBoth(room, clients, 'question', () => 0));
        for (const client of clients) await client.page.getByRole('button', { name: 'A Fixture answer A', exact: true }).click();
        await expect.poll(() => room.answers.length).toBe(2);
        await test.step('accepted before ACK: reload must not offer or send another ANSWER', () => reloadBoth(room, clients, 'answered', () => 0));
        room.score();
        for (const client of clients) await expect(client.page.getByText(`+${client.identity.points}`, { exact: true })).toBeVisible();
        await test.step('scored: one score per real identity, no second ANSWER after reload', () => reloadBoth(room, clients, 'answered', (identity) => identity.points));
        room.results();
        await test.step('round results: rankings and both distinct scores survive reload', () => reloadBoth(room, clients, 'results', (identity) => identity.points));
        room.podium();
        await test.step('podium: same two players, tokens, avatars, teams and final scores', () => reloadBoth(room, clients, 'podium', (identity) => identity.points));
        for (const identity of IDENTITIES) {
            const seat = room.seats.get(identity.nickname)!;
            expect({ attempts: seat.attempts, score: seat.score, token: seat.token, team: seat.team, avatar: seat.avatar }).toEqual({ attempts: 1, score: identity.points, token: identity.token, team: identity.team, avatar: identity.avatar });
        }
        expect(room.answers.map((item) => item.identity)).toEqual(IDENTITIES.map((identity) => identity.nickname));
    });
});

for (const mismatch of ['session', 'party']) {
    test(`tokenless ${mismatch} mismatch refuses another managed seat on real reload`, async ({ browser, baseURL }) => {
        await withPlayers(browser, baseOrigin(baseURL), async (room, clients) => {
            const [alice, bob] = clients;
            const joinsBefore = room.joins.length;
            const resolvesBefore = room.resolverCalls.length;
            const query = mismatch === 'session' ? `session_id=another-session&party_id=${PARTY}` : `session_id=${SESSION}&party_id=another-party`;
            await alice.page.evaluate((query) => window.history.replaceState({}, '', `/join?${query}`), query);
            await alice.page.reload();
            await expect(alice.page.getByRole('heading', { name: 'Game Unavailable', exact: true })).toBeVisible();
            await expect(alice.page.getByTestId('player-join-button')).toHaveCount(0);
            await expect(bob.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
            expect(room.joins).toHaveLength(joinsBefore);
            expect(room.resolverCalls).toHaveLength(resolvesBefore);
            expect(room.seats.size).toBe(2);
        });
    });
}

test('ROOM_CLOSED then real tokenless reload retains Back while erasing playable and expired credentials', async ({ browser, baseURL }) => {
    await withPlayers(browser, baseOrigin(baseURL), async (room, clients) => {
        const joinsBefore = room.joins.length;
        const resolvesBefore = room.resolverCalls.length;
        room.launchesExpired = true;
        room.close();
        for (const client of clients) {
            await expect(client.page.getByRole('button', { name: 'Back to Revelry Games', exact: true })).toBeVisible();
            expect(await saved(client)).toBeNull();
            await client.page.reload();
            await expect(client.page.getByRole('heading', { name: 'Game Unavailable', exact: true })).toBeVisible();
            await expect(client.page.getByRole('button', { name: 'Back to Revelry Games', exact: true })).toBeVisible();
            await expect(client.page.getByTestId('player-join-button')).toHaveCount(0);
            await expect(client.page.locator('.answer-btn')).toHaveCount(0);
            expect(await saved(client)).toBeNull();
            const allStorage = await client.page.evaluate(() => JSON.stringify({ session: { ...sessionStorage }, local: { ...localStorage } }));
            for (const identity of IDENTITIES) {
                expect(allStorage).not.toContain(identity.token);
                expect(allStorage).not.toContain(identity.launch);
            }
            expect(new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
            await assertManagedChrome(client.page);
        }
        expect(room.joins).toHaveLength(joinsBefore);
        expect(room.resolverCalls).toHaveLength(resolvesBefore);
        await clients[0].page.getByRole('button', { name: 'Back to Revelry Games', exact: true }).click();
        await expect(clients[0].page.getByRole('heading', { name: 'Returned to host party', exact: true })).toBeVisible();
        expect(clients[0].page.url()).toBe(room.returnUrl());
    });
});

test('standalone legacy-shaped seats still recover through real JOIN and reload without managed binding', async ({ browser, baseURL }) => {
    await withPlayers(browser, baseOrigin(baseURL), async (room, clients) => {
        for (const client of clients) {
            const before = await saved(client);
            expect(before.hostAppSessionId).toBeUndefined();
            expect(before.hostAppContainerId).toBeUndefined();
            await client.page.reload();
            await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
            await assertSeat(client, room, false);
            await expect(client.page.getByTitle('Menu', { exact: true })).toBeVisible();
            await expect(client.page.getByText(ANNOUNCEMENT, { exact: true })).toBeVisible();
        }
        expect(room.resolverCalls).toHaveLength(0);
        expect(room.joins.filter((item) => !item.reconnect)).toHaveLength(2);
    }, { standalone: true });
});

test('legacy resolver container identity inside launch_context is bound and survives actual reload', async ({ browser, baseURL }) => {
    await withPlayers(browser, baseOrigin(baseURL), async (room, clients) => {
        room.launchesExpired = true;
        await reloadBoth(room, clients, 'lobby', () => 0);
    }, { legacyResolver: true });
});

test('legacy service resolver with empty launch_context recovers a real seat from session_id alone without inventing a party', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    room.serviceResolverWithoutContext = true;
    const client = await room.context(browser, IDENTITIES[0], 'managed');
    try {
        await client.page.goto(`${room.origin}/join?session_id=${SESSION}&launch_token=${client.identity.launch}`);
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        await expect.poll(() => new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
        const issued = await saved(client);
        expect(issued).toMatchObject({ roomCode: ROOM, nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar, sessionToken: client.identity.token, hostAppSessionId: SESSION, hostAppReturnUrl: room.returnUrl() });
        expect(issued.hostAppContainerId || '').toBe('');
        expect(new URL(client.page.url()).search).toBe(`?session_id=${SESSION}`);
        const resolvesBefore = room.resolverCalls.length;
        const joinsBefore = room.joins.length;
        room.launchesExpired = true;

        await client.page.reload();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        expect(await saved(client)).toMatchObject({ roomCode: ROOM, nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar, sessionToken: client.identity.token, hostAppSessionId: SESSION, hostAppReturnUrl: room.returnUrl() });
        expect((await saved(client)).hostAppContainerId || '').toBe('');
        expect(new URL(client.page.url()).search).toBe(`?session_id=${SESSION}`);
        expect(room.joins.length).toBeGreaterThan(joinsBefore);
        expect(room.joins.at(-1)).toMatchObject({ identity: client.identity.nickname, reconnect: true, message: { nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar, session_token: client.identity.token } });
        expect(room.joins.filter((item) => !item.reconnect)).toHaveLength(1);
        expect(room.seats.size).toBe(1);
        expect(room.seats.get(client.identity.nickname)?.score).toBe(0);
        expect(room.resolverCalls).toHaveLength(resolvesBefore);
        await assertManagedChrome(client.page);
        assertClean(room);
    } finally { await client.context.close(); }
});

test('a JOINED_ROOM without a usable runtime token does not consume the one-shot launch URL', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    room.omitIssuedToken = true;
    const client = await room.context(browser, IDENTITIES[0], 'managed');
    try {
        await client.page.goto(`${room.origin}/join?session_id=${SESSION}&party_id=${PARTY}&launch_token=${client.identity.launch}`);
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        expect(new URL(client.page.url()).searchParams.get('launch_token')).toBe(client.identity.launch);
        expect((await saved(client))?.sessionToken || '').toBe('');
        assertClean(room);
    } finally { await client.context.close(); }
});

// Optional operator qualification against the exact captured pre-fix build.
// Both versions execute unchanged app bundles in the same browser/storage;
// every API/socket still passes through the isolated in-memory room fixture.
async function capturedLegacySwitch(client: Client, room: PersistentRoom) {
    const directory = process.env.MANAGED_LEGACY_STATIC_DIR;
    if (!directory) throw new Error('MANAGED_LEGACY_STATIC_DIR must point to the hash-verified captured baseline.');
    const index = readFileSync(resolve(directory, 'index.html'));
    const entry = readFileSync(resolve(directory, 'assets/index-Dt1Fgoy2.js'));
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    expect(hash(index)).toBe('89b0778cafad607e1adfe22a8b019d87f39265889ba237a0ed2e72d74bee2025');
    expect(hash(entry)).toBe('1a8c2e5d8b0ae3fc78806ef780d5e32633e4f5aa9e0804b2ff0b96b512ad4bc6');
    const mode = { legacy: true };
    await client.context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (!mode.legacy || url.origin !== room.origin || route.request().method() !== 'GET') { await route.fallback(); return; }
        if (url.pathname === '/join') {
            await route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: index });
            return;
        }
        if (/^\/assets\/[^/]+\.(?:js|css|woff2)$/.test(url.pathname)) {
            // Only pre-existing captured static assets are read. No network,
            // backend, receipt rewrite, or source transformation is involved.
            const body = readFileSync(resolve(directory, url.pathname.slice(1)));
            const contentType = url.pathname.endsWith('.js') ? 'application/javascript' : url.pathname.endsWith('.css') ? 'text/css' : 'font/woff2';
            await route.fulfill({ contentType, headers: { 'Cache-Control': 'no-store' }, body });
            return;
        }
        await route.fallback();
    });
    return mode;
}

async function freshManualJoin(client: Client, room: PersistentRoom, selectIdentity = true) {
    await client.page.goto(`${room.origin}/join?session_id=${SESSION}&party_id=${PARTY}&launch_token=${client.identity.launch}`);
    await expect(client.page.getByTestId('player-nickname-input')).toBeVisible();
    await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
    if (selectIdentity) {
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
    } else await expect(client.page.getByPlaceholder('Team name (optional)')).toHaveValue('');
    await client.page.getByTestId('player-join-button').click();
}

async function earnSingleSeat(client: Client, room: PersistentRoom) {
    room.question();
    await client.page.getByRole('button', { name: 'A Fixture answer A', exact: true }).click();
    await expect.poll(() => room.answers.length).toBe(1);
    room.score();
    await expect(client.page.getByText(`+${client.identity.points}`, { exact: true })).toBeVisible();
    room.results();
    await expect(client.page.getByRole('heading', { name: 'Correct!', exact: true })).toBeVisible();
    await expect(client.page.getByText('#1', { exact: true })).toBeVisible();
}

for (const firstVersion of ['captured legacy', 'candidate then captured legacy'] as const) {
    test(`${firstVersion} earned seat migrates only through a fresh launch and manual same-name JOIN`, async ({ browser, baseURL }) => {
        test.skip(!process.env.MANAGED_LEGACY_STATIC_DIR, 'Requires the separately hash-verified captured production frontend.');
        const room = new PersistentRoom(baseOrigin(baseURL));
        const client = await room.context(browser, IDENTITIES[0], 'managed');
        try {
            const mode = await capturedLegacySwitch(client, room);
            mode.legacy = firstVersion === 'captured legacy';
            await freshManualJoin(client, room);
            await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
            if (firstVersion === 'candidate then captured legacy') {
                expect(await saved(client)).toMatchObject({ roomCode: ROOM, nickname: client.identity.nickname, sessionToken: client.identity.token, hostAppSessionId: SESSION, hostAppContainerId: PARTY });
                mode.legacy = true;
                await freshManualJoin(client, room);
                await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
            }
            await earnSingleSeat(client, room);
            const legacy = await saved(client);
            expect(Object.keys(legacy).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
            expect(legacy).toMatchObject({ roomCode: ROOM, nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar, sessionToken: client.identity.token });
            const joinsBefore = room.joins.length;
            const resolvesBefore = room.resolverCalls.length;
            mode.legacy = false;
            // The user supplies only the same nickname. Recover the old team
            // and avatar from the validated legacy receipt after that action.
            await freshManualJoin(client, room, false);
            await expect(client.page.getByRole('heading', { name: 'Round complete', exact: true })).toBeVisible();
            await expect.poll(() => new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
            await assertSeat(client, room);
            expect(room.joins.length).toBeGreaterThan(joinsBefore);
            expect(room.joins.at(-1)?.reconnect).toBe(true);
            expect(room.resolverCalls.length).toBeGreaterThan(resolvesBefore);
            expect(room.joins.filter((item) => !item.reconnect)).toHaveLength(1);
            expect(room.seats.size).toBe(1);
            expect(room.seats.get(client.identity.nickname)?.score).toBe(client.identity.points);
            expect(room.answers).toHaveLength(1);
            room.launchesExpired = true;
            const tokenlessResolves = room.resolverCalls.length;
            await client.page.reload();
            await expect(client.page.getByRole('heading', { name: 'Round complete', exact: true })).toBeVisible();
            await assertSeat(client, room);
            expect(room.resolverCalls).toHaveLength(tokenlessResolves);
            expect(room.answers).toHaveLength(1);
            await assertManagedChrome(client.page);
            assertClean(room);
        } finally { await client.context.close(); }
    });
}


test('wake before delayed autojoin keeps exactly one native socket and the earned score acknowledgement', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const client = await room.context(browser, IDENTITIES[1], 'managed');
    try {
        await join(client, room);
        room.question();
        await client.page.getByRole('button', { name: 'A Fixture answer A', exact: true }).click();
        await expect.poll(() => room.answers.length).toBe(1);
        // On reload the server validates the existing credential, returns its
        // snapshot and immediately scores the already accepted answer. A late
        // duplicate connection must not replace that received acknowledgement.
        room.scoreOnNextRejoin = true;
        const joinsBefore = room.joins.length;
        await client.context.addInitScript(() => {
            const observed = window as unknown as { __wakeRaceSockets: Array<{ id: number; closed: boolean; openedDuringWake: boolean; frames: Array<{ type: string; points?: number; score?: number }> }>; __wakeRaceSent?: boolean; __wakeRaceBoundary?: boolean };
            observed.__wakeRaceSockets = [];
            let lastWakeEvent: Event | null = null;
            for (const event of ['pageshow', 'focus']) window.addEventListener(event, (wake) => {
                lastWakeEvent = wake;
            }, { capture: true });
            const Native = window.WebSocket;
            window.WebSocket = class extends Native {
                constructor(url: string | URL, protocols?: string | string[]) {
                    super(url, protocols);
                    const record = { id: observed.__wakeRaceSockets.length + 1, closed: false, openedDuringWake: Boolean(lastWakeEvent && lastWakeEvent.eventPhase !== Event.NONE), frames: [] as Array<{ type: string; points?: number; score?: number }> };
                    observed.__wakeRaceSockets.push(record);
                    this.addEventListener('close', () => { record.closed = true; });
                    this.addEventListener('message', (event) => {
                        try {
                            const message = JSON.parse(String(event.data));
                            record.frames.push({ type: String(message.type), ...(typeof message.points === 'number' ? { points: message.points } : {}), ...(typeof message.score === 'number' ? { score: message.score } : {}) });
                        } catch { /* Only retain safe protocol metadata. */ }
                    });
                }
            };
            const observer = new MutationObserver(() => {
                if (!document.querySelector('[data-testid="player-join-button"]')) return;
                observer.disconnect();
                // The first rendered restored form precedes the delayed join.
                // A real browser frame gives React's passive effects time to
                // install the normal wake listener, well before its100ms timer.
                requestAnimationFrame(() => {
                    window.dispatchEvent(new Event('pageshow'));
                    observed.__wakeRaceSent = true;
                    setTimeout(() => { observed.__wakeRaceBoundary = true; }, 200);
                });
            });
            observer.observe(document, { childList: true, subtree: true });
        });
        await client.page.reload({ waitUntil: 'domcontentloaded' });
        await client.page.waitForFunction(() => (window as unknown as { __wakeRaceSent: boolean; __wakeRaceBoundary: boolean }).__wakeRaceSent && (window as unknown as { __wakeRaceBoundary: boolean }).__wakeRaceBoundary);
        await expect(client.page.getByText('+65', { exact: true })).toBeVisible();
        const sockets = await client.page.evaluate(() => (window as unknown as { __wakeRaceSockets: Array<{ id: number; closed: boolean; openedDuringWake: boolean; frames: Array<{ type: string; points?: number; score?: number }> }> }).__wakeRaceSockets);
        expect(sockets).toHaveLength(1);
        expect(sockets[0].openedDuringWake, 'The real wake handler must win before delayed autojoin').toBe(true);
        expect(sockets[0].closed).toBe(false);
        expect(sockets[0].frames.filter((frame) => frame.type === 'RECONNECTED')).toHaveLength(1);
        expect(sockets[0].frames.filter((frame) => frame.type === 'ANSWER_RESULT')).toEqual([{ type: 'ANSWER_RESULT', points: 65 }]);
        expect(room.joins).toHaveLength(joinsBefore + 1);
        expect(room.joins.at(-1)).toMatchObject({ reconnect: true, message: { session_token: client.identity.token, team: client.identity.team, avatar: client.identity.avatar } });
        expect(room.answers).toHaveLength(1);
        expect(room.seats.size).toBe(1);
        expect(room.seats.get(client.identity.nickname)?.score).toBe(65);
        await test.info().attach('wake-socket-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ sockets, accepted_joins_after_reload: room.joins.length - joinsBefore, answers: room.answers.length, earned_score: room.seats.get(client.identity.nickname)?.score }, null, 2)) });
        assertClean(room);
    } finally { await client.context.close(); }
});


test('edited managed PIN cannot open a foreign room or consume the validated launch', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const client = await room.context(browser, IDENTITIES[0], 'managed');
    try {
        await client.context.addInitScript(() => {
            const observed = window as unknown as { __managedSocketTargets: string[] };
            observed.__managedSocketTargets = [];
            const Native = window.WebSocket;
            window.WebSocket = class extends Native {
                constructor(url: string | URL, protocols?: string | string[]) {
                    super(url, protocols);
                    observed.__managedSocketTargets.push(new URL(String(url), window.location.href).pathname);
                }
            };
        });
        await client.page.goto(`${room.origin}/join?session_id=${SESSION}&party_id=${PARTY}&launch_token=${client.identity.launch}`);
        const pin = client.page.getByPlaceholder('Game PIN', { exact: true });
        await expect(pin).toHaveValue(ROOM);
        // Exercise the dispatch invariant even if the managed control is read
        // only. A DOM restriction alone must not attest an arbitrary target.
        await pin.evaluate((element: HTMLInputElement) => { element.readOnly = false; });
        await pin.fill('OTHER9');
        await client.page.getByTestId('player-nickname-input').fill('Different QA');
        await client.page.getByTestId('player-join-button').click();
        await client.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const targets = await client.page.evaluate(() => (window as unknown as { __managedSocketTargets: string[] }).__managedSocketTargets);
        expect(targets).toEqual([]);
        expect(room.joins).toHaveLength(0);
        expect(room.seats.size).toBe(0);
        expect(await saved(client)).toBeNull();
        const stores = await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')]);
        expect(stores).toEqual([null, null]);
        expect(new URL(client.page.url()).searchParams.get('launch_token')).toBe(client.identity.launch);
        await test.info().attach('managed-target-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ attempted_socket_paths: targets, accepted_joins: room.joins.length, receipts_unchanged: true, launch_retained: true })) });
        assertClean(room);
    } finally { await client.context.close(); }
});


async function assertPublicEmbeddedReceipt(client: Client) {
    const receipt = await saved(client);
    expect(Object.keys(receipt).sort()).toEqual(['avatar', 'nickname', 'roomCode', 'savedAt', 'sessionToken', 'team']);
    expect(receipt).toMatchObject({ roomCode: ROOM, nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar, sessionToken: client.identity.token });
    expect(new URL(client.page.url()).search).toBe(`?room=${ROOM}&embed=1`);
    const sidecars = await client.page.evaluate(() => [sessionStorage.getItem('localplay_host_app_return'), localStorage.getItem('localplay_host_app_return')]);
    expect(sidecars).toEqual([null, null]);
}

test('actual tokenless backend embedded redirect preserves an earned public seat across disconnect and real reloads without scoped metadata or wallet calls', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const client = await room.context(browser, IDENTITIES[0], 'embedded-public');
    try {
        await client.page.goto(`${room.origin}/sessions/${SESSION}/join?embed=1`);
        await expect(client.page.getByPlaceholder('Game PIN', { exact: true })).toHaveValue(ROOM);
        await expect(client.page.getByTestId('player-nickname-input')).toHaveValue('');
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        expect(room.joins).toHaveLength(1);
        expect(room.joins[0].message.session_token).toBe('');
        await assertPublicEmbeddedReceipt(client);
        await assertManagedChrome(client.page);

        const original = room.active.get(client.identity.nickname);
        expect(original).toBeTruthy();
        await original!.socket.close({ code: 1012, reason: 'Isolated reconnect qualification' });
        await expect.poll(() => room.joins.length).toBe(2);
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        expect(room.joins.at(-1)).toMatchObject({ reconnect: true, message: { session_token: client.identity.token, nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar } });
        await assertPublicEmbeddedReceipt(client);
        await client.page.reload();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        await assertPublicEmbeddedReceipt(client);

        room.question();
        await client.page.getByRole('button', { name: 'A Fixture answer A', exact: true }).click();
        await expect.poll(() => room.answers.length).toBe(1);
        room.score();
        await expect(client.page.getByText('+120', { exact: true })).toBeVisible();
        room.results();
        await client.page.reload();
        await expect(client.page.getByRole('heading', { name: 'Round complete', exact: true })).toBeVisible();
        expect(room.seats.get(client.identity.nickname)?.score).toBe(120);
        expect(room.answers).toHaveLength(1);
        room.podium();
        await expect(client.page.getByRole('heading', { name: 'Final Results', exact: true })).toBeVisible();
        await client.page.reload();
        await expect(client.page.getByRole('heading', { name: 'Final Results', exact: true })).toBeVisible();
        await expect(client.page.locator('.podium-1 .podium-score')).toHaveText('120');
        await assertPublicEmbeddedReceipt(client);
        await assertManagedChrome(client.page);
        expect(room.seats.size).toBe(1);
        expect(room.joins.filter((item) => !item.reconnect)).toHaveLength(1);
        expect(room.answers).toHaveLength(1);
        expect(room.resolverCalls).toEqual([]);
        await test.info().attach('embedded-public-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ final_query: new URL(client.page.url()).search, accepted_joins: room.joins.length, first_joins: room.joins.filter((item) => !item.reconnect).length, answers: room.answers.length, earned_score: room.seats.get(client.identity.nickname)?.score, scoped_resolver_calls: room.resolverCalls.length, forbidden_wallet_calls: room.forbiddenManagedCommerce.length, receipt_fields: Object.keys(await saved(client)).sort() })) });
        room.close();
        await expect(client.page.getByRole('heading', { name: 'Game Unavailable', exact: true })).toBeVisible();
        expect(await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')])).toEqual([null, null]);
        await test.info().attach('embedded-public-own-close-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ own_seat_was_accepted: true, post_acceptance_room_close_cleared_both_receipts: true, earned_score_preserved_server_side: room.seats.get(client.identity.nickname)?.score === 120, answers: room.answers.length })) });
        assertClean(room);
    } finally { await client.context.close(); }
});

test('public embedded entry ignores a prior scoped receipt, refuses credentialless nickname takeover, and permits a deliberately new public seat', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    // This private identity object may change only when this test's user
    // deliberately chooses a new public nickname. Existing server seats copy
    // their identity/token and are never rewritten or adopted by the client.
    const client = await room.context(browser, { ...IDENTITIES[0] }, 'embedded-public');
    try {
        await join(client, room);
        const priorNickname = client.identity.nickname;
        const priorToken = client.identity.token;
        const originalStores = await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')]);
        expect(await saved(client)).toMatchObject({ hostAppSessionId: SESSION, hostAppContainerId: PARTY, sessionToken: priorToken });
        const joinsBefore = room.joins.length;
        const resolvesBefore = room.resolverCalls.length;
        await client.page.goto(`${room.origin}/sessions/${SESSION}/join?embed=1`);
        await expect(client.page.getByTestId('player-nickname-input')).toHaveValue('');
        await expect(client.page.getByPlaceholder('Team name (optional)')).toHaveValue('');
        expect(room.joins).toHaveLength(joinsBefore);
        expect(await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')])).toEqual(originalStores);

        room.expectTokenlessCollision = true;
        await client.page.getByTestId('player-nickname-input').fill(priorNickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByText('That nickname is taken — try a different one.', { exact: true })).toBeVisible();
        expect(room.rejectedJoins).toEqual([{ nickname: priorNickname, had_session_token: false }]);
        expect(room.joins).toHaveLength(joinsBefore);
        expect(await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')])).toEqual(originalStores);

        Object.assign(client.identity, { ...IDENTITIES[1], nickname: 'Fresh Public QA', token: 'mock-issued-new-public-runtime' });
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        expect(room.joins.at(-1)).toMatchObject({ reconnect: false, message: { nickname: client.identity.nickname, session_token: '' } });
        await assertPublicEmbeddedReceipt(client);
        await client.page.reload();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        expect(room.joins.at(-1)).toMatchObject({ reconnect: true, message: { nickname: client.identity.nickname, session_token: client.identity.token } });
        await assertPublicEmbeddedReceipt(client);
        expect(room.joins.slice(joinsBefore).every((item) => item.message.session_token !== priorToken)).toBe(true);
        expect(room.seats.size).toBe(2);
        expect(room.seats.get(priorNickname)?.token).toBe(priorToken);
        expect(room.resolverCalls).toHaveLength(resolvesBefore);
        await assertManagedChrome(client.page);
        await test.info().attach('public-prior-scoped-receipt-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ no_auto_adoption: true, prior_token_forwarded: false, credentialless_collision_rejected: room.rejectedJoins.length === 1, new_public_seat_issued: true, new_own_token_reloaded: true, server_seats: room.seats.size, forbidden_wallet_calls: room.forbiddenManagedCommerce.length })) });
        assertClean(room);
    } finally { await client.context.close(); }
});

test('malformed scoped primary cannot expose a valid ordinary fallback token during a public same-name join', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const client = await room.context(browser, { ...IDENTITIES[0] }, 'embedded-public');
    try {
        await client.page.goto(`${room.origin}/sessions/${SESSION}/join?embed=1`);
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        await assertPublicEmbeddedReceipt(client);
        await client.page.evaluate(() => {
            const issued = JSON.parse(localStorage.getItem('localplay_session')!);
            // Negative corruption only. The ordinary fallback token was earned
            // from JOINED_ROOM, never seeded or invented by the test.
            sessionStorage.setItem('localplay_session', JSON.stringify({ ...issued, hostAppContainerId: null }));
        });
        const priorStores = await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')]);
        const joinsBefore = room.joins.length;
        room.expectTokenlessCollision = true;
        await client.page.goto(`${room.origin}/sessions/${SESSION}/join?embed=1`);
        await expect(client.page.getByTestId('player-nickname-input')).toHaveValue('');
        expect(room.joins).toHaveLength(joinsBefore);
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByText('That nickname is taken — try a different one.', { exact: true })).toBeVisible();
        expect(room.rejectedJoins).toEqual([{ nickname: client.identity.nickname, had_session_token: false }]);
        expect(room.joins).toHaveLength(joinsBefore);
        expect(await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')])).toEqual(priorStores);
        expect(room.seats.size).toBe(1);
        expect(room.resolverCalls).toEqual([]);
        await assertManagedChrome(client.page);
        await test.info().attach('public-primary-veto-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ no_auto_adoption: true, ordinary_fallback_token_forwarded: false, credentialless_collision_rejected: true, prior_stores_preserved: true, accepted_joins_after_public_entry: room.joins.length - joinsBefore, forbidden_wallet_calls: room.forbiddenManagedCommerce.length })) });
        assertClean(room);
    } finally { await client.context.close(); }
});


test('pre-acceptance ROOM_CLOSED preserves an ignored scoped receipt on a public join', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const client = await room.context(browser, { ...IDENTITIES[0] }, 'embedded-public');
    try {
        await join(client, room);
        const priorNickname = client.identity.nickname;
        const priorToken = client.identity.token;
        const originalStores = await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')]);
        const joinsBefore = room.joins.length;
        await client.page.goto(`${room.origin}/sessions/${SESSION}/join?embed=1`);
        await expect(client.page.getByTestId('player-nickname-input')).toHaveValue('');
        Object.assign(client.identity, { ...IDENTITIES[1], nickname: 'Unaccepted Public QA', token: 'mock-never-issued-public-token' });
        room.closeBeforeJoinAck = true;
        await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
        await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
        await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
        await client.page.getByTestId('player-join-button').click();
        await expect(client.page.getByRole('heading', { name: 'Game Unavailable', exact: true })).toBeVisible();
        expect(room.preAcceptanceCloses).toBe(1);
        expect(room.joins).toHaveLength(joinsBefore);
        expect(room.seats.size).toBe(1);
        expect(room.seats.get(priorNickname)?.token).toBe(priorToken);
        expect(room.seats.has(client.identity.nickname)).toBe(false);
        expect(await client.page.evaluate(() => [sessionStorage.getItem('localplay_session'), localStorage.getItem('localplay_session')])).toEqual(originalStores);
        await test.info().attach('public-pre-accept-close-evidence.json', { contentType: 'application/json', body: Buffer.from(JSON.stringify({ pre_acceptance_room_close: true, new_seat_issued: false, prior_stores_preserved: true, old_seat_preserved_server_side: true, forbidden_wallet_calls: room.forbiddenManagedCommerce.length })) });
        assertClean(room);
    } finally { await client.context.close(); }
});

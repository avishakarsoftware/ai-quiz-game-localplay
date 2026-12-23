import { expect, test, type BrowserContext } from '@playwright/test';
import { PersistentRoom, IDENTITIES, QUESTION, baseOrigin, assertClean, type Client, type Identity } from './managed-player-persistence.fixture';

type Fault = 'native' | 'security-write' | 'quota-write' | 'noop-write' | 'malformed-read';
type Plan = { session: Fault; local: Fault; mixedOnQuery?: boolean };
type Probe = { session: string | null; local: string | null; writes: { session: number; local: number }; reads: { session: number; local: number }; modes: { session: Fault; local: Fault } };
const WARNING = 'This browser could not save your seat. Keep this page open; refreshing may lose your place. Reopen the game from Revelry if needed.';

async function instrumentStorage(context: BrowserContext, plan: Plan) {
    await context.addInitScript((initial) => {
        // Only this exact product key is faulted. Other keys retain native
        // semantics, including remote config, device IDs, terminal navigation,
        // and future browser/library data. No seat is seeded by the test.
        const nativeGet = Storage.prototype.getItem;
        const nativeSet = Storage.prototype.setItem;
        const control = {
            session: initial.session,
            local: initial.local,
            writes: { session: 0, local: 0 },
            reads: { session: 0, local: 0 },
        };
        if (initial.mixedOnQuery && new URLSearchParams(location.search).get('qa_persistence') === 'mixed-current') control.session = 'security-write';
        const kind = (storage: Storage): 'session' | 'local' => storage === window.sessionStorage ? 'session' : 'local';
        Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
            if (key !== 'localplay_session') return nativeSet.call(this, key, value);
            const store = kind(this);
            control.writes[store] += 1;
            if (control[store] === 'security-write') throw new DOMException('Mock denied storage write', 'SecurityError');
            if (control[store] === 'quota-write') throw new DOMException('Mock storage quota reached', 'QuotaExceededError');
            if (control[store] === 'noop-write') return;
            return nativeSet.call(this, key, value);
        };
        Storage.prototype.getItem = function (this: Storage, key: string) {
            if (key !== 'localplay_session') return nativeGet.call(this, key);
            const store = kind(this);
            control.reads[store] += 1;
            const raw = nativeGet.call(this, key);
            return control[store] === 'malformed-read' && raw !== null ? '{unreadable-seat' : raw;
        };
        Object.defineProperty(window, '__qaStorageControl', { value: control });
        Object.defineProperty(window, '__qaStorageProbe', { value: () => ({
            // Native reads are observation only. They are never exposed to the
            // product or substituted for its effective readback verification.
            session: nativeGet.call(window.sessionStorage, 'localplay_session'),
            local: nativeGet.call(window.localStorage, 'localplay_session'),
            writes: { ...control.writes }, reads: { ...control.reads },
            modes: { session: control.session, local: control.local },
        }) });
    }, plan);
}

async function probe(client: Client): Promise<Probe> {
    return client.page.evaluate(() => (window as unknown as { __qaStorageProbe(): Probe }).__qaStorageProbe());
}

async function setFaults(client: Client, modes: { session: Fault; local: Fault }) {
    await client.page.evaluate((next) => {
        Object.assign((window as unknown as { __qaStorageControl: object }).__qaStorageControl, next);
    }, modes);
}

async function enter(client: Client, room: PersistentRoom, extra = '') {
    await client.page.goto(`${room.origin}/join?session_id=${room.sessionId}&party_id=${room.partyId}&launch_token=${client.identity.launch}${extra}`);
    await client.page.getByTestId('player-nickname-input').fill(client.identity.nickname);
    await client.page.getByPlaceholder('Team name (optional)').fill(client.identity.team);
    await client.page.getByRole('button', { name: client.identity.avatar, exact: true }).click();
    await client.page.getByTestId('player-join-button').click();
    await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
    await expect.poll(() => room.seats.has(client.identity.nickname)).toBe(true);
}

async function warning(client: Client, visible: boolean) {
    const message = client.page.getByTestId('player-session-persistence-warning');
    if (visible) {
        await expect(message).toBeVisible();
        await expect(message).toHaveText(WARNING);
        await expect(message).toHaveAttribute('role', 'status');
    } else await expect(message).toHaveCount(0);
}

function assertOwnJoin(room: PersistentRoom, identity: Identity, token = identity.token) {
    expect(room.joins.filter((join) => join.identity === identity.nickname).at(-1)?.message).toMatchObject({ nickname: identity.nickname, team: identity.team, avatar: identity.avatar, session_token: token });
}

const unusable: Array<{ label: string; mode: Fault }> = [
    { label: 'denied writes', mode: 'security-write' },
    { label: 'quota-exceeded writes', mode: 'quota-write' },
    { label: 'silent no-op writes', mode: 'noop-write' },
    { label: 'malformed effective readback', mode: 'malformed-read' },
];

for (const { label, mode } of unusable) {
    test(`both stores with ${label}: retain launch JWT, warn, play current page, and fail safely on real reload`, async ({ browser, baseURL }) => {
        const room = new PersistentRoom(baseOrigin(baseURL));
        const alice = await room.context(browser, { ...IDENTITIES[0] }, 'managed');
        const bob = await room.context(browser, { ...IDENTITIES[1] }, 'managed');
        try {
            await instrumentStorage(alice.context, { session: mode, local: mode });
            await enter(alice, room);
            await warning(alice, true);
            expect(new URL(alice.page.url()).searchParams.get('launch_token')).toBe(alice.identity.launch);
            const observed = await probe(alice);
            expect(observed.writes.session).toBeGreaterThan(0);
            expect(observed.writes.local).toBeGreaterThan(0);
            if (mode !== 'malformed-read') expect([observed.session, observed.local]).toEqual([null, null]);

            await enter(bob, room);
            await expect.poll(() => new URL(bob.page.url()).searchParams.has('launch_token')).toBe(false);
            room.question();
            for (const client of [alice, bob]) {
                await expect(client.page.getByText(QUESTION.text, { exact: true })).toBeVisible();
                await client.page.getByRole('button', { name: 'A Fixture answer A', exact: true }).click();
            }
            await expect.poll(() => room.answers.length).toBe(2);
            room.score();
            await expect(alice.page.getByText(`+${alice.identity.points}`, { exact: true })).toBeVisible();
            await warning(alice, true);
            expect(room.seats.get(alice.identity.nickname)?.score).toBe(alice.identity.points);
            expect(room.seats.get(bob.identity.nickname)?.score).toBe(bob.identity.points);
            const joinsBefore = room.joins.length;
            room.launchesExpired = true;
            await alice.page.reload();
            await expect(alice.page.getByRole('heading', { name: 'Game Unavailable', exact: true })).toBeVisible();
            await expect(alice.page.getByRole('heading', { name: "You're in!", exact: true })).toHaveCount(0);
            await expect(alice.page.locator('.answer-btn')).toHaveCount(0);
            await warning(alice, false);
            expect(room.joins).toHaveLength(joinsBefore);
            expect(room.seats.size).toBe(2);
            expect(room.seats.get(bob.identity.nickname)?.token).toBe(bob.identity.token);
            expect(room.seats.get(alice.identity.nickname)?.attempts).toBe(1);
            expect(room.seats.get(bob.identity.nickname)?.attempts).toBe(1);
            await expect(bob.page.getByText(`+${bob.identity.points}`, { exact: true })).toBeVisible();
            assertClean(room);
        } finally { await Promise.all([alice.context.close(), bob.context.close()]); }
    });
}

const fallbacks: Array<{ label: string; plan: Plan; validStore: 'session' | 'local' }> = [
    { label: 'denied sessionStorage falls back to valid localStorage', plan: { session: 'security-write', local: 'native' }, validStore: 'local' },
    { label: 'malformed sessionStorage readback falls back to valid localStorage', plan: { session: 'malformed-read', local: 'native' }, validStore: 'local' },
    { label: 'valid sessionStorage survives failed localStorage quota write', plan: { session: 'native', local: 'quota-write' }, validStore: 'session' },
];

for (const { label, plan, validStore } of fallbacks) {
    test(`${label}: verify effective accepted seat before scrubbing and recover it after real reload`, async ({ browser, baseURL }) => {
        const room = new PersistentRoom(baseOrigin(baseURL));
        const client = await room.context(browser, { ...IDENTITIES[0] }, 'managed');
        try {
            await instrumentStorage(client.context, plan);
            await enter(client, room);
            await expect.poll(() => new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
            await warning(client, false);
            const disk = await probe(client);
            const accepted = JSON.parse(disk[validStore]!);
            expect(accepted).toMatchObject({ roomCode: room.roomCode, nickname: client.identity.nickname, team: client.identity.team, avatar: client.identity.avatar, sessionToken: client.identity.token, hostAppSessionId: room.sessionId, hostAppContainerId: room.partyId });
            const resolvesBefore = room.resolverCalls.length;
            room.launchesExpired = true;
            await client.page.reload();
            await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
            await warning(client, false);
            assertOwnJoin(room, client.identity);
            expect(room.resolverCalls).toHaveLength(resolvesBefore);
            expect(room.seats.size).toBe(1);
            expect(room.joins.filter((join) => !join.reconnect)).toHaveLength(1);
            assertClean(room);
        } finally { await client.context.close(); }
    });
}

test('a stale valid higher-priority seat blocks consumption even when the current seat is written to fallback storage', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const identity = { ...IDENTITIES[0] };
    const client = await room.context(browser, identity, 'managed');
    try {
        // A is earned through the real protocol, not manufactured in storage.
        await instrumentStorage(client.context, { session: 'native', local: 'native', mixedOnQuery: true });
        await enter(client, room);
        await expect.poll(() => new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
        const prior = JSON.parse((await probe(client)).session!);
        expect(prior.nickname).toBe(IDENTITIES[0].nickname);

        // The next navigation requests a different actual mock session/room
        // and identity. Only sessionStorage writes now fail; valid A remains.
        room.sessionId = 'managed-session-two';
        room.partyId = 'party-two';
        room.roomCode = 'NEXT42';
        Object.assign(identity, IDENTITIES[1]);
        await enter(client, room, '&qa_persistence=mixed-current');
        await warning(client, true);
        expect(new URL(client.page.url()).searchParams.get('launch_token')).toBe(identity.launch);
        const mixed = await probe(client);
        expect(JSON.parse(mixed.session!)).toEqual(prior);
        expect(JSON.parse(mixed.local!)).toMatchObject({ roomCode: 'NEXT42', nickname: IDENTITIES[1].nickname, team: IDENTITIES[1].team, avatar: IDENTITIES[1].avatar, sessionToken: IDENTITIES[1].token, hostAppSessionId: 'managed-session-two', hostAppContainerId: 'party-two' });
        expect(room.seats.get(IDENTITIES[0].nickname)?.token).toBe(IDENTITIES[0].token);
        expect(room.seats.get(IDENTITIES[1].nickname)?.token).toBe(IDENTITIES[1].token);
        const joinsBefore = room.joins.length;
        room.launchesExpired = true;
        await client.page.reload();
        await expect(client.page.getByRole('heading', { name: 'Game Unavailable', exact: true })).toBeVisible();
        await expect(client.page.getByTestId('player-join-button')).toHaveCount(0);
        expect(room.joins).toHaveLength(joinsBefore);
        expect(room.seats.size).toBe(2);
        expect(room.seats.get(IDENTITIES[0].nickname)?.attempts).toBe(0);
        expect(room.seats.get(IDENTITIES[1].nickname)?.attempts).toBe(0);
        assertClean(room);
    } finally { await client.context.close(); }
});

test('failed rotated-token persistence warns and limits recovery to the accepted current document', async ({ browser, baseURL }) => {
    const room = new PersistentRoom(baseOrigin(baseURL));
    const client = await room.context(browser, { ...IDENTITIES[0] }, 'managed');
    const rotated = 'mock-runtime-alice-rotated';
    try {
        await instrumentStorage(client.context, { session: 'native', local: 'native' });
        await enter(client, room);
        await expect.poll(() => new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
        await warning(client, false);
        await setFaults(client, { session: 'quota-write', local: 'quota-write' });
        room.rotateOnReconnect = { nickname: client.identity.nickname, token: rotated };
        await room.disconnect(client.identity.nickname);
        await expect.poll(() => room.seats.get(client.identity.nickname)?.token).toBe(rotated);
        await warning(client, true);
        expect(new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
        const stale = await probe(client);
        expect(JSON.parse(stale.session!).sessionToken).toBe(client.identity.token);
        expect(JSON.parse(stale.local!).sessionToken).toBe(client.identity.token);

        // A second socket loss must use the accepted in-memory rotated token,
        // not the stale persisted token. The already-consumed JWT stays absent.
        const joinsBefore = room.joins.length;
        await room.disconnect(client.identity.nickname);
        await expect.poll(() => room.joins.length).toBeGreaterThan(joinsBefore);
        await expect(client.page.getByRole('heading', { name: "You're in!", exact: true })).toBeVisible();
        assertOwnJoin(room, client.identity, rotated);
        await warning(client, true);
        expect(new URL(client.page.url()).searchParams.has('launch_token')).toBe(false);
        room.question();
        await expect(client.page.getByText(QUESTION.text, { exact: true })).toBeVisible();
        await client.page.getByRole('button', { name: 'A Fixture answer A', exact: true }).click();
        await expect.poll(() => room.answers.length).toBe(1);
        expect(room.seats.get(client.identity.nickname)?.token).toBe(rotated);
        expect(room.seats.size).toBe(1);
        assertClean(room);
    } finally { await client.context.close(); }
});

test('fixture-owned mode blocks managed provisioning GETs without URL markers and admits standalone balance only', async ({ browser, baseURL }) => {
    const origin = baseOrigin(baseURL);
    const managedRoom = new PersistentRoom(origin);
    const standaloneRoom = new PersistentRoom(origin);
    const managed = await managedRoom.context(browser, { ...IDENTITIES[0] }, 'managed');
    const standalone = await standaloneRoom.context(browser, { ...IDENTITIES[1] }, 'standalone');
    try {
        // This isolated fixture page contains no product React code and no
        // managed URL markers. The declared test mode alone must enforce the
        // guard. These two requests are deliberate oracle probes, not product
        // requests, and neither reaches a backend or provisions a wallet.
        await managed.page.goto(`${origin}/qa/host-return`);
        await standalone.page.goto(`${origin}/qa/host-return`);
        const blocked = await managed.page.evaluate(async () => (await fetch('/tokens/balance')).status);
        const allowed = await standalone.page.evaluate(async () => {
            const response = await fetch('/tokens/balance');
            return { status: response.status, body: await response.json() };
        });
        expect(new URL(managed.page.url()).search).toBe('');
        expect(blocked).toBe(403);
        expect(managedRoom.forbiddenManagedCommerce).toEqual(['GET /tokens/balance']);
        expect(managedRoom.sessionCreationAttempts).toEqual([]);
        expect(managedRoom.unexpectedRequests).toEqual([]);
        expect(managedRoom.externalAttempts).toEqual([]);
        expect(managedRoom.errors).toEqual([]);
        expect(allowed).toMatchObject({ status: 200, body: { balance: 0 } });
        // Product tests keep assertClean's empty-forbidden invariant. Only this
        // oracle self-check expects the intentional managed request above.
        assertClean(standaloneRoom);
    } finally { await Promise.all([managed.context.close(), standalone.context.close()]); }
});

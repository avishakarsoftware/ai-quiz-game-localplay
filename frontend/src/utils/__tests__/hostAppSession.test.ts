import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearHostAppTerminalNavigation,
    consumeHostAppLaunchToken,
    getSavedHostAppTerminalNavigation,
    hostAppLaunchRequest,
    matchesHostAppSession,
    resolvedHostAppSession,
    saveHostAppTerminalNavigation,
} from '../hostAppSession';

const binding = { hostAppSessionId: 'session-1', hostAppContainerId: 'party-1' };
const navigation = { ...binding, hostAppReturnUrl: 'https://app.revelryapp.me/party/party-1/games/join' };
const request = (query = 'session_id=session-1&party_id=party-1') => hostAppLaunchRequest(new URLSearchParams(query));
const RETURN_KEY = 'localplay_host_app_return';

describe('managed player recovery binding', () => {
    beforeEach(() => {
        window.history.replaceState({}, '', '/join');
        sessionStorage.clear();
        localStorage.clear();
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-10-27T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('separates public embedded presentation from explicit session, launch, and party scope', () => {
        expect(request('room=ROOM42')).toMatchObject({ managed: false, scoped: false });
        expect(request('room=ROOM42&embed=1')).toMatchObject({ managed: true, scoped: false });
        for (const query of [
            'session_id=session-1', 'session_id=',
            'launch_token=fresh', 'launch_token=',
            'party_id=party-1', 'party_id=',
            'external_container_id=party-1', 'external_container_id=',
        ]) expect(request(query)).toMatchObject({ managed: true, scoped: true });
    });

    it('requires an exact session and any requested party rather than a prior room credential', () => {
        expect(matchesHostAppSession(binding, request())).toBe(true);
        expect(matchesHostAppSession(binding, request('session_id=session-1'))).toBe(true);
        for (const query of ['session_id=session-2', 'session_id=session-1&party_id=party-2', 'embed=1']) {
            expect(matchesHostAppSession(binding, request(query))).toBe(false);
        }
        expect(matchesHostAppSession({}, request())).toBe(false);
        expect(matchesHostAppSession(null, request())).toBe(false);
    });

    it('accepts a legacy service resolver without party metadata only when no party was requested', () => {
        const resolved = resolvedHostAppSession({ session_id: 'session-1', room_code: 'ROOM42', launch_context: {} }, request('session_id=session-1&launch_token=legacy'));
        expect(resolved.hostAppSessionId).toBe('session-1');
        expect(resolved.hostAppContainerId || '').toBe('');
        expect(() => resolvedHostAppSession({ session_id: 'session-1', room_code: 'ROOM42', launch_context: {} }, request())).toThrow();
    });

    it.each([
        { session_id: 'session-1', external_container_id: 'party-1' },
        { session_id: 'session-1', launch_context: { external_container_id: 'party-1' } },
        { session_id: 'session-1', external_container_id: 'party-1', launch_context: { external_container_id: 'party-1' } },
    ])('accepts consistent top-level and legacy context bindings (%j)', (response) => {
        expect(resolvedHostAppSession(response, request())).toEqual(binding);
    });

    it.each([
        { room_code: 'ROOM42' },
        { session_id: 'session-2', external_container_id: 'party-1' },
        { session_id: 'session-1', external_container_id: 'party-2' },
        { session_id: 'session-1', external_container_id: 'party-1', launch_context: { external_container_id: 'party-2' } },
        { session_id: 'session-1', external_container_id: 'party-1', launch_context: { session_id: 'session-2' } },
    ])('rejects missing or contradictory resolver bindings (%j)', (response) => {
        expect(() => resolvedHostAppSession(response, request())).toThrow();
    });

    it.each([
        'session_id=session-1&session_id=session-2',
        'session_id=session-1&party_id=party-1&external_container_id=party-2',
        'session_id=session-1&party_id=party-1&party_id=party-2',
    ])('rejects contradictory route identifiers (%s)', (query) => {
        const launch = request(query);
        expect(matchesHostAppSession(binding, launch)).toBe(false);
        expect(() => resolvedHostAppSession({ session_id: 'session-1', external_container_id: 'party-1' }, launch)).toThrow();
    });

    it('consumes only the exchange token while keeping session, party, base path and hash', () => {
        window.history.replaceState({}, '', '/games/join?launch_token=short-lived&embed=1#round');
        consumeHostAppLaunchToken(binding);
        expect(window.location.pathname).toBe('/games/join');
        expect(window.location.search).toBe('?embed=1&session_id=session-1&party_id=party-1');
        expect(window.location.hash).toBe('#round');
    });

    it('serializes terminal navigation without a room, player identity or playable credentials', () => {
        const input = { ...navigation, roomCode: 'ROOM42', nickname: 'Alice', sessionToken: 'seat-secret', launch_token: 'exchange-secret' };
        saveHostAppTerminalNavigation(input);
        for (const storage of [sessionStorage, localStorage]) {
            const raw = storage.getItem(RETURN_KEY)!;
            expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['hostAppContainerId', 'hostAppReturnUrl', 'hostAppSessionId', 'savedAt']);
            expect(raw).not.toMatch(/ROOM42|Alice|seat-secret|exchange-secret/);
        }
        const restored = getSavedHostAppTerminalNavigation(request());
        expect(restored).toMatchObject(navigation);
        expect(JSON.stringify(restored)).not.toMatch(/ROOM42|Alice|seat-secret|exchange-secret/);
    });

    it('does not restore terminal metadata for another session, another party or a fresh exchange', () => {
        saveHostAppTerminalNavigation(navigation);
        for (const query of ['session_id=session-2&party_id=party-1', 'session_id=session-1&party_id=party-2', 'session_id=session-1&party_id=party-1&launch_token=fresh']) {
            expect(getSavedHostAppTerminalNavigation(request(query))).toBeNull();
        }
        expect(getSavedHostAppTerminalNavigation(request())).toMatchObject(navigation);
    });

    it('expires terminal navigation after twelve hours', () => {
        saveHostAppTerminalNavigation(navigation);
        vi.advanceTimersByTime(12 * 60 * 60 * 1000 + 1);
        expect(getSavedHostAppTerminalNavigation(request())).toBeNull();
    });

    it.each([
        'javascript:alert(1)',
        'https://app.revelryapp.me/party/party-1/games?launch_token=exchange-secret',
        '/join?session_token=seat-secret',
    ])('does not persist a script or credential-bearing return URL (%s)', (url) => {
        saveHostAppTerminalNavigation({ ...binding, hostAppReturnUrl: url });
        expect(getSavedHostAppTerminalNavigation(request())).toBeNull();
        expect(sessionStorage.getItem(RETURN_KEY)).toBeNull();
        expect(localStorage.getItem(RETURN_KEY)).toBeNull();
    });

    it.each(['not-json', 'null', '42', '"navigation"', '[]', '{}'])('ignores primitive or malformed local navigation (%s)', (raw) => {
        localStorage.setItem(RETURN_KEY, raw);
        expect(getSavedHostAppTerminalNavigation(request())).toBeNull();
    });

    it('clears only navigation belonging to the requested session', () => {
        saveHostAppTerminalNavigation(navigation);
        clearHostAppTerminalNavigation({ hostAppSessionId: 'session-2', hostAppContainerId: 'party-2' });
        expect(getSavedHostAppTerminalNavigation(request())).toMatchObject(navigation);
        clearHostAppTerminalNavigation(binding);
        expect(getSavedHostAppTerminalNavigation(request())).toBeNull();
        expect(sessionStorage.getItem(RETURN_KEY)).toBeNull();
        expect(localStorage.getItem(RETURN_KEY)).toBeNull();
    });
});

describe('managed gameplay recovery binding', () => {
    it('requires an exact session and any requested party instead of falling back to a previous room', () => {
        const saved = { hostAppSessionId: 'session-1', hostAppContainerId: 'party-1' };
        expect(matchesHostAppSession(saved, hostAppLaunchRequest(new URLSearchParams('session_id=session-1&party_id=party-1')))).toBe(true);
        for (const query of ['session_id=session-2', 'session_id=session-1&party_id=party-2', 'embed=1']) {
            expect(matchesHostAppSession(saved, hostAppLaunchRequest(new URLSearchParams(query)))).toBe(false);
        }
        expect(matchesHostAppSession({}, hostAppLaunchRequest(new URLSearchParams('session_id=session-1')))).toBe(false);
    });

    it('rejects a resolver response for a different session or party', () => {
        const request = hostAppLaunchRequest(new URLSearchParams('session_id=session-1&party_id=party-1'));
        expect(resolvedHostAppSession({ session_id: 'session-1', external_container_id: 'party-1' }, request)).toEqual({ hostAppSessionId: 'session-1', hostAppContainerId: 'party-1' });
        expect(() => resolvedHostAppSession({ session_id: 'session-2', external_container_id: 'party-1' }, request)).toThrow('Launch session mismatch');
        expect(() => resolvedHostAppSession({ session_id: 'session-1', external_container_id: 'party-2' }, request)).toThrow('Launch session mismatch');
    });
});

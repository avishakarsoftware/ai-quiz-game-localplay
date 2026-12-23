export type HostAppSessionBinding = {
    hostAppSessionId?: string;
    hostAppContainerId?: string;
};

export type HostAppTerminalNavigation = HostAppSessionBinding & {
    hostAppSessionId: string;
    hostAppReturnUrl: string;
    savedAt: number;
};

const TERMINAL_NAVIGATION_KEY = 'localplay_host_app_return';
const TERMINAL_NAVIGATION_TTL_MS = 12 * 60 * 60 * 1000;
const CREDENTIAL_KEYS = new Set([
    'launchtoken', 'sessiontoken', 'partygamestoken', 'authoringtoken',
    'accesstoken', 'refreshtoken', 'organizertoken', 'runtimetoken', 'idtoken', 'token', 'jwt',
]);

function isIdentifier(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
}

export function hostAppLaunchRequest(params: URLSearchParams) {
    const token = params.get('launch_token') || '';
    const sessionId = params.get('session_id') || '';
    const containerId = params.get('party_id') || params.get('external_container_id') || '';
    const identifiers = ['session_id', 'party_id', 'external_container_id'];
    const scoped = ['launch_token', ...identifiers].some((key) => params.has(key));
    const valid = identifiers.every((key) => !params.has(key)
        || (isIdentifier(params.get(key)) && params.getAll(key).every((value) => value === params.get(key))))
        && (!params.has('party_id') || !params.has('external_container_id')
            || params.get('party_id') === params.get('external_container_id'))
        && params.getAll('launch_token').every((value) => value === token);
    return {
        token, sessionId, containerId, valid, scoped,
        managed: params.get('embed') === '1' || scoped,
    };
}

// A room code alone must never select another party's participant credential.
export function matchesHostAppSession(saved: HostAppSessionBinding | null, request: ReturnType<typeof hostAppLaunchRequest>): boolean {
    return Boolean(request.valid && isIdentifier(saved?.hostAppSessionId)
        && (!saved?.hostAppContainerId || isIdentifier(saved.hostAppContainerId))
        && request.sessionId && saved?.hostAppSessionId === request.sessionId
        && (!request.containerId || saved?.hostAppContainerId === request.containerId));
}

export function resolvedHostAppSession(data: Record<string, unknown>, request: ReturnType<typeof hostAppLaunchRequest>): HostAppSessionBinding {
    if (!request.valid || (data.launch_context != null
        && (typeof data.launch_context !== 'object' || Array.isArray(data.launch_context)))) {
        throw new Error('Launch session mismatch');
    }
    const context = (data.launch_context || {}) as Record<string, unknown>;
    const sessionId = data.session_id;
    const containerId = data.external_container_id ?? context.external_container_id ?? '';
    if (!isIdentifier(sessionId) || (containerId !== '' && !isIdentifier(containerId))
        || (context.session_id != null && context.session_id !== sessionId)
        || (data.external_container_id != null && context.external_container_id != null
            && data.external_container_id !== context.external_container_id)
        || (request.sessionId && request.sessionId !== sessionId)
        || (request.containerId && request.containerId !== containerId)) {
        throw new Error('Launch session mismatch');
    }
    return { hostAppSessionId: sessionId, hostAppContainerId: containerId };
}

export function consumeHostAppLaunchToken(binding: HostAppSessionBinding): void {
    if (!isIdentifier(binding.hostAppSessionId)
        || (binding.hostAppContainerId && !isIdentifier(binding.hostAppContainerId))) return;
    const url = new URL(window.location.href);
    const request = hostAppLaunchRequest(url.searchParams);
    if (!request.valid || (request.sessionId && request.sessionId !== binding.hostAppSessionId)
        || (request.containerId && request.containerId !== binding.hostAppContainerId)) return;
    url.searchParams.delete('launch_token');
    url.searchParams.set('session_id', binding.hostAppSessionId);
    if (binding.hostAppContainerId) url.searchParams.set('party_id', binding.hostAppContainerId);
    try {
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    } catch { /* A restricted host view must not interrupt an accepted seat. */ }
}

function terminalStorages(): Storage[] {
    const stores: Storage[] = [];
    for (const key of ['sessionStorage', 'localStorage'] as const) {
        try { stores.push(window[key]); } catch { /* Storage may be blocked in an iframe. */ }
    }
    return stores;
}

function safeNavigationUrl(value: unknown): value is string {
    if (typeof value !== 'string' || !value || value.length > 4096
        || [...value].some((character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)) return false;
    try {
        if (!/^https?:\/\//i.test(value) && (!value.startsWith('/') || value.startsWith('//'))) return false;
        const url = new URL(value, window.location.origin);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
        if ([...url.searchParams.keys()].some((key) => CREDENTIAL_KEYS.has(key.replace(/[_-]/g, '').toLowerCase()))) return false;
        // Also refuse credential fragments and nested/escaped credential URLs.
        let decoded = value;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const normalized = decoded.replace(/[_-]/g, '').toLowerCase();
            if (/(?:[?&#/;])(?:launchtoken|sessiontoken|partygamestoken|authoringtoken|accesstoken|refreshtoken|organizertoken|runtimetoken|idtoken|token|jwt)=/.test(normalized)
                || /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(decoded)) return false;
            const next = decodeURIComponent(decoded);
            if (next === decoded) break;
            decoded = next;
        }
        return true;
    } catch { return false; }
}

export function saveHostAppTerminalNavigation(binding: HostAppSessionBinding & { hostAppReturnUrl?: string }): boolean {
    if (!isIdentifier(binding.hostAppSessionId)
        || (binding.hostAppContainerId && !isIdentifier(binding.hostAppContainerId))
        || !safeNavigationUrl(binding.hostAppReturnUrl)) return false;
    // Deliberately construct this sidecar: never spread playable/launch metadata.
    const payload = JSON.stringify({
        hostAppSessionId: binding.hostAppSessionId,
        ...(binding.hostAppContainerId ? { hostAppContainerId: binding.hostAppContainerId } : {}),
        hostAppReturnUrl: binding.hostAppReturnUrl,
        savedAt: Date.now(),
    });
    for (const storage of terminalStorages()) {
        try { storage.setItem(TERMINAL_NAVIGATION_KEY, payload); } catch { /* Best effort navigation only. */ }
    }
    return true;
}

export function getSavedHostAppTerminalNavigation(request: ReturnType<typeof hostAppLaunchRequest>): HostAppTerminalNavigation | null {
    if (!request.valid || request.token || !request.sessionId) return null;
    for (const storage of terminalStorages()) {
        try {
            const raw = storage.getItem(TERMINAL_NAVIGATION_KEY);
            if (!raw) continue;
            const saved = JSON.parse(raw) as HostAppTerminalNavigation;
            if (!saved || typeof saved !== 'object' || Array.isArray(saved)
                || Object.keys(saved).some((key) => !['hostAppSessionId', 'hostAppContainerId', 'hostAppReturnUrl', 'savedAt'].includes(key))
                || !isIdentifier(saved.hostAppSessionId)
                || (saved.hostAppContainerId !== undefined && !isIdentifier(saved.hostAppContainerId))
                || !safeNavigationUrl(saved.hostAppReturnUrl)
                || typeof saved.savedAt !== 'number' || !Number.isFinite(saved.savedAt)
                || saved.savedAt <= 0 || saved.savedAt > Date.now()
                || Date.now() - saved.savedAt > TERMINAL_NAVIGATION_TTL_MS) {
                storage.removeItem(TERMINAL_NAVIGATION_KEY);
                continue;
            }
            if (matchesHostAppSession(saved, request)) return saved;
        } catch { /* Corrupt or inaccessible storage cannot restore navigation. */ }
    }
    return null;
}

export function clearHostAppTerminalNavigation(binding?: HostAppSessionBinding): void {
    for (const storage of terminalStorages()) {
        try {
            if (binding) {
                const raw = storage.getItem(TERMINAL_NAVIGATION_KEY);
                if (!raw) continue;
                const saved = JSON.parse(raw) as HostAppSessionBinding;
                if (saved?.hostAppSessionId !== binding.hostAppSessionId
                    || (saved?.hostAppContainerId || '') !== (binding.hostAppContainerId || '')) continue;
            }
            storage.removeItem(TERMINAL_NAVIGATION_KEY);
        } catch { /* Best effort navigation cleanup. */ }
    }
}

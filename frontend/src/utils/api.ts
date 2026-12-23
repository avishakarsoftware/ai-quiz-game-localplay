/**
 * Shared fetch wrapper that attaches device/platform headers to every API call.
 */
import { API_URL } from '../config';
import { getDeviceId, getSessionToken } from './storage';
import { getPlatform } from './platform';
import { randomId } from './ids';
import { ACCOUNT_SESSION_ERROR_HEADER, ACCOUNT_SESSION_EXPIRED_CODE, expireAccountSession } from './accountSession';

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '1.0.0';
const APP_BUILD = import.meta.env.VITE_APP_BUILD || '1';

export function apiHeaders(extra?: HeadersInit): Record<string, string> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Device-Id': getDeviceId(),
        'X-Platform': getPlatform(),
        'X-App-Version': APP_VERSION,
        'X-Build': APP_BUILD,
    };
    const sessionToken = getSessionToken();
    if (sessionToken) {
        headers['X-Session-Token'] = sessionToken;
    }
    if (extra) {
        new Headers(extra).forEach((value, key) => {
            const existingKey = Object.keys(headers).find(name => name.toLowerCase() === key);
            headers[existingKey || key] = value;
        });
    }
    return headers;
}

export function apiUrl(path: string): string {
    return `${API_URL}${path}`;
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
    const headers = apiHeaders(options.headers);
    const requestToken = new Headers(headers).get('X-Session-Token');
    const response = await fetch(apiUrl(path), {
        ...options,
        headers,
    });
    // A room/bridge 401 is not an account-session failure. Never retry a failed write as guest.
    if (response.status === 401
        && response.headers.get(ACCOUNT_SESSION_ERROR_HEADER) === ACCOUNT_SESSION_EXPIRED_CODE) {
        expireAccountSession(requestToken);
    }
    return response;
}

export function generateIdempotencyKey(): string {
    return randomId();
}

import { clearAccountSession, getSessionToken } from './storage';

export const ACCOUNT_SESSION_EXPIRED_EVENT = 'localplay-account-session-expired';
export const ACCOUNT_SESSION_ERROR_HEADER = 'X-LocalPlay-Auth-Error';
export const ACCOUNT_SESSION_EXPIRED_CODE = 'account_session_expired';

/** Ignore stale responses after a newer sign-in, and expire concurrent responses only once. */
export function expireAccountSession(requestToken: string | null): boolean {
    if (!requestToken || getSessionToken() !== requestToken) return false;
    clearAccountSession();
    window.dispatchEvent(new CustomEvent(ACCOUNT_SESSION_EXPIRED_EVENT));
    return true;
}

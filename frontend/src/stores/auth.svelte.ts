/**
 * Auth store — pincode authentication state.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Tracks:
 *  - whether the server has a pincode configured (`pincodeSet`)
 *  - whether the current user has a valid session (`authenticated`)
 *  - the initial /auth/status fetch (`loading`)
 *  - a rate-limit lockout timestamp if the backend reports one
 *    (`rateLimitedUntil`)
 *
 * The 401 handler in api/client.ts (37H) calls `triggerLockScreen()` so any
 * unauthenticated response anywhere in the app drops the user back to the
 * lock screen.
 */

import {
  getAuthStatus,
  setupPincode as apiSetupPincode,
  login as apiLogin,
  logout as apiLogout,
  changePincode as apiChangePincode,
} from '@api/client';

/** Whether a pincode has been configured on this server. `null` means the
 *  initial /auth/status call has not completed yet. */
let pincodeSet = $state<boolean | null>(null);

/** Whether the current session is authenticated. Set to true on successful
 *  login/setup; cleared by logout or any 401 elsewhere in the app. */
let authenticated = $state<boolean>(false);

/** True while the initial checkAuthStatus() call is in flight. */
let loading = $state<boolean>(false);

/** Unix ms timestamp when a rate-limit lockout ends. `null` if not locked. */
let rateLimitedUntil = $state<number | null>(null);

export function getPincodeSet(): boolean | null {
  return pincodeSet;
}

export function getAuthenticated(): boolean {
  return authenticated;
}

export function isLoading(): boolean {
  return loading;
}

export function getRateLimitedUntil(): number | null {
  return rateLimitedUntil;
}

/** Whether the user is currently rate-limited (lockout in the future). */
export function isRateLimited(): boolean {
  return rateLimitedUntil !== null && rateLimitedUntil > Date.now();
}

/** GET /auth/status — updates `pincodeSet` and `authenticated`. Safe to call
 *  on mount. The backend reports whether the current session cookie is valid,
 *  so the app can decide between loading workspaces and showing the lock
 *  screen without an authenticated probe request (which used to race with
 *  login). A valid session here also means a remember-me user skips the lock
 *  screen on reload. */
export async function checkAuthStatus(): Promise<void> {
  loading = true;
  try {
    const status = await getAuthStatus();
    pincodeSet = status.pincode_set;
    authenticated = status.authenticated === true;
  } catch (err) {
    console.warn('[auth] checkAuthStatus failed:', err);
  } finally {
    loading = false;
  }
}

/** POST /auth/setup — sets the initial pincode and starts a session.
 *  Throws on failure (e.g. pincode already set, invalid pin). */
export async function setupPincode(pin: string): Promise<void> {
  await apiSetupPincode(pin);
  pincodeSet = true;
  authenticated = true;
  rateLimitedUntil = null;
}

/** POST /auth/login — verifies pincode and starts a session.
 *  Throws on wrong pincode (401) or rate limit (429). */
export async function login(pin: string, remember: boolean = false): Promise<void> {
  await apiLogin(pin, remember);
  authenticated = true;
  rateLimitedUntil = null;
}

/** POST /auth/logout — ends the session both server- and client-side. */
export async function logout(): Promise<void> {
  try {
    await apiLogout();
  } catch (err) {
    // Even if the server call fails we still want to drop authenticated state
    // so the lock screen shows; the cookie likely lingers but the user can
    // re-authenticate.
    console.warn('[auth] logout API call failed:', err);
  }
  authenticated = false;
}

/** POST /auth/change-pincode — does not change session state on success.
 *  Throws on wrong current pincode (401) or invalid new pincode (400). */
export async function changePincode(currentPin: string, newPin: string): Promise<void> {
  await apiChangePincode(currentPin, newPin);
}

/** Called by the global 401 handler (api/client.ts, 37H). Drops the user back
 *  to the lock screen by flipping `authenticated` to false. */
export function triggerLockScreen(): void {
  authenticated = false;
}

/** Called by App.svelte after an initial authenticated request succeeds —
 *  the user already has a valid session cookie (e.g. remember-me), so we
 *  shouldn't show the lock screen. */
export function markSessionValid(): void {
  authenticated = true;
}

/** Set a rate-limit lockout end time (Unix ms). Used by login/setup error
 *  handlers in the LockScreen / PincodeSetup components when backend rate
 *  limiting is wired in (37D follow-up). */
export function setRateLimitedUntil(timestamp: number | null): void {
  rateLimitedUntil = timestamp;
}

/** Reset store state — for test isolation. */
export function resetStore(): void {
  pincodeSet = null;
  authenticated = false;
  loading = false;
  rateLimitedUntil = null;
}

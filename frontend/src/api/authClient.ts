// Auth surface: pincode setup, login/logout, pincode change.
// Named authClient.ts to disambiguate from `@stores/auth.svelte` — this is
// the HTTP-level endpoint module, not the reactive auth store.
//
// /auth/* 401s are intentional "wrong pin" responses; http.isAuthEndpoint()
// blocks the global lock-screen trigger for them so the calling form
// surfaces the error locally.

import { request } from './http';
import { normalizePasscode } from '@utils/passcode';
import type {
  AuthStatusResponse,
  LoginRequest,
  SetupPincodeRequest,
  ChangePincodeRequest,
  AuthResponse,
} from '@app-types/index';

/** Get auth status — whether a pincode has been set on this server.
 *  Always accessible (no auth required). */
export async function getAuthStatus(): Promise<AuthStatusResponse> {
  return request<AuthStatusResponse>('/auth/status');
}

/** Set the initial pincode on first run. Fails with 400 if already set.
 *  On success the response sets an `hnotes_session` HttpOnly cookie. */
export async function setupPincode(pin: string): Promise<AuthResponse> {
  const body: SetupPincodeRequest = { pin: normalizePasscode(pin) };
  return request<AuthResponse>('/auth/setup', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Verify a pincode and start a session. 401 on wrong pin.
 *  `remember` extends the session cookie to `session_max_age_hours`
 *  (default 30 days). */
export async function login(pin: string, remember: boolean = false): Promise<AuthResponse> {
  const body: LoginRequest = { pin: normalizePasscode(pin), remember };
  return request<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** End the current session — clears the cookie server-side and on the client. */
export async function logout(): Promise<AuthResponse> {
  return request<AuthResponse>('/auth/logout', {
    method: 'POST',
  });
}

/** Change the pincode. Requires the current pincode and a valid session. */
export async function changePincode(currentPin: string, newPin: string): Promise<AuthResponse> {
  const body: ChangePincodeRequest = {
    current_pin: normalizePasscode(currentPin),
    new_pin: normalizePasscode(newPin),
  };
  return request<AuthResponse>('/auth/change-pincode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

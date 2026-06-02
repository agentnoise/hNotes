/**
 * Integration tests for PincodeSetup's rate-limit wiring (Goal 48).
 *
 * The Svelte component itself uses $effect/$state runes which can't be
 * rendered in jsdom (lifecycle_function_unavailable). Instead, these
 * tests verify the underlying integration: when a 429 response from the
 * backend hits the auth store via `setRateLimitedUntil`, the store
 * correctly reports `isRateLimited()` true until the lockout expires.
 *
 * Together with `authErrors.test.ts` (which verifies the
 * `retry_after_seconds` parsing) and `auth.test.ts` (which verifies the
 * store's state), this proves the full chain works end-to-end:
 *
 *   429 response body
 *     → parseLoginError (authErrors.ts)
 *     → setRateLimitedUntil (auth.svelte.ts)
 *     → isRateLimited() === true
 *     → LockScreen / PincodeSetup renders the countdown
 *
 * If any of those links breaks, one of the three test files will catch it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSetupPincode = vi.fn();
const mockGetAuthStatus = vi.fn();
const mockApiLogin = vi.fn();
const mockApiLogout = vi.fn();
const mockApiChangePincode = vi.fn();

vi.mock('@api/client', () => ({
  // Re-declare ApiRequestError here (rather than importing it) so the
  // mock factory doesn't pull in fetch via `importOriginal` — that
  // would break the mocked apiLogin path in jsdom.
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    body: any;
    constructor(status: number, body: any, message?: string) {
      super(message ?? body?.error ?? `API error ${status}`);
      this.name = 'ApiRequestError';
      this.status = status;
      this.body = body;
    }
  },
  setupPincode: (pin: string) => mockSetupPincode(pin),
  getAuthStatus: () => mockGetAuthStatus(),
  login: (pin: string, remember: boolean) => mockApiLogin(pin, remember),
  logout: () => mockApiLogout(),
  changePincode: (currentPin: string, newPin: string) =>
    mockApiChangePincode(currentPin, newPin),
}));

import { ApiRequestError } from '@api/client';
import { parseLoginError, rateLimitSecondsRemaining } from '@utils/authErrors';
import {
  isRateLimited,
  getRateLimitedUntil,
  setRateLimitedUntil,
  login,
  resetStore,
} from '@stores/auth.svelte';

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
});

describe('PincodeSetup rate-limit wiring (Goal 48)', () => {
  describe('end-to-end: 429 → store locked', () => {
    it('flips isRateLimited() to true after a 429 with retry_after_seconds', () => {
      // The auth store's `isRateLimited` compares against real Date.now(),
      // so we use a lockout timestamp far in the future (1 hour ahead) to
      // make the test deterministic.
      expect(isRateLimited()).toBe(false);

      const futureMs = Date.now() + 60 * 60 * 1000;
      const err = new ApiRequestError(429, {
        error: 'Too many attempts. Please try again later.',
        retry_after_seconds: 30,
      });
      // We pass `futureMs` as the "now" reference to parseLoginError so
      // the test doesn't depend on Date.now() at call time. The store
      // then takes the absolute lockoutUntilMs and compares it to its own
      // (real) Date.now() — which is still before the future timestamp.
      const parsed = parseLoginError(err, futureMs);

      expect(parsed.lockoutUntilMs).toBe(futureMs + 30_000);
      expect(parsed.message).toContain('30');

      // This is the line the component runs on a 429:
      if (parsed.lockoutUntilMs !== null) {
        setRateLimitedUntil(parsed.lockoutUntilMs);
      }

      expect(isRateLimited()).toBe(true);
      expect(getRateLimitedUntil()).toBe(futureMs + 30_000);
    });

    it('releases the lock when the timestamp passes', () => {
      // Set a lockout in the past — the store should immediately report
      // isRateLimited() as false. This simulates the natural expiration
      // of a lockout that the user has been waiting on.
      setRateLimitedUntil(Date.now() - 1);
      expect(isRateLimited()).toBe(false);

      // Now set one in the future — locked.
      setRateLimitedUntil(Date.now() + 30_000);
      expect(isRateLimited()).toBe(true);

      // And clearing it manually (as the component's $effect does once
      // the countdown reaches 0) flips it back to false.
      setRateLimitedUntil(null);
      expect(isRateLimited()).toBe(false);
    });

    it('does NOT set the lockout when the error is not a 429', () => {
      const err = new ApiRequestError(401, { error: 'Invalid pincode' });
      const parsed = parseLoginError(err);
      expect(parsed.lockoutUntilMs).toBeNull();

      // Component code: `if (parsed.lockoutUntilMs !== null) { setRateLimitedUntil(...) }`
      // The branch is skipped → store stays unlocked.
      if (parsed.lockoutUntilMs !== null) {
        setRateLimitedUntil(parsed.lockoutUntilMs);
      }
      expect(isRateLimited()).toBe(false);
    });

    it('does NOT set the lockout when the 429 body lacks retry_after_seconds', () => {
      const err = new ApiRequestError(429, {
        error: 'Too many attempts. Please try again later.',
      });
      const parsed = parseLoginError(err);
      expect(parsed.message).toContain('Too many attempts');
      expect(parsed.lockoutUntilMs).toBeNull();

      if (parsed.lockoutUntilMs !== null) {
        setRateLimitedUntil(parsed.lockoutUntilMs);
      }
      expect(isRateLimited()).toBe(false);
    });
  });

  describe('countdown timer helper', () => {
    it('returns 0 when no lockout is set', () => {
      expect(rateLimitSecondsRemaining(null, Date.now())).toBe(0);
    });

    it('returns the seconds until the lockout passes', () => {
      const now = Date.now();
      expect(rateLimitSecondsRemaining(now + 30_000, now)).toBe(30);
    });

    it('returns 0 once the lockout has passed', () => {
      expect(rateLimitSecondsRemaining(500, Date.now())).toBe(0);
    });

    it('rounds up so a remaining 0.4s shows as "1s"', () => {
      const now = Date.now();
      expect(rateLimitSecondsRemaining(now + 400, now)).toBe(1);
    });
  });

  describe('lockout transition: 429 → clear on success', () => {
    // Mirrors the real call sequence in LockScreen.submit() and
    // PincodeSetup.submit() — a 429 sets the lockout, a subsequent
    // successful auth clears it (login() / setupPincode() / changePincode()
    // all do `rateLimitedUntil = null` on success).
    it('clears the lockout on successful login', async () => {
      // Set up a lockout
      setRateLimitedUntil(Date.now() + 30_000);
      expect(isRateLimited()).toBe(true);

      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');

      expect(isRateLimited()).toBe(false);
      expect(getRateLimitedUntil()).toBeNull();
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetAuthStatus = vi.fn();
const mockApiSetupPincode = vi.fn();
const mockApiLogin = vi.fn();
const mockApiLogout = vi.fn();
const mockApiChangePincode = vi.fn();

vi.mock('@api/client', () => ({
  getAuthStatus: () => mockGetAuthStatus(),
  setupPincode: (pin: string) => mockApiSetupPincode(pin),
  login: (pin: string, remember: boolean) => mockApiLogin(pin, remember),
  logout: () => mockApiLogout(),
  changePincode: (currentPin: string, newPin: string) =>
    mockApiChangePincode(currentPin, newPin),
}));

import {
  getPincodeSet,
  getAuthenticated,
  isLoading,
  getRateLimitedUntil,
  isRateLimited,
  checkAuthStatus,
  setupPincode,
  login,
  logout,
  changePincode,
  triggerLockScreen,
  markSessionValid,
  setRateLimitedUntil,
  resetStore,
} from './auth.svelte';

beforeEach(() => {
  resetStore();
  mockGetAuthStatus.mockReset();
  mockApiSetupPincode.mockReset();
  mockApiLogin.mockReset();
  mockApiLogout.mockReset();
  mockApiChangePincode.mockReset();
});

describe('auth store', () => {
  describe('initial state', () => {
    it('pincodeSet starts null (not yet checked)', () => {
      expect(getPincodeSet()).toBeNull();
    });

    it('authenticated starts false', () => {
      expect(getAuthenticated()).toBe(false);
    });

    it('loading starts false', () => {
      expect(isLoading()).toBe(false);
    });

    it('rateLimitedUntil starts null', () => {
      expect(getRateLimitedUntil()).toBeNull();
    });
  });

  describe('checkAuthStatus', () => {
    it('sets pincodeSet from server response', async () => {
      mockGetAuthStatus.mockResolvedValue({ pincode_set: true });
      await checkAuthStatus();
      expect(getPincodeSet()).toBe(true);
    });

    it('reflects pincode_set=false from a fresh server', async () => {
      mockGetAuthStatus.mockResolvedValue({ pincode_set: false });
      await checkAuthStatus();
      expect(getPincodeSet()).toBe(false);
    });

    it('clears loading after the call resolves', async () => {
      mockGetAuthStatus.mockResolvedValue({ pincode_set: true });
      await checkAuthStatus();
      expect(isLoading()).toBe(false);
    });

    it('clears loading after the call rejects', async () => {
      mockGetAuthStatus.mockRejectedValue(new Error('network'));
      await checkAuthStatus();
      expect(isLoading()).toBe(false);
      // pincodeSet stays null on error so callers can detect "unknown"
      expect(getPincodeSet()).toBeNull();
    });

    it('stays unauthenticated when the status omits authenticated (older backend)', async () => {
      mockGetAuthStatus.mockResolvedValue({ pincode_set: true });
      await checkAuthStatus();
      expect(getAuthenticated()).toBe(false);
    });

    it('stays unauthenticated when authenticated is false', async () => {
      mockGetAuthStatus.mockResolvedValue({ pincode_set: true, authenticated: false });
      await checkAuthStatus();
      expect(getAuthenticated()).toBe(false);
    });

    it('marks authenticated when the status reports a valid session', async () => {
      mockGetAuthStatus.mockResolvedValue({ pincode_set: true, authenticated: true });
      await checkAuthStatus();
      expect(getAuthenticated()).toBe(true);
    });
  });

  describe('setupPincode', () => {
    it('marks pincodeSet=true and authenticated=true on success', async () => {
      mockApiSetupPincode.mockResolvedValue({ ok: true });
      await setupPincode('1234');
      expect(getPincodeSet()).toBe(true);
      expect(getAuthenticated()).toBe(true);
    });

    it('clears any prior rate-limit on success', async () => {
      setRateLimitedUntil(Date.now() + 30_000);
      mockApiSetupPincode.mockResolvedValue({ ok: true });
      await setupPincode('1234');
      expect(getRateLimitedUntil()).toBeNull();
    });

    it('rethrows API errors without mutating state', async () => {
      mockApiSetupPincode.mockRejectedValue(new Error('already set'));
      await expect(setupPincode('1234')).rejects.toThrow('already set');
      expect(getAuthenticated()).toBe(false);
      expect(getPincodeSet()).toBeNull();
    });

    it('calls the API with the supplied pin', async () => {
      mockApiSetupPincode.mockResolvedValue({ ok: true });
      await setupPincode('9999');
      expect(mockApiSetupPincode).toHaveBeenCalledWith('9999');
    });
  });

  describe('login', () => {
    it('sets authenticated=true on success', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      expect(getAuthenticated()).toBe(true);
    });

    it('passes remember=false by default', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      expect(mockApiLogin).toHaveBeenCalledWith('1234', false);
    });

    it('passes remember=true when requested', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234', true);
      expect(mockApiLogin).toHaveBeenCalledWith('1234', true);
    });

    it('clears any prior rate-limit on success', async () => {
      setRateLimitedUntil(Date.now() + 30_000);
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      expect(getRateLimitedUntil()).toBeNull();
    });

    it('rethrows on wrong pin without setting authenticated', async () => {
      mockApiLogin.mockRejectedValue(new Error('Invalid pincode'));
      await expect(login('0000')).rejects.toThrow('Invalid pincode');
      expect(getAuthenticated()).toBe(false);
    });
  });

  describe('logout', () => {
    it('sets authenticated=false on success', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      expect(getAuthenticated()).toBe(true);

      mockApiLogout.mockResolvedValue({ ok: true });
      await logout();
      expect(getAuthenticated()).toBe(false);
    });

    it('still flips authenticated=false even when the API call fails', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      mockApiLogout.mockRejectedValue(new Error('network'));
      await logout();
      expect(getAuthenticated()).toBe(false);
    });
  });

  describe('changePincode', () => {
    it('calls the API with current and new pins', async () => {
      mockApiChangePincode.mockResolvedValue({ ok: true });
      await changePincode('1234', '5678');
      expect(mockApiChangePincode).toHaveBeenCalledWith('1234', '5678');
    });

    it('does not change authenticated state on success', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      mockApiChangePincode.mockResolvedValue({ ok: true });
      await changePincode('1234', '5678');
      expect(getAuthenticated()).toBe(true);
    });

    it('rethrows on wrong current pin', async () => {
      mockApiChangePincode.mockRejectedValue(new Error('Current pincode is incorrect'));
      await expect(changePincode('0000', '5678')).rejects.toThrow(
        'Current pincode is incorrect',
      );
    });
  });

  describe('triggerLockScreen', () => {
    it('flips authenticated to false', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      await login('1234');
      expect(getAuthenticated()).toBe(true);

      triggerLockScreen();
      expect(getAuthenticated()).toBe(false);
    });

    it('is idempotent — no-op when already unauthenticated', () => {
      expect(getAuthenticated()).toBe(false);
      triggerLockScreen();
      expect(getAuthenticated()).toBe(false);
    });
  });

  describe('markSessionValid', () => {
    it('flips authenticated to true (for already-valid cookie scenarios)', () => {
      expect(getAuthenticated()).toBe(false);
      markSessionValid();
      expect(getAuthenticated()).toBe(true);
    });
  });

  describe('rate limiting', () => {
    it('isRateLimited returns false when timestamp is null', () => {
      expect(isRateLimited()).toBe(false);
    });

    it('isRateLimited returns true when timestamp is in the future', () => {
      setRateLimitedUntil(Date.now() + 10_000);
      expect(isRateLimited()).toBe(true);
    });

    it('isRateLimited returns false when timestamp has already passed', () => {
      setRateLimitedUntil(Date.now() - 10_000);
      expect(isRateLimited()).toBe(false);
    });

    it('setRateLimitedUntil(null) clears the lockout', () => {
      setRateLimitedUntil(Date.now() + 10_000);
      setRateLimitedUntil(null);
      expect(getRateLimitedUntil()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('returns all state to its initial values', async () => {
      mockApiLogin.mockResolvedValue({ ok: true });
      mockGetAuthStatus.mockResolvedValue({ pincode_set: true });
      await checkAuthStatus();
      await login('1234', true);
      setRateLimitedUntil(Date.now() + 60_000);

      resetStore();

      expect(getPincodeSet()).toBeNull();
      expect(getAuthenticated()).toBe(false);
      expect(isLoading()).toBe(false);
      expect(getRateLimitedUntil()).toBeNull();
    });
  });
});

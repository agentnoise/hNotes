import { describe, it, expect } from 'vitest';
import { ApiRequestError } from '@api/client';
import type { ApiError } from '@app-types/index';
import { formatWait, parseLoginError, rateLimitSecondsRemaining } from './authErrors';

/** Backend rate-limit responses will eventually include `retry_after_seconds`
 *  alongside `error`. The current ApiError type only declares `error`, so
 *  we cast through `unknown` for tests covering the planned shape. */
function rateLimitBody(error: string, retryAfterSeconds: unknown): ApiError {
  return { error, retry_after_seconds: retryAfterSeconds } as unknown as ApiError;
}

describe('parseLoginError', () => {
  it('returns "Incorrect PIN or password" on 401', () => {
    const err = new ApiRequestError(401, { error: 'Invalid pincode' });
    const result = parseLoginError(err);
    expect(result.message).toBe('Incorrect PIN or password');
    expect(result.lockoutUntilMs).toBeNull();
  });

  it('returns rate-limit message + lockout timestamp on 429 with retry_after_seconds', () => {
    const err = new ApiRequestError(429, rateLimitBody('Too many attempts', 30));
    const result = parseLoginError(err, 1_000_000);
    expect(result.message).toContain('30');
    expect(result.message).toContain('Too many attempts');
    expect(result.lockoutUntilMs).toBe(1_000_000 + 30_000);
  });

  it('rounds fractional retry_after_seconds up to the next second', () => {
    const err = new ApiRequestError(429, rateLimitBody('Too many attempts', 29.4));
    const result = parseLoginError(err, 0);
    expect(result.message).toContain('30s');
    expect(result.lockoutUntilMs).toBe(30_000);
  });

  it('falls back to generic rate-limit message when retry_after_seconds is absent', () => {
    const err = new ApiRequestError(429, { error: 'Too many attempts' });
    const result = parseLoginError(err);
    expect(result.message).toContain('Too many attempts');
    expect(result.lockoutUntilMs).toBeNull();
  });

  it('ignores non-numeric or non-positive retry_after_seconds', () => {
    const cases: unknown[] = ['soon', 0, -5, NaN];
    for (const value of cases) {
      const err = new ApiRequestError(429, rateLimitBody('x', value));
      const result = parseLoginError(err);
      expect(result.lockoutUntilMs).toBeNull();
    }
  });

  it('returns backend message verbatim on 400 (validation failure)', () => {
    const err = new ApiRequestError(400, { error: 'PIN must be 4-32 digits' });
    const result = parseLoginError(err);
    expect(result.message).toBe('PIN must be 4-32 digits');
    expect(result.lockoutUntilMs).toBeNull();
  });

  it('falls back to "Invalid PIN or password" on 400 with no body message', () => {
    const err = new ApiRequestError(400, null);
    const result = parseLoginError(err);
    expect(result.message).toBe('Invalid PIN or password');
  });

  it('surfaces backend message on other 4xx/5xx statuses', () => {
    const err = new ApiRequestError(503, { error: 'Service unavailable' });
    const result = parseLoginError(err);
    expect(result.message).toBe('Service unavailable');
  });

  it('falls back to a generic "Server error" when other status has no body', () => {
    const err = new ApiRequestError(503, null);
    const result = parseLoginError(err);
    expect(result.message).toBe('Server error (503)');
  });

  it('returns Error.message for non-API errors', () => {
    const result = parseLoginError(new Error('network down'));
    expect(result.message).toBe('network down');
  });

  it('returns a generic message for non-Error throwables', () => {
    expect(parseLoginError('boom').message).toBe('Login failed');
    expect(parseLoginError(null).message).toBe('Login failed');
    expect(parseLoginError(undefined).message).toBe('Login failed');
  });
});

describe('rateLimitSecondsRemaining', () => {
  it('returns 0 when lockoutUntilMs is null', () => {
    expect(rateLimitSecondsRemaining(null, 0)).toBe(0);
  });

  it('returns 0 when lockout has already passed', () => {
    expect(rateLimitSecondsRemaining(500, 1_000)).toBe(0);
  });

  it('returns ceiling of remaining seconds', () => {
    expect(rateLimitSecondsRemaining(10_400, 0)).toBe(11);
    expect(rateLimitSecondsRemaining(10_000, 0)).toBe(10);
    expect(rateLimitSecondsRemaining(10_001, 0)).toBe(11);
  });

  it('returns exactly 1 when less than 1s remains', () => {
    expect(rateLimitSecondsRemaining(100, 0)).toBe(1);
  });
});

describe('formatWait', () => {
  it('reads well for the short and the long lockouts', () => {
    expect([30, 60, 245, 3600].map(formatWait)).toEqual(['30s', '1 min', '4 min 5s', '60 min']);
  });
});

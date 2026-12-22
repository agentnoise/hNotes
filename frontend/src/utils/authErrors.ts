/**
 * Parse a login / setup-pincode error from the API into a user-facing message
 * and an optional rate-limit lockout timestamp. Used by LockScreen and
 * PincodeSetup to surface meaningful errors without each component
 * re-implementing the branching.
 */
import { ApiRequestError } from '@api/client';

export interface ParsedAuthError {
  /** User-facing message safe to render in the lock screen / setup form. */
  message: string;
  /** Unix-ms timestamp when the rate-limit lockout ends. `null` if the
   *  error wasn't a rate-limit response. */
  lockoutUntilMs: number | null;
}

/** Read a `retry_after_seconds` integer from the error body if present.
 *  The backend RateLimiter returns `(attempts, remaining_secs)`, so when
 *  it's wired in the JSON body will look like
 *  `{ error: "...", retry_after_seconds: 30 }`. */
function readRetryAfterSeconds(body: unknown): number | null {
  if (body === null || typeof body !== 'object') return null;
  const value = (body as Record<string, unknown>).retry_after_seconds;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.ceil(value);
}

/** Pull a `.error` string from the JSON body if present, otherwise null. */
function readErrorMessage(body: unknown): string | null {
  if (body === null || typeof body !== 'object') return null;
  const value = (body as Record<string, unknown>).error;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function parseLoginError(err: unknown, now: number = Date.now()): ParsedAuthError {
  if (err instanceof ApiRequestError) {
    if (err.status === 429) {
      const retryAfter = readRetryAfterSeconds(err.body);
      return {
        message: retryAfter
          ? `Too many attempts. Try again in ${formatWait(retryAfter)}.`
          : 'Too many attempts. Please wait and try again.',
        lockoutUntilMs: retryAfter ? now + retryAfter * 1000 : null,
      };
    }
    if (err.status === 401) {
      return { message: 'Incorrect PIN or password', lockoutUntilMs: null };
    }
    if (err.status === 400) {
      // Validation error (e.g. too short). Surface backend
      // message if present; fall back to a generic one.
      return {
        message: readErrorMessage(err.body) ?? 'Invalid PIN or password',
        lockoutUntilMs: null,
      };
    }
    return {
      message: readErrorMessage(err.body) ?? `Server error (${err.status})`,
      lockoutUntilMs: null,
    };
  }

  if (err instanceof Error) {
    return { message: err.message || 'Login failed', lockoutUntilMs: null };
  }

  return { message: 'Login failed', lockoutUntilMs: null };
}

/** Compute seconds remaining until a rate-limit lockout ends. Returns 0 when
 *  the lockout has already passed or is null. Used to drive the LockScreen
 *  countdown without each render computing the math inline. */
export function rateLimitSecondsRemaining(
  lockoutUntilMs: number | null,
  now: number = Date.now(),
): number {
  if (lockoutUntilMs === null) return 0;
  return Math.max(0, Math.ceil((lockoutUntilMs - now) / 1000));
}

/** "45s", "4 min 5s", "60 min": how long until the next try. */
export function formatWait(seconds: number): string {
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  if (min === 0) return `${sec}s`;
  return sec === 0 ? `${min} min` : `${min} min ${sec}s`;
}

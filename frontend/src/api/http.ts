// hnotes-frontend HTTP internals — the fetch wrapper that every domain
// module in this directory builds on. Uses the Vite dev proxy, so paths
// are bare `/notes/...` rather than absolute URLs.
//
// All requests carry `credentials: 'same-origin'` so the `hnotes_session`
// HttpOnly cookie round-trips. A 401 anywhere outside the /auth/* endpoints
// is treated as "session expired" and drops the user to the lock screen via
// `triggerLockScreen()` on the auth store; /auth/login + /auth/change-pincode
// 401s are intentional "wrong pin" responses that the calling component
// surfaces locally instead.

import { triggerLockScreen } from '@stores/auth.svelte';
import type { ApiError } from '@app-types/index';

export const API_BASE = '/api/v1';
/** Prefix for endpoints whose 401s are the calling form's responsibility,
 *  not "session expired". Computed once so the path-prefix check below
 *  doesn't reconstruct it on every request. */
const AUTH_PREFIX = `${API_BASE}/auth/`;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_DELAY_MS = 200;

/** Per-request knobs for the fetch wrapper.
 *  All fields are optional; omit to inherit the defaults (10s timeout,
 *  no retries). Pass on individual `request<T>()` calls when a specific
 *  endpoint needs longer than the global default (AI streaming,
 *  asset uploads) or warrants automatic retry on transient failure
 *  (idempotent reads behind a flaky network). */
export interface RequestOptions {
  /** Override the default 10s timeout. Aborts the underlying fetch via
   *  `AbortController` when exceeded. AbortError is NOT treated as a
   *  retryable failure — when the caller's own timeout fires, more
   *  time clearly isn't the answer. */
  timeoutMs?: number;
  /** Total number of retry attempts after the initial try. `0` (the
   *  default) means "no retries — fail fast". Retries apply only on
   *  transient failures: TypeError from fetch (network error) and
   *  HTTP 502/503/504. 4xx and 500 are surfaced unchanged. */
  retries?: number;
  /** Base delay between retry attempts in milliseconds. Doubles per
   *  attempt (200ms → 400ms → 800ms with the default). Total wall-clock
   *  retry budget is bounded by `retries × timeoutMs + Σ backoff`. */
  retryDelayMs?: number;
}

/** True for HTTP statuses that signal a transient upstream problem worth
 *  retrying when the caller opted in. Tied to 5xx that imply "try again"
 *  semantics — 500 is excluded because it usually means a deterministic
 *  server bug a retry won't fix. */
function isTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/** True for thrown errors that signal a transient client/network blip
 *  worth retrying. AbortError is excluded so timeout overrides aren't
 *  silently extended into multi-attempt waits. */
function isTransientError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return false;
  // `fetch` throws TypeError on network failure (DNS, refused, offline).
  return err instanceof TypeError;
}

/** Custom error thrown for non-OK API responses */
export class ApiRequestError extends Error {
  status: number;
  body: ApiError | null;

  constructor(status: number, body: ApiError | null, message?: string) {
    super(message ?? body?.error ?? `API error ${status}`);
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
  }
}

/** True for /auth/* endpoint paths whose 401s carry "wrong pin / wrong current
 *  pin" semantics rather than "session expired". These must NOT trigger the
 *  global lock screen — the calling form surfaces the error itself.
 *
 *  Uses a path-prefix check rather than substring `includes` so a
 *  hypothetical `/authors/...` endpoint, or a query string that happens
 *  to mention `/auth/`, can't accidentally inherit auth-endpoint semantics.
 *  All callers pass URLs built as `${API_BASE}${path}`, so a prefix check
 *  is exact. */
export function isAuthEndpoint(url: string): boolean {
  return url.startsWith(AUTH_PREFIX);
}

export async function handleErrorResponse(response: Response, url: string): Promise<never> {
  // Global session-expiry handler. Any 401 from a non-/auth/* endpoint means
  // the session cookie is missing or invalid → flip the auth store so the
  // LockScreen overlay appears and the request's caller still sees the error.
  if (response.status === 401 && !isAuthEndpoint(url)) {
    triggerLockScreen();
  }
  let errorBody: ApiError | null = null;
  try {
    errorBody = await response.json();
  } catch {
    // Response body is not JSON
  }
  throw new ApiRequestError(response.status, errorBody);
}

export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}

/** Wraps `fetchWithTimeout` with bounded retries on transient failures
 *  (network errors + 5xx gateway statuses). The default `config.retries`
 *  is `0`, so callers that don't opt in see the same single-attempt
 *  behavior as before.
 *
 *  Backoff is exponential off `retryDelayMs` (200 → 400 → 800 …). The
 *  unconsumed transient response is explicitly cancelled between
 *  attempts so the underlying connection can be released — browsers
 *  usually GC the body but it's polite to be explicit. */
async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<Response> {
  const retries = config.retries ?? 0;
  const baseDelay = config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      const delay = baseDelay * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    try {
      const response = await fetchWithTimeout(url, options, config.timeoutMs);
      if (attempt < retries && isTransientStatus(response.status)) {
        response.body?.cancel().catch(() => {
          /* releasing the body is best-effort */
        });
        continue;
      }
      return response;
    } catch (err) {
      if (attempt < retries && isTransientError(err)) {
        continue;
      }
      throw err;
    }
  }
  // Unreachable: the loop always returns or throws on the final attempt.
  throw new Error('fetchWithRetry exhausted without returning');
}

/** Internal helper shared by `request`/`requestText`/`requestStream`. Resolves
 *  the path against `API_BASE`, runs the retry-aware fetch, and converts any
 *  non-OK status into a thrown `ApiRequestError` (with the auth-aware lock
 *  screen side-effect). On success, returns the live `Response` so the
 *  caller can choose its own parser. */
async function fetchOk(
  path: string,
  options: RequestInit,
  config: RequestOptions,
): Promise<Response> {
  const url = `${API_BASE}${path}`;
  const response = await fetchWithRetry(url, options, config);
  if (!response.ok) {
    return handleErrorResponse(response, url);
  }
  return response;
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<T> {
  const response = await fetchOk(
    path,
    {
      ...options,
      cache: 'no-store',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    },
    config,
  );

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  // Try to parse JSON response; handle empty bodies gracefully
  const text = await response.text();
  if (!text.trim()) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

export async function requestText(
  path: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<string> {
  const response = await fetchOk(path, options, config);
  return response.text();
}

export async function requestStream(
  path: string,
  options: RequestInit = {},
  config: RequestOptions = {},
): Promise<{ content: string; modified: number | null; banner: string | null }> {
  // Force no-cache to prevent stale X-Modified-Time from browser HTTP cache
  // (causes false 409 Conflict on OCC-protected saves)
  const response = await fetchOk(path, { ...options, cache: 'no-store' }, config);

  const content = await response.text();
  const modifiedHeader = response.headers.get('X-Modified-Time');
  const bannerHeader = response.headers.get('X-Banner');
  // Guard against NaN from non-numeric header values.
  const parsed = modifiedHeader ? parseInt(modifiedHeader, 10) : null;
  const modified = parsed !== null && Number.isNaN(parsed) ? null : parsed;

  // X-Banner header contains the relative path to the note's banner image
  // from YAML frontmatter. Omitted when no banner is set.
  // Guard: treat empty/whitespace-only banner headers as null.
  const banner = bannerHeader && bannerHeader.trim() ? bannerHeader : null;

  return { content, modified, banner };
}

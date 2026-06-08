/**
 * Map an `unknown` thrown by an API call into a user-facing message.
 *
 * The cascade — `ApiRequestError` 404 → friendly, other status →
 * `Error N: msg`, other Error → `err.message`, non-Error → fallback —
 * was independently re-implemented in `noteViewer.svelte.ts`,
 * `database.svelte.ts`, and `canvasStore.svelte.ts`. Centralized here
 * so adding (e.g.) a 403/410-aware branch lands in one place.
 *
 * Sibling of `authErrors.ts` which handles the login-specific 401/429
 * cascade with rate-limit lockout parsing — that one is auth-shaped,
 * this one is GET/load-shaped.
 */

import { ApiRequestError } from '@api/client';

export interface LoadErrorOptions {
  /** Friendly message for 404 responses, e.g. `"Note not found"`. */
  notFound: string;
  /** Final fallback when the thrown value isn't an `Error` at all —
   *  e.g. `"Failed to load note"`. Most call sites also fall through
   *  to this for any pure-runtime error since they hand the user a
   *  recovery action that doesn't need the raw message. */
  failedFallback: string;
}

/**
 * Returns a user-facing error string for a failed API load.
 *
 * Cascade:
 *   1. `ApiRequestError` with `status === 404` → `opts.notFound`
 *   2. `ApiRequestError` with any other status → `"Error <status>: <message>"`
 *   3. plain `Error` → `err.message`
 *   4. anything else → `opts.failedFallback`
 */
export function parseLoadError(err: unknown, opts: LoadErrorOptions): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 404) return opts.notFound;
    return `Error ${err.status}: ${err.message}`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return opts.failedFallback;
}

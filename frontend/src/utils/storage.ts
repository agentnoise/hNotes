/**
 * Safe localStorage helpers — wrap localStorage calls in try/catch
 * to avoid errors in sandboxed contexts (SSR, iframes, private mode).
 */

export function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // localStorage unavailable — silent fallback
  }
}

export function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
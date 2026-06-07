/**
 * Persisted-reactive-state factories.
 *
 * Small Svelte 5 wrappers around `$state` that also round-trip through
 * localStorage via `safeGetItem`/`safeSetItem`. Extracted from
 * chatPanelWidth/sidebarWidth (which were near-identical) to give one
 * place for "load from localStorage, validate, clamp, save" so each new
 * persisted preference doesn't re-implement the read/parse/clamp dance.
 *
 * Currently exposes:
 *   persistedNumber  — numeric range-clamped value (sidebar width,
 *                      chat panel width, future zoom level, etc.)
 *
 * NOT used by:
 *   - theme.svelte.ts — has multi-source priority (localStorage >
 *     prefers-color-scheme > default) + system listener + backend sync.
 *   - workspaceStore.svelte.ts — multi-source priority (backend >
 *     localStorage > first workspace) + cross-store validation.
 *   - settings.svelte.ts — persists an id validated against a dynamic
 *     section registry, not a simple value.
 *
 * Each of those owns logic that's load-bearing and would be obscured by
 * forcing them through a generic factory. Listed here so reviewers don't
 * try to migrate them in a future sweep.
 */

import { safeGetItem, safeSetItem } from '@utils/storage';

export interface PersistedNumberOptions {
  /** Value returned when nothing is stored, or stored value is invalid. */
  default: number;
  /** Inclusive lower bound — `set()` clamps up to this; load rejects below. */
  min?: number;
  /** Inclusive upper bound — `set()` clamps down to this; load rejects above. */
  max?: number;
}

export interface PersistedNumberStore {
  /** Current value. Reactive when read from inside a Svelte 5 context. */
  get(): number;
  /**
   * Clamp `value` to [min, max] (when set), commit it, and persist.
   * Out-of-range writes are silently clamped rather than rejected
   * because callers (resize handlers) emit pointermove values
   * continuously and the UX is "stop at the limit", not "ignore".
   */
  set(value: number): void;
  /** Reset to the default in memory only. Does NOT clear localStorage —
   *  the next page load will read the persisted value again. Provided
   *  for test isolation. */
  reset(): void;
}

/**
 * Reactive number persisted to localStorage with range validation.
 *
 * On construction: reads `key` from localStorage. If absent, NaN, or
 * out of `[min, max]`, falls back to `default`. The constructor itself
 * does NOT persist the default — that only happens on the first `set()`.
 *
 * Storage format: `String(value)` — plain numeric, not JSON. Matches
 * the pre-extraction encoding so existing user-persisted widths load
 * without one-shot migration.
 */
export function persistedNumber(
  key: string,
  options: PersistedNumberOptions,
): PersistedNumberStore {
  const { default: defaultValue, min, max } = options;

  const clamp = (n: number): number => {
    let v = n;
    if (typeof min === 'number') v = Math.max(min, v);
    if (typeof max === 'number') v = Math.min(max, v);
    return v;
  };

  const load = (): number => {
    const stored = safeGetItem(key);
    if (!stored) return defaultValue;
    const parsed = Number(stored);
    if (isNaN(parsed)) return defaultValue;
    if (typeof min === 'number' && parsed < min) return defaultValue;
    if (typeof max === 'number' && parsed > max) return defaultValue;
    return parsed;
  };

  let value = $state<number>(load());

  return {
    get: () => value,
    set: (newValue: number) => {
      value = clamp(newValue);
      safeSetItem(key, String(value));
    },
    reset: () => {
      value = defaultValue;
    },
  };
}

/**
 * Whiteboard preferences persistence.
 *
 * The whiteboard editor keeps a small set of per-user defaults — pen
 * color, pen width, pen dash style, and the §45 "born sketchy" toggle —
 * in `localStorage` so they survive page reloads and HMR.
 *
 * The state itself stays in the calling component as Svelte 5 `$state`
 * runes (runes only work inside `.svelte` / `.svelte.ts` files compiled
 * by the Svelte plugin; this is a plain `.ts` hook so it has to stay
 * stateless). The hook hands back two functions:
 *
 *   - `load()` — read once at `onMount`, returning the persisted prefs
 *     (or undefined fields when no entry exists). Handles the legacy
 *     `hnotes_wb_pen` → `hnotes_wb_prefs` key migration in-place: if
 *     the legacy entry is the only one present, we read it, write the
 *     new shape, and delete the legacy entry in one shot.
 *
 *   - `save(prefs)` — write the current values back. The caller wires
 *     this into a `$effect` that fires on any pref change.
 */

import { safeGetItem, safeRemoveItem, safeSetItem } from '@utils/storage';

/** Storage shape. Every field is optional on read so legacy / partial
 *  entries are tolerated. */
export interface WhiteboardPrefs {
  width?: number;
  color?: string;
  style?: 'solid' | 'dashed' | 'dotted';
  globalSketchy?: boolean;
}

const PREFS_STORAGE_KEY = 'hnotes_wb_prefs';
const LEGACY_PEN_STORAGE_KEY = 'hnotes_wb_pen';

function isPenStyle(v: unknown): v is WhiteboardPrefs['style'] {
  return v === 'solid' || v === 'dashed' || v === 'dotted';
}

/**
 * Read the persisted prefs. Returns `{}` when nothing is stored or the
 * stored value is unparseable — the caller falls back to its compiled-in
 * defaults. If only the legacy key is present, this function reads it,
 * writes the new shape back, and deletes the legacy entry, so subsequent
 * loads no longer pay the migration cost.
 */
export function loadWhiteboardPrefs(): WhiteboardPrefs {
  let raw = safeGetItem(PREFS_STORAGE_KEY);
  let migrating = false;
  if (!raw) {
    raw = safeGetItem(LEGACY_PEN_STORAGE_KEY);
    migrating = !!raw;
  }
  if (!raw) return {};

  let parsed: Partial<WhiteboardPrefs>;
  try {
    parsed = JSON.parse(raw) as Partial<WhiteboardPrefs>;
  } catch {
    return {};
  }

  const out: WhiteboardPrefs = {};
  if (
    typeof parsed.width === 'number' &&
    parsed.width > 0 &&
    parsed.width <= 100
  ) {
    out.width = parsed.width;
  }
  if (typeof parsed.color === 'string') out.color = parsed.color;
  if (isPenStyle(parsed.style)) out.style = parsed.style;
  if (typeof parsed.globalSketchy === 'boolean') out.globalSketchy = parsed.globalSketchy;

  if (migrating) {
    safeSetItem(PREFS_STORAGE_KEY, JSON.stringify(out));
    safeRemoveItem(LEGACY_PEN_STORAGE_KEY);
  }
  return out;
}

/**
 * Persist the prefs. Safe to call frequently — Svelte 5 effects will
 * batch by themselves, and localStorage writes are cheap synchronous
 * IO. Failures (quota, private mode) are swallowed.
 */
export function saveWhiteboardPrefs(prefs: WhiteboardPrefs): void {
  safeSetItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
}

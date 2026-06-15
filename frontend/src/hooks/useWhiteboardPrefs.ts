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
import {
  EASING_NAMES,
  PEN_TYPES,
  type EasingName,
  type PenAdvancedOverrides,
  type PenType,
} from '../components/whiteboard/penPresets';

/** Storage shape. Every field is optional on read so legacy / partial
 *  entries are tolerated. `style` is preserved on read for backward
 *  compatibility with §44 saves but is no longer consumed by the
 *  editor — FreehandBrush produces filled polygons that don't dash. */
export interface WhiteboardPrefs {
  width?: number;
  color?: string;
  style?: 'solid' | 'dashed' | 'dotted';
  globalSketchy?: boolean;
  /** §48 — currently-selected pen type (Phase 1 of the handwritten-notes
   *  initiative). */
  penType?: PenType;
  /** §48 — per-pen-type last-used widths. The editor remembers the size
   *  for each pen independently so switching tools doesn't reset it. */
  penWidths?: Partial<Record<PenType, number>>;
  /** §54 — per-pen-type last-used colors. Same per-pen memory pattern
   *  as widths; lets Highlighter stay yellow while Pen stays black. */
  penColors?: Partial<Record<PenType, string>>;
  /** §55 — per-pen-type advanced stroke-shape overrides
   *  (thinning / smoothing / streamline / easing). Empty / missing
   *  fields fall back to the pen's preset defaults. */
  penAdvanced?: Partial<Record<PenType, PenAdvancedOverrides>>;
}

const PREFS_STORAGE_KEY = 'hnotes_wb_prefs';
const LEGACY_PEN_STORAGE_KEY = 'hnotes_wb_pen';

function isPenStyle(v: unknown): v is WhiteboardPrefs['style'] {
  return v === 'solid' || v === 'dashed' || v === 'dotted';
}

function isPenType(v: unknown): v is PenType {
  return typeof v === 'string' && (PEN_TYPES as readonly string[]).includes(v);
}

function sanitizePenWidths(
  v: unknown,
): Partial<Record<PenType, number>> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Partial<Record<PenType, number>> = {};
  for (const k of Object.keys(v as Record<string, unknown>)) {
    if (!isPenType(k)) continue;
    const w = (v as Record<string, unknown>)[k];
    if (typeof w === 'number' && w > 0 && w <= 100) {
      out[k] = w;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizePenColors(
  v: unknown,
): Partial<Record<PenType, string>> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Partial<Record<PenType, string>> = {};
  for (const k of Object.keys(v as Record<string, unknown>)) {
    if (!isPenType(k)) continue;
    const c = (v as Record<string, unknown>)[k];
    if (typeof c === 'string' && c.length > 0 && c.length <= 32) {
      out[k] = c;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isEasingName(v: unknown): v is EasingName {
  return typeof v === 'string' && (EASING_NAMES as readonly string[]).includes(v);
}

function sanitizeAdvancedEntry(v: unknown): PenAdvancedOverrides | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const src = v as Record<string, unknown>;
  const out: PenAdvancedOverrides = {};
  if (typeof src.thinning === 'number' && src.thinning >= -1 && src.thinning <= 1) {
    out.thinning = src.thinning;
  }
  if (typeof src.smoothing === 'number' && src.smoothing >= 0 && src.smoothing <= 1) {
    out.smoothing = src.smoothing;
  }
  if (typeof src.streamline === 'number' && src.streamline >= 0 && src.streamline <= 1) {
    out.streamline = src.streamline;
  }
  if (isEasingName(src.easing)) {
    out.easing = src.easing;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizePenAdvanced(
  v: unknown,
): Partial<Record<PenType, PenAdvancedOverrides>> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Partial<Record<PenType, PenAdvancedOverrides>> = {};
  for (const k of Object.keys(v as Record<string, unknown>)) {
    if (!isPenType(k)) continue;
    const entry = sanitizeAdvancedEntry((v as Record<string, unknown>)[k]);
    if (entry) out[k] = entry;
  }
  return Object.keys(out).length > 0 ? out : undefined;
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
  if (isPenType(parsed.penType)) out.penType = parsed.penType;
  const sanitizedWidths = sanitizePenWidths(parsed.penWidths);
  if (sanitizedWidths) out.penWidths = sanitizedWidths;
  const sanitizedColors = sanitizePenColors(parsed.penColors);
  if (sanitizedColors) out.penColors = sanitizedColors;
  const sanitizedAdvanced = sanitizePenAdvanced(parsed.penAdvanced);
  if (sanitizedAdvanced) out.penAdvanced = sanitizedAdvanced;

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

/**
 * §81 plugin fences (client model A).
 *
 * A plugin declares fenced code-block languages in its manifest. Each one is
 * rendered either
 *
 *   - by an `endpoint`: hnotes POSTs the fence text to the plugin's server
 *     code, which replies `{ "html": "…" }` or `{ "svg": "…" }`; hnotes cleans
 *     it ({@link sanitizePluginHtml}) and shows it read-only; or
 *   - by a `view`: one of the plugin's HTML files, shown in a sandboxed frame
 *     and given the fence text over the message broker (`PluginView`).
 *
 * No plugin code runs in the app page, and neither path can reach the
 * editor document.
 */

import DOMPurify from 'dompurify';
import { SvelteMap } from 'svelte/reactivity';
import type { PluginFenceDef } from '@app-types/index';

export interface PluginFence {
  pluginId: string;
  language: string;
  endpoint?: string;
  view?: string;
  /** The plugin's declared server endpoints (what a view may `call`). */
  endpoints: string[];
}

/** Built-in fence languages plugins may not take over. */
const BUILTIN_LANGUAGES = new Set(['query', 'mermaid']);

// Reactive, so code blocks already on screen pick up a plugin that loads
// (or unloads) after them.
const registry = new SvelteMap<string, PluginFence>();

function normalize(language: string): string {
  return language.trim().toLowerCase();
}

/** Register a plugin's fences. Built-in languages and declarations with
 *  neither or both of endpoint/view are ignored; the last plugin to register
 *  a language wins. */
export function registerPluginFences(
  pluginId: string,
  defs: PluginFenceDef[],
  endpoints: string[] = [],
): void {
  for (const def of defs) {
    if (!def || typeof def.language !== 'string') continue;
    const language = normalize(def.language);
    if (!language || BUILTIN_LANGUAGES.has(language)) continue;
    const hasEndpoint = typeof def.endpoint === 'string' && def.endpoint !== '';
    const hasView = typeof def.view === 'string' && def.view !== '';
    if (hasEndpoint === hasView) continue;
    registry.set(language, {
      pluginId,
      language,
      endpoints,
      ...(hasEndpoint ? { endpoint: def.endpoint } : { view: def.view }),
    });
  }
}

/** Remove every fence a plugin registered (on unload/disable). */
export function unregisterPluginFences(pluginId: string): void {
  for (const [lang, entry] of registry) {
    if (entry.pluginId === pluginId) registry.delete(lang);
  }
  renderCache.clear();
}

// ── Rendered endpoint fences, shared by every code block ─────────────────

const RENDER_CACHE_SIZE = 50;
/** How long a drawing is reused. A plugin may draw from data that changes
 *  (a calendar, a feed), so after this the block asks again. */
export const RENDER_CACHE_TTL_MS = 5 * 60 * 1000;
const renderCache = new Map<string, { markup: string; at: number }>();

/** The note path is part of the key: a plugin may draw from it (a `calendar`
 *  block with no date shows the daily note's day). */
function renderKey(fence: PluginFence, source: string, notePath: string | null): string {
  return `${fence.pluginId}\u0000${fence.language}\u0000${notePath ?? ''}\u0000${source}`;
}

/** Cleaned markup already rendered for this fence text in this note, if
 *  it is still fresh. */
export function getRenderedFence(
  fence: PluginFence,
  source: string,
  notePath: string | null,
  now = Date.now(),
): string | undefined {
  const key = renderKey(fence, source, notePath);
  const hit = renderCache.get(key);
  if (!hit) return undefined;
  if (now - hit.at > RENDER_CACHE_TTL_MS) {
    renderCache.delete(key);
    return undefined;
  }
  return hit.markup;
}

/** Keep cleaned markup for this fence text (least recently added dropped first). */
export function rememberRenderedFence(
  fence: PluginFence,
  source: string,
  notePath: string | null,
  markup: string,
  now = Date.now(),
): void {
  const key = renderKey(fence, source, notePath);
  renderCache.delete(key);
  renderCache.set(key, { markup, at: now });
  if (renderCache.size > RENDER_CACHE_SIZE) {
    renderCache.delete(renderCache.keys().next().value as string);
  }
}

/** Event sent on `window` when a plugin's drawings are stale (its settings
 *  changed): its blocks on screen draw again. `detail` is the plugin id. */
export const FENCES_STALE_EVENT = 'hnotes:plugin-fences-stale';

/** Forget a plugin's drawings and tell its blocks on screen to draw again. */
export function forgetRenderedFences(pluginId: string): void {
  for (const key of [...renderCache.keys()]) {
    if (key.startsWith(`${pluginId}\u0000`)) renderCache.delete(key);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FENCES_STALE_EVENT, { detail: pluginId }));
  }
}

/** The plugin fence for a language, or null (always null for built-ins). */
export function getPluginFence(language: string): PluginFence | null {
  const lang = normalize(language);
  if (BUILTIN_LANGUAGES.has(lang)) return null;
  return registry.get(lang) ?? null;
}

/** The fence languages the enabled plugins render, sorted (reactive). */
export function getPluginFenceLanguages(): string[] {
  return [...registry.keys()].sort();
}

/** Test isolation. */
export function resetPluginFences(): void {
  registry.clear();
  renderCache.clear();
}

// ── Cleaning plugin HTML / SVG ───────────────────────────────────────────

/** Tags never kept: anything that runs code, loads a page, takes input or
 *  restyles the app (a `<style>` element would apply to the whole page). */
const FORBID_TAGS = [
  'script', 'style', 'iframe', 'frame', 'object', 'embed', 'link', 'meta', 'base',
  'form', 'input', 'button', 'textarea', 'select', 'option', 'foreignObject',
  'audio', 'video', 'source', 'track', 'portal',
];

const FORBID_ATTR = ['srcset', 'action', 'formaction', 'ping', 'background', 'poster'];

/** Only `data:image/…` sources are kept, so a rendered fence can't make the
 *  browser contact another server (which would tell it you opened the note). */
function isInlineImage(value: string): boolean {
  return /^data:image\/(png|gif|jpeg|webp|svg\+xml);/i.test(value.trim());
}

/** Our own DOMPurify instance, so these hooks never touch other users'. */
let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier(): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;
  const p = DOMPurify(window);
  p.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element;
    if (typeof el.getAttribute !== 'function') return;
    for (const attr of ['src', 'xlink:href']) {
      const v = el.getAttribute(attr);
      if (v !== null && !isInlineImage(v)) el.removeAttribute(attr);
    }
    // Inline styles are kept (layout, theme variables), but not ones that
    // could load something: url(), image-set(), @import, expression().
    const style = el.getAttribute('style');
    if (style !== null && /url\s*\(|image-set|@import|expression\s*\(|\\/i.test(style)) {
      el.removeAttribute('style');
    }
    const href = el.getAttribute('href');
    if (href !== null) {
      if (el.tagName.toLowerCase() === 'a' && /^https?:\/\//i.test(href.trim())) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      } else if (!href.startsWith('#') && !isInlineImage(href)) {
        el.removeAttribute('href');
      }
    }
  });
  purifier = p;
  return p;
}

/** Clean HTML or SVG a plugin returned for a fence. Scripts, event handlers,
 *  style sheets, frames, forms and every outside URL (except plain links,
 *  which open in a new tab) are removed. */
export function sanitizePluginHtml(markup: string): string {
  return getPurifier().sanitize(markup, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    FORBID_TAGS,
    FORBID_ATTR,
    ADD_ATTR: ['target'],
    ALLOW_DATA_ATTR: false,
  }) as string;
}

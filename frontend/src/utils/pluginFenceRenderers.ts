/**
 * §69 client extensions — plugin fence renderers (the constrained editor
 * surface, option C).
 *
 * A plugin registers a renderer for a fenced code-block language (e.g.
 * ```` ```chart ````), like the built-in mermaid/query embeds. The renderer is
 * handed the fence's text and a host-owned container `<div>` and renders
 * read-only output into it. It has **no access to the ProseMirror document** —
 * it cannot mutate, corrupt, or freeze the editor, only its own output box.
 * This is the deliberately narrow, host-mediated alternative to exposing
 * arbitrary TipTap/ProseMirror extensions (deferred until a client sandbox
 * exists — see §69 decision #5).
 */

/**
 * Renders `code` into `container`. May return a cleanup function that the host
 * calls before re-rendering or on teardown (to dispose timers, listeners, etc.).
 */
export type PluginFenceRenderer = (
  code: string,
  container: HTMLElement,
) => void | (() => void);

export interface PluginFenceRendererDef {
  /** The fence language token this renderer handles (case-insensitive). */
  language: string;
  render: PluginFenceRenderer;
}

interface Registered {
  pluginId: string;
  render: PluginFenceRenderer;
}

/** Built-in fence languages plugins may not override. */
const BUILTIN_LANGUAGES = new Set(['query', 'mermaid']);

const registry = new Map<string, Registered>();

function normalize(language: string): string {
  return language.trim().toLowerCase();
}

/**
 * Register a plugin's fence renderers. Built-in languages are ignored (a
 * plugin can't shadow `query`/`mermaid`); the last plugin to register a given
 * language wins.
 */
export function registerPluginFenceRenderers(
  pluginId: string,
  defs: PluginFenceRendererDef[],
): void {
  for (const def of defs) {
    if (!def || typeof def.render !== 'function' || typeof def.language !== 'string') {
      continue;
    }
    const lang = normalize(def.language);
    if (!lang || BUILTIN_LANGUAGES.has(lang)) continue;
    registry.set(lang, { pluginId, render: def.render });
  }
}

/** Remove every renderer a plugin registered (on unload/disable). */
export function unregisterPluginFenceRenderers(pluginId: string): void {
  for (const [lang, entry] of registry) {
    if (entry.pluginId === pluginId) {
      registry.delete(lang);
    }
  }
}

/** The renderer for a language, or null. Built-in languages always return null
 *  so the caller's own handling wins. */
export function getPluginFenceRenderer(language: string): PluginFenceRenderer | null {
  const lang = normalize(language);
  if (BUILTIN_LANGUAGES.has(lang)) return null;
  return registry.get(lang)?.render ?? null;
}

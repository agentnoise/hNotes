/**
 * §52 Phase 2 — Mermaid lazy loader. Mermaid (~700KB) is only imported the
 * first time a `mermaid` fence renders, via dynamic import. `securityLevel:
 * 'strict'` makes mermaid sanitize the SVG it returns, so it's safe to inject.
 */
type Mermaid = typeof import('mermaid')['default'];

export type MermaidTheme = 'default' | 'dark' | 'neutral';

let mermaidPromise: Promise<Mermaid> | null = null;
let seq = 0;

function getMermaid(): Promise<Mermaid> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((m) => m.default);
  }
  return mermaidPromise;
}

/**
 * Render Mermaid source to an SVG string, or an error message. Re-initializes
 * with the given theme each call so theme switches take effect.
 */
export async function renderMermaid(
  code: string,
  theme: MermaidTheme,
): Promise<{ svg: string } | { error: string }> {
  const mermaid = await getMermaid();
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
  // A fresh, DOM-id-safe id per render (mermaid mounts a temp node by id).
  const id = `mermaid-svg-${Date.now()}-${seq++}`;
  try {
    const { svg } = await mermaid.render(id, code);
    return { svg };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Invalid diagram' };
  }
}

/**
 * §52 KaTeX lazy loader. KaTeX (JS + CSS + fonts, ~75KB gz) is only pulled in
 * the first time a note actually renders math, via dynamic import. The CSS is
 * imported for its side-effect (Vite injects the stylesheet, which pulls the
 * fonts). Subsequent calls reuse the cached promise.
 */
type Katex = typeof import('katex')['default'];

let katexPromise: Promise<Katex> | null = null;

export function loadKatex(): Promise<Katex> {
  if (!katexPromise) {
    katexPromise = (async () => {
      const [mod] = await Promise.all([
        import('katex'),
        // Side-effect import — lazily injects KaTeX's stylesheet + fonts.
        import('katex/dist/katex.min.css').catch(() => undefined),
      ]);
      return mod.default;
    })();
  }
  return katexPromise;
}

/**
 * Render LaTeX to an HTML string. Resolves to `null` on a fatal error (KaTeX
 * itself renders most errors inline in red because `throwOnError` is false).
 */
export async function renderMath(latex: string, displayMode: boolean): Promise<string | null> {
  if (!latex.trim()) return '';
  const katex = await loadKatex();
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      output: 'html',
    });
  } catch {
    return null;
  }
}

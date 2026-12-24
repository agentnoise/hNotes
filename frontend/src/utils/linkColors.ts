/**
 * Colors the underline of links to other notes (Notebook layout). The colors
 * go in a style sheet of their own: the editor would take a style set on its
 * elements for an edit.
 */

const escaped = (text: string): string => text.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ');

/** A rule for each target that `colorOf` has a color for. */
export function linkRules(targets: Iterable<string>, colorOf: (target: string) => string | null): string {
  return [...targets]
    .flatMap((target) => {
      const color = colorOf(target);
      return color
        ? [`[data-layout="notebook"] .nb-page.app-content a.wikilink[data-wikilink="${escaped(target)}"] { border-bottom: 2px solid ${color}; }`]
        : [];
    })
    .join('\n');
}

/** Keep the links inside `page` colored. Returns a cleanup function. */
export function colorLinks(page: HTMLElement, colorOf: (target: string) => string | null): () => void {
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  let shown = '';
  let frame = 0;

  const color = (): void => {
    frame = 0;
    const targets = new Set([...page.querySelectorAll<HTMLElement>('a.wikilink')].map((a) => a.dataset.wikilink ?? ''));
    const key = JSON.stringify([...targets].sort());
    if (key === shown) return;
    shown = key;
    sheet.replaceSync(linkRules(targets, colorOf));
  };
  const changes = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(color);
  });
  changes.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-wikilink'] });
  color();

  return () => {
    changes.disconnect();
    cancelAnimationFrame(frame);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  };
}

/**
 * Figure store — a picture or diagram opened across both pages of the
 * Notebook layout.
 */
export type Figure =
  | { kind: 'image'; src: string; caption: string }
  /** `svg` is markup the app drew itself (mermaid, in its strict mode). */
  | { kind: 'svg'; svg: string; caption: string };

let figure = $state.raw<Figure | null>(null);

export function getFigure(): Figure | null {
  return figure;
}

export function openFigure(next: Figure): void {
  figure = next;
}

export function closeFigure(): void {
  figure = null;
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  figure = null;
}

/**
 * §59 Phase 2 — HTML overlay for whiteboard note nodes.
 *
 * A `<canvas>` can't host real HTML, so each visible NoteNode is painted as a
 * DOM **card** (border, clickable title, live markdown body) positioned over
 * the fabric canvas and synced to the object's screen rect on every render /
 * viewport change. The NoteNode object owns geometry + interaction but is
 * visually transparent; keeping the whole card in one DOM layer avoids z-order
 * mismatches between canvas chrome and an HTML body.
 *
 * Crispness: the card is sized in *screen pixels* and its `font-size` scales
 * with the on-screen scale — everything inside is `em`-based, so text is
 * re-rendered sharply at any zoom instead of being a magnified bitmap (which is
 * what CSS `transform: scale()` produced). The title is a real link (the header
 * is the only interactive part) that opens the note; double-click the card
 * body still opens it too.
 *
 * Content is fetched per note path (cached) and rendered with the shared
 * `renderMarkdown` pipeline into self-contained `.wb-note-md` styles. A deleted
 * note shows a "missing note" state. `refreshAll()` re-fetches (wired to the
 * §60 notes-revision bump so a save elsewhere updates the previews).
 */
import type { Canvas } from 'fabric';
import { NoteNode, isNoteNodeObject } from '@components/whiteboard/NoteNode';
import { getNote } from '@api/notes';
import { renderMarkdown } from '@utils/markdown';

/** How much of a note's body to render in the preview (chars). */
const EXCERPT_CHARS = 2000;
/** Card content font-size (px) at zoom 1 / scale 1; scaled by fontScale. */
const BASE_FONT = 13;

type ContentState = 'loading' | 'ready' | 'missing';
interface Entry {
  state: ContentState;
  html: string;
}

export interface NoteNodeOverlay {
  /** Reposition + repaint every note-node overlay from current canvas state. */
  sync(): void;
  /** Invalidate all cached content and re-fetch (e.g. after a note save). */
  refreshAll(): void;
  /** Toggle whether the card headers act as links (off during connector drag). */
  setInteractive(on: boolean): void;
  /** Remove listeners and all overlay DOM. */
  destroy(): void;
}

/** Strip a leading YAML frontmatter block and clamp to a preview excerpt. */
export function excerpt(markdown: string): string {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n?/, '');
  return body.slice(0, EXCERPT_CHARS);
}

/** Geometry inputs for a note node's card overlay (axis-aligned, top-left origin). */
export interface CardLayoutInput {
  left: number;
  top: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  /** Canvas viewport transform `[a, b, c, d, e, f]` (a = d = zoom; e/f = pan). */
  vt: number[];
  /** Canvas CSS size for offscreen culling. */
  canvasWidth: number;
  canvasHeight: number;
}

export interface CardLayout {
  /** Whether the node intersects the viewport (else cull/hide). */
  visible: boolean;
  /** Screen-space position + size (CSS px). */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Multiplier applied to the base font-size so text scales with the node. */
  fontScale: number;
}

/**
 * Map a note node's full rect to a screen-space box + font scale. The card is
 * sized in screen pixels and its content scales via `font-size` (not a CSS
 * transform), so text stays crisp at any zoom/scale. Pure — unit-tested.
 */
export function computeCardLayout(p: CardLayoutInput): CardLayout {
  const zoom = p.vt[0] || 1;
  const left = zoom * p.left + p.vt[4];
  const top = zoom * p.top + p.vt[5];
  const effX = p.scaleX * zoom;
  const effY = p.scaleY * zoom;
  const width = p.width * effX;
  const height = p.height * effY;
  const visible =
    left < p.canvasWidth && top < p.canvasHeight && left + width > 0 && top + height > 0;
  return { visible, left, top, width, height, fontScale: effY };
}

export function createNoteNodeOverlay(opts: {
  canvas: Canvas;
  container: HTMLElement;
  getRoot: () => string | undefined;
  onOpen: (path: string) => void;
}): NoteNodeOverlay {
  const { canvas, container, getRoot, onOpen } = opts;
  const pool = new Map<NoteNode, HTMLElement>();
  const content = new Map<string, Entry>();
  const inflight = new Set<string>();

  function fetchContent(path: string): void {
    if (!path || inflight.has(path) || content.has(path)) return;
    inflight.add(path);
    content.set(path, { state: 'loading', html: '' });
    getNote(path, getRoot())
      .then((res) => {
        content.set(path, {
          state: 'ready',
          html: renderMarkdown(excerpt(res.content), getRoot()),
        });
      })
      .catch(() => {
        content.set(path, { state: 'missing', html: '' });
      })
      .finally(() => {
        inflight.delete(path);
        sync();
      });
  }

  function ensureDiv(node: NoteNode): HTMLElement {
    let div = pool.get(node);
    if (!div) {
      div = document.createElement('div');
      div.className = 'wb-note-card';

      const header = document.createElement('div');
      header.className = 'wb-note-header';
      header.title = 'Open note';
      const title = document.createElement('span');
      title.className = 'wb-note-title';
      const icon = document.createElement('span');
      icon.className = 'wb-note-open';
      icon.textContent = '↗'; // ↗
      header.append(title, icon);
      // The header is the only interactive part of the card — a link that
      // opens the note. The body stays pointer-events:none so the node keeps
      // its canvas drag/select/double-click behavior.
      header.addEventListener('click', (e) => {
        e.stopPropagation();
        if (node.notePath) onOpen(node.notePath);
      });

      const body = document.createElement('div');
      body.className = 'wb-note-content wb-note-md';

      div.append(header, body);
      container.appendChild(div);
      pool.set(node, div);
    }
    return div;
  }

  function applyContent(node: NoteNode, div: HTMLElement): void {
    const entry = content.get(node.notePath);
    const state: ContentState = entry?.state ?? 'loading';
    const key = `${node.notePath}|${state}`;
    if (div.dataset.key === key) return;
    div.dataset.key = key;
    div.classList.toggle('wb-note-card--missing', state === 'missing');

    const header = div.children[0] as HTMLElement;
    const body = div.children[1] as HTMLElement;
    (header.querySelector('.wb-note-title') as HTMLElement).textContent = node.title;
    if (state === 'ready') {
      // Sanitized by renderMarkdown.
      body.innerHTML = entry!.html;
    } else {
      body.innerHTML = '';
      body.textContent = state === 'missing' ? 'Note not found' : 'Loading…';
    }
  }

  function position(node: NoteNode, div: HTMLElement): void {
    const layout = computeCardLayout({
      left: node.left ?? 0,
      top: node.top ?? 0,
      width: node.width ?? 0,
      height: node.height ?? 0,
      scaleX: node.scaleX ?? 1,
      scaleY: node.scaleY ?? 1,
      vt: canvas.viewportTransform ?? [1, 0, 0, 1, 0, 0],
      canvasWidth: canvas.getWidth(),
      canvasHeight: canvas.getHeight(),
    });

    const visible = node.visible !== false && layout.visible;
    div.style.display = visible ? '' : 'none';
    if (!visible) return;

    // Position via translate (compositor-friendly, no blur) and scale content
    // via font-size (crisp) rather than a CSS transform scale.
    div.style.transform = `translate(${layout.left}px, ${layout.top}px)`;
    div.style.width = `${layout.width}px`;
    div.style.height = `${layout.height}px`;
    div.style.fontSize = `${BASE_FONT * layout.fontScale}px`;
  }

  function sync(): void {
    const nodes = canvas.getObjects().filter(isNoteNodeObject) as NoteNode[];
    const seen = new Set<NoteNode>();
    for (const node of nodes) {
      seen.add(node);
      if (node.notePath) fetchContent(node.notePath);
      const div = ensureDiv(node);
      applyContent(node, div);
      position(node, div);
    }
    // Drop overlays whose node was removed from the canvas.
    for (const [node, div] of pool) {
      if (!seen.has(node)) {
        div.remove();
        pool.delete(node);
      }
    }
  }

  function refreshAll(): void {
    content.clear();
    for (const div of pool.values()) delete div.dataset.key;
    sync();
  }

  function setInteractive(on: boolean): void {
    container.classList.toggle('wb-note-overlay--noninteractive', !on);
  }

  const onAfterRender = (): void => sync();
  canvas.on('after:render', onAfterRender);

  function destroy(): void {
    canvas.off('after:render', onAfterRender);
    for (const div of pool.values()) div.remove();
    pool.clear();
    content.clear();
    inflight.clear();
  }

  return { sync, refreshAll, setInteractive, destroy };
}

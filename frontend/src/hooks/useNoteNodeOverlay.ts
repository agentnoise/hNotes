/**
 * §59 Phase 2 — HTML overlay for whiteboard note nodes.
 *
 * A `<canvas>` can't host real HTML, so each visible NoteNode is painted as a
 * DOM **card** (border, title bar, live markdown body) absolutely positioned
 * over the fabric canvas and transform-synced to the object's screen rect on
 * every render / viewport change. The NoteNode object owns geometry +
 * interaction but is visually transparent; keeping the whole card in one DOM
 * layer avoids z-order mismatches between canvas chrome and an HTML body.
 *
 * Content is fetched per note path (cached) and rendered with the shared
 * `renderMarkdown` pipeline. A deleted note shows a "missing note" state.
 * `refreshAll()` re-fetches (wired to the §60 notes-revision bump so a save
 * elsewhere updates the previews).
 */
import type { Canvas } from 'fabric';
import { NoteNode, isNoteNodeObject } from '@components/whiteboard/NoteNode';
import { getNote } from '@api/notes';
import { renderMarkdown } from '@utils/markdown';

/** How much of a note's body to render in the preview (chars). */
const EXCERPT_CHARS = 2000;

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
  /** CSS width/height of the (unscaled) card box, in object-local units. */
  width: number;
  height: number;
  /** CSS transform mapping the local card box onto the screen rect. */
  transform: string;
}

/**
 * Map a note node's full rect to a screen-space CSS transform. The card div is
 * sized in the object's local units and `scale()`d to screen so the whole card
 * (border, title, body) scales exactly with the node under zoom. Pure —
 * unit-tested.
 */
export function computeCardLayout(p: CardLayoutInput): CardLayout {
  const zoom = p.vt[0] || 1;
  const screenLeft = zoom * p.left + p.vt[4];
  const screenTop = zoom * p.top + p.vt[5];
  const scaleXScreen = p.scaleX * zoom;
  const scaleYScreen = p.scaleY * zoom;
  const screenW = p.width * scaleXScreen;
  const screenH = p.height * scaleYScreen;

  const visible =
    screenLeft < p.canvasWidth &&
    screenTop < p.canvasHeight &&
    screenLeft + screenW > 0 &&
    screenTop + screenH > 0;

  return {
    visible,
    width: p.width,
    height: p.height,
    transform:
      `translate(${screenLeft}px, ${screenTop}px) ` +
      `scale(${scaleXScreen}, ${scaleYScreen})`,
  };
}

export function createNoteNodeOverlay(opts: {
  canvas: Canvas;
  container: HTMLElement;
  getRoot: () => string | undefined;
}): NoteNodeOverlay {
  const { canvas, container, getRoot } = opts;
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
      const body = document.createElement('div');
      body.className = 'wb-note-content prose';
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
    header.textContent = node.title;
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

    div.style.width = `${layout.width}px`;
    div.style.height = `${layout.height}px`;
    div.style.transform = layout.transform;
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

  const onAfterRender = (): void => sync();
  canvas.on('after:render', onAfterRender);

  function destroy(): void {
    canvas.off('after:render', onAfterRender);
    for (const div of pool.values()) div.remove();
    pool.clear();
    content.clear();
    inflight.clear();
  }

  return { sync, refreshAll, destroy };
}

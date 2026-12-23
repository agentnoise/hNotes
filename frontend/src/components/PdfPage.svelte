<script lang="ts">
  /**
   * PdfPage — one page of a PDF, with its text and annotations.
   *
   * Layering: canvas (bottom) → text layer (selectable) → annotation layer.
   * The annotation layer is pointer-events:none so it never blocks text
   * selection; its markers/highlight-rects opt back into pointer events, and a
   * full-surface click-catcher is mounted only while the note tool is active.
   */
  import * as pdfjsLib from 'pdfjs-dist';
  import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist';
  import {
    annotationsForPage,
    getActiveTool,
    getSelected,
    getSelectedId,
    select,
    addNote,
    addHighlight,
    updateAnnotation,
    deleteAnnotation,
  } from '@stores/pdfViewer.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { resolveWikilinkClick } from '@stores/wikilinkCreate.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { renderMarkdown } from '@utils/markdown';
  import StickyNote from 'lucide-svelte/icons/sticky-note';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import Link from 'lucide-svelte/icons/link';
  import X from 'lucide-svelte/icons/x';

  interface Props {
    doc: PDFDocumentProxy;
    /** From 1. */
    page: number;
    scale: number;
    /** The PDF's path, for links to its annotations. */
    path: string;
    onError: (message: string) => void;
  }
  let { doc, page, scale, path, onError }: Props = $props();

  const NOTE_COLORS = ['#ffd400', '#ff8a5b', '#7bd88f', '#6fb1ff', '#d98cff'];

  let canvasEl = $state<HTMLCanvasElement>();
  let textLayerEl = $state<HTMLDivElement>();
  let pageW = $state(0);
  let pageH = $state(0);
  let renderTask: RenderTask | null = null;
  let renderToken = 0;

  const root = getActiveWorkspace()?.root_path;
  const tool = $derived(getActiveTool());
  const pageAnnos = $derived(annotationsForPage(page));
  const pageNotes = $derived(pageAnnos.filter((a) => a.type === 'note' && a.position));
  const pageHighlights = $derived(pageAnnos.filter((a) => a.type === 'highlight' && a.text_range?.rects?.length));
  const selectedId = $derived(getSelectedId());
  const selected = $derived(getSelected());
  // Where to anchor the edit popover for the selected annotation on this page.
  const popoverAnchor = $derived.by(() => {
    if (!selected || selected.page !== page) return null;
    if (selected.type === 'note' && selected.position) return selected.position;
    const r = selected.text_range?.rects?.[0];
    if (selected.type === 'highlight' && r) return { x: r[0], y: r[1] };
    return null;
  });

  const clamp = (v: number): number => Math.min(1, Math.max(0, v));

  $effect(() => {
    if (canvasEl) void draw(doc, page, scale, canvasEl);
    return () => {
      renderToken++;
      renderTask?.cancel();
    };
  });

  async function draw(from: PDFDocumentProxy, number: number, size: number, canvas: HTMLCanvasElement): Promise<void> {
    const myToken = ++renderToken;
    try {
      const p = await from.getPage(number);
      // Overtaken while waiting: two renders can't share the canvas.
      if (myToken !== renderToken) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = p.getViewport({ scale: size });
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      pageW = Math.floor(viewport.width);
      pageH = Math.floor(viewport.height);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${pageW}px`;
      canvas.style.height = `${pageH}px`;

      renderTask = p.render({
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      });
      await renderTask.promise;
      if (myToken === renderToken) await renderTextLayer(p, viewport, myToken);
    } catch (e) {
      // Overtaken, or the document was closed.
      if (myToken !== renderToken || (e as { name?: string })?.name === 'RenderingCancelledException') return;
      onError(`Render failed: ${(e as Error)?.message ?? 'unknown error'}`);
    }
  }

  /** Render the selectable text layer over the canvas. Spans get %-positions
   *  (zoom-independent) and font-size via `--scale-factor`, which we set. */
  async function renderTextLayer(p: PDFPageProxy, viewport: PageViewport, myToken: number): Promise<void> {
    if (!textLayerEl) return;
    textLayerEl.replaceChildren();
    textLayerEl.style.setProperty('--scale-factor', String(viewport.scale));
    try {
      const layer = new pdfjsLib.TextLayer({
        textContentSource: p.streamTextContent(),
        container: textLayerEl,
        viewport,
      });
      await layer.render();
      // A newer render superseded us — drop these spans.
      if (myToken !== renderToken) textLayerEl.replaceChildren();
    } catch {
      // Text layer is best-effort; without it, highlighting just won't work.
    }
  }

  /** Note tool: click the catcher to drop a note at a page-relative position. */
  function placeNote(e: MouseEvent): void {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    addNote(page, clamp((e.clientX - rect.left) / rect.width), clamp((e.clientY - rect.top) / rect.height));
  }

  /** Highlight tool: on mouseup, turn the current text selection into a
   *  highlight (one normalized rect per line). */
  function captureHighlight(): void {
    if (tool !== 'highlight' || !textLayerEl) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    if (!textLayerEl.contains(sel.anchorNode) && !textLayerEl.contains(sel.focusNode)) return;

    const c = textLayerEl.getBoundingClientRect();
    if (c.width === 0 || c.height === 0) return;
    const rects: number[][] = [];
    for (let i = 0; i < sel.rangeCount; i++) {
      for (const r of Array.from(sel.getRangeAt(i).getClientRects())) {
        if (r.width < 1 || r.height < 1) continue;
        rects.push([
          clamp((r.left - c.left) / c.width),
          clamp((r.top - c.top) / c.height),
          clamp((r.right - c.left) / c.width),
          clamp((r.bottom - c.top) / c.height),
        ]);
      }
    }
    const text = sel.toString();
    sel.removeAllRanges();
    if (rects.length > 0) addHighlight(page, rects, text);
  }

  /** Copy a deep-link to this annotation (`[[pdf#anno=id]]`) to the clipboard. */
  async function copyAnnotationLink(id: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(`[[${path}#anno=${id}]]`);
      showToast('Annotation link copied');
    } catch {
      showToast('Couldn’t copy link');
    }
  }

  /** Make [[wikilinks]] inside a rendered comment clickable (open in-app). */
  function onCommentClick(e: MouseEvent): void {
    const a = (e.target as HTMLElement).closest('a.wikilink') as HTMLElement | null;
    if (!a) return;
    e.preventDefault();
    const target = a.dataset.wikilink;
    if (target) resolveWikilinkClick(target);
  }
</script>

<div class="page-wrap" class:page-wrap--open={!!popoverAnchor} style="width:{pageW}px;height:{pageH}px">
  <canvas bind:this={canvasEl} class="pdf-canvas"></canvas>

  <!-- Selectable text layer (PDF.js). Not selectable while the note tool
       is active (the catcher below sits on top). -->
  <div class="pdf-textlayer" bind:this={textLayerEl} onmouseup={captureHighlight}></div>

  <!-- Annotation overlay: pointer-events:none so it never blocks the text
       layer; children opt back in. -->
  <div class="anno-layer">
    {#if tool === 'note'}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="note-catcher" onclick={placeNote}></div>
    {/if}

    {#each pageHighlights as a (a.id)}
      {#each a.text_range?.rects ?? [] as r}
        <button
          class="hl-rect"
          class:selected={a.id === selectedId}
          style="left:{r[0] * 100}%;top:{r[1] * 100}%;width:{(r[2] - r[0]) * 100}%;height:{(r[3] - r[1]) * 100}%;--hl:{a.color}"
          aria-label="Highlight"
          onclick={(e) => { e.stopPropagation(); select(a.id); }}
        ></button>
      {/each}
    {/each}

    {#each pageNotes as a (a.id)}
      <button
        class="anno-marker"
        class:selected={a.id === selectedId}
        style="left:{(a.position?.x ?? 0) * 100}%;top:{(a.position?.y ?? 0) * 100}%;--marker:{a.color}"
        title={a.comment.trim() || 'Sticky note'}
        aria-label="Sticky note"
        onclick={(e) => { e.stopPropagation(); select(a.id); }}
      >
        <StickyNote size={14} strokeWidth={2} />
      </button>
    {/each}

    {#if selected && popoverAnchor}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="anno-popover" style="left:{popoverAnchor.x * 100}%;top:{popoverAnchor.y * 100}%" onclick={(e) => e.stopPropagation()}>
        <div class="anno-popover-head">
          <div class="swatches">
            {#each NOTE_COLORS as c}
              <button
                class="swatch"
                class:active={selected.color === c}
                style="background-color:{c}"
                aria-label="Set color"
                onclick={() => updateAnnotation(selected.id, { color: c })}
              ></button>
            {/each}
          </div>
          <button class="icon-btn" aria-label="Copy link to annotation" title="Copy link" onclick={() => copyAnnotationLink(selected.id)}>
            <Link size={13} strokeWidth={1.75} />
          </button>
          <button class="icon-btn" aria-label="Delete annotation" onclick={() => deleteAnnotation(selected.id)}>
            <Trash2 size={13} strokeWidth={1.75} />
          </button>
          <button class="icon-btn" aria-label="Close" onclick={() => select(null)}>
            <X size={13} strokeWidth={2} />
          </button>
        </div>
        {#if selected.type === 'highlight' && selected.selected_text}
          <p class="hl-quote">“{selected.selected_text.slice(0, 200)}”</p>
        {/if}
        <textarea
          class="anno-comment"
          placeholder="Comment (markdown, [[wikilinks]])…"
          value={selected.comment}
          oninput={(e) => updateAnnotation(selected.id, { comment: (e.target as HTMLTextAreaElement).value })}
        ></textarea>
        {#if selected.comment.trim()}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div class="anno-preview" onclick={onCommentClick}>{@html renderMarkdown(selected.comment, root)}</div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .page-wrap {
    position: relative;
    flex-shrink: 0;
    box-shadow: var(--shadow-modal);
  }

  /* The popover may reach over a page beside this one. */
  .page-wrap--open {
    z-index: 1;
  }

  .pdf-canvas {
    display: block;
    background: var(--color-surface-primary);
  }

  /* PDF.js text layer — invisible, selectable text over the canvas. Spans are
     created by PDF.js, so these rules must be :global. */
  .pdf-textlayer {
    position: absolute;
    inset: 0;
    overflow: clip;
    line-height: 1;
    text-size-adjust: none;
    forced-color-adjust: none;
    transform-origin: 0 0;
    z-index: 1;
  }

  :global(.pdf-textlayer span),
  :global(.pdf-textlayer br) {
    color: transparent;
    position: absolute;
    white-space: pre;
    cursor: text;
    transform-origin: 0 0;
  }

  :global(.pdf-textlayer ::selection) {
    background: var(--color-interactive-light);
  }

  .anno-layer {
    position: absolute;
    inset: 0;
    z-index: 2;
    /* Never block the text layer; interactive children opt back in. */
    pointer-events: none;
  }

  .note-catcher {
    position: absolute;
    inset: 0;
    pointer-events: auto;
    cursor: crosshair;
  }

  .hl-rect {
    position: absolute;
    padding: 0;
    border: none;
    background: var(--hl, var(--color-interactive));
    /* Always render the highlight fill at 50% opacity so the text underneath
       stays readable (an opaque fill blocks it out). */
    opacity: 0.5;
    pointer-events: auto;
    cursor: pointer;
    border-radius: 1px;
  }

  .hl-rect.selected {
    outline: 1px solid var(--color-interactive);
    outline-offset: 1px;
  }

  .anno-marker {
    position: absolute;
    transform: translate(-50%, -100%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--color-border-primary);
    border-radius: 50% 50% 50% 2px;
    background: var(--marker, var(--color-interactive));
    color: var(--color-text-primary);
    cursor: pointer;
    pointer-events: auto;
    box-shadow: var(--shadow-modal);
  }

  .anno-marker.selected {
    outline: 2px solid var(--color-interactive);
    outline-offset: 1px;
  }

  .anno-popover {
    position: absolute;
    transform: translate(-50%, 8px);
    width: 240px;
    max-width: 80vw;
    z-index: 5;
    pointer-events: auto;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-modal);
    padding: 8px;
  }

  .anno-popover-head {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
  }

  .swatches {
    display: flex;
    gap: 4px;
    flex: 1;
  }

  .swatch {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid var(--color-border-primary);
    cursor: pointer;
    padding: 0;
  }

  .swatch.active {
    outline: 2px solid var(--color-interactive);
    outline-offset: 1px;
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
  }

  .icon-btn:hover {
    color: var(--color-interactive);
  }

  .hl-quote {
    margin: 0 0 6px;
    font-size: 11px;
    font-style: italic;
    color: var(--color-text-tertiary);
    max-height: 3.5em;
    overflow: hidden;
  }

  .anno-comment {
    width: 100%;
    min-height: 60px;
    resize: vertical;
    font-size: 12px;
    font-family: var(--font-sans);
    color: var(--color-text-primary);
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    padding: 6px;
    box-sizing: border-box;
  }

  /* Read-only rendered preview of the comment (markdown + clickable wikilinks). */
  .anno-preview {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px dashed var(--color-border-primary);
    font-size: 12px;
    line-height: 1.5;
    color: var(--color-text-secondary);
    word-break: break-word;
  }

  .anno-preview :global(a.wikilink) {
    color: var(--color-interactive);
    cursor: pointer;
    text-decoration: none;
  }

  .anno-preview :global(a.wikilink:hover) {
    text-decoration: underline;
  }

  .anno-preview :global(p) {
    margin: 0 0 4px;
  }
</style>

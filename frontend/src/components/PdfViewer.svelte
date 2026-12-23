<script lang="ts">
  /**
   * PdfViewer (§55) — renders a workspace `.pdf` with PDF.js.
   *
   * Phase 1 (view): single-page canvas render, prev/next/jump nav, zoom
   * (fit-width / fit-page / manual ±), keyboard (←/→ pages, +/− zoom).
   * Phase 2 (annotate):
   *   - Sticky-note tool — click the page to drop a marker.
   *   - Highlight tool — select text (via the PDF.js text layer) to highlight it.
   *   - Edit popover (comment / color / delete) + an annotation sidebar.
   * Annotations persist to a JSON sidecar via the pdfViewer store.
   *
   * Layering: canvas (bottom) → text layer (selectable) → annotation layer.
   * The annotation layer is pointer-events:none so it never blocks text
   * selection; its markers/highlight-rects opt back into pointer events, and a
   * full-surface click-catcher is mounted only while the note tool is active.
   */
  import { onMount, onDestroy } from 'svelte';
  import * as pdfjsLib from 'pdfjs-dist';
  import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
  import type {
    PDFDocumentProxy,
    PDFDocumentLoadingTask,
    RenderTask,
    PDFPageProxy,
    PageViewport,
  } from 'pdfjs-dist';
  import { getAssetUrl } from '@utils/assetUrls';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import {
    loadAnnotations,
    annotationsForPage,
    getAnnotations,
    getActiveTool,
    toggleTool,
    getSelected,
    getSelectedId,
    select,
    addNote,
    addHighlight,
    updateAnnotation,
    deleteAnnotation,
    getPdfDeepLink,
  } from '@stores/pdfViewer.svelte';
  import { resolveWikilinkClick } from '@stores/wikilinkCreate.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { renderMarkdown } from '@utils/markdown';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import ZoomIn from 'lucide-svelte/icons/zoom-in';
  import ZoomOut from 'lucide-svelte/icons/zoom-out';
  import StickyNote from 'lucide-svelte/icons/sticky-note';
  import Highlighter from 'lucide-svelte/icons/highlighter';
  import PanelLeft from 'lucide-svelte/icons/panel-left';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import Link from 'lucide-svelte/icons/link';
  import X from 'lucide-svelte/icons/x';

  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  let canvasEl = $state<HTMLCanvasElement>();
  let textLayerEl = $state<HTMLDivElement>();
  let scrollEl = $state<HTMLDivElement>();

  let doc: PDFDocumentProxy | null = null;
  let loadingTask: PDFDocumentLoadingTask | null = null;
  let renderTask: RenderTask | null = null;
  let renderToken = 0;

  let numPages = $state(0);
  let page = $state(1);
  let pageInput = $state('1');
  let fitMode = $state<'width' | 'page' | 'custom'>('page');
  let scale = $state(1);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let pageW = $state(0);
  let pageH = $state(0);
  let showSidebar = $state(false);

  const MIN_SCALE = 0.25;
  const MAX_SCALE = 5;
  const NOTE_COLORS = ['#ffd400', '#ff8a5b', '#7bd88f', '#6fb1ff', '#d98cff'];

  const tool = $derived(getActiveTool());
  const allAnnos = $derived(getAnnotations());
  const pageAnnos = $derived(annotationsForPage(page));
  const pageNotes = $derived(pageAnnos.filter((a) => a.type === 'note' && a.position));
  const pageHighlights = $derived(pageAnnos.filter((a) => a.type === 'highlight' && a.text_range?.rects?.length));
  const selectedId = $derived(getSelectedId());
  const selected = $derived(getSelected());
  const sidebarAnnos = $derived([...allAnnos].sort((a, b) => a.page - b.page || a.created_at - b.created_at));
  // Where to anchor the edit popover for the selected annotation on this page.
  const popoverAnchor = $derived.by(() => {
    if (!selected || selected.page !== page) return null;
    if (selected.type === 'note' && selected.position) return selected.position;
    const r = selected.text_range?.rects?.[0];
    if (selected.type === 'highlight' && r) return { x: r[0], y: r[1] };
    return null;
  });

  const clamp = (v: number): number => Math.min(1, Math.max(0, v));

  // §55 Phase 2c — apply an incoming deep-link (`#page=`/`#anno=`) once the PDF
  // is showing. Depends on annotations so an `#anno=` request that arrives
  // before they load is applied when they do.
  let appliedDeepLinkNonce = -1;
  $effect(() => {
    const dl = getPdfDeepLink();
    const annos = allAnnos;
    if (!dl || dl.path !== path || dl.nonce === appliedDeepLinkNonce) return;
    if (numPages === 0) return; // still loading: no page to go to yet
    if (dl.page != null) {
      appliedDeepLinkNonce = dl.nonce;
      goToPage(dl.page);
      return;
    }
    if (dl.anno) {
      const a = annos.find((x) => x.id === dl.anno);
      if (!a) return; // not loaded yet — effect re-runs when annotations arrive
      appliedDeepLinkNonce = dl.nonce;
      goToPage(a.page);
      select(a.id);
    }
  });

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

  const root = getActiveWorkspace()?.root_path;

  onMount(async () => {
    const root = getActiveWorkspace()?.root_path;
    try {
      const url = getAssetUrl(path, root);
      loadingTask = pdfjsLib.getDocument({ url, withCredentials: true });
      doc = await loadingTask.promise;
      numPages = doc.numPages;
      loading = false;
      await renderPage();
    } catch (e) {
      loading = false;
      const name = (e as { name?: string })?.name;
      error =
        name === 'PasswordException'
          ? 'This PDF is password-protected and can’t be opened.'
          : `Couldn’t open this PDF: ${(e as Error)?.message ?? 'unknown error'}`;
    }
    void loadAnnotations(path, root);
  });

  onDestroy(() => {
    renderTask?.cancel();
    void loadingTask?.destroy();
    void doc?.destroy();
  });

  async function computeFitScale(mode: 'width' | 'page'): Promise<number> {
    if (!doc || !scrollEl) return scale;
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const pad = 32;
    const availW = scrollEl.clientWidth - pad;
    const availH = scrollEl.clientHeight - pad;
    const wScale = availW / base.width;
    return mode === 'width' ? wScale : Math.min(wScale, availH / base.height);
  }

  async function renderPage(): Promise<void> {
    if (!doc || !canvasEl) return;
    renderTask?.cancel();
    const myToken = ++renderToken;

    if (fitMode !== 'custom') {
      scale = await computeFitScale(fitMode);
    }
    const p = await doc.getPage(page);
    // Overtaken while waiting: two renders can't share the canvas.
    if (myToken !== renderToken || !canvasEl) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = p.getViewport({ scale });
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    pageW = Math.floor(viewport.width);
    pageH = Math.floor(viewport.height);
    canvasEl.width = Math.floor(viewport.width * dpr);
    canvasEl.height = Math.floor(viewport.height * dpr);
    canvasEl.style.width = `${pageW}px`;
    canvasEl.style.height = `${pageH}px`;

    renderTask = p.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    try {
      await renderTask.promise;
    } catch (e) {
      if ((e as { name?: string })?.name !== 'RenderingCancelledException') {
        error = `Render failed: ${(e as Error)?.message ?? 'unknown error'}`;
      }
      return;
    }
    if (myToken === renderToken) {
      await renderTextLayer(p, viewport, myToken);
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

  function goToPage(n: number): void {
    const clamped = Math.min(Math.max(1, Math.floor(n)), numPages || 1);
    if (clamped === page) return;
    page = clamped;
    pageInput = String(clamped);
    void renderPage();
  }

  function commitPageInput(): void {
    const n = parseInt(pageInput, 10);
    if (Number.isFinite(n)) goToPage(n);
    else pageInput = String(page);
  }

  function setFit(mode: 'width' | 'page'): void {
    fitMode = mode;
    void renderPage();
  }

  function zoomBy(delta: number): void {
    fitMode = 'custom';
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, +(scale + delta).toFixed(2)));
    void renderPage();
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

  function goToAnnotation(annoPage: number, id: string): void {
    if (annoPage !== page) goToPage(annoPage);
    select(id);
  }

  function onKeydown(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      goToPage(page + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      goToPage(page - 1);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomBy(0.15);
    } else if (e.key === '-') {
      e.preventDefault();
      zoomBy(-0.15);
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="pdf-viewer">
  <div class="pdf-toolbar">
    <div class="group">
      <button class="tb-btn" onclick={() => (showSidebar = !showSidebar)} class:active={showSidebar} aria-label="Toggle annotations">
        <PanelLeft size={16} strokeWidth={1.75} />
      </button>
      <button class="tb-btn" onclick={() => goToPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
        <ChevronLeft size={16} strokeWidth={1.75} />
      </button>
      <div class="page-jump">
        <input
          class="page-input"
          type="text"
          value={pageInput}
          oninput={(e) => (pageInput = (e.target as HTMLInputElement).value)}
          onchange={commitPageInput}
          onkeydown={(e) => { if (e.key === 'Enter') commitPageInput(); }}
          aria-label="Page number"
        />
        <span class="page-total">/ {numPages || '—'}</span>
      </div>
      <button class="tb-btn" onclick={() => goToPage(page + 1)} disabled={page >= numPages} aria-label="Next page">
        <ChevronRight size={16} strokeWidth={1.75} />
      </button>
    </div>

    <div class="group">
      <button
        class="tb-btn"
        class:active={tool === 'highlight'}
        onclick={() => toggleTool('highlight')}
        title="Highlight — select text to highlight it"
        aria-label="Highlight tool"
        aria-pressed={tool === 'highlight'}
      >
        <Highlighter size={16} strokeWidth={1.75} />
      </button>
      <button
        class="tb-btn"
        class:active={tool === 'note'}
        onclick={() => toggleTool('note')}
        title="Sticky note — click the page to place"
        aria-label="Sticky note tool"
        aria-pressed={tool === 'note'}
      >
        <StickyNote size={16} strokeWidth={1.75} />
      </button>
      <button class="tb-btn" onclick={() => zoomBy(-0.15)} aria-label="Zoom out"><ZoomOut size={16} strokeWidth={1.75} /></button>
      <span class="zoom-pct">{Math.round(scale * 100)}%</span>
      <button class="tb-btn" onclick={() => zoomBy(0.15)} aria-label="Zoom in"><ZoomIn size={16} strokeWidth={1.75} /></button>
      <button class="tb-btn text" class:active={fitMode === 'width'} onclick={() => setFit('width')}>Fit width</button>
      <button class="tb-btn text" class:active={fitMode === 'page'} onclick={() => setFit('page')}>Fit page</button>
    </div>
  </div>

  <div class="pdf-body">
    {#if showSidebar}
      <aside class="anno-sidebar">
        <div class="anno-sidebar-head">Annotations <span class="anno-count">{allAnnos.length}</span></div>
        {#if allAnnos.length === 0}
          <p class="anno-empty">No annotations yet. Use the highlight or sticky-note tool.</p>
        {:else}
          <ul class="anno-list">
            {#each sidebarAnnos as a (a.id)}
              <li>
                <button class="anno-item" class:active={a.id === selectedId} onclick={() => goToAnnotation(a.page, a.id)}>
                  <span class="anno-item-page">p{a.page}</span>
                  <span class="anno-item-text">
                    {a.comment.trim() || (a.type === 'highlight' ? (a.selected_text?.trim() || 'Highlight') : '(no comment)')}
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </aside>
    {/if}

    <div class="pdf-scroll" bind:this={scrollEl} class:tool-note={tool === 'note'}>
      {#if loading}
        <div class="pdf-status">Loading PDF…</div>
      {:else if error}
        <div class="pdf-status error" role="alert">{error}</div>
      {/if}

      <div class="page-wrap" class:hidden={loading || !!error} style="width:{pageW}px;height:{pageH}px">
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
    </div>
  </div>
</div>

<style>
  .pdf-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--color-surface-secondary);
  }

  .pdf-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-primary);
  }

  .group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .tb-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    height: 28px;
    padding: 0 6px;
    font-size: 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .tb-btn.text {
    font-weight: 500;
  }

  .tb-btn:hover:not(:disabled) {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .tb-btn.active {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
    background: var(--color-interactive-light);
  }

  .tb-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .page-jump {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .page-input {
    width: 42px;
    height: 28px;
    text-align: center;
    font-size: 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }

  .page-total,
  .zoom-pct {
    font-size: 12px;
    color: var(--color-text-tertiary);
    min-width: 34px;
    text-align: center;
  }

  .pdf-body {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .anno-sidebar {
    width: 230px;
    flex-shrink: 0;
    border-right: 1px solid var(--color-border-primary);
    background: var(--color-surface-primary);
    overflow-y: auto;
    padding: 8px;
  }

  .anno-sidebar-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-text-secondary);
    padding: 4px 6px 8px;
  }

  .anno-count {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: var(--border-radius-sm);
    background: var(--color-interactive-light);
    color: var(--color-interactive);
  }

  .anno-empty {
    font-size: 12px;
    color: var(--color-text-tertiary);
    padding: 4px 6px;
    line-height: 1.5;
  }

  .anno-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .anno-item {
    display: flex;
    gap: 6px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    text-align: left;
    cursor: pointer;
    color: var(--color-text-primary);
  }

  .anno-item:hover {
    background: var(--color-surface-secondary);
  }

  .anno-item.active {
    background: var(--color-interactive-light);
  }

  .anno-item-page {
    flex-shrink: 0;
    font-size: 10px;
    font-weight: 600;
    color: var(--color-text-tertiary);
    padding-top: 1px;
  }

  .anno-item-text {
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pdf-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 16px;
  }

  .pdf-scroll.tool-note {
    cursor: crosshair;
  }

  .page-wrap {
    position: relative;
    flex-shrink: 0;
    box-shadow: var(--shadow-modal);
  }

  .page-wrap.hidden {
    display: none;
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

  .pdf-status {
    margin: 32px auto;
    font-size: 13px;
    color: var(--color-text-tertiary);
  }

  .pdf-status.error {
    color: var(--color-danger);
  }
</style>

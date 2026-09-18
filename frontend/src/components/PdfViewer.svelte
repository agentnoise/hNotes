<script lang="ts">
  /**
   * PdfViewer (§55) — renders a workspace `.pdf` with PDF.js.
   *
   * Phase 1 (view): single-page canvas render, prev/next/jump nav, zoom
   * (fit-width / fit-page / manual ±), keyboard (←/→ pages, +/− zoom).
   * Phase 2 (annotate): sticky-note tool — click the page to drop a marker;
   * click a marker to edit its comment / color / delete; an annotation sidebar
   * lists them. Annotations persist to a JSON sidecar via the pdfViewer store.
   * (Text highlights are Phase 2b.)
   *
   * The raw PDF bytes come from the assets endpoint via getAssetUrl — no new
   * backend for bytes; annotations use the /pdf-annotations endpoint.
   */
  import { onMount, onDestroy } from 'svelte';
  import * as pdfjsLib from 'pdfjs-dist';
  import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
  import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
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
    updateAnnotation,
    deleteAnnotation,
  } from '@stores/pdfViewer.svelte';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import ZoomIn from 'lucide-svelte/icons/zoom-in';
  import ZoomOut from 'lucide-svelte/icons/zoom-out';
  import StickyNote from 'lucide-svelte/icons/sticky-note';
  import PanelLeft from 'lucide-svelte/icons/panel-left';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import X from 'lucide-svelte/icons/x';

  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  let canvasEl = $state<HTMLCanvasElement>();
  let scrollEl = $state<HTMLDivElement>();

  let doc: PDFDocumentProxy | null = null;
  let loadingTask: PDFDocumentLoadingTask | null = null;
  let renderTask: RenderTask | null = null;

  let numPages = $state(0);
  let page = $state(1);
  let pageInput = $state('1');
  let fitMode = $state<'width' | 'page' | 'custom'>('page');
  let scale = $state(1);
  let loading = $state(true);
  let error = $state<string | null>(null);
  // Display (CSS px) size of the rendered page — sizes the annotation overlay.
  let pageW = $state(0);
  let pageH = $state(0);
  let showSidebar = $state(false);

  const MIN_SCALE = 0.25;
  const MAX_SCALE = 5;
  const NOTE_COLORS = ['#ffd400', '#ff8a5b', '#7bd88f', '#6fb1ff', '#d98cff'];

  // Reactive annotation state from the store.
  const tool = $derived(getActiveTool());
  const allAnnos = $derived(getAnnotations());
  const pageAnnos = $derived(annotationsForPage(page));
  const selectedId = $derived(getSelectedId());
  const selected = $derived(getSelected());
  const sidebarAnnos = $derived([...allAnnos].sort((a, b) => a.page - b.page || a.created_at - b.created_at));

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
    // Load annotations regardless of render outcome (best-effort).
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

    if (fitMode !== 'custom') {
      scale = await computeFitScale(fitMode);
    }
    const p = await doc.getPage(page);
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

  /** Click on the annotation overlay: place a note (note tool) or deselect. */
  function onLayerClick(e: MouseEvent): void {
    const layer = e.currentTarget as HTMLElement;
    const rect = layer.getBoundingClientRect();
    if (tool === 'note') {
      const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      addNote(page, x, y);
    } else if (selectedId) {
      select(null);
    }
  }

  function goToAnnotation(annoPage: number, id: string): void {
    if (annoPage !== page) goToPage(annoPage);
    select(id);
  }

  function onKeydown(e: KeyboardEvent): void {
    // Don't hijack typing in the comment editor / page input.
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
          <p class="anno-empty">No annotations yet. Pick the sticky-note tool and click the page.</p>
        {:else}
          <ul class="anno-list">
            {#each sidebarAnnos as a (a.id)}
              <li>
                <button class="anno-item" class:active={a.id === selectedId} onclick={() => goToAnnotation(a.page, a.id)}>
                  <span class="anno-item-page">p{a.page}</span>
                  <span class="anno-item-text">{a.comment.trim() || '(no comment)'}</span>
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

        <!-- Annotation overlay: click to place notes; markers for this page. -->
        <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
        <div class="anno-layer" onclick={onLayerClick}>
          {#each pageAnnos as a (a.id)}
            {#if a.type === 'note' && a.position}
              <button
                class="anno-marker"
                class:selected={a.id === selectedId}
                style="left:{a.position.x * 100}%;top:{a.position.y * 100}%;--marker:{a.color}"
                title={a.comment.trim() || 'Sticky note'}
                aria-label="Sticky note"
                onclick={(e) => { e.stopPropagation(); select(a.id); }}
              >
                <StickyNote size={14} strokeWidth={2} />
              </button>
            {/if}
          {/each}

          {#if selected && selected.type === 'note' && selected.position && selected.page === page}
            <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
            <div
              class="anno-popover"
              style="left:{selected.position.x * 100}%;top:{selected.position.y * 100}%"
              onclick={(e) => e.stopPropagation()}
            >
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
                <button class="icon-btn" aria-label="Delete annotation" onclick={() => deleteAnnotation(selected.id)}>
                  <Trash2 size={13} strokeWidth={1.75} />
                </button>
                <button class="icon-btn" aria-label="Close" onclick={() => select(null)}>
                  <X size={13} strokeWidth={2} />
                </button>
              </div>
              <textarea
                class="anno-comment"
                placeholder="Comment (markdown, [[wikilinks]])…"
                value={selected.comment}
                oninput={(e) => updateAnnotation(selected.id, { comment: (e.target as HTMLTextAreaElement).value })}
              ></textarea>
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

  .anno-layer {
    position: absolute;
    inset: 0;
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

  .pdf-status {
    margin: 32px auto;
    font-size: 13px;
    color: var(--color-text-tertiary);
  }

  .pdf-status.error {
    color: var(--color-danger);
  }
</style>

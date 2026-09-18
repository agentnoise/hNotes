<script lang="ts">
  /**
   * PdfViewer (§55 Phase 1 — view) — renders a workspace `.pdf` with PDF.js.
   *
   * Single-page-at-a-time canvas render with prev/next/jump navigation, zoom
   * (fit-width / fit-page / manual ±), and keyboard shortcuts (←/→ pages,
   * +/− zoom). The raw PDF bytes come from the existing assets endpoint via
   * getAssetUrl — no new backend. Annotation overlay + sidebar land in Phase 2.
   *
   * Viewer state (page/zoom) is component-local and keyed per PDF path by the
   * parent, so each open PDF gets a fresh view; a shared pdfViewer store is
   * introduced in Phase 2 when annotations need cross-component state.
   */
  import { onMount, onDestroy } from 'svelte';
  import * as pdfjsLib from 'pdfjs-dist';
  import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
  import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
  import { getAssetUrl } from '@utils/assetUrls';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import ZoomIn from 'lucide-svelte/icons/zoom-in';
  import ZoomOut from 'lucide-svelte/icons/zoom-out';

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
  let fitMode = $state<'width' | 'page' | 'custom'>('width');
  let scale = $state(1);
  let loading = $state(true);
  let error = $state<string | null>(null);

  const MIN_SCALE = 0.25;
  const MAX_SCALE = 5;

  onMount(async () => {
    try {
      const url = getAssetUrl(path, getActiveWorkspace()?.root_path);
      // withCredentials so the same-origin session cookie authorizes the
      // assets endpoint fetch.
      loadingTask = pdfjsLib.getDocument({ url, withCredentials: true });
      doc = await loadingTask.promise;
      numPages = doc.numPages;
      loading = false;
      await renderPage();
    } catch (e) {
      loading = false;
      // Password-protected PDFs throw a PasswordException — surface clearly
      // rather than silently failing (§55 spec: don't try to decrypt).
      const name = (e as { name?: string })?.name;
      error =
        name === 'PasswordException'
          ? 'This PDF is password-protected and can’t be opened.'
          : `Couldn’t open this PDF: ${(e as Error)?.message ?? 'unknown error'}`;
    }
  });

  onDestroy(() => {
    renderTask?.cancel();
    void loadingTask?.destroy();
    void doc?.destroy();
  });

  /** Scale that fits the current page to the container's width or height. */
  async function computeFitScale(mode: 'width' | 'page'): Promise<number> {
    if (!doc || !scrollEl) return scale;
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const pad = 32; // container padding allowance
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

    // Render at device resolution for crisp text, downscale via CSS.
    canvasEl.width = Math.floor(viewport.width * dpr);
    canvasEl.height = Math.floor(viewport.height * dpr);
    canvasEl.style.width = `${Math.floor(viewport.width)}px`;
    canvasEl.style.height = `${Math.floor(viewport.height)}px`;

    renderTask = p.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    try {
      await renderTask.promise;
    } catch (e) {
      // A cancelled render (rapid nav/zoom) throws RenderingCancelledException.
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

  function onKeydown(e: KeyboardEvent): void {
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
      <button class="tb-btn" onclick={() => zoomBy(-0.15)} aria-label="Zoom out"><ZoomOut size={16} strokeWidth={1.75} /></button>
      <span class="zoom-pct">{Math.round(scale * 100)}%</span>
      <button class="tb-btn" onclick={() => zoomBy(0.15)} aria-label="Zoom in"><ZoomIn size={16} strokeWidth={1.75} /></button>
      <button class="tb-btn text" class:active={fitMode === 'width'} onclick={() => setFit('width')}>Fit width</button>
      <button class="tb-btn text" class:active={fitMode === 'page'} onclick={() => setFit('page')}>Fit page</button>
    </div>
  </div>

  <div class="pdf-scroll" bind:this={scrollEl}>
    {#if loading}
      <div class="pdf-status">Loading PDF…</div>
    {:else if error}
      <div class="pdf-status error" role="alert">{error}</div>
    {/if}
    <canvas bind:this={canvasEl} class="pdf-canvas" class:hidden={loading || !!error}></canvas>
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

  .pdf-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 16px;
  }

  .pdf-canvas {
    box-shadow: var(--shadow-modal);
    background: var(--color-surface-primary);
  }

  .pdf-canvas.hidden {
    display: none;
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

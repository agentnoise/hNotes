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
   * `PdfPage` draws a page with its text and annotations. This component has
   * the document, the tools, and which page (or two facing pages) to show.
   */
  import { onMount, onDestroy, untrack } from 'svelte';
  import * as pdfjsLib from 'pdfjs-dist';
  import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
  import type { PDFDocumentProxy, PDFDocumentLoadingTask } from 'pdfjs-dist';
  import PdfPage from '@components/PdfPage.svelte';
  import { getAssetUrl } from '@utils/assetUrls';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import {
    loadAnnotations,
    getAnnotations,
    getAnnotationsInOrder,
    getActiveTool,
    toggleTool,
    getSelectedId,
    select,
    hasFacingPages,
    setFacingPages,
    getPdfDeepLink,
  } from '@stores/pdfViewer.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import { closeBeside, closeContents, closeLeaf, getBeside, getContents, getLeaf, isOnePage, openBeside } from '@stores/notebook.svelte';
  import { pagesShown } from '@utils/pdfSpread';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import ZoomIn from 'lucide-svelte/icons/zoom-in';
  import ZoomOut from 'lucide-svelte/icons/zoom-out';
  import StickyNote from 'lucide-svelte/icons/sticky-note';
  import Highlighter from 'lucide-svelte/icons/highlighter';
  import PanelLeft from 'lucide-svelte/icons/panel-left';

  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  let scrollEl = $state<HTMLDivElement>();

  let doc = $state.raw<PDFDocumentProxy | null>(null);
  let loadingTask: PDFDocumentLoadingTask | null = null;

  let numPages = $state(0);
  let page = $state(1);
  let pageInput = $state('1');
  let fitMode = $state<'width' | 'page' | 'custom'>('page');
  let scale = $state(1);
  let loading = $state(true);
  let error = $state<string | null>(null);
  /** What is on screen. Follows `page` once its size is known. */
  let shown = $state.raw<{ pages: number[]; scale: number } | null>(null);
  let showSidebar = $state(false);

  const MIN_SCALE = 0.25;
  const MAX_SCALE = 5;

  const tool = $derived(getActiveTool());
  const allAnnos = $derived(getAnnotations());
  const selectedId = $derived(getSelectedId());
  const sidebarAnnos = $derived(getAnnotationsInOrder());

  /** In the Notebook layout the annotations are on the left page, and two
   *  pages can face each other when the viewer has the whole book. */
  const book = $derived(isNotebookLayout());
  const marksShown = $derived(getBeside()?.show === 'marks');
  const facing = $derived(book && hasFacingPages() && !isOnePage() && getBeside() === null && getLeaf() === null && getContents() === null);
  const pages = $derived(pagesShown(page, numPages, facing));

  function toggleMarks(): void {
    if (marksShown) closeBeside();
    else openBeside({ show: 'marks' });
  }

  function toggleFacing(): void {
    setFacingPages(!facing);
    if (facing || !hasFacingPages()) return;
    // No room for two while something is on the left.
    closeLeaf();
    closeContents();
    closeBeside();
  }

  // One page or two: draw again.
  $effect(() => {
    void facing;
    untrack(() => {
      pageInput = String(pages[0]);
      void renderPage();
    });
  });

  // The book gives the viewer more or less room as its left page comes and goes.
  $effect(() => {
    if (!book || !scrollEl) return;
    const watcher = new ResizeObserver(() => {
      if (fitMode !== 'custom') void renderPage();
    });
    watcher.observe(scrollEl);
    return () => watcher.disconnect();
  });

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
    showToken++;
    void loadingTask?.destroy();
    void doc?.destroy();
  });

  async function computeFitScale(mode: 'width' | 'page'): Promise<number> {
    if (!doc || !scrollEl) return scale;
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const pad = 32;
    const availW = (scrollEl.clientWidth - pad) / (facing ? 2 : 1);
    const availH = scrollEl.clientHeight - pad;
    const wScale = availW / base.width;
    return mode === 'width' ? wScale : Math.min(wScale, availH / base.height);
  }

  /** Overtaken by a newer call when this has moved on. */
  let showToken = 0;

  /** Put the page (or the pair it is in) on screen at the right size. */
  async function renderPage(): Promise<void> {
    if (!doc) return;
    const myToken = ++showToken;
    let next = scale;
    try {
      if (fitMode !== 'custom') next = await computeFitScale(fitMode);
    } catch (e) {
      if (myToken === showToken) error = `Render failed: ${(e as Error)?.message ?? 'unknown error'}`;
    }
    if (myToken !== showToken) return;
    scale = next;
    shown = { pages: pagesShown(page, numPages, facing), scale };
  }

  function goToPage(n: number): void {
    const clamped = Math.min(Math.max(1, Math.floor(n)), numPages || 1);
    if (clamped === page) return;
    page = clamped;
    pageInput = String(pagesShown(clamped, numPages, facing)[0]);
    void renderPage();
  }

  /** One page on or back, or one pair. */
  function turn(by: 1 | -1): void {
    goToPage(by > 0 ? pages[pages.length - 1] + 1 : pages[0] - 1);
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

  function goToAnnotation(annoPage: number, id: string): void {
    if (annoPage !== page) goToPage(annoPage);
    select(id);
  }

  function onKeydown(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (scrollEl?.closest('[inert]')) return; // under another page of the Notebook
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      turn(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      turn(-1);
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
  {#snippet pageField()}
    <input
      class="page-input"
      type="text"
      value={pageInput}
      oninput={(e) => (pageInput = (e.target as HTMLInputElement).value)}
      onchange={commitPageInput}
      onkeydown={(e) => { if (e.key === 'Enter') commitPageInput(); }}
      aria-label="Page number"
    />
  {/snippet}

  <div class="pdf-toolbar">
    {#if !book}
      <div class="group">
        <button class="tb-btn" onclick={() => (showSidebar = !showSidebar)} class:active={showSidebar} aria-label="Toggle annotations">
          <PanelLeft size={16} strokeWidth={1.75} />
        </button>
        <button class="tb-btn" onclick={() => turn(-1)} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft size={16} strokeWidth={1.75} />
        </button>
        <div class="page-jump">
          {@render pageField()}
          <span class="page-total">/ {numPages || '—'}</span>
        </div>
        <button class="tb-btn" onclick={() => turn(1)} disabled={page >= numPages} aria-label="Next page">
          <ChevronRight size={16} strokeWidth={1.75} />
        </button>
      </div>
    {/if}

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

    {#if book}
      <div class="group">
        <button class="tb-btn text" aria-pressed={marksShown} class:active={marksShown} onclick={toggleMarks}>
          {marksShown ? 'Hide marks' : 'Marks'}
        </button>
        {#if !isOnePage()}
          <button class="tb-btn text" onclick={toggleFacing}>{facing ? 'One page' : 'Two pages'}</button>
        {/if}
      </div>
    {/if}
  </div>

  <div class="pdf-body">
    {#if showSidebar && !book}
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

      {#if doc && shown && !error}
        {#each shown.pages as number, i (i)}
          <PdfPage {doc} page={number} scale={shown.scale} {path} onError={(message) => (error = message)} />
        {/each}
      {/if}
    </div>
  </div>

  {#if book && numPages > 0}
    <nav class="pdf-foot" aria-label="Pages of the PDF">
      <button class="tb-btn text" onclick={() => turn(-1)} disabled={pages[0] <= 1}>Back</button>
      <span class="pdf-foot__place">
        {pages.length > 1 ? 'Pages' : 'Page'}
        {@render pageField()}
        {pages.length > 1 ? `and ${pages[1]} ` : ''}of {numPages}
      </span>
      <button class="tb-btn text" onclick={() => turn(1)} disabled={pages[pages.length - 1] >= numPages}>Turn page</button>
    </nav>
  {/if}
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

  .pdf-foot {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    padding: 8px 12px;
  }

  .pdf-foot__place {
    display: flex;
    align-items: center;
    gap: 6px;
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

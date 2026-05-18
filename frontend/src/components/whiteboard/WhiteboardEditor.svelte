<script lang="ts">
  /**
   * Full-page freeform whiteboard editor.
   *
   * hnotes is a Svelte app; Fabric.js is a framework-agnostic vanilla
   * canvas library used *imperatively* here (created in onMount, disposed
   * in onDestroy). There is no React anywhere in this component.
   */
  import { onMount, onDestroy } from 'svelte';
  import { Canvas, PencilBrush, Rect, Ellipse, IText } from 'fabric';
  import {
    loadWhiteboard,
    scheduleSave,
    flushSave,
    clearWhiteboard,
    isLoading,
    isSaving,
    isDirty,
    getError,
    getCurrentData,
  } from '@stores/whiteboard.svelte';
  import { getCurrentMode } from '@stores/theme.svelte';

  interface Props {
    /** Full path including the .whiteboard extension. */
    path: string;
  }
  let { path }: Props = $props();

  type Tool = 'select' | 'pen' | 'rect' | 'ellipse' | 'text';

  let canvasEl: HTMLCanvasElement;
  let wrapEl: HTMLDivElement;
  let canvas: Canvas | null = null;
  /** Suppresses change-driven saves while loadFromJSON populates the canvas. */
  let ready = false;

  let tool = $state<Tool>('select');
  const loading = $derived(isLoading());
  const saving = $derived(isSaving());
  const dirty = $derived(isDirty());
  const error = $derived(getError());

  const displayName = $derived(
    (path.split('/').pop() ?? path).replace(/\.whiteboard$/, ''),
  );

  function cssVar(name: string, fallback: string): string {
    const v = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    return v || fallback;
  }

  /** Resolve the canvas background colour from the active theme. */
  function themeBackground(): string {
    return cssVar(
      '--color-surface-primary',
      getCurrentMode() === 'dark' ? '#1f2937' : '#ffffff',
    );
  }

  /** Resolve a sensible default stroke/text colour from the active theme. */
  function themeInk(): string {
    return cssVar('--color-text-primary', '#374151');
  }

  function serialize(): string {
    if (!canvas) return '';
    return JSON.stringify({
      kind: 'whiteboard',
      version: 1,
      fabric: canvas.toJSON(),
    });
  }

  function persist(): void {
    if (!ready || !canvas) return;
    scheduleSave(serialize());
  }

  function applyTool(next: Tool): void {
    tool = next;
    if (!canvas) return;
    canvas.isDrawingMode = next === 'pen';
    canvas.selection = next === 'select';
    if (next === 'pen') {
      const brush = new PencilBrush(canvas);
      brush.width = 3;
      brush.color = themeInk();
      canvas.freeDrawingBrush = brush;
      return;
    }
    if (next === 'rect') {
      const r = new Rect({
        left: 80,
        top: 80,
        width: 160,
        height: 100,
        fill: 'rgba(99,102,241,0.25)',
        stroke: '#6366f1',
        strokeWidth: 2,
      });
      canvas.add(r);
      canvas.setActiveObject(r);
      tool = 'select';
      canvas.selection = true;
    } else if (next === 'ellipse') {
      const e = new Ellipse({
        left: 80,
        top: 80,
        rx: 80,
        ry: 55,
        fill: 'rgba(16,185,129,0.25)',
        stroke: '#10b981',
        strokeWidth: 2,
      });
      canvas.add(e);
      canvas.setActiveObject(e);
      tool = 'select';
      canvas.selection = true;
    } else if (next === 'text') {
      const t = new IText('Text', {
        left: 90,
        top: 90,
        fontSize: 22,
        fill: themeInk(),
      });
      canvas.add(t);
      canvas.setActiveObject(t);
      tool = 'select';
      canvas.selection = true;
    }
  }

  function deleteSelected(): void {
    if (!canvas) return;
    const active = canvas.getActiveObjects();
    if (active.length === 0) return;
    canvas.remove(...active);
    canvas.discardActiveObject();
    canvas.requestRenderAll();
  }

  function fitCanvasToWrap(): void {
    if (!canvas || !wrapEl) return;
    canvas.setDimensions({
      width: wrapEl.clientWidth,
      height: wrapEl.clientHeight,
    });
    canvas.requestRenderAll();
  }

  function handleResize(): void {
    fitCanvasToWrap();
  }

  function goBack(): void {
    window.history.back();
  }

  onMount(() => {
    let disposed = false;

    (async () => {
      await loadWhiteboard(path);
      if (disposed) return;

      canvas = new Canvas(canvasEl, {
        backgroundColor: themeBackground(),
        preserveObjectStacking: true,
      });
      fitCanvasToWrap();

      const data = getCurrentData() as
        | { fabric?: object }
        | null;
      if (data?.fabric) {
        try {
          await canvas.loadFromJSON(data.fabric);
          canvas.backgroundColor = themeBackground();
          canvas.requestRenderAll();
        } catch {
          // Corrupt fabric payload — start from a blank canvas rather than crash.
        }
      }
      ready = true;

      canvas.on('object:added', persist);
      canvas.on('object:modified', persist);
      canvas.on('object:removed', persist);
      canvas.on('path:created', persist);

      window.addEventListener('resize', handleResize);
    })();

    return () => {
      disposed = true;
    };
  });

  // React to theme changes — recolour the canvas background live.
  $effect(() => {
    const mode = getCurrentMode();
    void mode;
    if (canvas && ready) {
      canvas.backgroundColor = themeBackground();
      canvas.requestRenderAll();
    }
  });

  onDestroy(() => {
    window.removeEventListener('resize', handleResize);
    // Persist any pending changes before tearing down the canvas. The
    // serialized data is already captured in the store by persist(), so
    // this is safe even though the canvas is about to be disposed.
    void flushSave();
    canvas?.dispose();
    canvas = null;
    clearWhiteboard();
  });
</script>

<div class="wb-root">
  <header class="wb-header">
    <div class="wb-header-left">
      <button class="wb-btn" onclick={goBack} title="Back">← Back</button>
      <span class="wb-title">🎨 {displayName}</span>
    </div>
    <div class="wb-header-right">
      {#if saving}
        <span class="wb-status">Saving…</span>
      {:else if dirty}
        <span class="wb-status wb-status-dirty">Unsaved changes</span>
      {:else}
        <span class="wb-status">Saved</span>
      {/if}
    </div>
  </header>

  {#if loading}
    <div class="wb-message">Loading whiteboard…</div>
  {:else if error}
    <div class="wb-message wb-error">{error}</div>
  {/if}

  <div class="wb-body" class:wb-hidden={loading || !!error}>
    <div class="wb-toolbar" role="toolbar" aria-label="Whiteboard tools">
      <button class="wb-tool" class:active={tool === 'select'} onclick={() => applyTool('select')} title="Select">▭ Select</button>
      <button class="wb-tool" class:active={tool === 'pen'} onclick={() => applyTool('pen')} title="Pen">✏️ Pen</button>
      <button class="wb-tool" onclick={() => applyTool('rect')} title="Rectangle">▢ Rect</button>
      <button class="wb-tool" onclick={() => applyTool('ellipse')} title="Ellipse">◯ Ellipse</button>
      <button class="wb-tool" onclick={() => applyTool('text')} title="Text">T Text</button>
      <button class="wb-tool wb-tool-danger" onclick={deleteSelected} title="Delete selected">🗑️ Delete</button>
    </div>
    <div class="wb-canvas-wrap" bind:this={wrapEl}>
      <canvas bind:this={canvasEl}></canvas>
    </div>
  </div>
</div>

<style>
  .wb-root {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
  }
  .wb-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
  }
  .wb-header-left {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .wb-title {
    font-weight: 600;
  }
  .wb-status {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
  }
  .wb-status-dirty {
    color: var(--color-warning, #d97706);
  }
  .wb-btn,
  .wb-tool {
    padding: 4px 10px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 13px;
  }
  .wb-tool.active {
    background: var(--color-primary, #6366f1);
    color: var(--color-text-inverse, #ffffff);
    border-color: var(--color-primary, #6366f1);
  }
  .wb-tool-danger:hover {
    background: var(--color-danger, #dc2626);
    color: var(--color-text-inverse, #ffffff);
  }
  .wb-message {
    padding: 24px;
    text-align: center;
    color: var(--color-text-secondary, #6b7280);
  }
  .wb-error {
    color: var(--color-danger, #dc2626);
  }
  .wb-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .wb-hidden {
    display: none;
  }
  .wb-toolbar {
    display: flex;
    gap: 6px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    flex-wrap: wrap;
  }
  .wb-canvas-wrap {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    position: relative;
  }
</style>

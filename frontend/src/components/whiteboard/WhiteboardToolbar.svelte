<script lang="ts">
  /**
   * WhiteboardToolbar — the top tool bar.
   *
   * Owns nothing canvas-side: the parent (`WhiteboardEditor`) keeps the
   * fabric `Canvas` and every shape/draw/frame primitive. This component
   * is purely a presentational dispatcher — buttons call back to the
   * parent's tool/zoom/group/delete functions. The only piece of local
   * authority is `globalSketchy`, which is `$bindable` so the on/off
   * toggle stays a one-liner.
   *
   * Tool enum is duplicated structurally (TypeScript string literal
   * union) rather than imported to avoid a circular import between
   * editor and toolbar; if the union grows beyond a handful of values,
   * lift it to a shared `types.ts` next to this file.
   */
  type Tool =
    | 'select'
    | 'pen'
    | 'eraser'
    | 'lasso'
    | 'rect'
    | 'ellipse'
    | 'diamond'
    | 'line'
    | 'arrow'
    | 'text'
    | 'frame';

  interface Props {
    /** Currently-selected tool. Drives the `active` class on tool buttons. */
    tool: Tool;
    /** True while the user is mid-frame-draw — highlights the Frame button. */
    frameDraw: boolean;
    /** When on, newly-created shapes are born sketchy. Bindable so the
     *  toolbar's own toggle button can flip it without a callback. */
    globalSketchy: boolean;
    /** Live zoom level (1.0 = 100%). The %-readout button resets to 100. */
    curZoom: number;
    /** Multiplicative step for the − / + buttons. */
    zoomStep: number;
    /** Save-status badges. */
    saving: boolean;
    dirty: boolean;
    /** §58/§59 — when 'handwritten', hide shape / image / frame / zoom
     *  UI and the sketchy toggle. Pen / Eraser / Lasso / Select /
     *  Delete / History stay so the user can still work with strokes. */
    mode?: 'standard' | 'handwritten';
    /** Parent-supplied callbacks. The toolbar never mutates canvas state. */
    applyTool: (next: Tool) => void;
    groupSelected: () => void;
    ungroupSelected: () => void;
    deleteSelected: () => void;
    /** §56 — opens the image picker; the editor then loads and adds
     *  a FabricImage to the canvas. Modeled as a command, not a tool
     *  mode, because it requires async user input before placement. */
    addImage: () => void;
    zoomBy: (factor: number) => void;
    resetViewport: () => void;
    /** §52 — undo/redo wiring. The flags drive the disabled state of
     *  the buttons; the callbacks are fire-and-forget (the editor's
     *  undo/redo are async but the toolbar doesn't await them). */
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
  }

  let {
    tool,
    frameDraw,
    globalSketchy = $bindable(),
    curZoom,
    zoomStep,
    saving,
    dirty,
    mode = 'standard',
    applyTool,
    groupSelected,
    ungroupSelected,
    deleteSelected,
    addImage,
    zoomBy,
    resetViewport,
    canUndo,
    canRedo,
    undo,
    redo,
  }: Props = $props();
</script>

<div class="wb-toolbar" role="toolbar" aria-label="Whiteboard tools">
  <span class="wb-section">Drawing</span>
  <button
    class="wb-tool"
    class:active={tool === 'pen'}
    onclick={() => applyTool('pen')}
    title="Pen (P) — 1..5 to switch pen types, [ / ] to step size">✏️ Pen</button>
  <button
    class="wb-tool"
    class:active={tool === 'eraser'}
    onclick={() => applyTool('eraser')}
    title="Eraser (E) — click or drag over a stroke to remove it (frames skipped)">⌫ Eraser</button>
  {#if mode !== 'handwritten'}
    <span class="wb-sep">|</span>
    <span class="wb-section">Shapes</span>
    <button class="wb-tool" onclick={() => applyTool('rect')} title="Rectangle">▢ Rect</button>
    <button class="wb-tool" onclick={() => applyTool('ellipse')} title="Ellipse">◯ Ellipse</button>
    <button class="wb-tool" onclick={() => applyTool('diamond')} title="Diamond">◇ Diamond</button>
    <button class="wb-tool" onclick={addImage} title="Insert image (I)">🖼 Image</button>
    <span class="wb-sep">|</span>
    <span class="wb-section">Lines</span>
    <button class="wb-tool" onclick={() => applyTool('line')} title="Line">╱ Line</button>
    <button class="wb-tool" onclick={() => applyTool('arrow')} title="Arrow">→ Arrow</button>
    <span class="wb-sep">|</span>
    <span class="wb-section">Text</span>
    <button class="wb-tool" onclick={() => applyTool('text')} title="Text">T Text</button>
    <span class="wb-sep">|</span>
    <span class="wb-section">Organization</span>
    <button
      class="wb-tool"
      class:active={frameDraw}
      onclick={() => applyTool('frame')}
      title="Draw a Frame around objects">⊞ Frame</button>
    <button class="wb-tool" onclick={groupSelected} title="Group selected (legacy)">⊞ Group</button>
    <button class="wb-tool" onclick={ungroupSelected} title="Ungroup / Delete Frame">⊟ Ungroup</button>
  {/if}
  <span class="wb-sep">|</span>
  <span class="wb-section">Actions</span>
  <button
    class="wb-tool"
    class:active={tool === 'select'}
    onclick={() => applyTool('select')}
    title="Select (S)">▭ Select</button>
  <button
    class="wb-tool"
    class:active={tool === 'lasso'}
    onclick={() => applyTool('lasso')}
    title="Lasso (L) — drag a loop around objects to select them">◌ Lasso</button>
  <button class="wb-tool wb-tool-danger" onclick={deleteSelected} title="Delete selected">🗑️ Delete</button>
  <span class="wb-sep">|</span>
  <span class="wb-section">History</span>
  <button
    class="wb-tool"
    onclick={undo}
    disabled={!canUndo}
    title="Undo (Ctrl/Cmd+Z)">↶ Undo</button>
  <button
    class="wb-tool"
    onclick={redo}
    disabled={!canRedo}
    title="Redo (Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y)">↷ Redo</button>
  {#if mode !== 'handwritten'}
    <span class="wb-sep">|</span>
    <!-- §45 — global default: newly-created shapes are born sketchy
         when this is on. Existing shapes are not retroactively touched. -->
    <button
      class="wb-tool"
      class:active={globalSketchy}
      onclick={() => { globalSketchy = !globalSketchy; }}
      title="New shapes default to sketchy">✎ Sketchy</button>
    <span class="wb-sep">|</span>
    <!-- §46 — zoom controls. − / + step by zoomStep center-anchored,
         % shows current zoom and resets to 100% on click. Live wheel
         zoom is handled by the parent's onCanvasWheel. -->
    <button class="wb-tool wb-zoom-btn" onclick={() => zoomBy(1 / zoomStep)} title="Zoom out">−</button>
    <button class="wb-tool wb-zoom-readout" onclick={resetViewport} title="Reset zoom to 100%">{Math.round(curZoom * 100)}%</button>
    <button class="wb-tool wb-zoom-btn" onclick={() => zoomBy(zoomStep)} title="Zoom in">+</button>
  {/if}
  <span class="wb-status-sep">
    {#if saving}<span class="wb-status">Saving…</span>
    {:else if dirty}<span class="wb-status wb-status-dirty">Unsaved changes</span>
    {:else}<span class="wb-status">Saved</span>{/if}
  </span>
</div>

<style>
  /* The toolbar's styles are scoped to this component so the parent's
     style block can shrink. The class names are unchanged from the
     pre-extraction file so themes / external references still apply. */
  .wb-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    flex-wrap: wrap;
  }
  .wb-section {
    font-size: 11px;
    color: var(--color-text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-right: 2px;
  }
  .wb-sep {
    color: var(--color-text-tertiary);
    user-select: none;
  }
  .wb-tool {
    padding: 4px 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 13px;
  }
  .wb-zoom-btn { font-weight: 600; min-width: 28px; padding: 4px 6px; }
  .wb-zoom-readout {
    font-family: var(--font-mono);
    font-size: 11px;
    min-width: 48px;
    padding: 4px 6px;
    text-align: center;
  }
  .wb-tool.active {
    background: var(--color-primary);
    color: var(--color-text-inverse);
    border-color: var(--color-primary);
  }
  .wb-tool-danger:hover {
    background: var(--color-danger);
    color: var(--color-text-inverse);
  }
  .wb-status { font-size: 12px; color: var(--color-text-secondary); }
  .wb-status-dirty { color: var(--color-warning); }
  .wb-status-sep { margin-left: auto; display: flex; align-items: center; }
</style>

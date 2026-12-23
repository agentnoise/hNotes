<script lang="ts">
  /**
   * WhiteboardToolbar — the top tool bar.
   *
   * Owns nothing canvas-side: the parent (`WhiteboardEditor`) keeps the
   * fabric `Canvas` and every shape/draw/frame primitive. This component
   * is purely a presentational dispatcher — buttons call back to the
   * parent's tool/zoom/group/delete functions.
   *
   * §11 redesign: rebuilt against the shared <ToolButton> + <ToolbarDivider>.
   * No more ALL-CAPS section labels; icon-only clusters in the spec's order
   * (select/lasso │ pen/eraser │ shapes │ lines/text │ frame/group │ history),
   * with the shared toolbar chrome.
   */
  import ToolButton from '../ToolButton.svelte';
  import ToolbarDivider from '../ToolbarDivider.svelte';
  import { isFocusMode, toggleFocusMode } from '@stores/focusMode.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';

  import { PAPERS, type Paper } from './paper';

  import MousePointer2 from 'lucide-svelte/icons/mouse-pointer-2';
  import Lasso from 'lucide-svelte/icons/lasso';
  import PenLine from 'lucide-svelte/icons/pen-line';
  import Eraser from 'lucide-svelte/icons/eraser';
  import Square from 'lucide-svelte/icons/square';
  import Circle from 'lucide-svelte/icons/circle';
  import Diamond from 'lucide-svelte/icons/diamond';
  import ImageIcon from 'lucide-svelte/icons/image';
  import StickyNote from 'lucide-svelte/icons/sticky-note';
  import MoveRight from 'lucide-svelte/icons/move-right';
  import Slash from 'lucide-svelte/icons/slash';
  import Type from 'lucide-svelte/icons/type';
  import Frame from 'lucide-svelte/icons/frame';
  import Group from 'lucide-svelte/icons/group';
  import Ungroup from 'lucide-svelte/icons/ungroup';
  import Paintbrush from 'lucide-svelte/icons/paintbrush';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import Undo2 from 'lucide-svelte/icons/undo-2';
  import Redo2 from 'lucide-svelte/icons/redo-2';
  import ZoomIn from 'lucide-svelte/icons/zoom-in';
  import ZoomOut from 'lucide-svelte/icons/zoom-out';
  import FocusIcon from 'lucide-svelte/icons/focus';

  type Tool =
    | 'select'
    | 'pen'
    | 'eraser'
    | 'lasso'
    | 'rect'
    | 'ellipse'
    | 'diamond'
    | 'line'
    | 'text'
    | 'frame'
    | 'connector';
  const PAPER_LABELS: Record<Paper, string> = { lines: 'Lines', dots: 'Dots', plain: 'Plain' };
  // NOTE: the legacy 'arrow' tool was removed — connectors replace it.

  interface Props {
    tool: Tool;
    frameDraw: boolean;
    globalSketchy: boolean;
    curZoom: number;
    zoomStep: number;
    saving: boolean;
    dirty: boolean;
    mode?: 'standard' | 'handwritten';
    paper?: Paper;
    setPaper?: (next: Paper) => void;
    applyTool: (next: Tool) => void;
    groupSelected: () => void;
    ungroupSelected: () => void;
    deleteSelected: () => void;
    addImage: () => void;
    addNote: () => void;
    zoomBy: (factor: number) => void;
    resetViewport: () => void;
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
    paper = 'lines',
    setPaper,
    applyTool,
    groupSelected,
    ungroupSelected,
    deleteSelected,
    addImage,
    addNote,
    zoomBy,
    resetViewport,
    canUndo,
    canRedo,
    undo,
    redo,
  }: Props = $props();

  const ICON = 18;
  const SW = 1.9;

  const focused = $derived(isFocusMode());
</script>

{#if !focused}
<div class="wb-toolbar" role="toolbar" aria-label="Whiteboard tools">
  <!-- Select / Lasso -->
  <div class="group">
    <ToolButton
      variant="icon-only"
      active={tool === 'select'}
      title="Select (S)"
      ariaLabel="Select"
      onclick={() => applyTool('select')}
    >
      <MousePointer2 size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      active={tool === 'lasso'}
      title="Lasso (L) — drag a loop around objects to select them"
      ariaLabel="Lasso"
      onclick={() => applyTool('lasso')}
    >
      <Lasso size={ICON} strokeWidth={SW} />
    </ToolButton>
  </div>

  <ToolbarDivider />

  <!-- Pen / Eraser -->
  <div class="group">
    <ToolButton
      variant="icon-only"
      active={tool === 'pen'}
      title="Pen (P) — 1..5 to switch pen types, [ / ] to step size"
      ariaLabel="Pen"
      onclick={() => applyTool('pen')}
    >
      <PenLine size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      active={tool === 'eraser'}
      title="Eraser (E) — click or drag over a stroke to remove it"
      ariaLabel="Eraser"
      onclick={() => applyTool('eraser')}
    >
      <Eraser size={ICON} strokeWidth={SW} />
    </ToolButton>
  </div>

  {#if mode !== 'handwritten'}
    <ToolbarDivider />

    <!-- Shapes -->
    <div class="group">
      <ToolButton variant="icon-only" title="Rectangle" ariaLabel="Rectangle" onclick={() => applyTool('rect')}>
        <Square size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Ellipse" ariaLabel="Ellipse" onclick={() => applyTool('ellipse')}>
        <Circle size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Diamond" ariaLabel="Diamond" onclick={() => applyTool('diamond')}>
        <Diamond size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Insert image (I)" ariaLabel="Insert image" onclick={addImage}>
        <ImageIcon size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Embed note" ariaLabel="Embed note" onclick={addNote}>
        <StickyNote size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton
        variant="icon-only"
        active={tool === 'connector'}
        title="Connector — drag between two objects to link them"
        ariaLabel="Connector"
        onclick={() => applyTool('connector')}
      >
        <MoveRight size={ICON} strokeWidth={SW} />
      </ToolButton>
    </div>

    <ToolbarDivider />

    <!-- Lines / Text -->
    <div class="group">
      <ToolButton variant="icon-only" title="Line" ariaLabel="Line" onclick={() => applyTool('line')}>
        <Slash size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Text" ariaLabel="Text" onclick={() => applyTool('text')}>
        <Type size={ICON} strokeWidth={SW} />
      </ToolButton>
    </div>

    <ToolbarDivider />

    <!-- Frame / Group -->
    <div class="group">
      <ToolButton
        variant="icon-only"
        active={frameDraw}
        title="Draw a Frame around objects"
        ariaLabel="Frame"
        onclick={() => applyTool('frame')}
      >
        <Frame size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Group selected" ariaLabel="Group" onclick={groupSelected}>
        <Group size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton variant="icon-only" title="Ungroup / Delete Frame" ariaLabel="Ungroup" onclick={ungroupSelected}>
        <Ungroup size={ICON} strokeWidth={SW} />
      </ToolButton>
    </div>
  {/if}

  <ToolbarDivider />

  <!-- Delete + History -->
  <div class="group">
    <ToolButton
      variant="icon-only"
      danger
      title="Delete selected"
      ariaLabel="Delete selected"
      onclick={deleteSelected}
    >
      <Trash2 size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      disabled={!canUndo}
      title="Undo (Ctrl/Cmd+Z)"
      ariaLabel="Undo"
      onclick={undo}
    >
      <Undo2 size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      disabled={!canRedo}
      title="Redo (Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y)"
      ariaLabel="Redo"
      onclick={redo}
    >
      <Redo2 size={ICON} strokeWidth={SW} />
    </ToolButton>
  </div>

  {#if mode !== 'handwritten'}
    <ToolbarDivider />

    <!-- Sketchy + Zoom -->
    <ToolButton
      variant="icon-only"
      active={globalSketchy}
      title="New shapes default to sketchy"
      ariaLabel="Sketchy default"
      onclick={() => { globalSketchy = !globalSketchy; }}
    >
      <Paintbrush size={ICON} strokeWidth={SW} />
    </ToolButton>

    <ToolbarDivider />

    <div class="group">
      <ToolButton variant="icon-only" title="Zoom out" ariaLabel="Zoom out" onclick={() => zoomBy(1 / zoomStep)}>
        <ZoomOut size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton title="Reset zoom to 100%" ariaLabel="Reset zoom" onclick={resetViewport}>
        <span class="zoom-readout">{Math.round(curZoom * 100)}%</span>
      </ToolButton>
      <ToolButton variant="icon-only" title="Zoom in" ariaLabel="Zoom in" onclick={() => zoomBy(zoomStep)}>
        <ZoomIn size={ICON} strokeWidth={SW} />
      </ToolButton>
    </div>
  {/if}

  {#if mode === 'handwritten' && isNotebookLayout()}
    <ToolbarDivider />
    <label class="paper">
      Paper
      <select value={paper} onchange={(e) => setPaper?.(e.currentTarget.value as Paper)}>
        {#each PAPERS as p (p)}<option value={p}>{PAPER_LABELS[p]}</option>{/each}
      </select>
    </label>
  {/if}

  <span class="spacer"></span>

  <!-- In Notebook a board has both pages already. -->
  {#if !isNotebookLayout()}
    <!-- Lone accent action: Focus (distraction-free canvas). -->
    <ToolButton
      accent
      title="Focus mode — hide chrome (Esc to exit)"
      ariaLabel="Enter focus mode"
      onclick={toggleFocusMode}
    >
      <FocusIcon size={ICON} strokeWidth={SW} /> Focus
    </ToolButton>
  {/if}

  <span class="status" aria-live="polite">
    {#if saving}Saving…
    {:else if dirty}<span class="status-dirty">Unsaved changes</span>
    {:else}Saved{/if}
  </span>
</div>
{/if}

<style>
  /* Almanac §8 `.ctools` — 46px, strong bottom rule. */
  .wb-toolbar {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 46px;
    padding: 0 18px;
    border-bottom: 1px solid var(--color-border-strong);
    background: var(--color-surface-primary);
    flex-wrap: nowrap;
    overflow-x: auto;
  }

  .group {
    display: flex;
    align-items: center;
    gap: 1px;
  }

  .spacer { flex: 1; }

  .paper {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: 6px;
    font-size: 15px;
    white-space: nowrap;
  }

  .paper select {
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 15px;
  }

  .zoom-readout {
    font-family: var(--font-mono);
    font-size: 11px;
    min-width: 36px;
    text-align: center;
    line-height: 1;
  }

  /* Save status — mono red-dot affordance (matches EditorToolbar). */
  .status {
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.04em;
    color: var(--color-text-tertiary);
    padding-right: 4px;
    white-space: nowrap;
  }
  .status-dirty { color: var(--color-warning); }
</style>

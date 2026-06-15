<script lang="ts">
  /**
   * WhiteboardPropertyBar — the pen-tool inspector strip that appears
   * under the toolbar when the pen tool is active. §48 expanded this
   * from a single PencilBrush + dash buttons into a full pen-type
   * picker (Pen / Pencil / Marker / Highlighter / Brush), size preset
   * chips (XS S M L XL), a fine slider, and a color picker.
   *
   * The per-object inspector (fill / border / opacity / sketchy /
   * gradient / pattern) lives in `WhiteboardFloatingPropertyBar.svelte`
   * and floats over the selected Fabric object; this file owns the
   * pen-tool strip only.
   *
   * State is parent-owned. We expose callbacks (`setPenType`,
   * `setPenWidth`, `setPenColor`) instead of $bindable runes because
   * the parent maintains per-pen-type widths and bridges them through
   * a $derived (which can't be $bindable).
   */
  import {
    PEN_PRESETS,
    PEN_TYPES,
    SIZE_PRESETS,
    type PenType,
    type SizePreset,
  } from './penPresets';

  interface Props {
    /** Drives the pen-bar visibility. */
    tool: string;
    /** Currently-selected pen type. */
    penType: PenType;
    /** Active pen's width, in pixels. The parent stores per-type
     *  widths and threads through the current one. */
    penWidth: number;
    /** Active stroke color. */
    penColor: string;
    /** Color palette used for the pen-color popup. */
    palette: readonly string[];
    /** Resolves the "default ink" color used by the popup's Default
     *  button. The parent supplies this so the bar doesn't reach into
     *  the DOM for theme tokens. */
    resolveInk: () => string;
    /** Setters. Parent funnels these into its $state. */
    setPenType: (t: PenType) => void;
    setPenWidth: (w: number) => void;
    setPenColor: (c: string) => void;
  }

  const {
    tool,
    penType,
    penWidth,
    penColor,
    palette,
    resolveInk,
    setPenType,
    setPenWidth,
    setPenColor,
  }: Props = $props();

  let showPenColorPopup = $state(false);

  const preset = $derived(PEN_PRESETS[penType]);

  /** True when the current width matches one of the preset chips, used
   *  to highlight the matching button. Custom slider values won't
   *  match any chip and the chip row stays unselected. */
  function activePreset(): SizePreset | null {
    const sizes = preset.sizes;
    for (const k of SIZE_PRESETS) if (sizes[k] === penWidth) return k;
    return null;
  }
  const activeChip = $derived(activePreset());

  /** Visual swatch for pen-type buttons — a short stroke rendered at
   *  the preset's medium size + opacity so the user previews how the
   *  pen will look without having to draw. */
  function previewStroke(t: PenType): { width: number; opacity: number } {
    const p = PEN_PRESETS[t];
    return { width: p.sizes.m, opacity: p.opacity };
  }
</script>

{#if tool === 'pen'}
  <div class="wb-prop-bar">
    <span class="wb-section">Pen</span>
    {#each PEN_TYPES as t, i (t)}
      {@const prev = previewStroke(t)}
      <button
        class="wb-pen-btn"
        class:wb-active={penType === t}
        onclick={() => setPenType(t)}
        title={`${PEN_PRESETS[t].description} (${i + 1})`}
        aria-label={`${PEN_PRESETS[t].label} (${i + 1})`}
        aria-pressed={penType === t}
      >
        <span class="wb-pen-label">{PEN_PRESETS[t].label}</span>
        <span
          class="wb-pen-preview"
          style="height: {Math.min(prev.width, 10)}px; background-color: {penColor || 'currentColor'}; opacity: {prev.opacity};"
        ></span>
      </button>
    {/each}

    <span class="wb-sep">|</span>

    <span class="wb-section">Size</span>
    {#each SIZE_PRESETS as s (s)}
      <button
        class="wb-size-chip"
        class:wb-active={activeChip === s}
        onclick={() => setPenWidth(preset.sizes[s])}
        title={`${s.toUpperCase()} — ${preset.sizes[s]}px ([ / ] to step)`}
        aria-label="Size {s.toUpperCase()}"
      >{s.toUpperCase()}</button>
    {/each}
    <input
      type="range"
      class="wb-slider"
      min={preset.minWidth}
      max={preset.maxWidth}
      step="1"
      value={penWidth}
      oninput={(e) => setPenWidth(Number(e.currentTarget.value))}
      aria-label="Fine pen width"
    />
    <span class="wb-prop-val">{penWidth}px</span>

    <span class="wb-sep">|</span>

    <span class="wb-section">Color</span>
    <button
      class="wb-prop-btn"
      onclick={() => { showPenColorPopup = !showPenColorPopup; }}
      title="Pen color"
      aria-label="Pen color"
    >
      <span class="wb-swatch" style="background-color: {penColor || 'transparent'}"></span>
    </button>
    {#if showPenColorPopup}
      <div class="wb-popup">
        <button
          class="wb-popup-none"
          onclick={() => { setPenColor(resolveInk()); showPenColorPopup = false; }}
        >Default</button>
        {#each palette as c (c)}
          <button
            class="wb-popup-swatch"
            style="background-color: {c}"
            onclick={() => { setPenColor(c); showPenColorPopup = false; }}
            aria-label="Pick color {c}"
          ></button>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .wb-prop-bar {
    display: flex;
    gap: 4px;
    padding: 4px 12px;
    border-bottom: 1px solid var(--color-border-primary);
    flex-wrap: wrap;
    align-items: center;
  }
  .wb-section {
    font-size: 10px;
    color: var(--color-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-right: 2px;
  }
  .wb-sep { color: var(--color-border-primary); user-select: none; }

  /* Pen-type chooser button: label + a thin preview swatch underneath
     showing the pen's medium width / opacity. */
  .wb-pen-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 4px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 11px;
    min-width: 48px;
  }
  .wb-pen-btn:hover { background: var(--color-surface-hover); }
  .wb-pen-label { line-height: 1; }
  .wb-pen-preview {
    display: block;
    width: 28px;
    border-radius: 2px;
  }

  .wb-size-chip {
    padding: 2px 6px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.5px;
    min-width: 28px;
  }
  .wb-size-chip:hover { background: var(--color-surface-hover); }

  .wb-prop-btn {
    padding: 2px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .wb-prop-btn:hover { background: var(--color-surface-hover); }

  .wb-active {
    background: var(--color-primary);
    color: var(--color-text-inverse);
    border-color: var(--color-primary);
  }
  .wb-active.wb-pen-btn,
  .wb-active.wb-size-chip {
    color: var(--color-text-inverse);
  }

  .wb-swatch {
    width: 14px; height: 14px;
    border-radius: 3px;
    border: 1px solid var(--color-border-primary);
    display: inline-block;
  }

  /* The pen-color popup is positioned absolutely against the prop bar's
     containing block (the toolbar/strip container). */
  .wb-prop-bar { position: relative; }
  .wb-popup {
    position: absolute;
    top: 100%;
    left: 16px;
    z-index: 10;
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    padding: 6px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    box-shadow: var(--shadow-lg);
    align-items: center;
  }
  .wb-popup-none {
    padding: 2px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
    cursor: pointer;
    font-size: 11px;
  }
  .wb-popup-swatch {
    width: 22px; height: 22px;
    border-radius: 4px;
    border: 1px solid var(--color-border-primary);
    cursor: pointer;
  }
  .wb-popup-swatch:hover { transform: scale(1.15); }

  .wb-slider { width: 80px; }
  .wb-prop-val {
    font-size: 10px;
    color: var(--color-text-secondary);
    min-width: 36px;
  }
</style>

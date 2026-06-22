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
    ADVANCED_DEFAULT_EASING,
    EASING_NAMES,
    PEN_PRESETS,
    PEN_TYPES,
    SIZE_PRESETS,
    type EasingName,
    type PenAdvancedOverrides,
    type PenType,
    type SizePreset,
  } from './penPresets';
  import Settings2 from 'lucide-svelte/icons/settings-2';

  interface Props {
    /** Drives the pen-bar visibility. */
    tool: string;
    /** Currently-selected pen type. */
    penType: PenType;
    /** Active pen's width, in pixels. The parent stores per-type
     *  widths and threads through the current one. */
    penWidth: number;
    /** Active stroke color, already resolved (slot value > preset
     *  default > theme ink). */
    penColor: string;
    /** §57 — resolved color for every pen type. Used by the pen-type
     *  picker buttons so each preview swatch shows that pen's own
     *  color, not the active pen's color. */
    penColorByType: Record<PenType, string>;
    /** Color palette used for the pen-color popup. */
    palette: readonly string[];
    /** Setters. Parent funnels these into its $state. */
    setPenType: (t: PenType) => void;
    setPenWidth: (w: number) => void;
    setPenColor: (c: string) => void;
    /** §54 — color popup state lifted to parent so the C shortcut
     *  can toggle it. Bindable: swatch clicks inside the popup still
     *  close it. */
    colorPopupOpen: boolean;
    /** §55 — advanced stroke-shape overrides for the active pen
     *  type (thinning / smoothing / streamline / easing). Undefined
     *  fields fall back to the preset's defaults at draw time. */
    advanced: PenAdvancedOverrides;
    setAdvanced: (next: PenAdvancedOverrides) => void;
    /** §55 — visibility of the Advanced popup. Bindable so the
     *  gear button can toggle it and outside clicks can close it. */
    advancedPopupOpen: boolean;
  }

  let {
    tool,
    penType,
    penWidth,
    penColor,
    penColorByType,
    palette,
    setPenType,
    setPenWidth,
    setPenColor,
    colorPopupOpen = $bindable(),
    advanced,
    setAdvanced,
    advancedPopupOpen = $bindable(),
  }: Props = $props();

  /** Hidden native color input — `<input type="color">` opens the OS
   *  HSV picker, which gives us a wheel / hex / sliders for free
   *  without bringing in a third-party widget. We click() it from
   *  the Custom button. */
  let customColorInput: HTMLInputElement | null = $state(null);

  const preset = $derived(PEN_PRESETS[penType]);

  /** Resolved values for the Advanced sliders: user overrides take
   *  precedence; otherwise the active preset's strokeOptions provide
   *  the falsy-friendly defaults. */
  const effThinning = $derived(
    advanced.thinning ?? (preset.strokeOptions.thinning ?? 0.5),
  );
  const effSmoothing = $derived(
    advanced.smoothing ?? (preset.strokeOptions.smoothing ?? 0.5),
  );
  const effStreamline = $derived(
    advanced.streamline ?? (preset.strokeOptions.streamline ?? 0.5),
  );
  const effEasing = $derived<EasingName>(
    advanced.easing ?? ADVANCED_DEFAULT_EASING,
  );

  function updateAdvanced(patch: PenAdvancedOverrides): void {
    setAdvanced({ ...advanced, ...patch });
  }
  function resetAdvanced(): void {
    setAdvanced({});
  }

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
          style="height: {Math.min(prev.width, 10)}px; background-color: {penColorByType[t] || 'currentColor'}; opacity: {prev.opacity};"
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
      onclick={() => { colorPopupOpen = !colorPopupOpen; }}
      title="Pen color (C)"
      aria-label="Pen color"
    >
      <span class="wb-swatch" style="background-color: {penColor || 'transparent'}"></span>
    </button>
    {#if colorPopupOpen}
      <div class="wb-popup">
        <button
          class="wb-popup-none"
          onclick={() => { setPenColor(''); colorPopupOpen = false; }}
          title="Clear color override — uses this pen's default"
        >Default</button>
        {#each palette as c (c)}
          <button
            class="wb-popup-swatch"
            style="background-color: {c}"
            onclick={() => { setPenColor(c); colorPopupOpen = false; }}
            aria-label="Pick color {c}"
          ></button>
        {/each}
        <button
          class="wb-popup-custom"
          onclick={() => customColorInput?.click()}
          title="Open the OS color picker for a fully-custom color"
        >Custom…</button>
      </div>
    {/if}
    <!-- §54 — hidden native color input. Click via the Custom button
         opens the OS color wheel; `oninput` fires live while the user
         drags so the brush updates without waiting for commit. -->
    <input
      type="color"
      bind:this={customColorInput}
      class="wb-color-input-hidden"
      value={penColor}
      oninput={(e) => setPenColor(e.currentTarget.value)}
      tabindex="-1"
      aria-hidden="true"
    />

    <span class="wb-sep">|</span>

    <!-- §55 — Advanced popup: thinning / smoothing / streamline /
         easing. Overrides empty by default; Reset clears them so the
         pen falls back to its preset. -->
    <button
      class="wb-prop-btn"
      onclick={() => { advancedPopupOpen = !advancedPopupOpen; }}
      title="Advanced stroke options for this pen"
      aria-label="Advanced options"
    >
      <Settings2 size={14} strokeWidth={1.75} />
    </button>
    {#if advancedPopupOpen}
      <div class="wb-popup wb-advanced-popup">
        <div class="wb-advanced-row">
          <label for="wb-adv-thinning">Thinning</label>
          <input
            id="wb-adv-thinning"
            type="range" min="-1" max="1" step="0.05"
            value={effThinning}
            oninput={(e) => updateAdvanced({ thinning: Number(e.currentTarget.value) })}
          />
          <span class="wb-advanced-val">{effThinning.toFixed(2)}</span>
        </div>
        <div class="wb-advanced-row">
          <label for="wb-adv-smoothing">Smoothing</label>
          <input
            id="wb-adv-smoothing"
            type="range" min="0" max="1" step="0.05"
            value={effSmoothing}
            oninput={(e) => updateAdvanced({ smoothing: Number(e.currentTarget.value) })}
          />
          <span class="wb-advanced-val">{effSmoothing.toFixed(2)}</span>
        </div>
        <div class="wb-advanced-row">
          <label for="wb-adv-streamline">Streamline</label>
          <input
            id="wb-adv-streamline"
            type="range" min="0" max="1" step="0.05"
            value={effStreamline}
            oninput={(e) => updateAdvanced({ streamline: Number(e.currentTarget.value) })}
          />
          <span class="wb-advanced-val">{effStreamline.toFixed(2)}</span>
        </div>
        <div class="wb-advanced-row">
          <label for="wb-adv-easing">Easing</label>
          <select
            id="wb-adv-easing"
            value={effEasing}
            onchange={(e) => updateAdvanced({ easing: e.currentTarget.value as EasingName })}
          >
            {#each EASING_NAMES as name (name)}
              <option value={name}>{name}</option>
            {/each}
          </select>
        </div>
        <div class="wb-advanced-row wb-advanced-actions">
          <button class="wb-popup-custom" onclick={resetAdvanced} title="Clear overrides — falls back to the pen's preset">Reset</button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  /* Almanac §8 `.csub` — 42px, paper2 bg, hair bottom rule. */
  .wb-prop-bar {
    display: flex;
    gap: 10px;
    padding: 0 18px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    flex-wrap: wrap;
    align-items: center;
    min-height: 42px;
  }

  /* Section labels — ui 10/.18em/uppercase/700 (§8 `.lab`). */
  .wb-section {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 10px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
    margin-right: 2px;
  }
  .wb-sep {
    color: var(--color-border-primary);
    user-select: none;
  }

  /* Pen-type tab group — ui 11/.1em/uppercase, active = red underline (§8 `.pens .pn`). */
  .wb-pen-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 5px 11px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    min-width: 48px;
  }
  .wb-pen-btn:hover { background: var(--color-surface-hover); }
  .wb-pen-label { line-height: 1; }
  .wb-pen-preview {
    display: block;
    width: 28px;
    border-radius: 0;
  }

  /* Size segmented control — bordered, active = ink fill (§8 `.sizes`). */
  .wb-size-chip {
    padding: 3px 9px;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 400;
    min-width: 28px;
  }
  .wb-size-chip + .wb-size-chip {
    border-left: 1px solid var(--color-border-primary);
  }
  .wb-size-chip:hover { background: var(--color-surface-hover); }

  .wb-prop-btn {
    padding: 2px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .wb-prop-btn:hover { background: var(--color-surface-hover); }

  /* Active states — pen tab = red underline; size = ink fill. */
  .wb-active.wb-pen-btn {
    color: var(--color-interactive);
    border-bottom-color: var(--color-interactive);
    background: transparent;
  }
  .wb-active.wb-size-chip {
    background: var(--color-text-primary);
    color: var(--color-surface-primary);
  }

  /* Ink swatches — 18px square, 1px border, active = red outline (§8 `.swatches .sw`). */
  .wb-swatch {
    width: 14px;
    height: 14px;
    border-radius: 0;
    border: 1px solid var(--color-border-strong);
    display: inline-block;
  }

  .wb-prop-bar { position: relative; }
  .wb-popup {
    position: absolute;
    top: 100%;
    left: 16px;
    z-index: 10;
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
    padding: 6px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    align-items: center;
  }
  .wb-popup-none {
    padding: 2px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 11px;
  }
  .wb-popup-swatch {
    width: 22px;
    height: 22px;
    border-radius: 0;
    border: 1px solid var(--color-border-strong);
    cursor: pointer;
  }
  .wb-popup-swatch:hover { transform: scale(1.15); }

  .wb-popup-custom {
    padding: 2px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 11px;
  }
  .wb-popup-custom:hover { background: var(--color-surface-hover); }

  .wb-color-input-hidden {
    position: absolute;
    width: 0;
    height: 0;
    padding: 0;
    border: 0;
    opacity: 0;
    pointer-events: none;
  }

  /* Advanced popup */
  .wb-advanced-popup {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    min-width: 240px;
  }
  .wb-advanced-row {
    display: grid;
    grid-template-columns: 80px 1fr 40px;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--color-text-secondary);
  }
  .wb-advanced-row label {
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  .wb-advanced-row input[type='range'] {
    width: 100%;
  }
  .wb-advanced-row select {
    grid-column: 2 / -1;
    padding: 2px 4px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 11px;
  }
  .wb-advanced-val {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .wb-advanced-actions {
    grid-template-columns: 1fr;
    justify-items: end;
  }

  .wb-slider { width: 80px; }
  .wb-prop-val {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--color-text-secondary);
    min-width: 36px;
  }
</style>

<script lang="ts">
  /**
   * WhiteboardPropertyBar — the inspector strip that appears under the
   * toolbar. Two layouts share the same shell:
   *
   *   - When `tool === 'pen'`: pen color / width / dash style.
   *   - When an object is selected (and isn't a Group/ActiveSelection):
   *     fill color + fill style, opacity, border color + width + dash
   *     style, sketchy outline toggle, gradient picker, pattern picker.
   *
   * The popups (color, gradient, pattern) and the transient gradient /
   * pattern inputs are LOCAL state — the parent doesn't see them. Only
   * the final action (`onApplyGradient({...})`, `onApplyPattern(url)`)
   * crosses the boundary, which keeps the parent's `applyGradient` /
   * `applyPattern` free of UI state references.
   *
   * Pen prefs (`penColor`, `penWidth`, `penStyle`) are `$bindable` so
   * the parent's localStorage-backed persistence can observe them
   * without an extra callback per setter.
   */
  import type { SketchyFillStyle } from '@utils/roughRender';

  type PenStyle = 'solid' | 'dashed' | 'dotted';

  interface Props {
    /** Drives the pen-bar visibility. */
    tool: string;
    /** Pen prefs — bindable so the parent's persistence runs whenever
     *  the user tweaks any of these. */
    penColor: string;
    penWidth: number;
    penStyle: PenStyle;
    /** Color palette used for every color popup. */
    palette: readonly string[];
    /** Dash-style options for the border <select>. Matches the parent's
     *  setDashStyle interface — index into this array on change. */
    dashOptions: readonly { label: string; val: number[] | null }[];
    /** Resolves the "default ink" color, used by the pen-color popup's
     *  Default button. Passed as a callback so the property bar doesn't
     *  reach into the DOM for theme tokens. */
    resolveInk: () => string;

    /** Active-object bar visibility — driven by the parent's
     *  `activeObj && !isGroupOrAS`. */
    activeShown: boolean;
    /** Current fill color (string) or '' when none / non-string fill. */
    curFill: string;
    /** Current fill style (sketchy or solid). */
    curFillStyle: SketchyFillStyle;
    /** Current sketchy-outline state. */
    curSketchy: boolean;
    /** Current stroke color. */
    curStroke: string;
    /** Current opacity 0..100. */
    curOpacity: number;
    /** Current stroke width. */
    curStrokeWidth: number;

    /** Active-object setters. The parent owns the canvas; we only
     *  forward intent. */
    setFill: (color: string | null) => void;
    setStroke: (color: string | null) => void;
    setStrokeWidth: (value: number) => void;
    setOpacity: (value: number) => void;
    setDashStyle: (val: number[] | null) => void;
    setFillStyle: (style: SketchyFillStyle) => void;
    toggleSketchy: () => void;
    /** Apply gradient with the user's chosen direction + two stops.
     *  Direction is the index into the four-direction array below. */
    onApplyGradient: (args: { dir: number; stop1: string; stop2: string }) => void;
    /** Apply pattern from a URL. */
    onApplyPattern: (url: string) => void;
  }

  let {
    tool,
    penColor = $bindable(),
    penWidth = $bindable(),
    penStyle = $bindable(),
    palette,
    dashOptions,
    resolveInk,

    activeShown,
    curFill,
    curFillStyle,
    curSketchy,
    curStroke,
    curOpacity,
    curStrokeWidth,

    setFill,
    setStroke,
    setStrokeWidth,
    setOpacity,
    setDashStyle,
    setFillStyle,
    toggleSketchy,
    onApplyGradient,
    onApplyPattern,
  }: Props = $props();

  // Popups + transient form state are component-local. Closing one
  // when another opens keeps the bar from stacking overlays.
  let showPenColorPopup = $state(false);
  let showFillPopup = $state(false);
  let showBorderPopup = $state(false);
  let showGradientPopup = $state(false);
  let showPatternPopup = $state(false);
  let gradientDir = $state(0);
  let gradientStop1 = $state('#6366f1');
  let gradientStop2 = $state('#8b5cf6');
  let patternUrl = $state('');

  function openFillPopup(): void {
    showBorderPopup = false;
    showGradientPopup = false;
    showPatternPopup = false;
    showFillPopup = !showFillPopup;
  }
  function openBorderPopup(): void {
    showFillPopup = false;
    showGradientPopup = false;
    showPatternPopup = false;
    showBorderPopup = !showBorderPopup;
  }
  function openGradientPopup(): void {
    showFillPopup = false;
    showBorderPopup = false;
    showPatternPopup = false;
    showGradientPopup = !showGradientPopup;
  }
  function openPatternPopup(): void {
    showFillPopup = false;
    showBorderPopup = false;
    showGradientPopup = false;
    showPatternPopup = !showPatternPopup;
  }

  function applyGradient(): void {
    onApplyGradient({
      dir: gradientDir,
      stop1: gradientStop1,
      stop2: gradientStop2,
    });
    showGradientPopup = false;
  }
  function applyPattern(): void {
    if (!patternUrl.trim()) return;
    onApplyPattern(patternUrl.trim());
    showPatternPopup = false;
    patternUrl = '';
  }
</script>

{#if tool === 'pen'}
  <!-- §44 — pen properties: color, width, dash style. -->
  <div class="wb-prop-bar">
    <span class="wb-section">Pen</span>
    <button
      class="wb-prop-btn"
      onclick={() => { showPenColorPopup = !showPenColorPopup; }}
      title="Pen color">
      <span class="wb-swatch" style="background-color: {penColor || 'transparent'}"></span>
    </button>
    {#if showPenColorPopup}
      <div class="wb-popup">
        <button class="wb-popup-none" onclick={() => { penColor = resolveInk(); showPenColorPopup = false; }}>Default</button>
        {#each palette as c}
          <button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { penColor = c; showPenColorPopup = false; }}></button>
        {/each}
      </div>
    {/if}
    <span class="wb-sep">|</span>
    <span class="wb-section">Width</span>
    <input type="range" class="wb-slider wb-slider-sm" min="1" max="10" value={penWidth} oninput={(e) => { penWidth = Number(e.currentTarget.value); }} />
    <span class="wb-prop-val">{penWidth}px</span>
    <span class="wb-sep">|</span>
    <span class="wb-section">Style</span>
    <button class="wb-prop-btn" class:wb-active={penStyle === 'solid'} onclick={() => { penStyle = 'solid'; }} title="Solid">━</button>
    <button class="wb-prop-btn" class:wb-active={penStyle === 'dashed'} onclick={() => { penStyle = 'dashed'; }} title="Dashed">╌</button>
    <button class="wb-prop-btn" class:wb-active={penStyle === 'dotted'} onclick={() => { penStyle = 'dotted'; }} title="Dotted">⋯</button>
  </div>
{/if}

{#if activeShown}
  <div class="wb-prop-bar">
    <span class="wb-section">Fill</span>
    <button class="wb-prop-btn" onclick={openFillPopup} title="Fill color">
      <span class="wb-swatch" style="background-color: {curFill || 'transparent'}"></span>
    </button>
    {#if showFillPopup}
      <div class="wb-popup">
        <button class="wb-popup-none" onclick={() => { setFill(null); showFillPopup = false; }}>None</button>
        {#each palette as c}
          <button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { setFill(c); showFillPopup = false; }}></button>
        {/each}
      </div>
    {/if}
    <!-- §45 — fill style: rough.js renders the fill as hand-drawn
         lines when non-solid. Patched _render dispatches accordingly. -->
    <button class="wb-prop-btn" class:wb-active={curFillStyle === 'solid'} onclick={() => setFillStyle('solid')} title="Solid fill">■</button>
    <button class="wb-prop-btn" class:wb-active={curFillStyle === 'hachure'} onclick={() => setFillStyle('hachure')} title="Hachure fill">▥</button>
    <button class="wb-prop-btn" class:wb-active={curFillStyle === 'cross-hatch'} onclick={() => setFillStyle('cross-hatch')} title="Cross-hatch fill">▦</button>
    <button class="wb-prop-btn" class:wb-active={curFillStyle === 'dots'} onclick={() => setFillStyle('dots')} title="Dot fill">⠿</button>
    <button class="wb-prop-btn" class:wb-active={curFillStyle === 'zigzag'} onclick={() => setFillStyle('zigzag')} title="Zigzag fill">⌇</button>
    <span class="wb-sep">|</span>
    <span class="wb-section">Opc</span>
    <input type="range" class="wb-slider" min="0" max="100" value={curOpacity} oninput={(e) => setOpacity(Number(e.currentTarget.value))} />
    <span class="wb-prop-val">{curOpacity}%</span>
    <span class="wb-sep">|</span>
    <span class="wb-section">Border</span>
    <button class="wb-prop-btn" onclick={openBorderPopup} title="Border color">
      <span class="wb-swatch" style="background-color: {curStroke || 'transparent'}"></span>
    </button>
    {#if showBorderPopup}
      <div class="wb-popup">
        <button class="wb-popup-none" onclick={() => { setStroke(null); showBorderPopup = false; }}>None</button>
        {#each palette as c}
          <button class="wb-popup-swatch" style="background-color: {c}" onclick={() => { setStroke(c); showBorderPopup = false; }}></button>
        {/each}
      </div>
    {/if}
    <input type="range" class="wb-slider wb-slider-sm" min="1" max="10" value={curStrokeWidth} oninput={(e) => setStrokeWidth(Number(e.currentTarget.value))} />
    <span class="wb-prop-val">{curStrokeWidth}px</span>
    <select class="wb-select" onchange={(e) => setDashStyle(dashOptions[Number(e.currentTarget.value)].val)}>
      {#each dashOptions as opt, i}<option value={i}>{opt.label}</option>{/each}
    </select>
    <span class="wb-sep">|</span>
    <!-- §45 — per-shape sketchy outline toggle. -->
    <button class="wb-prop-btn wb-prop-label" class:wb-active={curSketchy} onclick={toggleSketchy} title="Toggle sketchy outline">Sketchy</button>
    <span class="wb-sep">|</span>
    <button class="wb-prop-btn wb-prop-label" onclick={openGradientPopup}>Grad</button>
    {#if showGradientPopup}
      <div class="wb-popup wb-popup-wide">
        <span class="wb-popup-label">Dir</span>
        {#each ['→','↓','↘','↙'] as sym, i}
          <button class="wb-prop-btn" class:wb-active={gradientDir === i} onclick={() => { gradientDir = i; }}>{sym}</button>
        {/each}
        <input type="color" class="wb-color-input" bind:value={gradientStop1} />
        <input type="color" class="wb-color-input" bind:value={gradientStop2} />
        <button class="wb-prop-btn" onclick={applyGradient}>Apply</button>
      </div>
    {/if}
    <span class="wb-sep">|</span>
    <button class="wb-prop-btn wb-prop-label" onclick={openPatternPopup}>Patt</button>
    {#if showPatternPopup}
      <div class="wb-popup wb-popup-wide">
        <input type="text" class="wb-url-input" placeholder="/assets/images/pattern.png" bind:value={patternUrl} />
        <button class="wb-prop-btn" onclick={applyPattern}>Apply</button>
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
    position: relative;
  }
  .wb-section {
    font-size: 10px;
    color: var(--color-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-right: 2px;
  }
  .wb-sep { color: var(--color-border-primary); user-select: none; }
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
  .wb-prop-label { font-size: 10px; text-transform: uppercase; }
  .wb-active { background: var(--color-primary); color: var(--color-text-inverse); }
  .wb-swatch {
    width: 14px; height: 14px;
    border-radius: 3px;
    border: 1px solid var(--color-border-primary);
    display: inline-block;
  }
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
  .wb-popup-wide { gap: 6px; min-width: 200px; }
  .wb-popup-label {
    width: 100%;
    font-size: 10px;
    color: var(--color-text-secondary);
    text-transform: uppercase;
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
  .wb-slider { width: 50px; accent-color: var(--color-primary); }
  .wb-slider-sm { width: 36px; }
  .wb-prop-val {
    font-size: 10px;
    color: var(--color-text-secondary);
    min-width: 28px;
  }
  .wb-select {
    font-size: 11px;
    padding: 2px 4px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }
  .wb-color-input {
    width: 28px; height: 22px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    padding: 0;
    cursor: pointer;
  }
  .wb-url-input {
    flex: 1;
    font-size: 11px;
    padding: 3px 6px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    min-width: 140px;
  }
</style>

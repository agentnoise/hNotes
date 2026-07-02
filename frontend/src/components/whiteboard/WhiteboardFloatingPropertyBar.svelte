<script lang="ts">
  /**
   * WhiteboardFloatingPropertyBar — the per-object inspector that floats
   * above the currently-selected Fabric object, mirroring the diagram's
   * NodeToolbar pattern.
   *
   * Positioning: Fabric v6's `obj.getBoundingRect()` returns bounds in
   * scene-plane (world) coords — it does NOT include the viewport
   * transform. So we project the bounds through `canvas.viewportTransform`
   * to get screen-space coords. Whiteboard's viewport only uses
   * zoom+pan (no rotation), so the projection is `(x*zoom + tx,
   * y*zoom + ty)`. The component lives inside `.wb-canvas-wrap` (which
   * is `position: relative`), and uses `transform: translate(-50%, -100%)`
   * to anchor the bottom-center of the bar at the top-center of the
   * selected object's on-screen bounding box.
   *
   * Updates: position state recomputes on selection change, on
   * object:moving/scaling/rotating (live updates during drag), and on
   * after:render (catches viewport pan/zoom — fires on every canvas
   * render but only writes a tiny $state, so Svelte batches it).
   */
  import type { Canvas, FabricObject } from 'fabric';
  import type { SketchyFillStyle } from '@utils/roughRender';

  interface Props {
    /** Fabric canvas — null until ready. */
    canvas: Canvas | null;
    /** Currently active Fabric object, or null when nothing selected
     *  (or selection is a Group / ActiveSelection — parent decides). */
    activeObj: FabricObject | null;
    /** Show/hide flag from parent (`!!activeObj && !isGroupOrAS`). */
    activeShown: boolean;
    /** §64 — the selection is a connector: only stroke styling applies, so
     *  fill / fill-style / sketchy / gradient / pattern controls are hidden. */
    isConnector?: boolean;

    /** Color palette used for fill / border popups. */
    palette: readonly string[];
    /** Dash-style options for the border <select>. */
    dashOptions: readonly { label: string; val: number[] | null }[];

    /** Current per-object state, $derived in the parent from activeObj. */
    curFill: string;
    curFillStyle: SketchyFillStyle;
    curSketchy: boolean;
    curStroke: string;
    curOpacity: number;
    curStrokeWidth: number;

    /** Setters — parent owns the canvas; we forward intent. */
    setFill: (color: string | null) => void;
    setStroke: (color: string | null) => void;
    setStrokeWidth: (value: number) => void;
    setOpacity: (value: number) => void;
    setDashStyle: (val: number[] | null) => void;
    setFillStyle: (style: SketchyFillStyle) => void;
    toggleSketchy: () => void;
    onApplyGradient: (args: { dir: number; stop1: string; stop2: string }) => void;
    onApplyPattern: (url: string) => void;
  }

  let {
    canvas,
    activeObj,
    activeShown,
    isConnector = false,
    palette,
    dashOptions,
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

  // Popup + transient form state stays component-local.
  let showFillPopup = $state(false);
  let showBorderPopup = $state(false);
  let showGradientPopup = $state(false);
  let showPatternPopup = $state(false);
  let gradientDir = $state(0);
  let gradientStop1 = $state('#6366f1');
  let gradientStop2 = $state('#8b5cf6');
  let patternUrl = $state('');

  // Live position above the selected object — null when hidden.
  let pos = $state<{ left: number; top: number } | null>(null);

  function recomputePos(): void {
    if (!canvas || !activeObj || !activeShown) {
      pos = null;
      return;
    }
    // Fabric v6's getBoundingRect() returns scene-plane (world) coords.
    // Project to screen-space by applying the viewport transform.
    // Whiteboard's viewport never rotates, so we only need the scale
    // (zoom) and translation components: vt = [zoom, 0, 0, zoom, tx, ty].
    const r = activeObj.getBoundingRect();
    const vt = canvas.viewportTransform;
    const zoom = vt[0];
    const screenLeft = r.left * zoom + vt[4];
    const screenTop = r.top * zoom + vt[5];
    const screenWidth = r.width * zoom;
    pos = {
      left: screenLeft + screenWidth / 2,
      // 8px above the object's on-screen top. Clamp so a near-top
      // selection doesn't push the bar off-screen; CSS translate(-50%,
      // -100%) anchors the bar's bottom-center at this point.
      top: Math.max(40, screenTop - 8),
    };
  }

  // Re-run on selection change or activeShown flip. Reading the props
  // here registers them as dependencies for the $effect re-run.
  $effect(() => {
    void activeObj;
    void activeShown;
    recomputePos();
  });

  // Live updates during drag / scale / rotate / viewport pan-zoom.
  // `after:render` catches viewport changes because Fabric re-renders
  // the canvas on pan/zoom; it's the simplest hook that covers both
  // user-driven panning (custom mouse handlers in WhiteboardEditor) and
  // programmatic viewport mutations (`zoomBy`, `resetViewport`).
  $effect(() => {
    if (!canvas) return;
    const onUpdate = (): void => recomputePos();
    canvas.on('object:moving', onUpdate);
    canvas.on('object:scaling', onUpdate);
    canvas.on('object:rotating', onUpdate);
    canvas.on('after:render', onUpdate);
    return () => {
      if (!canvas) return;
      canvas.off('object:moving', onUpdate);
      canvas.off('object:scaling', onUpdate);
      canvas.off('object:rotating', onUpdate);
      canvas.off('after:render', onUpdate);
    };
  });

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

{#if activeShown && pos}
  <div class="wb-floating-prop-bar" style:left="{pos.left}px" style:top="{pos.top}px">
    {#if !isConnector}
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
      <button class="wb-prop-btn" class:wb-active={curFillStyle === 'solid'} onclick={() => setFillStyle('solid')} title="Solid fill">■</button>
      <button class="wb-prop-btn" class:wb-active={curFillStyle === 'hachure'} onclick={() => setFillStyle('hachure')} title="Hachure fill">▥</button>
      <button class="wb-prop-btn" class:wb-active={curFillStyle === 'cross-hatch'} onclick={() => setFillStyle('cross-hatch')} title="Cross-hatch fill">▦</button>
      <button class="wb-prop-btn" class:wb-active={curFillStyle === 'dots'} onclick={() => setFillStyle('dots')} title="Dot fill">⠿</button>
      <button class="wb-prop-btn" class:wb-active={curFillStyle === 'zigzag'} onclick={() => setFillStyle('zigzag')} title="Zigzag fill">⌇</button>
      <span class="wb-sep">|</span>
    {/if}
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
    {#if !isConnector}
      <span class="wb-sep">|</span>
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
    {/if}
  </div>
{/if}

<style>
  .wb-floating-prop-bar {
    position: absolute;
    /* Anchor bottom-center of the bar at (left, top). Top is computed
     * to be 8px above the selected object's top edge, so the bar
     * floats above without overlapping. */
    transform: translate(-50%, -100%);
    z-index: 20;
    display: flex;
    gap: 4px;
    padding: 4px 8px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    flex-wrap: nowrap;
    align-items: center;
    /* Keep popups visible above the bar's overflow. */
    pointer-events: auto;
  }
  .wb-section {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 10px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
    margin-right: 2px;
  }
  .wb-sep { color: var(--color-border-primary); user-select: none; }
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
  .wb-prop-label { font-size: 10px; text-transform: uppercase; }
  .wb-active { background: var(--color-text-primary); color: var(--color-surface-primary); }
  .wb-swatch {
    width: 14px; height: 14px;
    border-radius: 0;
    border: 1px solid var(--color-border-strong);
    display: inline-block;
  }
  .wb-popup {
    position: absolute;
    top: 100%;
    left: 16px;
    z-index: 21;
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    padding: 6px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    align-items: center;
  }
  .wb-popup-wide { gap: 6px; min-width: 200px; }
  .wb-popup-label {
    width: 100%;
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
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
    width: 22px; height: 22px;
    border-radius: 0;
    border: 1px solid var(--color-border-strong);
    cursor: pointer;
  }
  .wb-popup-swatch:hover { transform: scale(1.15); }
  .wb-slider { width: 50px; accent-color: var(--color-interactive); }
  .wb-slider-sm { width: 36px; }
  .wb-prop-val {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--color-text-secondary);
    min-width: 28px;
  }
  .wb-select {
    font-size: 11px;
    padding: 2px 4px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }
  .wb-color-input {
    width: 28px; height: 22px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    padding: 0;
    cursor: pointer;
  }
  .wb-url-input {
    flex: 1;
    font-size: 11px;
    padding: 3px 6px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    min-width: 140px;
  }
</style>

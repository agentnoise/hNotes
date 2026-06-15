<script lang="ts">
  /**
   * WhiteboardPropertyBar — the inspector strip that appears under the
   * toolbar when the pen tool is active. Shows pen color, width, and
   * dash style.
   *
   * The per-object inspector (fill / border / opacity / sketchy /
   * gradient / pattern) used to live here too. It moved to
   * `WhiteboardFloatingPropertyBar.svelte`, which positions itself
   * above the currently-selected Fabric object — matching the
   * diagram's `NodeToolbar` pattern.
   *
   * Pen prefs (`penColor`, `penWidth`, `penStyle`) are `$bindable` so
   * the parent's localStorage-backed persistence can observe them
   * without an extra callback per setter.
   */
  type PenStyle = 'solid' | 'dashed' | 'dotted';

  interface Props {
    /** Drives the pen-bar visibility. */
    tool: string;
    /** Pen prefs — bindable so the parent's persistence runs whenever
     *  the user tweaks any of these. */
    penColor: string;
    penWidth: number;
    penStyle: PenStyle;
    /** Color palette used for the pen-color popup. */
    palette: readonly string[];
    /** Resolves the "default ink" color, used by the pen-color popup's
     *  Default button. Passed as a callback so the property bar doesn't
     *  reach into the DOM for theme tokens. */
    resolveInk: () => string;
  }

  let {
    tool,
    penColor = $bindable(),
    penWidth = $bindable(),
    penStyle = $bindable(),
    palette,
    resolveInk,
  }: Props = $props();

  let showPenColorPopup = $state(false);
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
  .wb-slider-sm { width: 36px; }
  .wb-prop-val {
    font-size: 10px;
    color: var(--color-text-secondary);
    min-width: 28px;
  }
</style>

<script lang="ts">
  /**
   * IconPicker — popover for choosing an icon color + glyph for an object.
   *
   * Two independent axes:
   *  - Color: the accents in ICON_COLORS + a 'reset' option that nulls both color and glyph
   *    (item returns to its default rendering).
   *  - Glyph: curated grid of Lucide names.
   *
   * Auto-applies on every click via `onChange`. Caller positions the popover
   * (e.g. anchored to the right-click row).
   */
  import { onMount } from 'svelte';
  import Tile from './Tile.svelte';
  import X from 'lucide-svelte/icons/x';
  import RotateCcw from 'lucide-svelte/icons/rotate-ccw';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import {
    ICON_COLORS,
    ICON_GLYPH_PAGE_COUNT,
    glyphPage,
    glyphPageOf,
    isIconColor,
    isIconGlyph,
  } from '@constants/iconGlyphs';
  import type { IconColor, IconGlyph } from '@constants/iconGlyphs';
  import type { IconMeta } from '@app-types/index';

  interface Props {
    /** Initial selection. `null` = no custom icon. Loose shape because
     *  values come from the network; we narrow with `isIconColor` / `isIconGlyph`. */
    value: IconMeta | null;
    /** Anchor position (top-left of the popover, in viewport coords). */
    x: number;
    y: number;
    /** Called with every selection change; receives the new meta (or null to reset). */
    onChange: (next: IconMeta | null) => void;
    /** Dismiss the popover (Escape, outside click, X button). */
    onClose: () => void;
  }

  let { value, x, y, onChange, onClose }: Props = $props();

  let selectedColor = $state<IconColor | null>(isIconColor(value?.color) ? value.color : null);
  let selectedGlyph = $state<IconGlyph | null>(isIconGlyph(value?.glyph) ? value.glyph : null);

  // Paginated glyph grid: 50 per page. Opens on the page containing the
  // currently-selected glyph (page 0 if none / unknown) so the user sees
  // their active choice immediately rather than having to hunt for it.
  let currentPage = $state(glyphPageOf(selectedGlyph));
  const pageGlyphs = $derived(glyphPage(currentPage));
  const canPrev = $derived(currentPage > 0);
  const canNext = $derived(currentPage < ICON_GLYPH_PAGE_COUNT - 1);

  function gotoPrev(): void {
    if (canPrev) currentPage -= 1;
  }
  function gotoNext(): void {
    if (canNext) currentPage += 1;
  }

  function emit(): void {
    if (selectedColor === null && selectedGlyph === null) {
      onChange(null);
    } else {
      onChange({ color: selectedColor, glyph: selectedGlyph });
    }
  }

  function pickColor(color: IconColor): void {
    selectedColor = color;
    // If glyph not yet chosen, default to a sensible neutral so the swatch
    // immediately shows something representative.
    if (selectedGlyph === null) selectedGlyph = 'folder';
    emit();
  }

  function pickGlyph(glyph: IconGlyph): void {
    selectedGlyph = glyph;
    if (selectedColor === null) selectedColor = 'neutral';
    emit();
  }

  function reset(): void {
    selectedColor = null;
    selectedGlyph = null;
    emit();
  }

  function handleKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  let popoverEl: HTMLDivElement | undefined = $state();

  function handleOutsideClick(e: MouseEvent): void {
    if (popoverEl && e.target instanceof Node && !popoverEl.contains(e.target)) {
      onClose();
    }
  }

  onMount(() => {
    window.addEventListener('keydown', handleKey);
    // Defer outside-click binding so the click that opened the popover
    // doesn't immediately close it.
    const t = window.setTimeout(() => {
      window.addEventListener('mousedown', handleOutsideClick);
    }, 0);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('mousedown', handleOutsideClick);
    };
  });
</script>

<div
  bind:this={popoverEl}
  class="icon-picker"
  style:left="{x}px"
  style:top="{y}px"
  role="dialog"
  aria-label="Choose icon color and glyph"
>
  <header class="picker-head">
    <span class="title">Icon</span>
    <button class="close" onclick={onClose} aria-label="Close icon picker">
      <X size={14} strokeWidth={2} />
    </button>
  </header>

  <section class="row">
    <div class="row-label">Color</div>
    <div class="swatches">
      {#each ICON_COLORS as color (color)}
        <button
          class="swatch"
          class:active={selectedColor === color}
          data-color={color}
          onclick={() => pickColor(color)}
          aria-label="Color {color}"
          aria-pressed={selectedColor === color}
        ></button>
      {/each}
      <button
        class="swatch reset"
        class:active={selectedColor === null && selectedGlyph === null}
        onclick={reset}
        aria-label="Reset to default"
      >
        <RotateCcw size={12} strokeWidth={2} />
      </button>
    </div>
  </section>

  <section class="row">
    <div class="row-label">Glyph</div>
    <div class="glyph-grid">
      {#each pageGlyphs as glyph (glyph)}
        <button
          class="glyph-cell"
          class:active={selectedGlyph === glyph}
          onclick={() => pickGlyph(glyph)}
          aria-label="Glyph {glyph}"
          aria-pressed={selectedGlyph === glyph}
        >
          <Tile color={selectedColor ?? 'neutral'} {glyph} size="tree" />
        </button>
      {/each}
    </div>
    {#if ICON_GLYPH_PAGE_COUNT > 1}
      <div class="pager" role="navigation" aria-label="Glyph pages">
        <button
          class="pager-btn"
          onclick={gotoPrev}
          disabled={!canPrev}
          aria-label="Previous glyph page"
        >
          <ChevronLeft size={14} strokeWidth={2} />
        </button>
        <span class="pager-info" aria-live="polite">
          {currentPage + 1} / {ICON_GLYPH_PAGE_COUNT}
        </span>
        <button
          class="pager-btn"
          onclick={gotoNext}
          disabled={!canNext}
          aria-label="Next glyph page"
        >
          <ChevronRight size={14} strokeWidth={2} />
        </button>
      </div>
    {/if}
  </section>
</div>

<style>
  .icon-picker {
    position: fixed;
    z-index: 1000;
    width: 280px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-dropdown);
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-family: var(--font-sans);
  }

  .picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .title {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
  }

  .close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    background: transparent;
    border-radius: var(--border-radius-md);
    color: var(--color-text-tertiary);
    cursor: pointer;
  }
  .close:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .row-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--color-text-secondary);
  }

  .swatches {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .swatch {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 2px solid transparent;
    cursor: pointer;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.1s ease;
  }
  .swatch:hover { transform: scale(1.08); }
  .swatch.active {
    border-color: var(--color-interactive);
  }
  .swatch[data-color='violet']  { background: var(--color-icon-violet); }
  .swatch[data-color='blue']    { background: var(--color-icon-blue); }
  .swatch[data-color='green']   { background: var(--color-icon-green); }
  .swatch[data-color='amber']   { background: var(--color-icon-amber); }
  .swatch[data-color='pink']    { background: var(--color-icon-pink); }
  .swatch[data-color='teal']  { background: var(--color-icon-teal); }
  .swatch[data-color='indigo'] { background: var(--color-icon-indigo); }
  .swatch[data-color='plum']  { background: var(--color-icon-plum); }
  .swatch[data-color='olive'] { background: var(--color-icon-olive); }
  .swatch[data-color='neutral'] { background: var(--color-icon-neutral); }

  .swatch.reset {
    background: var(--color-surface-secondary);
    color: var(--color-text-tertiary);
  }
  .swatch.reset:hover { color: var(--color-text-primary); }

  .glyph-grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }

  .glyph-cell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px;
    border: 1px solid transparent;
    border-radius: var(--border-radius-md);
    background: transparent;
    cursor: pointer;
    transition: background 0.1s ease, border-color 0.1s ease;
  }
  .glyph-cell:hover { background: var(--color-surface-hover); }
  .glyph-cell.active { border-color: var(--color-interactive); background: var(--color-surface-hover); }

  .pager {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin-top: 4px;
  }

  .pager-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    border-radius: var(--border-radius-md);
    color: var(--color-text-secondary);
    cursor: pointer;
    padding: 0;
    transition: background 0.1s ease, color 0.1s ease;
  }
  .pager-btn:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }
  .pager-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .pager-info {
    font-size: 11px;
    color: var(--color-text-tertiary);
    font-variant-numeric: tabular-nums;
    min-width: 44px;
    text-align: center;
  }
</style>

<script lang="ts">
  /**
   * Tile — the tile+glyph primitive (editorial redesign).
   *
   * Two render modes driven by `color`:
   *  - `color` set → filled tile (18×18, radius 5px) + glyph (12px),
   *    the exception — only when the user assigns a color. Color = signal.
   *  - `color={null}` → chip-less quiet glyph (16px, stroke 1.75,
   *    --color-text-tertiary), the default for uncustomized items.
   *
   * `size` selects between sidebar tree (18) and tab strip (28).
   */
  import type { IconColor, IconGlyph } from '@constants/iconGlyphs';
  import { iconGlyphComponents } from '@constants/iconGlyphComponents';

  interface Props {
    color: IconColor | null;
    glyph: IconGlyph;
    size?: 'tree' | 'tab';
  }

  let { color, glyph, size = 'tree' }: Props = $props();

  const Glyph = $derived(iconGlyphComponents[glyph]);
</script>

{#if color === null}
  <!-- Uncustomized item: no chip, quiet tertiary glyph. -->
  <span class="leaf" class:leaf-tree={size === 'tree'} class:leaf-tab={size === 'tab'}>
    <Glyph size={size === 'tab' ? 18 : 16} strokeWidth={1.75} color="currentColor" />
  </span>
{:else}
  <span
    class="tile"
    class:tile-tree={size === 'tree'}
    class:tile-tab={size === 'tab'}
    data-color={color}
  >
    <Glyph
      size={size === 'tab' ? 17 : 12}
      strokeWidth={size === 'tab' ? 2.5 : 2.25}
      color="currentColor"
    />
  </span>
{/if}

<style>
  .tile {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .tile-tree {
    width: 18px;
    height: 18px;
    border-radius: 5px;
  }
  .tile-tab {
    width: 28px;
    height: 28px;
    border-radius: 7px;
  }

  .tile[data-color='violet'] {
    background: var(--color-icon-violet-bg);
    color: var(--color-icon-violet);
  }
  .tile[data-color='blue'] {
    background: var(--color-icon-blue-bg);
    color: var(--color-icon-blue);
  }
  .tile[data-color='green'] {
    background: var(--color-icon-green-bg);
    color: var(--color-icon-green);
  }
  .tile[data-color='amber'] {
    background: var(--color-icon-amber-bg);
    color: var(--color-icon-amber);
  }
  .tile[data-color='pink'] {
    background: var(--color-icon-pink-bg);
    color: var(--color-icon-pink);
  }
  .tile[data-color='teal'] {
    background: var(--color-icon-teal-bg);
    color: var(--color-icon-teal);
  }
  .tile[data-color='indigo'] {
    background: var(--color-icon-indigo-bg);
    color: var(--color-icon-indigo);
  }
  .tile[data-color='plum'] {
    background: var(--color-icon-plum-bg);
    color: var(--color-icon-plum);
  }
  .tile[data-color='olive'] {
    background: var(--color-icon-olive-bg);
    color: var(--color-icon-olive);
  }
  .tile[data-color='neutral'] {
    background: var(--color-icon-neutral-bg);
    color: var(--color-icon-neutral);
  }

  .leaf {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }
  .leaf-tree {
    width: 18px;
    height: 18px;
  }
  .leaf-tab {
    width: 28px;
    height: 28px;
  }
</style>

<script lang="ts">
  /**
   * Tile — the tile+glyph primitive (§11 redesign).
   *
   * Two render modes driven by `color`:
   *  - `color` set → filled tile (24/18px) + glyph (14/11px), used for customized
   *    items and default folders (color='neutral').
   *  - `color={null}` → chip-less quiet glyph (16px, --color-text-tertiary),
   *    used for uncustomized file leaves so they recede in the tree.
   *
   * `size` selects between sidebar tree (24) and tab strip (18).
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
  <!-- Uncustomized leaf: no chip, quiet tertiary glyph. -->
  <span class="leaf" class:leaf-tree={size === 'tree'} class:leaf-tab={size === 'tab'}>
    <Glyph
      size={size === 'tab' ? 12 : 16}
      strokeWidth={1.75}
      color="currentColor"
    />
  </span>
{:else}
  <span class="tile" class:tile-tree={size === 'tree'} class:tile-tab={size === 'tab'} data-color={color}>
    <Glyph
      size={size === 'tab' ? 11 : 14}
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
    width: 24px;
    height: 24px;
    border-radius: 6px;
  }
  .tile-tab {
    width: 18px;
    height: 18px;
    border-radius: 5px;
  }

  .tile[data-color='violet']  { background: var(--color-icon-violet-bg);  color: var(--color-icon-violet); }
  .tile[data-color='blue']    { background: var(--color-icon-blue-bg);    color: var(--color-icon-blue); }
  .tile[data-color='green']   { background: var(--color-icon-green-bg);   color: var(--color-icon-green); }
  .tile[data-color='amber']   { background: var(--color-icon-amber-bg);   color: var(--color-icon-amber); }
  .tile[data-color='pink']    { background: var(--color-icon-pink-bg);    color: var(--color-icon-pink); }
  .tile[data-color='neutral'] { background: var(--color-icon-neutral-bg); color: var(--color-icon-neutral); }

  .leaf {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }
  .leaf-tree { width: 24px; height: 24px; }
  .leaf-tab  { width: 18px; height: 18px; }
</style>

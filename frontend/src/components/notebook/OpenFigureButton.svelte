<script lang="ts">
  /** OpenFigureButton — on a picture or diagram in a note, opens it across
   *  both pages. Its parent has to be positioned. */
  import { openFigure, type Figure } from '@stores/figure.svelte';
  import Maximize2 from 'lucide-svelte/icons/maximize-2';

  interface Props {
    figure: Figure;
  }
  let { figure }: Props = $props();
</script>

<button
  type="button"
  class="open-figure"
  contenteditable="false"
  title="Open across both pages"
  aria-label="Open across both pages"
  onmousedown={(e) => e.preventDefault()}
  onclick={(e) => {
    e.stopPropagation();
    openFigure(figure);
  }}
>
  <Maximize2 size={15} strokeWidth={2} />
</button>

<style>
  .open-figure {
    position: absolute;
    top: 10px;
    right: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  :global(:hover) > .open-figure,
  .open-figure:focus-visible {
    opacity: 1;
  }

  @media (hover: none) {
    .open-figure {
      width: 38px;
      height: 38px;
      opacity: 0.85;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .open-figure {
      transition: none;
    }
  }
</style>

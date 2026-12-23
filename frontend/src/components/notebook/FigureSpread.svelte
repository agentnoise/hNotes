<script lang="ts">
  /**
   * FigureSpread — a picture or diagram across the whole book, with a way back
   * to the note. "Closer" makes it larger than the page, to scroll around in.
   */
  import { onMount } from 'svelte';
  import { closeFigure, type Figure } from '@stores/figure.svelte';

  interface Props {
    figure: Figure;
  }
  let { figure }: Props = $props();

  let el: HTMLElement | null = $state(null);
  let closer = $state(false);

  onMount(() => {
    const before = document.activeElement;
    el?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  });

  function onKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeFigure();
  }
</script>

<div class="spread" role="dialog" aria-label={figure.caption || 'Figure'} tabindex="-1" bind:this={el} onkeydown={onKeydown}>
  <header class="spread__head">
    <p class="spread__caption">{figure.caption}</p>
    <button type="button" aria-pressed={closer} onclick={() => (closer = !closer)}>{closer ? 'Whole figure' : 'Closer'}</button>
    <button type="button" onclick={closeFigure}>Back to the note</button>
  </header>
  <div class="spread__page">
    <div class="spread__figure" class:spread__figure--closer={closer}>
      {#if figure.kind === 'image'}
        <img src={figure.src} alt={figure.caption} />
      {:else}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- drawn by mermaid in strict mode, see Figure -->
        {@html figure.svg}
      {/if}
    </div>
  </div>
</div>

<style>
  .spread {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary);
  }

  .spread:focus {
    outline: none;
  }

  .spread__head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px 28px 12px;
  }

  .spread__caption {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .spread__head button {
    flex: none;
    min-height: 36px;
    padding: 6px 13px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .spread__head button:hover {
    background: var(--color-surface-hover);
  }

  .spread__page {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 0 28px 28px;
  }

  .spread__figure {
    width: 100%;
    height: 100%;
  }

  .spread__figure--closer {
    width: 250%;
    height: 250%;
  }

  .spread__figure img,
  .spread__figure :global(svg) {
    display: block;
    width: 100% !important;
    max-width: none !important;
    height: 100% !important;
    object-fit: contain;
  }

  @media (max-width: 480px) {
    .spread__head {
      flex-wrap: wrap;
      padding: 12px 16px;
    }

    .spread__caption {
      flex-basis: 100%;
    }

    .spread__page {
      padding: 0 16px 16px;
    }
  }
</style>

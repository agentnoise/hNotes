<script lang="ts">
  /**
   * BookLeaf — a page that folds over the left page from the spine (or slides
   * in, when the window shows one page). Takes the focus while it is open and
   * gives it back when it folds away.
   */
  import { onMount, type Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { closeLeaf, isOnePage } from '@stores/notebook.svelte';
  import X from 'lucide-svelte/icons/x';

  interface Props {
    label: string;
    /** Leave out the heading and button, for content that has its own. */
    bare?: boolean;
    children: Snippet;
  }
  let { label, bare = false, children }: Props = $props();

  let el: HTMLElement | null = $state(null);

  onMount(() => {
    const before = document.activeElement;
    el?.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (active && active !== document.body && !el?.contains(active)) return;
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  });

  /** The perspective is part of the transform, not a property of the parent,
   *  so menus with `position: fixed` inside stay where they belong. */
  function fold(_node: Element): { duration: number; easing: (t: number) => number; css: (t: number) => string } {
    const still =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const slide = isOnePage();
    return {
      duration: still ? 0 : slide ? 220 : 380,
      easing: cubicOut,
      css: (t) =>
        slide
          ? `transform: translateX(${(t - 1) * 100}%)`
          : `transform-origin: 100% 50%; transform: perspective(1800px) rotateY(${(1 - t) * 90}deg)`,
    };
  }
</script>

<section class="leaf" aria-label={label} tabindex="-1" bind:this={el} transition:fold>
  {#if !bare}
    <header class="leaf__head">
      <h2 class="leaf__title">{label}</h2>
      <button type="button" class="leaf__close" onclick={closeLeaf} title="Fold away (Esc)" aria-label="Fold {label} away">
        <X size={18} strokeWidth={2} />
      </button>
    </header>
  {/if}
  <div class="leaf__body">
    {@render children()}
  </div>
</section>

<style>
  .leaf {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary);
    outline: none;
  }

  .leaf__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 24px 24px 8px 28px;
    flex: none;
  }

  .leaf__title {
    margin: 0;
    font-family: var(--font-disp);
    font-size: 30px;
    font-weight: 800;
    line-height: 1.1;
    color: var(--color-text-heading);
  }

  .leaf__close {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .leaf__close:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .leaf__body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: auto;
  }
</style>

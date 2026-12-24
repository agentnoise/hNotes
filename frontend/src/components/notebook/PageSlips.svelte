<script lang="ts">
  /**
   * PageSlips — the pages used last, as ribbon bookmarks sticking out of the
   * open book, in their folder's color. They hang behind the pages; the one of
   * the open page lies over the edge of it. On a one-page window they scroll
   * sideways.
   */
  import { getSlips } from '@stores/slips.svelte';
  import { getTree, pathExists } from '@stores/fileTree.svelte';
  import { folderColor, folderOfTab, pageName } from '@utils/notebookPages';

  interface Props {
    /** The page on screen, or null while something else is. */
    active: string | null;
    onOpen: (path: string) => void;
  }
  let { active, onOpen }: Props = $props();

  const pages = $derived(getSlips().filter(pathExists));
  let row: HTMLElement | null = $state(null);

  $effect(() => {
    if (!active || !row) return;
    const at = pages.indexOf(active);
    const slip = row.children[at] as HTMLElement | undefined;
    if (!slip) return;
    // Not scrollIntoView: that can move the book as well.
    const end = slip.offsetLeft + slip.offsetWidth;
    if (slip.offsetLeft < row.scrollLeft) row.scrollLeft = slip.offsetLeft;
    else if (end > row.scrollLeft + row.clientWidth) row.scrollLeft = end - row.clientWidth;
  });
</script>

<nav class="slips" aria-label="Last used pages" bind:this={row}>
  {#each pages as path (path)}
    <button
      type="button"
      class="slip"
      class:slip--on={path === active}
      aria-current={path === active ? 'page' : undefined}
      title={path}
      style:--ribbon="var(--nb-tab-{folderColor(getTree(), folderOfTab(path))})"
      onclick={() => onOpen(path)}
    >
      <span class="slip__name">{pageName(path)}</span>
    </button>
  {/each}
</nav>

<style>
  .slips {
    /* How far the open page's ribbon lies over the page. */
    --over: 12px;
    position: relative;
    z-index: 1;
    display: flex;
    align-items: flex-end;
    gap: 10px;
    min-width: 0;
    height: 64px;
    margin-bottom: calc(-1 * var(--over));
    pointer-events: none;
  }

  .slip {
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 190px;
    height: 40px;
    margin-bottom: var(--over);
    padding: 9px 14px 2px;
    border: none;
    background: none;
    color: var(--nb-on-tab);
    font-size: 15px;
    font-weight: 500;
    cursor: pointer;
    pointer-events: auto;
    transition: height 0.15s ease;
  }

  /* Bookmarks are never pushed in equally far. */
  .slip:nth-child(even) {
    height: 45px;
  }
  .slip:nth-child(3n) {
    height: 42px;
  }

  .slip:hover {
    height: 48px;
  }

  /* The ribbon: a notched end, a stitched line along both sides, and the
     shade of the page it goes behind. */
  .slip::before,
  .slip::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    clip-path: polygon(0 0, 50% 8px, 100% 0, 100% 100%, 0 100%);
  }
  .slip::before {
    background: var(--ribbon);
    box-shadow: inset 0 -4px 4px -2px var(--nb-seam);
  }
  .slip::after {
    inset: 0 4px;
    border: solid var(--nb-stitch);
    border-width: 0 1px;
    clip-path: none;
    top: 5px;
  }

  .slip--on,
  .slip--on:nth-child(n),
  .slip--on:hover {
    flex-shrink: 0;
    height: 64px;
    margin-bottom: 0;
    padding-bottom: calc(var(--over) + 4px);
    font-weight: 800;
    filter: drop-shadow(0 2px 2px var(--nb-seam));
  }
  .slip--on::before {
    box-shadow: none;
  }

  .slip:focus-visible {
    outline-offset: -3px;
  }

  .slip__name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* One page at a time: tall enough for a finger. */
  :global(.nb--one) .slips {
    height: 62px;
    gap: 8px;
    padding: 0 8px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  :global(.nb--one) .slip {
    flex-shrink: 0;
  }

  :global(.nb--one) .slip:not(.slip--on) {
    height: 44px;
  }

  :global(.nb--one) .slip:not(.slip--on):nth-child(even) {
    height: 47px;
  }

  :global(.nb--one) .slip--on {
    height: 62px;
  }

  @media (prefers-reduced-motion: reduce) {
    .slip {
      transition: none;
    }
  }
</style>

<script lang="ts">
  /**
   * PageSlips — the pages used last, as thin ribbons in their folder's color
   * sticking out of the open book, with the names beside them on the cover.
   * The ribbon of the open page lies over the top of it. On a one-page window
   * they scroll sideways.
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
    {@const name = pageName(path)}
    <button
      type="button"
      class="slip"
      class:slip--on={path === active}
      class:slip--short={name.length <= 12}
      aria-current={path === active ? 'page' : undefined}
      title={path}
      style:--ribbon="var(--nb-tab-{folderColor(getTree(), folderOfTab(path))})"
      onclick={() => onOpen(path)}
    >
      <span class="slip__ribbon" aria-hidden="true"></span>
      <span class="slip__name" data-name={name}>{name}</span>
    </button>
  {/each}
</nav>

<style>
  .slips {
    /* How far the open page's ribbon lies over the page. */
    --over: 15px;
    position: relative;
    z-index: 1;
    display: flex;
    align-items: flex-start;
    gap: 22px;
    min-width: 0;
    height: calc(40px + var(--over));
    margin-bottom: calc(-1 * var(--over));
    pointer-events: none;
  }

  .slip {
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 200px;
    height: 40px;
    display: flex;
    align-items: flex-end;
    padding: 0 0 6px 20px;
    border: none;
    background: none;
    color: var(--nb-on-cover-soft);
    font-size: 16px;
    line-height: 1.3;
    text-align: left;
    cursor: pointer;
    pointer-events: auto;
  }

  /* Long names make room, short ones stay whole. */
  .slip--short {
    flex-shrink: 0;
  }

  .slip:hover {
    color: var(--nb-on-cover);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .slip__ribbon {
    position: absolute;
    left: 0;
    bottom: 0;
    width: 11px;
    height: 28px;
    background: var(--ribbon);
    box-shadow: inset 0 0 0 1px var(--nb-ribbon-edge);
    pointer-events: none;
  }

  .slip--on,
  .slip--on:hover {
    color: var(--nb-on-cover);
    font-weight: 800;
    text-decoration: none;
  }

  .slip--on .slip__ribbon {
    bottom: calc(-1 * var(--over));
    height: calc(38px + var(--over));
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - 6px), 0 100%);
  }

  .slip__name {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* As wide as in bold, so the others stay where they are. */
  .slip__name::after {
    content: attr(data-name) / '';
    display: block;
    height: 0;
    overflow: hidden;
    font-weight: 800;
    visibility: hidden;
  }

  /* One page at a time: tall enough for a finger. */
  :global(.nb--one) .slips {
    height: calc(44px + var(--over));
    gap: 20px;
    padding: 0 20px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  :global(.nb--one) .slip {
    flex-shrink: 0;
    height: 44px;
  }
</style>

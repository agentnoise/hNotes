<script lang="ts">
  /**
   * TreeHeadings — the headings of a note, under its line in the file tree of
   * the Classic layout. The one being read is marked. The tree has the
   * keys (`FileTree.handleTreeKeydown`); Notebook has `NoteOutline`.
   */
  import { closeDrawer } from '@stores/compactLayout.svelte';
  import { chooseHeading, getCurrentHeading, getOutline } from '@stores/noteOutline.svelte';

  /** `onOpen` opens the note, when a heading of another one is chosen. */
  let { note, onOpen }: { note: string; onOpen: () => void } = $props();

  const headings = $derived(getOutline(note));
  const current = $derived(getCurrentHeading(note));
  let list: HTMLElement | null = $state(null);
  let marked: Element | null = null;

  const inView = (el: Element | null, box: Element): boolean => {
    if (!el?.isConnected) return false;
    const a = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return a.bottom > b.top && a.top < b.bottom;
  };

  // In a long list, keep the marked heading in sight while the note scrolls,
  // unless the tree was scrolled to somewhere else.
  $effect(() => {
    const next = list?.children[current] ?? null;
    const box = list?.closest('.tree-content');
    if (next && box && inView(marked, box)) next.scrollIntoView({ block: 'nearest' });
    marked = next;
  });
</script>

<!-- Dragging and the menu are for the note, not for a heading in it. -->
<ul
  class="headings"
  aria-label="Headings"
  bind:this={list}
  draggable="true"
  ondragstart={(e) => { e.preventDefault(); e.stopPropagation(); }}
  oncontextmenu={(e) => e.stopPropagation()}
>
  {#each headings as heading, i (i)}
    <li>
      <button
        type="button"
        class="tree-heading"
        class:on={i === current}
        style:padding-left="{12 + heading.depth * 13}px"
        aria-current={i === current ? 'location' : undefined}
        onclick={() => {
          chooseHeading(note, i, onOpen);
          closeDrawer();
        }}>{heading.text}</button
      >
    </li>
  {/each}
</ul>

<style>
  .headings {
    list-style: none;
    margin: 3px 0 9px 34px;
    padding: 0;
    border-left: 1px solid var(--color-border-secondary);
  }

  .tree-heading {
    position: relative;
    display: block;
    width: 100%;
    min-height: 25px;
    padding: 4px 8px 4px 12px;
    border: none;
    background: none;
    color: var(--color-text-secondary);
    font-family: var(--font-read);
    font-size: 13px;
    line-height: 1.3;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .tree-heading:hover {
    background: var(--color-surface-hover);
  }

  .tree-heading.on {
    color: var(--color-interactive);
    font-weight: 600;
  }
  .tree-heading.on::before {
    content: '';
    position: absolute;
    left: -1px;
    top: 4px;
    bottom: 4px;
    width: 2px;
    background: var(--color-interactive);
  }

  @media (max-width: 640px) {
    .tree-heading {
      min-height: 40px;
      font-size: 14.5px;
    }
  }
</style>

<script lang="ts">
  /**
   * TagsPage — the left page of the Index: every tag from A to Z with a square
   * for each note that has it, in the color of the note's folder. Choosing a
   * tag lists its notes here and lights them up on the map (MapPage).
   */
  import { getGraphData, getTagFilter, isLoading, setTagFilter } from '@stores/globalGraph.svelte';
  import { fetchTags, getTagsList } from '@stores/tags.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { isOnePage, turnTo } from '@stores/notebook.svelte';
  import { indexEntries, type IndexEntry } from '@utils/globalGraph';
  import { folderColor } from '@utils/notebookPages';

  interface Props {
    onClose: () => void;
  }
  let { onClose }: Props = $props();

  /** More squares than this say no more; the number does. */
  const MAX_SQUARES = 24;

  // The names come at once; the squares when all notes have been read.
  void fetchTags();

  const nodes = $derived(getGraphData().nodes);
  const entries = $derived.by((): IndexEntry[] => {
    if (nodes.length > 0 || !isLoading()) return indexEntries(nodes);
    const names = new Set(getTagsList().map((t) => t.tag.toLowerCase()));
    return [...names].sort((a, b) => a.localeCompare(b)).map((tag) => ({ tag, notes: [] }));
  });
  const colors = $derived(new Map([...new Set(nodes.map((n) => n.folder))].map((f) => [f, folderColor(getTree(), f)])));
</script>

<section class="insert" aria-label="Index">
  <header class="insert__head">
    <h1 class="insert__title" tabindex="-1">Index</h1>
    {#if isOnePage()}<button type="button" class="insert__close" onclick={onClose}>Close</button>{/if}
  </header>
  <p class="insert__lead">
    {#if entries.length > 0}
      Every tag, A to Z. Choose one to see its notes and light them up on the map.
    {:else if isLoading()}
      Reading your notes…
    {:else}
      No tags yet. Add some to a note, and they are listed here with a square for each note.
    {/if}
  </p>
  {#if isOnePage()}
    <button type="button" class="insert__close" onclick={() => turnTo('right')}>Show the map</button>
  {/if}
  <ul class="tags">
    {#each entries as { tag, notes } (tag)}
      {@const on = getTagFilter() === tag}
      <li class:tags__on={on}>
        <button type="button" class="tag" aria-expanded={on} onclick={() => setTagFilter(on ? '' : tag)}>
          <span class="tag__name">{tag}</span>
          {#if notes.length > 0}
            <span class="tag__squares" aria-hidden="true">
              {#each notes.slice(0, MAX_SQUARES) as note (note.id)}
                <span class="square" style:background="var(--nb-tab-{colors.get(note.folder)})"></span>
              {/each}
            </span>
            <span class="tag__count" aria-label={notes.length === 1 ? '1 note' : `${notes.length} notes`}>{notes.length}</span>
          {/if}
        </button>
        {#if on}
          <ul class="notes">
            {#each notes as note (note.id)}
              <li>
                <button type="button" class="note" onclick={() => openTab(note.id, { preview: true })}>
                  <span class="square" style:background="var(--nb-tab-{colors.get(note.folder)})"></span>
                  <span class="note__name">{note.name}</span>
                  <span class="note__folder">{note.folder.split('/').pop()}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
</section>

<style>
  .tags,
  .notes {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .tags {
    margin: 12px -12px 0;
  }

  .tags__on {
    padding-bottom: 6px;
    border-radius: 6px;
    background: var(--color-surface-active);
  }

  .tag,
  .note {
    display: flex;
    align-items: center;
    width: 100%;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }

  .tag {
    gap: 14px;
    padding: 7px 12px;
    font-size: 18px;
  }

  .tag:hover,
  .note:hover {
    background: var(--color-surface-hover);
  }

  .tag__name {
    flex: 0 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .tags__on .tag__name {
    font-weight: 700;
  }

  .tag__squares {
    flex: 1;
    min-width: 60px;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
  }

  .square {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: 3px;
  }

  .tag__count {
    flex: none;
    min-width: 20px;
    color: var(--color-text-secondary);
    font-size: 15px;
    text-align: right;
  }

  .note {
    gap: 10px;
    padding: 5px 12px 5px 24px;
    font-size: 17px;
  }

  .note__name {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .note__folder {
    margin-left: auto;
    color: var(--color-text-secondary);
    font-size: 15px;
    text-align: right;
  }
</style>

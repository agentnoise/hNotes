<script lang="ts">
  /**
   * MapPage — the right page of the Index: all notes and the links between
   * them, in the colors of their folders. The tag chosen on the left (TagsPage)
   * lights up its notes. The same controls as Classic's graph window.
   */
  import { untrack } from 'svelte';
  import GraphMap, { type GraphLook } from '@components/graph/GraphMap.svelte';
  import {
    getFocusDepth,
    getFocusId,
    getFolderFilter,
    getFolders,
    getGraphData,
    getHideOrphans,
    getSearch,
    getTagFilter,
    isLoading,
    rebuild,
    setFocusDepth,
    setFocusId,
    setFolderFilter,
    setHideOrphans,
    setSearch,
  } from '@stores/globalGraph.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { getActiveTab, openTab } from '@stores/tabs.svelte';
  import { getShownTheme } from '@stores/theme.svelte';
  import { isOnePage, turnTo } from '@stores/notebook.svelte';
  import { DEFAULT_FORCE_PARAMS, visibleGraph, type ForceParams } from '@utils/globalGraph';
  import { folderColor, pageName } from '@utils/notebookPages';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import Maximize from 'lucide-svelte/icons/maximize';
  import Minus from 'lucide-svelte/icons/minus';
  import Plus from 'lucide-svelte/icons/plus';

  interface Props {
    onClose: () => void;
  }
  let { onClose }: Props = $props();

  let repulsion = $state(DEFAULT_FORCE_PARAMS.repulsion);
  let linkDistance = $state(DEFAULT_FORCE_PARAMS.linkDistance);
  let moreOpen = $state(false);
  let map: GraphMap | null = $state(null);

  const params = $derived<ForceParams>({ ...DEFAULT_FORCE_PARAMS, repulsion, linkDistance });
  const data = $derived(getGraphData());
  const graph = $derived(
    visibleGraph(data, {
      focus: getFocusId(),
      depth: getFocusDepth(),
      folder: getFolderFilter(),
      hideOrphans: getHideOrphans(),
    }),
  );
  const lit = $derived.by(() => {
    const tag = getTagFilter();
    return tag ? new Set(data.nodes.filter((n) => n.tags.includes(tag)).map((n) => n.id)) : null;
  });
  /** The note open under the Index, if it is on the map. */
  const here = $derived(data.nodes.find((n) => n.id === getActiveTab())?.id ?? null);

  /** The theme's own colors: a canvas can't use variables. */
  const paint = $derived.by(() => {
    void getShownTheme();
    const style = getComputedStyle(document.documentElement);
    return (name: string): string => style.getPropertyValue(name).trim();
  });
  const look = $derived<GraphLook>({
    edge: paint('--color-border-interactive'),
    edgeOn: paint('--color-text-primary'),
    node: paint('--nb-tab-neutral'),
    nodeOn: paint('--color-text-primary'),
    match: paint('--nb-today'),
    name: paint('--color-text-primary'),
    font: `15px ${paint('--font-ui')}`,
    fillArrows: true,
  });
  const colors = $derived.by(() => {
    const byFolder = new Map<string, string>();
    for (const { folder } of data.nodes) {
      if (!byFolder.has(folder)) byFolder.set(folder, paint(`--nb-tab-${folderColor(getTree(), folder)}`));
    }
    return new Map(data.nodes.map((n) => [n.id, byFolder.get(n.folder) ?? '']));
  });

  // The Index was opened before the folders were read.
  $effect(() => {
    getTree();
    untrack(() => {
      if (getGraphData().nodes.length === 0 && !isLoading()) void rebuild();
    });
  });

  function openNote(id: string): void {
    openTab(id, { preview: true });
  }
</script>

<section class="insert insert--map" aria-label="Map">
  {#if isOnePage()}
    <button type="button" class="insert__back" onclick={() => turnTo('left')}>
      <ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" /> Index
    </button>
  {/if}
  <header class="insert__head">
    <h2 class="insert__title">Map</h2>
    <button type="button" class="insert__close" onclick={onClose}>Close</button>
  </header>
  <p class="insert__lead">How your notes link together. Choose one to turn to it.</p>

  <div class="tools">
    <input
      class="field"
      type="search"
      placeholder="Find on the map"
      aria-label="Find on the map"
      value={getSearch()}
      oninput={(e) => setSearch(e.currentTarget.value)}
    />
    <select class="field" aria-label="Folder" value={getFolderFilter()} onchange={(e) => setFolderFilter(e.currentTarget.value)}>
      <option value="">All folders</option>
      {#each getFolders() as folder (folder)}
        <option value={folder}>{folder.split('/').join(', ')}</option>
      {/each}
    </select>
    <button type="button" class="insert__close" aria-expanded={moreOpen} onclick={() => (moreOpen = !moreOpen)}>
      {moreOpen ? 'Fewer choices' : 'More choices'}
    </button>
  </div>

  {#if moreOpen}
    <div class="more">
      <label class="check">
        <input type="checkbox" checked={getHideOrphans()} onchange={(e) => setHideOrphans(e.currentTarget.checked)} />
        Leave out notes without links
      </label>
      {#if here ?? getFocusId()}
        <label class="check">
          <input
            type="checkbox"
            checked={getFocusId() !== null}
            onchange={(e) => setFocusId(e.currentTarget.checked ? here : null)}
          />
          Only what is near {pageName(getFocusId() ?? here ?? '')}
        </label>
      {/if}
      {#if getFocusId()}
        <label class="slide">
          Up to {getFocusDepth()} {getFocusDepth() === 1 ? 'link' : 'links'} away
          <input type="range" min="1" max="5" step="1" value={getFocusDepth()} oninput={(e) => setFocusDepth(+e.currentTarget.value)} />
        </label>
      {/if}
      <label class="slide">Space between notes <input type="range" min="400" max="6000" step="100" bind:value={repulsion} /></label>
      <label class="slide">Length of links <input type="range" min="30" max="220" step="10" bind:value={linkDistance} /></label>
      <button type="button" class="insert__close" disabled={isLoading()} onclick={() => void rebuild()}>Read the notes again</button>
    </div>
  {/if}

  <div class="canvas">
    <GraphMap bind:this={map} {graph} {params} {look} {colors} {lit} {here} search={getSearch()} settled onOpen={openNote} />
    {#if graph.nodes.length === 0}
      <p class="none">
        {isLoading() ? 'Reading your notes…' : data.nodes.length === 0 ? 'No notes yet.' : 'No notes to show with these choices.'}
      </p>
    {/if}
  </div>

  <div class="foot">
    <span role="status">{graph.nodes.length} {graph.nodes.length === 1 ? 'note' : 'notes'}, {graph.edges.length} {graph.edges.length === 1 ? 'link' : 'links'}</span>
    <button type="button" class="nb-icon" aria-label="Zoom out" title="Zoom out" onclick={() => map?.zoom(1 / 1.3)}><Minus size={18} /></button>
    <button type="button" class="nb-icon" aria-label="Zoom in" title="Zoom in" onclick={() => map?.zoom(1.3)}><Plus size={18} /></button>
    <button type="button" class="nb-icon" aria-label="Show the whole map" title="Show the whole map" onclick={() => map?.showAll()}><Maximize size={17} /></button>
  </div>
</section>

<style>
  .insert--map {
    display: flex;
    flex-direction: column;
    padding-bottom: 8px;
  }

  .tools,
  .more {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 12px;
    margin-top: 14px;
  }

  .field {
    box-sizing: border-box;
    flex: 1 1 150px;
    min-width: 0;
    max-width: 260px;
    height: 36px;
    padding: 0 11px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 16px;
  }

  .field::placeholder {
    color: var(--color-text-placeholder);
  }

  .more {
    padding: 12px 14px;
    border-radius: 6px;
    background: var(--color-surface-secondary);
  }

  .check,
  .slide {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 16px;
  }

  .check {
    flex: 1 1 100%;
  }

  .slide input {
    width: 130px;
    accent-color: var(--color-text-primary);
  }

  .canvas {
    position: relative;
    flex: 1;
    min-height: 220px;
    margin-top: 8px;
  }

  .none {
    position: absolute;
    inset: 40% 0 auto;
    margin: 0;
    color: var(--color-text-secondary);
    text-align: center;
  }

  .foot {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .foot span {
    margin-right: auto;
  }
</style>

<script lang="ts">
  /**
   * ArrangeFolders — the "Arrange" side of Contents: the order of folders,
   * which ones get a tab, and each one's look (FolderLook). Works with
   * buttons, so it can be used by touch and keyboard; the file tree also
   * takes dragging.
   */
  import type { FileNode } from '@app-types/index';
  import { getTree } from '@stores/fileTree.svelte';
  import {
    getFolderOrder,
    getFolderTabs,
    placeFolder,
    resetFolderOrder,
    setFolderTab,
  } from '@stores/folderSettings.svelte';
  import FolderLook from '@components/notebook/FolderLook.svelte';
  import FolderGlyph from '@components/notebook/FolderGlyph.svelte';
  import { folderColor, folderContents } from '@utils/notebookPages';
  import ArrowUp from 'lucide-svelte/icons/arrow-up';
  import ArrowDown from 'lucide-svelte/icons/arrow-down';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';

  let expanded = $state<string[]>([]);
  /** The folder whose color and picture are being chosen. */
  let editing = $state<string | null>(null);

  const foldersIn = (path: string): FileNode[] => folderContents(getTree(), path).filter((n) => n.is_dir);
  const ordered = $derived(Object.keys(getFolderOrder()).length > 0);

  function move(parent: string, name: string, step: -1 | 1): void {
    const names = foldersIn(parent).map((n) => n.name);
    const beside = names[names.indexOf(name) + step];
    if (beside) placeFolder(parent, names, name, beside, step === -1 ? 'before' : 'after');
  }

  function toggleExpanded(path: string): void {
    expanded = expanded.includes(path) ? expanded.filter((p) => p !== path) : [...expanded, path];
  }
</script>

{#snippet level(parent: string)}
  {@const folders = foldersIn(parent)}
  <ul class="arrange__list" class:arrange__list--inner={parent !== ''}>
    {#each folders as node, i (node.path)}
      {@const color = folderColor(getTree(), node.path)}
      {@const inner = foldersIn(node.path).length > 0}
      {@const tab = getFolderTabs()[node.path] ?? parent === ''}
      <li>
        <div class="row">
          {#if inner}
            <button
              type="button"
              class="icon-btn"
              onclick={() => toggleExpanded(node.path)}
              aria-expanded={expanded.includes(node.path)}
              aria-label="Folders in {node.name}"
            >
              {#if expanded.includes(node.path)}<ChevronDown size={16} />{:else}<ChevronRight size={16} />{/if}
            </button>
          {:else}
            <span class="icon-btn" aria-hidden="true"></span>
          {/if}
          <button
            type="button"
            class="row__look"
            onclick={() => (editing = editing === node.path ? null : node.path)}
            aria-expanded={editing === node.path}
            title="Color, icon and picture"
          >
            <span class="chip" style:background="var(--nb-tab-{color})"><FolderGlyph folder={node.path} size={15} /></span>
            <span class="row__name">{node.name}</span>
          </button>
          <label class="row__tab"><input type="checkbox" checked={tab} onchange={(e) => setFolderTab(node.path, e.currentTarget.checked)} aria-label="Tab for {node.name}" /> Tab</label>
          <button type="button" class="icon-btn" disabled={i === 0} onclick={() => move(parent, node.name, -1)} aria-label="Move {node.name} up"><ArrowUp size={16} /></button>
          <button type="button" class="icon-btn" disabled={i === folders.length - 1} onclick={() => move(parent, node.name, 1)} aria-label="Move {node.name} down"><ArrowDown size={16} /></button>
        </div>
        {#if editing === node.path}
          <div class="arrange__look"><FolderLook folder={node.path} /></div>
        {/if}
        {#if inner && expanded.includes(node.path)}
          {@render level(node.path)}
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="arrange">
  <p class="arrange__help">Move folders up or down, choose which ones get a tab, and click a name for its color, icon and picture.</p>
  {@render level('')}
  {#if ordered}
    <button type="button" class="text-btn" onclick={resetFolderOrder}>Sort all folders A to Z</button>
  {/if}
</div>

<style>
  .arrange {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 0 24px 20px 20px;
  }

  .arrange__help {
    margin: 0 0 10px 8px;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .arrange__list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .arrange__list--inner {
    margin-left: 26px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 40px;
  }

  .row__look {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 17px;
    font-weight: 700;
    text-align: left;
    cursor: pointer;
  }

  .row__look:hover,
  .row__look[aria-expanded='true'],
  .icon-btn:hover:enabled {
    background: var(--color-surface-hover);
  }

  .row__name {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .chip {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 5px;
    color: var(--nb-on-tab);
  }

  .row__tab {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    font-size: 15px;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .row__tab input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--color-text-primary);
  }

  .icon-btn {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
  }

  button.icon-btn {
    cursor: pointer;
  }

  .icon-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .arrange__look {
    margin: 4px 0 14px 40px;
  }

  .text-btn {
    padding: 4px 0;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
</style>

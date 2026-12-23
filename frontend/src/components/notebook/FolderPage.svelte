<script lang="ts">
  /**
   * FolderPage — the left page: the folder of the open note, its subfolders
   * and its pages. At the top level it shows the workspace's folders. The
   * color band is where the folder's picture goes.
   */
  import type { FileNode } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getTree, isLoading, ensureOverviewNote } from '@stores/fileTree.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { openCreateItemModal } from '@stores/createItemModal.svelte';
  import { folderColor, folderContents, kindLabel, pageName } from '@utils/notebookPages';
  import { formatRelativeTime } from '@utils/format';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';

  interface Props {
    /** Folder path; '' for the workspace. */
    folder: string;
    /** The open tab, marked in the list. */
    active: string | null;
    /** Called when a page was chosen, so a one-page window can turn to it. */
    onOpenPage: () => void;
  }
  let { folder, active, onOpenPage }: Props = $props();

  const entries = $derived(folderContents(getTree(), folder));
  const name = $derived(folder ? pageName(`${folder}.md`) : (getActiveWorkspace()?.name ?? 'Notes'));
  const parent = $derived(folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : null);
  const color = $derived(folderColor(getTree(), folder));

  /** The line under an entry's name. */
  function about(node: FileNode): string {
    if (node.is_dir) {
      const count = (node.children ?? []).length;
      return count === 0 ? 'Empty' : count === 1 ? '1 inside' : `${count} inside`;
    }
    const changed = node.modified == null ? '' : `changed ${formatRelativeTime(node.modified)}`;
    const kind = kindLabel(node.path);
    if (!kind) return changed ? changed[0].toUpperCase() + changed.slice(1) : '';
    return changed ? `${kind}, ${changed}` : kind;
  }

  function open(node: FileNode): void {
    if (node.is_dir) {
      void ensureOverviewNote(node, { preview: true });
      return;
    }
    openTab(node.path, { preview: true });
    onOpenPage();
  }

  function openParent(): void {
    const path = parent ?? '';
    const up = path.lastIndexOf('/');
    const node = folderContents(getTree(), up === -1 ? '' : path.slice(0, up)).find((n) => n.path === path);
    if (node) open(node);
  }
</script>

<div class="folder-page" style:--folder-color="var(--nb-tab-{color})">
  <div class="folder-page__band" style:background="var(--folder-color)"></div>
  <div class="folder-page__scroll">
    {#if parent}
      <button type="button" class="folder-page__up" onclick={openParent}>{parent.split('/').join(', ')}</button>
    {/if}
    <h2 class="folder-page__name">{name}</h2>

    {#if entries.length}
      <ul class="folder-page__list">
        {#each entries as node (node.path)}
          <li>
            <button
              type="button"
              class="entry"
              class:entry--on={node.path === active}
              aria-current={node.path === active ? 'page' : undefined}
              onclick={() => open(node)}
            >
              <span class="entry__text">
                <span class="entry__name">{node.is_dir ? node.name : pageName(node.path)}</span>
                <span class="entry__about">{about(node)}</span>
              </span>
              {#if node.is_dir}<ChevronRight size={16} strokeWidth={2} aria-hidden="true" />{/if}
            </button>
          </li>
        {/each}
      </ul>
    {:else if !isLoading()}
      <p class="folder-page__empty">Nothing in here yet.</p>
    {/if}

    <button
      type="button"
      class="folder-page__new"
      onclick={() => openCreateItemModal('note', folder || null)}
      disabled={!getActiveWorkspace()}>New note{folder ? ` in ${name}` : ''}</button
    >
  </div>
</div>

<style>
  .folder-page {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .folder-page__band {
    flex: none;
    height: 72px;
  }

  .folder-page__scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 20px 28px 28px;
  }

  .folder-page__up {
    border: none;
    background: none;
    padding: 0;
    font: inherit;
    font-size: 15px;
    color: var(--color-text-secondary);
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  .folder-page__name {
    margin: 0 0 12px;
    font-family: var(--font-disp);
    font-size: 36px;
    font-weight: 800;
    line-height: 1.1;
    color: var(--color-text-heading);
    overflow-wrap: anywhere;
  }

  .folder-page__list {
    list-style: none;
    margin: 0 -10px;
    padding: 0;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 8px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }

  .entry:hover {
    background: var(--color-surface-hover);
  }

  .entry--on {
    background: var(--color-surface-active);
    box-shadow: inset 3px 0 0 var(--folder-color);
  }

  .entry__text {
    flex: 1;
    min-width: 0;
  }

  .entry__name {
    display: block;
    font-size: 17px;
    font-weight: 700;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .entry__about {
    display: block;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .folder-page__empty {
    margin: 0;
    color: var(--color-text-secondary);
  }

  .folder-page__new {
    margin-top: 16px;
    padding: 7px 13px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .folder-page__new:hover {
    background: var(--color-surface-hover);
  }
</style>

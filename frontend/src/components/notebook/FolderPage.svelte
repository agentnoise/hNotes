<script lang="ts">
  /**
   * FolderPage — the left page: the folder of the open note, its subfolders
   * and its pages, under the folder's picture. At the top level it shows the
   * workspace's folders.
   */
  import type { FileNode } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getTree, isLoading } from '@stores/fileTree.svelte';
  import { openCreateItemModal } from '@stores/createItemModal.svelte';
  import FolderPictureBand from '@components/notebook/FolderPictureBand.svelte';
  import FolderEntries from '@components/notebook/FolderEntries.svelte';
  import FolderTrail from '@components/notebook/FolderTrail.svelte';
  import { folderColor, folderContents, pageName } from '@utils/notebookPages';

  interface Props {
    /** Folder path; '' for the workspace. */
    folder: string;
    /** The open tab, marked in the list. */
    active: string | null;
    onOpenFolder: (folder: FileNode) => void;
    onOpenPage: (path: string) => void;
    /** Called when a heading of the open note was chosen. */
    onGo: () => void;
  }
  let { folder, active, onOpenFolder, onOpenPage, onGo }: Props = $props();

  const entries = $derived(folderContents(getTree(), folder));
  const name = $derived(folder ? pageName(`${folder}.md`) : (getActiveWorkspace()?.name ?? 'Notes'));
  const parent = $derived(folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : null);
  const color = $derived(folderColor(getTree(), folder));
</script>

<div class="folder-page" style:--folder-color="var(--nb-tab-{color})">
  <FolderPictureBand {folder} {color} />
  <div class="folder-page__scroll">
    {#if parent}<FolderTrail folder={parent} onOpen={onOpenFolder} />{/if}
    <h2 class="folder-page__name">{name}</h2>

    {#if entries.length}
      <div class="folder-page__list">
        <FolderEntries nodes={entries} {active} {onOpenFolder} {onOpenPage} {onGo} />
      </div>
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

  .folder-page__scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 20px 28px 28px;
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
    margin: 0 -10px;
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

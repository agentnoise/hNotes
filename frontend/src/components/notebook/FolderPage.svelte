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
  import Plus from 'lucide-svelte/icons/plus';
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
    <div class="folder-page__top">
      <h2 class="folder-page__name">{name}</h2>
      <div class="folder-page__new" role="group" aria-label="Add to {name}">
        {#each ['note', 'folder'] as const as type (type)}
          <button type="button" onclick={() => openCreateItemModal(type, folder || null)} disabled={!getActiveWorkspace()}>
            <Plus size={16} strokeWidth={2.2} aria-hidden="true" /> New {type}
          </button>
        {/each}
      </div>
    </div>

    {#if entries.length}
      <div class="folder-page__list">
        <FolderEntries nodes={entries} {active} {onOpenFolder} {onOpenPage} {onGo} />
      </div>
    {:else if !isLoading()}
      <p class="folder-page__empty">Nothing in here yet.</p>
    {/if}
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
    padding: 16px 28px 28px;
  }

  .folder-page__top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    margin-bottom: 12px;
  }

  .folder-page__name {
    flex: 1 1 auto;
    margin: 0;
    font-family: var(--font-disp);
    font-size: 34px;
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
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .folder-page__new button {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px 6px 9px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .folder-page__new button:hover {
    background: var(--color-surface-hover);
  }

  /* Big enough for a finger. */
  @media (pointer: coarse) {
    .folder-page__new button {
      min-height: 44px;
    }
  }
</style>

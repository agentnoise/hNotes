<script lang="ts">
  /**
   * FolderPage — the left page: the folder of the open note, its subfolders
   * and its pages, under the folder's picture. At the top level it shows the
   * workspace's folders.
   */
  import type { FileNode } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getTree, isLoading } from '@stores/fileTree.svelte';
  import FolderPictureBand from '@components/notebook/FolderPictureBand.svelte';
  import FolderEntries from '@components/notebook/FolderEntries.svelte';
  import FolderTitle from '@components/notebook/FolderTitle.svelte';
  import FolderTools from '@components/notebook/FolderTools.svelte';
  import FolderTrail from '@components/notebook/FolderTrail.svelte';
  import { onFolderKeydown, type FolderKeys } from '@utils/listKeys';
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
    keys: FolderKeys;
  }
  let { folder, active, onOpenFolder, onOpenPage, onGo, keys }: Props = $props();

  const entries = $derived(folderContents(getTree(), folder));
  const name = $derived(folder ? pageName(`${folder}.md`) : (getActiveWorkspace()?.name ?? 'Notes'));
  const parent = $derived(folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : null);
  const color = $derived(folderColor(getTree(), folder));
</script>

<div class="folder-page" style:--folder-color="var(--nb-tab-{color})">
  <FolderPictureBand {folder} {color} />
  <div class="folder-page__scroll">
    {#if parent}<FolderTrail folder={parent} onOpen={onOpenFolder} />{/if}
    <FolderTitle {folder} {name} />

    {#if entries.length}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="folder-page__list" onkeydown={(e) => onFolderKeydown(e, keys)}>
        <FolderEntries nodes={entries} {active} {onOpenFolder} {onOpenPage} {onGo} />
      </div>
    {:else if !isLoading()}
      <p class="folder-page__empty">Nothing in here yet.</p>
    {/if}
    <FolderTools {folder} {name} />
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
    padding: 16px 28px 0;
  }

  .folder-page__list {
    margin: 0 -10px;
  }

  .folder-page__empty {
    margin: 0;
    color: var(--color-text-secondary);
  }
</style>

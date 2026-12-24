<script lang="ts">
  /**
   * FolderTools — the dashed line at the end of the left page that adds to its
   * folder: a note, a folder, files from this device, and under More the rest,
   * with renaming and deleting the folder itself.
   */
  import PageMenu, { type PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { openCreateItemModal } from '@stores/createItemModal.svelte';
  import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
  import { askRename, askTrash } from '@stores/fileActions.svelte';
  import { refreshTree } from '@stores/fileTree.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { exportZip, importFiles, importFolder, importZip } from '@utils/transferFiles';
  import Plus from 'lucide-svelte/icons/plus';

  interface Props {
    /** Folder path; '' for the workspace. */
    folder: string;
    /** What the page calls it. */
    name: string;
  }
  let { folder, name }: Props = $props();

  const ready = $derived(!!getActiveWorkspace());

  function newDatabase(): void {
    openCreateDatabaseModal((created) => {
      // The path comes without the file's ending.
      void refreshTree().then(() => openTab(`${created.path}.hnotesdb`));
    }, folder || undefined);
  }

  const more = $derived<PageMenuItem[]>([
    { label: 'New database', run: newDatabase },
    { label: 'New whiteboard', run: () => openCreateWhiteboardModal(folder || undefined) },
    { label: 'Upload a folder', run: () => void importFolder(folder), apart: true },
    { label: 'Upload a ZIP', run: () => void importZip(folder) },
    { label: 'Download as ZIP', run: () => void exportZip(folder), apart: true },
    ...(folder
      ? [
          { label: 'Rename folder', run: () => askRename(folder, true), apart: true },
          { label: 'Move folder to trash', run: () => askTrash(folder, true) },
        ]
      : []),
  ]);
</script>

<div class="folder-add">
  <div class="folder-tools" role="group" aria-label="Add to {name}">
    <button type="button" class="folder-tools__note" onclick={() => openCreateItemModal('note', folder || null)} disabled={!ready}>
      <Plus size={18} strokeWidth={2.2} aria-hidden="true" /> New note
    </button>
    <button type="button" aria-label="New folder" title="New folder in {name}" onclick={() => openCreateItemModal('folder', folder || null)} disabled={!ready}>Folder</button>
    <button type="button" title="Upload notes and PDFs from this device" onclick={() => void importFiles(folder)} disabled={!ready}>Upload</button>
    <PageMenu label="More for {name}" buttonClass="" disabled={!ready} items={more}>More</PageMenu>
  </div>
</div>

<style>
  /* Stays at the foot of the page while a long list scrolls under it. */
  .folder-add {
    position: sticky;
    bottom: 0;
    margin: 0 -10px;
    padding: 8px 0 18px;
    background: var(--color-surface-primary);
  }

  /* Sticking makes a layer, which would keep its menu under the other page. */
  .folder-add:has(:global([aria-expanded='true'])) {
    z-index: var(--z-index-dropdown);
  }

  /* Dashed: something that isn't there yet. */
  .folder-tools {
    display: flex;
    align-items: stretch;
    gap: 4px;
    min-height: 42px;
    padding-right: 6px;
    border: 1.5px dashed var(--nb-dash);
    border-radius: 6px;
  }

  .folder-tools:hover {
    background: var(--color-surface-secondary);
  }

  .folder-tools > :global(button) {
    padding: 0 6px;
    border: none;
    border-radius: 5px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    white-space: nowrap;
    cursor: pointer;
  }

  .folder-tools > :global(button.folder-tools__note) {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 10px 0 9px;
    font-size: 16px;
    font-weight: 700;
    text-decoration: none;
  }

  .folder-tools > :global(button:hover:enabled) {
    text-decoration: underline;
    text-decoration-thickness: 2px;
  }

  @media (pointer: coarse) {
    .folder-tools {
      min-height: 46px;
    }
  }
</style>

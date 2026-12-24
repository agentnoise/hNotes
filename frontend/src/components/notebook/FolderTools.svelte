<script lang="ts">
  /**
   * FolderTools — the buttons on the left page that add to its folder: a note,
   * a folder, files from this device, and under More the rest.
   */
  import PageMenu, { type PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { openCreateItemModal } from '@stores/createItemModal.svelte';
  import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
  import { refreshTree } from '@stores/fileTree.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { exportZip, importFiles, importFolder, importZip } from '@utils/transferFiles';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import Plus from 'lucide-svelte/icons/plus';
  import Upload from 'lucide-svelte/icons/upload';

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
  ]);
</script>

<div class="folder-tools" role="group" aria-label="Add to {name}">
  {#each ['note', 'folder'] as const as type (type)}
    <button type="button" onclick={() => openCreateItemModal(type, folder || null)} disabled={!ready}>
      <Plus size={16} strokeWidth={2.2} aria-hidden="true" /> New {type}
    </button>
  {/each}
  <button type="button" title="Upload notes and PDFs from this device" onclick={() => void importFiles(folder)} disabled={!ready}>
    <Upload size={16} strokeWidth={2.2} aria-hidden="true" /> Upload
  </button>
  <PageMenu label="More to add to {name}" buttonClass="" disabled={!ready} items={more}>
    More <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
  </PageMenu>
</div>

<style>
  .folder-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .folder-tools > :global(button) {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px 6px 8px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .folder-tools > :global(button[aria-haspopup]) {
    padding: 6px 7px 6px 10px;
  }

  .folder-tools > :global(button:hover:enabled),
  .folder-tools > :global(button[aria-expanded='true']) {
    background: var(--color-surface-hover);
  }

  /* Big enough for a finger. */
  @media (pointer: coarse) {
    .folder-tools > :global(button) {
      min-height: 44px;
    }
  }
</style>

<script lang="ts">
  import { onMount } from 'svelte';
  import {
    getTree,
    isLoading,
    getError,
    refreshTree,
    getCurrentRootPath,
    deleteNode,
  } from '@stores/fileTree.svelte';
  import { clearMultiSelection, getMultiSelectedPaths, getMultiSelectionCount } from '@stores/multiSelect.svelte';
  import { getSelectedPath } from '@stores/selectedNote.svelte';
  import {
    getIsOpen as getCreateModalOpen,
    getType as getCreateModalType,
    getParentPath as getCreateModalParent,
    getSelectedTemplate as getCreateModalSelectedTemplate,
    setSelectedTemplate as setCreateModalSelectedTemplate,
    getNoteSubtype as getCreateModalNoteSubtype,
    setNoteSubtype as setCreateModalNoteSubtype,
    openCreateItemModal,
    closeCreateItemModal,
    confirmCreateItem,
  } from '@stores/createItemModal.svelte';
  import FileTreeNode from './FileTreeNode.svelte';
  import MultiSelectActionBar from './MultiSelectActionBar.svelte';
  import CreateItemModal from '@components/CreateItemModal.svelte';
  import ThemeToggle from '@components/ThemeToggle.svelte';
  import SettingsModal from '@components/SettingsModal.svelte';
  import WorkspaceSwitcher from '@components/WorkspaceSwitcher.svelte';
  import {
    registerSection,
    resetStore as resetSettingsStore,
    getOpenSettingsRequest,
    consumeOpenSettingsRequest,
  } from '@stores/settings.svelte';
  import { startImport } from '@stores/import.svelte';
  import { openSearch } from '@stores/search.svelte';
  import { getActiveWorkspace, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { openOrCreateDailyNote } from '@stores/dailyNote.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
  import { openCreateDiagramModal } from '@stores/createDiagramModal.svelte';
  import ImportModal from '@components/ImportModal.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import { openFilePicker, isExternalFileDrag, readFilesFromDataTransfer, triggerBlobDownload } from '@utils/filePicker';
  import { extractMarkdownFiles, listZipEntries } from '@utils/zipExtractor';
  import { detectSiyuanExport, convertSiyuanZip, debugConversionResult } from '@utils/siyuanConverter';
  import { exportWorkspace, batchTrash } from '@api/client';
  import { restoreItem } from '@stores/trash.svelte';
  import { getIsImporting } from '@stores/import.svelte';
  import Palette from 'lucide-svelte/icons/palette';
  import Lock from 'lucide-svelte/icons/lock';
  import Package from 'lucide-svelte/icons/package';
  import Key from 'lucide-svelte/icons/key';
  import Puzzle from 'lucide-svelte/icons/puzzle';
  import Folder from 'lucide-svelte/icons/folder';
  import Bot from 'lucide-svelte/icons/bot';
  import Info from 'lucide-svelte/icons/info';
  import RefreshCw from 'lucide-svelte/icons/refresh-cw';
  import Plus from 'lucide-svelte/icons/plus';
  import FilePlus from 'lucide-svelte/icons/file-plus';
  import FolderPlus from 'lucide-svelte/icons/folder-plus';
  import DatabaseIcon from 'lucide-svelte/icons/database';
  import ImageIcon from 'lucide-svelte/icons/image';
  import GitForkIcon from 'lucide-svelte/icons/git-fork';
  import Upload from 'lucide-svelte/icons/upload';
  import FolderInput from 'lucide-svelte/icons/folder-input';
  import Download from 'lucide-svelte/icons/download';
  import AlertCircle from 'lucide-svelte/icons/alert-circle';
  import CalendarPlus from 'lucide-svelte/icons/calendar-plus';
  import Search from 'lucide-svelte/icons/search';

  /** Whether to show the ⌘ glyph (macOS) vs "Ctrl" (everywhere else)
   *  in the keyboard hint on the search bar. Guarded for SSR so
   *  navigator access doesn't blow up. */
  const isMac = typeof navigator !== 'undefined' &&
    /(Mac|iPhone|iPad|iPod)/i.test(navigator.platform);
  const searchShortcut = isMac ? '⌘K' : 'Ctrl+K';

  function handleSearchKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openSearch();
    }
  }

  let showNewMenu = $state(false);
  let settingsModalOpen = $state(false);
  let showDropOverlay = $state(false);

  // Register settings sections on mount
  onMount(() => {
    resetSettingsStore();
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: Palette,
      component: () => import('@components/AppearanceSection.svelte'),
    });
    registerSection({
      id: 'security',
      label: 'Security',
      icon: Lock,
      component: () => import('@components/SecuritySection.svelte'),
    });
    registerSection({
      id: 'api-keys',
      label: 'API Keys',
      icon: Key,
      component: () => import('@components/ApiKeysSection.svelte'),
    });
    registerSection({
      id: 'plugins',
      label: 'Plugins',
      icon: Puzzle,
      component: () => import('@components/PluginsSection.svelte'),
    });
    registerSection({
      id: 'workspaces',
      label: 'Workspaces',
      icon: Folder,
      component: () => import('@components/WorkspaceSection.svelte'),
    });
    registerSection({
      id: 'ai',
      label: 'AI',
      icon: Bot,
      component: () => import('@components/AiSection.svelte'),
    });
    registerSection({
      id: 'daily-notes',
      label: 'Daily Notes',
      icon: CalendarPlus,
      component: () => import('@components/DailyNotesSection.svelte'),
    });
    registerSection({
      id: 'about',
      label: 'About',
      icon: Info,
      component: () => import('@components/AboutSection.svelte'),
    });
    refreshTree();
  });

  // Watch for open-settings requests from other components (e.g., WorkspaceSwitcher)
  $effect(() => {
    const request = getOpenSettingsRequest();
    if (request) {
      consumeOpenSettingsRequest();
      settingsModalOpen = true;
    }
  });

  // Escape key clears multi-selection (only when no modal/dialog is open)
  $effect(() => {
    function handleKeydown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        const activeEl = document.activeElement;
        const isInputFocused = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
        const isModalOpen = document.querySelector('.modal-overlay, .context-menu-overlay, [role="dialog"]');
        if (isInputFocused || isModalOpen) return;

        clearMultiSelection();
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const activeEl = document.activeElement;
        const isInputFocused = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
        const isEditorFocused = activeEl?.closest?.('[contenteditable="true"]');
        const isModalOpen = document.querySelector('.modal-overlay, .context-menu-overlay, [role="dialog"]');
        if (isInputFocused || isEditorFocused || isModalOpen) return;

        const multiCount = getMultiSelectionCount();
        if (multiCount > 1) {
          e.preventDefault();
          handleDeleteKeyMulti();
        } else {
          const selectedPath = getSelectedPath();
          if (selectedPath) {
            e.preventDefault();
            handleDeleteKeySingle(selectedPath);
          }
        }
      }
    }
    window.addEventListener('keydown', handleKeydown);
    return () => window.removeEventListener('keydown', handleKeydown);
  });

  let deleteKeyTargetPath = $state<string | null>(null);
  let confirmDeleteKeyOpen = $state(false);
  let confirmDeleteKeyMultiOpen = $state(false);

  function handleDeleteKeySingle(path: string): void {
    deleteKeyTargetPath = path;
    confirmDeleteKeyOpen = true;
  }

  function handleDeleteKeyMulti(): void {
    confirmDeleteKeyMultiOpen = true;
  }

  async function handleConfirmDeleteKey(): Promise<void> {
    confirmDeleteKeyOpen = false;
    if (!deleteKeyTargetPath) return;
    const path = deleteKeyTargetPath;
    deleteKeyTargetPath = null;
    try {
      const trashId = await deleteNode(path);
      if (trashId) {
        showToast('Item deleted.', async () => {
          await restoreItem(trashId);
        });
      }
    } catch (err) {
      console.error('Delete failed:', err);
    }
  }

  function handleCancelDeleteKey(): void {
    confirmDeleteKeyOpen = false;
    deleteKeyTargetPath = null;
  }

  async function handleConfirmDeleteKeyMulti(): Promise<void> {
    confirmDeleteKeyMultiOpen = false;
    const paths = getMultiSelectedPaths();
    if (paths.length === 0) return;
    try {
      const root = getCurrentRootPath() || undefined;
      const result = await batchTrash(paths, root);
      clearMultiSelection();
      await refreshTree();
      if (result.failed.length > 0) {
        showToast(`${result.failed.length} of ${paths.length} item(s) failed to trash.`);
      }
    } catch (err) {
      showToast('Failed to trash selected items.');
      console.error('Batch trash failed:', err);
    }
  }

  function handleCancelDeleteKeyMulti(): void {
    confirmDeleteKeyMultiOpen = false;
  }

  function closeSettings(): void {
    settingsModalOpen = false;
  }

  function handleNewNote(): void {
    openCreateItemModal('note', null);
    showNewMenu = false;
  }

  function handleNewFolder(): void {
    openCreateItemModal('folder', null);
    showNewMenu = false;
  }

  function handleCreateItem(name: string): void {
    confirmCreateItem(name);
  }

  function handleCancelCreateItem(): void {
    closeCreateItemModal();
  }

  /** Open the "New Database" modal */
  function handleNewDatabase(): void {
    showNewMenu = false;
    openCreateDatabaseModal(() => {
      refreshTree();
    });
  }

  /** Create a new whiteboard at the workspace root */
  function handleNewWhiteboard(): void {
    showNewMenu = false;
    openCreateWhiteboardModal(undefined);
  }

  /** Create a new diagram at the workspace root */
  function handleNewDiagram(): void {
    showNewMenu = false;
    openCreateDiagramModal(undefined);
  }

  /** Click on non-node areas of the tree content clears multi-selection.
   *  This handles clicks on empty space, status messages, and error text.
   *  Clicks on tree nodes are handled by FileTreeNode.handleClick and
   *  should not trigger this handler. */
  function handleTreeContentClick(e: MouseEvent): void {
    // Don't clear if the click was on or inside a tree node
    const target = e.target as HTMLElement;
    if (target.closest('.tree-node')) return;
    clearMultiSelection();
  }

  function handleRefresh(): void {
    refreshTree();
  }

  async function handleDailyNote(): Promise<void> {
    await openOrCreateDailyNote();
  }

  function toggleNewMenu(): void {
    showNewMenu = !showNewMenu;
  }

  function closeNewMenu(): void {
    showNewMenu = false;
  }

  async function handleImportFiles(): Promise<void> {
    showNewMenu = false;
    const files = await openFilePicker({ accept: '.md,.markdown', multiple: true });
    if (files.length === 0) return;
    const root = getActiveWorkspace()?.root_path;
    await startImport(files, '.', root);
  }

  async function handleImportFolder(): Promise<void> {
    showNewMenu = false;
    const files = await openFilePicker({ directory: true });
    if (files.length === 0) return;
    const root = getActiveWorkspace()?.root_path;
    await startImport(files, '.', root);
  }

  async function handleImportZip(): Promise<void> {
    showNewMenu = false;
    const zipFiles = await openFilePicker({ accept: '.zip', multiple: false });
    if (zipFiles.length === 0) return;
    const zipFile = zipFiles[0];
    try {
      const buffer = await zipFile.arrayBuffer();
      const entries = listZipEntries(buffer);
      const exportType = detectSiyuanExport(entries);
      const root = getActiveWorkspace()?.root_path;

      if (exportType === 'siyuan') {
        showToast('Converting SiYuan export...');
        const result = await convertSiyuanZip(buffer, '');
        debugConversionResult(result);
        if (result.files.length === 0) {
          showToast('No convertible content found in SiYuan export');
          return;
        }
        if (result.warnings.length > 0) {
          console.warn('SiYuan import warnings:', result.warnings);
        }
        showToast(`Converted ${result.noteCount} notes, ${result.databaseCount} databases, ${result.assetCount} images`);
        await startImport(result.files, '.', root, true);
      } else {
        const mdFiles = extractMarkdownFiles(buffer);
        if (mdFiles.length === 0) {
          showToast('No markdown files found in ZIP archive');
          return;
        }
        await startImport(mdFiles, '.', root);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read ZIP file');
    }
  }

  async function handleExportZip(path?: string): Promise<void> {
    showNewMenu = false;
    const root = getActiveWorkspace()?.root_path;
    try {
      const blob = await exportWorkspace(root, path);
      // Determine download filename
      const filename = path
        ? `${path.trim().replace(/\/+$/, '').split('/').pop() || 'export'}-export.zip`
        : 'workspace-export.zip';
      triggerBlobDownload(blob, filename);
      showToast('Export complete');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed');
    }
  }

  let dragCounter = $state(0);

  function handleTreeDragEnter(e: DragEvent): void {
    if (!e.dataTransfer || !isExternalFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    dragCounter++;
    showDropOverlay = true;
  }

  function handleTreeDragOver(e: DragEvent): void {
    if (!e.dataTransfer || !isExternalFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleTreeDragLeave(e: DragEvent): void {
    // Use relatedTarget to detect if the pointer actually left the tree.
    // If relatedTarget is still inside the .file-tree container, don't decrement.
    const related = e.relatedTarget as HTMLElement | null;
    if (related && related.closest && related.closest('.file-tree')) {
      return;
    }
    dragCounter = 0;
    showDropOverlay = false;
  }

  async function handleTreeDrop(e: DragEvent): Promise<void> {
    e.preventDefault();
    dragCounter = 0;
    showDropOverlay = false;
    if (!e.dataTransfer || !isExternalFileDrag(e.dataTransfer)) return;

    const files = await readFilesFromDataTransfer(e.dataTransfer);
    if (files.length === 0) return;
    const root = getActiveWorkspace()?.root_path;
    await startImport(files, '.', root);
  }
</script>

<div class="file-tree" role="tree" aria-label="File explorer"
  ondragenter={handleTreeDragEnter}
  ondragover={handleTreeDragOver}
  ondragleave={handleTreeDragLeave}
  ondrop={handleTreeDrop}
>
  <!-- Editorial sidebar search (mockup §sidebar). Plain div so no
       native <button> chrome leaks; cursor:text gives the input-field
       feel. Click or Ctrl/Cmd+K opens the global search panel. -->
  <div
    class="search-bar"
    role="button"
    tabindex="0"
    onclick={openSearch}
    onkeydown={handleSearchKeydown}
    aria-label="Search notes (press {searchShortcut})"
  >
    <Search size={15} strokeWidth={1.75} />
    <span class="search-bar__text">Search notes</span>
    <span class="search-bar__kbd" aria-hidden="true">{searchShortcut}</span>
  </div>

  <div class="tree-content" onclick={handleTreeContentClick}>
    <!-- Topmost item: workspace label + workspace-level actions inline.
         Theme toggle, refresh, daily note, and the New menu all live in
         this row so the workspace truly is the root with actions on it. -->
    <div class="workspace-row">
      <WorkspaceSwitcher variant="tree-root" />
      <div class="workspace-actions">
        <ThemeToggle />
        <button class="icon-btn" onclick={handleRefresh} title="Refresh" aria-label="Refresh tree">
          <RefreshCw size={15} strokeWidth={1.75} />
        </button>
        <button
          class="icon-btn"
          onclick={handleDailyNote}
          disabled={getWorkspaces().length === 0}
          title="Daily note"
          aria-label="Open today's note"
        >
          <CalendarPlus size={15} strokeWidth={1.75} />
        </button>
        <div class="new-menu-container">
          <button class="icon-btn" onclick={toggleNewMenu} title="New" aria-label="Create new item">
            <Plus size={15} strokeWidth={2} />
          </button>
          {#if showNewMenu}
            <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
            <div class="click-overlay" onclick={closeNewMenu}></div>
            <div class="new-menu">
              <button class="menu-item" onclick={handleNewNote}>
                <FilePlus size={14} strokeWidth={1.75} /> New Note
              </button>
              <button class="menu-item" onclick={handleNewFolder}>
                <FolderPlus size={14} strokeWidth={1.75} /> New Folder
              </button>
              <button class="menu-item" onclick={handleNewDatabase}>
                <DatabaseIcon size={14} strokeWidth={1.75} /> New Database
              </button>
              <button class="menu-item" onclick={handleNewWhiteboard}>
                <ImageIcon size={14} strokeWidth={1.75} /> New Whiteboard
              </button>
              <button class="menu-item" onclick={handleNewDiagram}>
                <GitForkIcon size={14} strokeWidth={1.75} /> New Diagram
              </button>
              <div class="menu-separator"></div>
              <button class="menu-item" onclick={handleImportFiles}>
                <Upload size={14} strokeWidth={1.75} /> Import Files
              </button>
              <button class="menu-item" onclick={handleImportFolder}>
                <FolderInput size={14} strokeWidth={1.75} /> Import Folder
              </button>
              <button class="menu-item" onclick={handleImportZip}>
                <Package size={14} strokeWidth={1.75} /> Import from ZIP
              </button>
              <div class="menu-separator"></div>
              <button class="menu-item" onclick={() => handleExportZip()}>
                <Download size={14} strokeWidth={1.75} /> Export as ZIP
              </button>
            </div>
          {/if}
        </div>
      </div>
    </div>

    {#if showDropOverlay && !getIsImporting()}
      <div class="drop-overlay">
        <div class="drop-overlay-content">
          <span class="drop-overlay-icon"><Upload size={32} strokeWidth={1.5} /></span>
          <span class="drop-overlay-text">Drop files to import</span>
        </div>
      </div>
    {/if}
    {#if isLoading()}
      <div class="tree-status">Loading...</div>
    {:else if getError()}
      <div class="tree-error"><AlertCircle size={14} strokeWidth={1.75} /> {getError()}</div>
    {:else if getTree().length === 0}
      <div class="tree-status">No notes yet. Create one!</div>
    {:else}
      {#each getTree() as node (node.path)}
        <FileTreeNode {node} depth={0} />
      {/each}
    {/if}
  </div>

  <MultiSelectActionBar />
</div>

<CreateItemModal
  isOpen={getCreateModalOpen()}
  type={getCreateModalType()}
  noteSubtype={getCreateModalNoteSubtype()}
  setNoteSubtype={setCreateModalNoteSubtype}
  parentPath={getCreateModalParent()}
  selectedTemplate={getCreateModalSelectedTemplate()}
  onTemplateSelect={setCreateModalSelectedTemplate}
  onCreate={handleCreateItem}
  onCancel={handleCancelCreateItem}
/>

<SettingsModal isOpen={settingsModalOpen} onClose={closeSettings} />
<ImportModal />

<ConfirmModal
  isOpen={confirmDeleteKeyOpen}
  title="Delete Item?"
  message="The selected item will be moved to trash."
  onConfirm={handleConfirmDeleteKey}
  onCancel={handleCancelDeleteKey}
  confirmLabel="Delete"
  destructive={true}
/>

<ConfirmModal
  isOpen={confirmDeleteKeyMultiOpen}
  title="Delete {getMultiSelectionCount()} Items?"
  message="{getMultiSelectionCount()} selected items will be moved to trash."
  onConfirm={handleConfirmDeleteKeyMulti}
  onCancel={handleCancelDeleteKeyMulti}
  confirmLabel="Delete All"
  destructive={true}
/>

<style>
  .file-tree {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    background: var(--color-surface-sidebar);
    overflow: hidden;
  }

  /* Editorial sidebar search — literal port of the mockup's .search.
     Plain bordered rectangle in the canvas color (slightly off from the
     sidebar bg, so it reads as inset). No hover state — quiet. */
  .search-bar {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: center;
    gap: 8px;
    margin: 4px 14px 10px;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    cursor: text;
    flex-shrink: 0;
  }

  .search-bar:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 1px;
  }

  .search-bar :global(svg) {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }

  .search-bar__text {
    font-family: var(--font-ui);
    font-size: 13px;
    color: var(--color-text-secondary);
    white-space: nowrap;
  }

  .search-bar__kbd {
    margin-left: auto;
    font-family: var(--font-mono);
    font-size: 10.5px;
    letter-spacing: 0.04em;
    color: var(--color-text-tertiary);
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    padding: 1px 5px;
  }

  /* Workspace row — topmost item of the tree. Holds the workspace
     dropdown trigger plus the four workspace-level action icons
     (theme / refresh / daily note / new menu). Same horizontal inset
     as a tree-node row (10px) so the workspace name aligns with the
     folder names below it. Explicit flex-direction + width because
     ThemeToggle's button defaults to display:flex (block-level)
     which would otherwise force a vertical stack if the parent ever
     fell back to display:block. */
  .workspace-row {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    width: auto;
    margin: 0 10px 6px;
  }

  .workspace-actions {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    cursor: pointer;
    padding: 4px;
    border-radius: var(--border-radius-sm);
    color: var(--color-text-secondary);
    line-height: 1;
  }

  .icon-btn:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .icon-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .icon-btn:hover:disabled {
    background: none;
    color: var(--color-text-secondary);
  }

  .new-menu-container {
    position: relative;
  }

  .new-menu {
    position: absolute;
    right: 0;
    top: 100%;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-menu);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown);
    padding: 4px 0;
    min-width: 150px;
    z-index: var(--z-index-modal);
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary);
  }

  .menu-item:hover {
    background: var(--color-surface-hover);
  }

  .menu-separator {
    height: 1px;
    background: var(--color-border-primary);
    margin: 4px 0;
  }

  .tree-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 4px 0;
    position: relative;
  }

  .tree-status {
    padding: 16px 12px;
    font-size: 13px;
    color: var(--color-text-tertiary);
    text-align: center;
  }

  .tree-error {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 16px 12px;
    font-size: 13px;
    color: var(--color-danger-bright);
    text-align: center;
  }

  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: var(--z-index-sticky);
    background: var(--color-drop-overlay-bg);
    border: 2px dashed var(--color-drop-overlay-border);
    border-radius: var(--border-radius-md);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    animation: drop-overlay-fadein 0.15s ease-out;
  }

  .drop-overlay-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    color: var(--color-text-primary);
  }

  .drop-overlay-icon {
    font-size: 32px;
  }

  .drop-overlay-text {
    font-size: 14px;
    font-weight: 500;
    color: var(--color-drop-overlay-text);
  }

  @keyframes drop-overlay-fadein {
    from { opacity: 0; }
    to { opacity: 1; }
  }
</style>

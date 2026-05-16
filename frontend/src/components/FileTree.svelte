<script lang="ts">
  import { onMount } from 'svelte';
  import {
    getTree,
    isLoading,
    getError,
    refreshTree,
  } from '@stores/fileTree.svelte';
  import { clearMultiSelection } from '@stores/multiSelect.svelte';
  import {
    getIsOpen as getCreateModalOpen,
    getType as getCreateModalType,
    getParentPath as getCreateModalParent,
    getSelectedTemplate as getCreateModalSelectedTemplate,
    setSelectedTemplate as setCreateModalSelectedTemplate,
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
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { createWhiteboard } from '@stores/whiteboard.svelte';
  import { createDiagram } from '@stores/diagram.svelte';
  import { navigateToWhiteboard, navigateToDiagram } from '@stores/router.svelte';
  import ImportModal from '@components/ImportModal.svelte';
  import { openFilePicker, isExternalFileDrag, readFilesFromDataTransfer, triggerBlobDownload } from '@utils/filePicker';
  import { extractMarkdownFiles, listZipEntries } from '@utils/zipExtractor';
  import { detectSiyuanExport, convertSiyuanZip, debugConversionResult } from '@utils/siyuanConverter';
  import { exportWorkspace } from '@api/client';
  import { getIsImporting } from '@stores/import.svelte';

  let showNewMenu = $state(false);
  let settingsModalOpen = $state(false);
  let showDropOverlay = $state(false);

  // Register settings sections on mount
  onMount(() => {
    resetSettingsStore();
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: '🎨',
      component: () => import('@components/AppearanceSection.svelte'),
    });
    registerSection({
      id: 'workspaces',
      label: 'Workspaces',
      icon: '📁',
      component: () => import('@components/WorkspaceSection.svelte'),
    });
    registerSection({
      id: 'ai',
      label: 'AI',
      icon: '🤖',
      component: () => import('@components/AiSection.svelte'),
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
        // Don't clear if a modal, context menu, or input is active —
        // those handlers should manage their own Escape behavior
        const activeEl = document.activeElement;
        const isInputFocused = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
        const isModalOpen = document.querySelector('.modal-overlay, .context-menu-overlay, [role="dialog"]');
        if (isInputFocused || isModalOpen) return;

        clearMultiSelection();
      }
    }
    window.addEventListener('keydown', handleKeydown);
    return () => window.removeEventListener('keydown', handleKeydown);
  });

  function openSettings(): void {
    settingsModalOpen = true;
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
    void (async () => {
      const res = await createWhiteboard(undefined, undefined);
      if (!res) return;
      await refreshTree();
      navigateToWhiteboard(res.path);
    })();
  }

  /** Create a new diagram at the workspace root */
  function handleNewDiagram(): void {
    showNewMenu = false;
    void (async () => {
      const res = await createDiagram(undefined, undefined);
      if (!res) return;
      await refreshTree();
      navigateToDiagram(res.path);
    })();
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
  <div class="tree-header">
    <WorkspaceSwitcher />
    <div class="tree-actions">
      <ThemeToggle />
      <button class="icon-btn" onclick={openSettings} title="Settings" aria-label="Open settings">
        ⚙️
      </button>
      <button class="icon-btn" onclick={handleRefresh} title="Refresh" aria-label="Refresh tree">
        🔄
      </button>
      <div class="new-menu-container">
        <button class="icon-btn" onclick={toggleNewMenu} title="New" aria-label="Create new item">
          ➕
        </button>
        {#if showNewMenu}
          <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
          <div class="click-overlay" onclick={closeNewMenu}></div>
          <div class="new-menu">
            <button class="menu-item" onclick={handleNewNote}>📄 New Note</button>
            <button class="menu-item" onclick={handleNewFolder}>📁 New Folder</button>
            <button class="menu-item" onclick={handleNewDatabase}>🗃️ New Database</button>
            <button class="menu-item" onclick={handleNewWhiteboard}>🎨 New Whiteboard</button>
            <button class="menu-item" onclick={handleNewDiagram}>🔀 New Diagram</button>
            <div class="menu-separator"></div>
            <button class="menu-item" onclick={handleImportFiles}>📥 Import Files</button>
            <button class="menu-item" onclick={handleImportFolder}>📂 Import Folder</button>
            <button class="menu-item" onclick={handleImportZip}>📦 Import from ZIP</button>
            <div class="menu-separator"></div>
            <button class="menu-item" onclick={() => handleExportZip()}>📤 Export as ZIP</button>
          </div>
        {/if}
      </div>
    </div>
  </div>

  <div class="tree-content" onclick={handleTreeContentClick}>
    {#if showDropOverlay && !getIsImporting()}
      <div class="drop-overlay">
        <div class="drop-overlay-content">
          <span class="drop-overlay-icon">📥</span>
          <span class="drop-overlay-text">Drop files to import</span>
        </div>
      </div>
    {/if}
    {#if isLoading()}
      <div class="tree-status">Loading...</div>
    {:else if getError()}
      <div class="tree-error">⚠️ {getError()}</div>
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
  parentPath={getCreateModalParent()}
  selectedTemplate={getCreateModalSelectedTemplate()}
  onTemplateSelect={setCreateModalSelectedTemplate}
  onCreate={handleCreateItem}
  onCancel={handleCancelCreateItem}
/>

<SettingsModal isOpen={settingsModalOpen} onClose={closeSettings} />
<ImportModal />

<style>
  .file-tree {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    background: var(--color-surface-sidebar, #fafafa);
    overflow: hidden;
  }

  .tree-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    flex-shrink: 0;
  }

  .tree-actions {
    display: flex;
    gap: 4px;
  }

  .icon-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 4px;
    font-size: 14px;
    border-radius: 4px;
    line-height: 1;
  }

  .icon-btn:hover {
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
  }

  .new-menu-container {
    position: relative;
  }

  .new-menu {
    position: absolute;
    right: 0;
    top: 100%;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #ddd);
    border-radius: 6px;
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 150px;
    z-index: 1000;
  }

  .menu-item {
    display: block;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
  }

  .menu-item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .menu-separator {
    height: 1px;
    background: var(--color-border-primary, #e5e7eb);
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
    color: var(--color-text-tertiary, #9ca3af);
    text-align: center;
  }

  .tree-error {
    padding: 16px 12px;
    font-size: 13px;
    color: var(--color-danger-bright, #ef4444);
    text-align: center;
  }

  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 10;
    background: var(--color-drop-overlay-bg, rgba(16, 185, 129, 0.08));
    border: 2px dashed var(--color-drop-overlay-border, #10b981);
    border-radius: 6px;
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
  }

  .drop-overlay-icon {
    font-size: 32px;
  }

  .drop-overlay-text {
    font-size: 14px;
    font-weight: 500;
    color: var(--color-drop-overlay-text, #065f46);
  }

  @keyframes drop-overlay-fadein {
    from { opacity: 0; }
    to { opacity: 1; }
  }
</style>

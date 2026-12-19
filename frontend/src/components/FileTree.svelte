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
  import {
    setQuery as setSearchQuery,
    getQuery as getSearchQuery,
    getResults as getSearchResults,
    isLoading as isSearchLoading,
    getError as getSearchError,
    getSelectedIndex as getSearchSelectedIndex,
    selectUp as searchSelectUp,
    selectDown as searchSelectDown,
    selectResult as pickSearchResult,
  } from '@stores/search.svelte';
  import SearchResult from '@components/SearchResult.svelte';
  import type { SearchResult as SearchResultType } from '@app-types/index';
  import { getActiveWorkspace, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { openOrCreateDailyNote } from '@stores/dailyNote.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
  import ImportModal from '@components/ImportModal.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import { openFilePicker, isExternalFileDrag, readFilesFromDataTransfer, triggerBlobDownload, IMPORTABLE_ACCEPT } from '@utils/filePicker';
  import { extractMarkdownFiles, listZipEntries } from '@utils/zipExtractor';
  import { detectSiyuanExport, convertSiyuanZip, debugConversionResult } from '@utils/siyuanConverter';
  import { exportWorkspace, batchTrash } from '@api/client';
  import { restoreItem } from '@stores/trash.svelte';
  import { getIsImporting } from '@stores/import.svelte';
  import Palette from 'lucide-svelte/icons/palette';
  import Pencil from 'lucide-svelte/icons/pencil';
  import Sun from 'lucide-svelte/icons/sun';
  import Lock from 'lucide-svelte/icons/lock';
  import Package from 'lucide-svelte/icons/package';
  import Key from 'lucide-svelte/icons/key';
  import Puzzle from 'lucide-svelte/icons/puzzle';
  import GitBranch from 'lucide-svelte/icons/git-branch';
  import Folder from 'lucide-svelte/icons/folder';
  import Bot from 'lucide-svelte/icons/bot';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import Info from 'lucide-svelte/icons/info';
  import Plus from 'lucide-svelte/icons/plus';
  import FilePlus from 'lucide-svelte/icons/file-plus';
  import FolderPlus from 'lucide-svelte/icons/folder-plus';
  import DatabaseIcon from 'lucide-svelte/icons/database';
  import ImageIcon from 'lucide-svelte/icons/image';
  import Upload from 'lucide-svelte/icons/upload';
  import FolderInput from 'lucide-svelte/icons/folder-input';
  import Download from 'lucide-svelte/icons/download';
  import AlertCircle from 'lucide-svelte/icons/alert-circle';
  import CalendarPlus from 'lucide-svelte/icons/calendar-plus';
  import Scissors from 'lucide-svelte/icons/scissors';
  import Calendar from 'lucide-svelte/icons/calendar';
  import Search from 'lucide-svelte/icons/search';

  /** Whether to show the ⌘ glyph (macOS) vs "Ctrl" (everywhere else)
   *  in the keyboard hint on the search bar. Guarded for SSR so
   *  navigator access doesn't blow up. */
  const isMac = typeof navigator !== 'undefined' &&
    /(Mac|iPhone|iPad|iPod)/i.test(navigator.platform);
  const searchShortcut = isMac ? '⌘K' : 'Ctrl+K';

  // Sidebar inline search — drives @stores/search.svelte directly, with
  // a small dropdown of results anchored under the input. The full
  // SearchPanel modal is reserved for the Ctrl/Cmd+K shortcut.
  let searchInputEl: HTMLInputElement | null = $state(null);
  let searchDropdownOpen = $state(false);

  const searchQuery = $derived(getSearchQuery());
  const searchResults = $derived(getSearchResults());
  const searchLoading = $derived(isSearchLoading());
  const searchError = $derived(getSearchError());
  const searchSelectedIndex = $derived(getSearchSelectedIndex());

  function handleSidebarSearchFocus(): void {
    if (searchQuery.trim()) {
      searchDropdownOpen = true;
    }
  }

  function handleSidebarSearchInput(e: Event): void {
    const value = (e.target as HTMLInputElement).value;
    setSearchQuery(value);
    searchDropdownOpen = value.trim().length > 0;
  }

  function handleSidebarSearchKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      setSearchQuery('');
      searchDropdownOpen = false;
      searchInputEl?.blur();
    } else if (e.key === 'ArrowDown') {
      if (searchDropdownOpen && searchResults.length > 0) {
        e.preventDefault();
        searchSelectDown();
      }
    } else if (e.key === 'ArrowUp') {
      if (searchDropdownOpen && searchResults.length > 0) {
        e.preventDefault();
        searchSelectUp();
      }
    } else if (e.key === 'Enter') {
      if (searchDropdownOpen && searchResults.length > 0) {
        const idx = searchSelectedIndex >= 0 ? searchSelectedIndex : 0;
        e.preventDefault();
        handlePickSearchResult(searchResults[idx]);
      }
    }
  }

  function handlePickSearchResult(result: SearchResultType): void {
    // pickSearchResult opens the result as a tab AND calls closeSearch()
    // internally, which clears the store's query/results.
    pickSearchResult(result);
    searchDropdownOpen = false;
    searchInputEl?.blur();
  }

  // Click-outside to close the dropdown. Deferred registration so the
  // focus/click that opens it doesn't immediately close it.
  $effect(() => {
    if (!searchDropdownOpen) return;
    function onPointerDown(e: MouseEvent): void {
      const target = e.target as HTMLElement;
      if (!target.closest('.search-wrapper')) {
        searchDropdownOpen = false;
      }
    }
    const timer = setTimeout(
      () => document.addEventListener('mousedown', onPointerDown),
      0,
    );
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', onPointerDown);
    };
  });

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
      id: 'editor',
      label: 'Editor',
      icon: Pencil,
      component: () => import('@components/EditorSection.svelte'),
    });
    registerSection({
      id: 'today',
      label: 'Today',
      icon: Sun,
      component: () => import('@components/TodaySection.svelte'),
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
      id: 'git',
      label: 'Sync / Git',
      icon: GitBranch,
      component: () => import('@components/GitSection.svelte'),
    });
    registerSection({
      id: 'ai',
      label: 'AI',
      icon: Bot,
      component: () => import('@components/AiSection.svelte'),
    });
    registerSection({
      id: 'ai-actions',
      label: 'AI Actions',
      icon: Sparkles,
      component: () => import('@components/AiActionsSection.svelte'),
    });
    registerSection({
      id: 'daily-notes',
      label: 'Daily Notes',
      icon: CalendarPlus,
      component: () => import('@components/DailyNotesSection.svelte'),
    });
    registerSection({
      id: 'web-clipper',
      label: 'Web Clipper',
      icon: Scissors,
      component: () => import('@components/WebClipperSection.svelte'),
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
    const files = await openFilePicker({ accept: IMPORTABLE_ACCEPT, multiple: true });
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
  <!-- Editorial sidebar search. The input drives the live search
       directly; results appear in a small dropdown below. The full
       modal panel is still available via Ctrl/Cmd+K for users who
       want the larger surface. -->
  <div class="search-wrapper">
    <div class="search-bar">
      <Search size={15} strokeWidth={1.75} />
      <input
        bind:this={searchInputEl}
        class="search-bar__input"
        type="text"
        placeholder="Search notes"
        value={searchQuery}
        oninput={handleSidebarSearchInput}
        onfocus={handleSidebarSearchFocus}
        onkeydown={handleSidebarSearchKeydown}
        aria-label="Search notes"
        aria-autocomplete="list"
        aria-expanded={searchDropdownOpen}
        aria-controls="sidebar-search-results"
      />
      <span class="search-bar__kbd" aria-hidden="true">{searchShortcut}</span>
    </div>

    {#if searchDropdownOpen}
      <div
        class="search-dropdown"
        id="sidebar-search-results"
        role="listbox"
        aria-label="Search results"
      >
        {#if searchLoading}
          <div class="search-dropdown__status">Searching…</div>
        {:else if searchError}
          <div class="search-dropdown__error">{searchError}</div>
        {:else if searchResults.length > 0}
          {#each searchResults as result, i (result.path)}
            <SearchResult
              {result}
              selected={i === searchSelectedIndex}
              onclick={() => handlePickSearchResult(result)}
            />
          {/each}
        {:else if searchQuery.trim()}
          <div class="search-dropdown__empty">No results</div>
        {/if}
      </div>
    {/if}
  </div>

  <div class="tree-content" onclick={handleTreeContentClick}>
    <!-- Workspace row: switcher (hexagon seal + name + chevrons) on the
         left, flex spacer, then the action rail — plus (new menu),
         calendar (daily note), theme-toggle. Same horizontal inset as a
         tree-node row so the workspace name aligns with folder names. -->
    <div class="workspace-row">
      <WorkspaceSwitcher variant="tree-root" />
      <div class="workspace-actions">
        <div class="new-menu-container">
          <button class="icon-btn" onclick={toggleNewMenu} title="New" aria-label="Create new item">
            <Plus size={17} strokeWidth={1.9} />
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
        <button
          class="icon-btn"
          onclick={handleDailyNote}
          disabled={getWorkspaces().length === 0}
          title="Daily note"
          aria-label="Open today's note"
        >
          <Calendar size={17} strokeWidth={1.9} />
        </button>
        <ThemeToggle />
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

  /* Editorial sidebar search — port of the mockup's .search, now wired
     as a live input that drives the search store directly. Results
     drop down below the bar; the full SearchPanel modal is reserved
     for the Ctrl/Cmd+K shortcut. */
  .search-wrapper {
    position: relative;
    margin: 12px 16px 4px;
    flex-shrink: 0;
  }

  .search-bar {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: center;
    gap: 9px;
    height: 34px;
    padding: 0 11px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-secondary);
    cursor: text;
    transition: border-color 0.12s ease;
  }

  .search-bar:focus-within {
    border-color: var(--color-border-focus);
  }

  .search-bar :global(svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }

  .search-bar__input {
    flex: 1;
    min-width: 0;
    margin: 0;
    border: 0;
    outline: none;
    /* Belt + suspenders: both `background` and `background-color`
       transparent, plus appearance:none to strip native input chrome.
       Without these, Chrome/Safari paint the input's UA default
       (light/white) background over the search-bar's surface. */
    background: transparent;
    background-color: transparent;
    -webkit-appearance: none;
    appearance: none;
    font-family: var(--font-ui);
    font-size: 13px;
    letter-spacing: 0.02em;
    line-height: 1;
    color: var(--color-text-primary);
    padding: 0;
    box-shadow: none;
  }

  .search-bar__input::placeholder {
    color: var(--color-text-tertiary);
  }

  /* Squash Chrome's autofill yellow — it paints via a -webkit
     inset shadow that ignores normal `background`. Match the bar's
     surface and text color so the autofilled value blends in. */
  .search-bar__input:-webkit-autofill,
  .search-bar__input:-webkit-autofill:hover,
  .search-bar__input:-webkit-autofill:focus,
  .search-bar__input:-webkit-autofill:active {
    -webkit-box-shadow: 0 0 0 1000px var(--color-surface-primary) inset;
    -webkit-text-fill-color: var(--color-text-primary);
    transition: background-color 9999s ease-in-out 0s;
  }

  .search-bar__kbd {
    margin-left: auto;
    font-family: var(--font-mono);
    font-size: 10px;
    letter-spacing: 0.04em;
    color: var(--color-text-tertiary);
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    padding: 1px 5px;
    flex-shrink: 0;
  }

  /* Inline results dropdown — floats below the search bar so the tree
     underneath isn't pushed down. */
  .search-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    max-height: 320px;
    overflow-y: auto;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    z-index: var(--z-index-dropdown, 50);
    padding: 4px;
  }

  .search-dropdown__status,
  .search-dropdown__empty {
    padding: 12px;
    text-align: center;
    font-family: var(--font-ui);
    font-size: 13px;
    color: var(--color-text-tertiary);
  }

  .search-dropdown__error {
    padding: 12px;
    font-family: var(--font-ui);
    font-size: 13px;
    color: var(--color-danger);
  }

  /* Workspace row — Almanac §3 `.wspick`: switcher (hexagon seal + name
     + chevrons) on the left, flex spacer in the middle (owned by the
     switcher's flex:1), action rail on the right with 28px square icon
     buttons (plus / calendar / theme-toggle). Same horizontal inset as
     the spec's 16px left / 12px right padding. */
  .workspace-row {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: center;
    gap: 6px;
    width: auto;
    margin: 0;
    padding: 8px 12px 8px 16px;
  }

  .workspace-actions {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: center;
    gap: 1px;
    flex-shrink: 0;
  }

  /* Almanac `.tbtn` — 28px square icon button, hover = red. */
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    background: none;
    border: none;
    cursor: pointer;
    padding: 0;
    border-radius: 0;
    color: var(--color-text-primary);
    line-height: 1;
  }

  .icon-btn :global(svg) {
    width: 17px;
    height: 17px;
    stroke-width: 1.9;
  }

  .icon-btn:hover {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .icon-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .icon-btn:hover:disabled {
    background: none;
    color: var(--color-text-primary);
  }

  .new-menu-container {
    position: relative;
  }

  .new-menu {
    position: absolute;
    right: 0;
    top: 100%;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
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
    font-family: var(--font-ui);
    font-size: 12px;
    letter-spacing: 0.02em;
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
    padding: 0 14px;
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
    border-radius: 0;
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

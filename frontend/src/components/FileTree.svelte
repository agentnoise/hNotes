<script lang="ts">
  import { onMount } from 'svelte';
  import {
    getTree,
    isLoading,
    getError,
    refreshTree,
    createNewNote,
    createNewFolder,
  } from '@stores/fileTree.svelte';
  import { clearMultiSelection } from '@stores/multiSelect.svelte';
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

  let showNewMenu = $state(false);
  let settingsModalOpen = $state(false);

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

  // CreateItemModal state
  let createModalOpen = $state(false);
  let createModalType = $state<'note' | 'folder'>('note');
  let createModalParent: string | null = $state(null);

  function handleNewNote(): void {
    createModalType = 'note';
    createModalParent = null; // Root level
    createModalOpen = true;
    showNewMenu = false;
  }

  function handleNewFolder(): void {
    createModalType = 'folder';
    createModalParent = null; // Root level
    createModalOpen = true;
    showNewMenu = false;
  }

  /** Handle create item from modal */
  function handleCreateItem(name: string): void {
    createModalOpen = false;
    if (createModalType === 'note') {
      createNewNote(createModalParent, name);
    } else {
      createNewFolder(createModalParent, name);
    }
  }

  /** Handle cancel create item modal */
  function handleCancelCreateItem(): void {
    createModalOpen = false;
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
</script>

<div class="file-tree" role="tree" aria-label="File explorer">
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
          <div class="new-menu-overlay" onclick={closeNewMenu}></div>
          <div class="new-menu">
            <button class="menu-item" onclick={handleNewNote}>📄 New Note</button>
            <button class="menu-item" onclick={handleNewFolder}>📁 New Folder</button>
          </div>
        {/if}
      </div>
    </div>
  </div>

  <div class="tree-content" onclick={handleTreeContentClick}>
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
  isOpen={createModalOpen}
  type={createModalType}
  parentPath={createModalParent}
  onCreate={handleCreateItem}
  onCancel={handleCancelCreateItem}
/>

<SettingsModal isOpen={settingsModalOpen} onClose={closeSettings} />

<style>
  .file-tree {
    display: flex;
    flex-direction: column;
    height: 100%;
    border-right: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-sidebar, #fafafa);
    min-width: 240px;
    max-width: 320px;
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

  .new-menu-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 999;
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

  .tree-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 4px 0;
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
</style>

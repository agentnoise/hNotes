<script lang="ts">
  import FileTree from '@components/FileTree.svelte';
  import TagsPanel from '@components/TagsPanel.svelte';
  import DatabasesList from '@components/DatabasesList.svelte';
  import NoteEditor from '@components/NoteEditor.svelte';
  import TrashView from '@components/TrashView.svelte';
  import Toast from '@components/Toast.svelte';
  import SearchPanel from '@components/SearchPanel.svelte';
  import DatabaseViewer from '@components/database/DatabaseViewer.svelte';
  import CreateDatabaseModal from '@components/database/CreateDatabaseModal.svelte';
  import { getSelectedPath, setSelectedPath, clearSelection } from '@stores/selectedNote.svelte';
  import { loadNote, clearViewer } from '@stores/noteViewer.svelte';
  import { switchNote } from '@stores/noteEditor.svelte';
  import { untrack, onMount } from 'svelte';
  import { initTheme } from '@stores/theme.svelte';
  import { initWorkspaces, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { openSearch, closeSearch, getIsOpen as isSearchOpen } from '@stores/search.svelte';
  import EmptyWorkspaceCTA from '@components/EmptyWorkspaceCTA.svelte';
  import {
    initRouter,
    destroyRouter,
    navigateToPath,
    replacePath,
    onPopstate,
    getCurrentPath as getRouterPath,
    getCurrentView as getRouterView,
    getCurrentDatabaseId,
    isRouterInitialized,
    navigateToTrash,
    navigateToNotes,
  } from '@stores/router.svelte';

  // Track the last path that was loaded to prevent $effect infinite loop.
  // In Svelte 5, $effect re-triggers when any reactive dependency read during
  // execution changes. loadNote() sets loading=true and clears content, which
  // are reactive state changes that would cause the $effect to re-run infinitely.
  let lastLoadedPath = $state<string | null>(null);

  // Current view derived from router
  let currentView = $derived(getRouterView());

  // Current database ID derived from router
  let currentDatabaseId = $derived(getCurrentDatabaseId());

  // When selectedPath changes, load the note and update the browser URL.
  // navigateToPath() skips pushState if the URL already matches the target,
  // so browser back/forward (popstate) won't create duplicate history entries.
  // Note: Scroll position saving is handled by NoteEditor.svelte via a continuous
  // scroll event listener — no need to save here (the editor DOM may be destroyed
  // by the time this $effect runs, making scrollTop unreliable).
  $effect(() => {
    const path = getSelectedPath();
    if (path && path !== lastLoadedPath) {
      lastLoadedPath = path;
      loadNote(path);
      // Update browser URL — only after router is initialized to avoid
      // clobbering deep link URLs before onMount can read them
      untrack(() => {
        if (isRouterInitialized()) {
          navigateToPath(path);
        }
      });
    } else if (!path) {
      // Selection cleared — switch away from current note (flushes unsaved changes)
      untrack(() => {
        switchNote();
      });
      lastLoadedPath = null;
      clearViewer();
      // Only update URL if router is initialized (avoid clobbering deep link)
      // and only if we're in notes view (don't clobber /trash URL)
      untrack(() => {
        if (isRouterInitialized() && getRouterView() === 'notes') {
          navigateToPath(null);
        }
      });
    }
  });

  /** Navigate to the trash view */
  function handleOpenTrash(): void {
    clearSelection();
    navigateToTrash();
  }

  /** Navigate back to notes view */
  function handleBackToNotes(): void {
    clearSelection();
    navigateToNotes();
  }

  // Initialize router on mount — parse initial URL for deep link support
  // and register popstate callback for browser back/forward buttons.
  onMount(() => {
    // Initialize theme from localStorage or prefers-color-scheme,
    // then initialize workspaces (loads list, determines active workspace,
    // triggers tree reload scoped to workspace root)
    initTheme().then(() => initWorkspaces()).catch((err: unknown) => {
      console.warn('[App] Failed to initialize theme or workspaces:', err);
    });
    initRouter();
    // If the URL has a note path (deep link), select it (triggers $effect above)
    // Use replacePath instead of navigateToPath to avoid creating a duplicate
    // history entry for the initial deep link load.
    const initialPath = getRouterPath();
    const initialView = getRouterView();
    if (initialView === 'trash') {
      // Deep link to /trash — no note selection needed
      clearSelection();
    } else if (initialView === 'database') {
      // Deep link to /databases/:id — no note selection needed
      clearSelection();
    } else if (initialPath) {
      setSelectedPath(initialPath);
      replacePath(initialPath);
    }

    // Register global keyboard shortcut: Ctrl+K / Cmd+K to open search
    function handleGlobalKeydown(event: KeyboardEvent): void {
      if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
        event.preventDefault();
        if (isSearchOpen()) {
          // Already open — close it
          closeSearch();
        } else {
          openSearch();
        }
      }
    }
    window.addEventListener('keydown', handleGlobalKeydown);

    // Register popstate callback for browser back/forward navigation.
    // navigateToPath() will skip pushState because the URL already changed.
    onPopstate((path) => {
      // Check if we navigated to/from trash view
      const view = getRouterView();
      if (view === 'trash') {
        clearSelection();
      } else if (view === 'database') {
        // Database view — no note selection needed
        clearSelection();
      } else if (path) {
        setSelectedPath(path);
      } else {
        setSelectedPath(null);
      }
    });

    return () => {
      destroyRouter();
      window.removeEventListener('keydown', handleGlobalKeydown);
    };
  });

</script>

<div class="app-layout">
  <aside class="sidebar">
    <div class="sidebar-top">
      <FileTree />
      <DatabasesList />
      <TagsPanel />
    </div>
    <div class="sidebar-bottom">
      <button
        class="nav-btn"
        class:active={currentView === 'trash'}
        onclick={currentView === 'trash' ? handleBackToNotes : handleOpenTrash}
        title={currentView === 'trash' ? 'Back to notes' : 'Open trash'}
        aria-label={currentView === 'trash' ? 'Back to notes' : 'Open trash'}
      >
        {currentView === 'trash' ? '📝 Notes' : '🗑️ Trash'}
      </button>
    </div>
  </aside>
  <main class="content">
    {#if getWorkspaces().length === 0}
      <EmptyWorkspaceCTA />
    {:else if currentView === 'trash'}
      <TrashView />
    {:else if currentView === 'database' && currentDatabaseId}
      <DatabaseViewer databaseId={currentDatabaseId} />
    {:else if getSelectedPath()}
      <NoteEditor />
    {:else}
      <div class="empty-state">
        <h1>hnotes</h1>
        <p>Select a note from the tree to get started</p>
      </div>
    {/if}
  </main>
  <Toast />
  <SearchPanel />
  <CreateDatabaseModal />
</div>

<style>
  :global(body) {
    margin: 0;
    font-family: var(--font-sans);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }

  .app-layout {
    display: flex;
    height: 100vh;
    overflow: hidden;
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    width: 280px;
    min-width: 240px;
    max-width: 320px;
    height: 100vh;
    overflow: hidden;
    background: var(--color-surface-sidebar, #fafafa);
  }

  .sidebar-top {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .sidebar-bottom {
    flex-shrink: 0;
    padding: 8px 12px;
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-sidebar, #fafafa);
  }

  .nav-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 6px 10px;
    background: none;
    border: 1px solid transparent;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    color: var(--color-text-secondary, #6b7280);
    transition: all 0.15s ease;
  }

  .nav-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .nav-btn.active {
    background: var(--color-interactive-subtle, #eff6ff);
    color: var(--color-interactive, #3b82f6);
    border-color: var(--color-border-active, #bfdbfe);
  }

  .content {
    flex: 1;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary, #ffffff);
    min-width: 0;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    text-align: center;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .empty-state h1 {
    font-size: 2.5rem;
    margin-bottom: 0.5rem;
    color: var(--color-text-primary, #374151);
  }

  .empty-state p {
    font-size: 1.1rem;
  }
</style>

<script lang="ts">
  import FileTree from '@components/FileTree.svelte';
  import TagsPanel from '@components/TagsPanel.svelte';
  import AiChatPanel from '@components/AiChatPanel.svelte';
  import NoteEditor from '@components/NoteEditor.svelte';
  import TrashView from '@components/TrashView.svelte';
  import Toast from '@components/Toast.svelte';
  import SearchPanel from '@components/SearchPanel.svelte';
  import DatabaseViewer from '@components/database/DatabaseViewer.svelte';
  import CreateDatabaseModal from '@components/database/CreateDatabaseModal.svelte';
  import CreateWhiteboardModal from '@components/CreateWhiteboardModal.svelte';
  import CreateDiagramModal from '@components/CreateDiagramModal.svelte';
  // WhiteboardEditor pulls in Fabric.js (~heavy); load it lazily so it
  // stays out of the initial bundle and is only fetched when a whiteboard
  // is opened.
  const loadWhiteboardEditor = () =>
    import('@components/whiteboard/WhiteboardEditor.svelte');
  // DiagramEditor pulls in @xyflow/svelte; lazy-load it too so it's only
  // fetched when a diagram is opened.
  const loadDiagramEditor = () =>
    import('@components/diagram/DiagramEditor.svelte');
  import TabBar from '@components/TabBar.svelte';
  import { getSelectedPath, setSelectedPath, clearSelection } from '@stores/selectedNote.svelte';
  import { loadNote, clearViewer } from '@stores/noteViewer.svelte';
  import { switchNote } from '@stores/noteEditor.svelte';
  import { untrack, onMount } from 'svelte';
  import { initTheme } from '@stores/theme.svelte';
  import { initWorkspaces, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { getSidebarWidth, setSidebarWidth, getMinWidth, getMaxWidth } from '@stores/sidebarWidth.svelte';
  import { getChatPanelWidth, setChatPanelWidth, getChatPanelMinWidth, getChatPanelMaxWidth } from '@stores/chatPanelWidth.svelte';
  import { openSearch, closeSearch, getIsOpen as isSearchOpen } from '@stores/search.svelte';
  import { getIsOpen as isChatOpen } from '@stores/aiChatPanel.svelte';
  import EmptyWorkspaceCTA from '@components/EmptyWorkspaceCTA.svelte';
  import {
    initRouter,
    destroyRouter,
    navigateToPath,
    replacePath,
    onPopstate,
    getCurrentPath as getRouterPath,
    getCurrentView as getRouterView,
    getCurrentDatabasePath,
    getCurrentWhiteboardPath,
    getCurrentDiagramPath,
    isRouterInitialized,
    navigateToTrash,
    navigateToNotes,
  } from '@stores/router.svelte';

  // Track the last path that was loaded to prevent $effect infinite loop.
  // In Svelte 5, $effect re-triggers when any reactive dependency read during
  // execution changes. loadNote() sets loading=true and clears content, which
  // are reactive state changes that would cause the $effect to re-run infinitely.
  let lastLoadedPath = $state<string | null>(null);

  let isResizing = $state(false);
  let isChatResizing = $state(false);
  let sidebarWidth = $derived(getSidebarWidth());
  let chatPanelWidth = $derived(getChatPanelWidth());

  function startResize(event: MouseEvent): void {
    event.preventDefault();
    isResizing = true;
    const startX = event.clientX;
    const startWidth = getSidebarWidth();

    function onMouseMove(e: MouseEvent): void {
      const delta = e.clientX - startX;
      setSidebarWidth(startWidth + delta);
    }

    function onMouseUp(): void {
      isResizing = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    }

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  function startChatResize(event: MouseEvent): void {
    event.preventDefault();
    isChatResizing = true;
    const startX = event.clientX;
    const startWidth = getChatPanelWidth();

    function onMouseMove(e: MouseEvent): void {
      // Dragging right edge of chat panel — resize from the left
      const delta = startX - e.clientX;
      setChatPanelWidth(startWidth + delta);
    }

    function onMouseUp(): void {
      isChatResizing = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    }

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  // Current view derived from router
  let currentView = $derived(getRouterView());

  // Current database path derived from router
  let currentDatabasePath = $derived(getCurrentDatabasePath());

  // Current whiteboard path derived from router (includes .whiteboard ext)
  let currentWhiteboardPath = $derived(getCurrentWhiteboardPath());

  // Current diagram path derived from router (includes .diagram ext)
  let currentDiagramPath = $derived(getCurrentDiagramPath());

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
    } else if (initialView === 'whiteboard') {
      // Deep link to /whiteboards/:path — no note selection needed
      clearSelection();
    } else if (initialView === 'diagram') {
      // Deep link to /diagrams/:path — no note selection needed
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
      } else if (view === 'whiteboard') {
        // Whiteboard view — no note selection needed
        clearSelection();
      } else if (view === 'diagram') {
        // Diagram view — no note selection needed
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
  <aside class="sidebar" style="width: {sidebarWidth}px; min-width: {getMinWidth()}px; max-width: {getMaxWidth()}px;">
    <div class="sidebar-top">
      <FileTree />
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
  <div class="resize-handle" class:active={isResizing} role="separator" aria-orientation="vertical" onmousedown={startResize}></div>
  <div class="main-area">
    <TabBar />
    <main class="content">
    {#if getWorkspaces().length === 0}
      <EmptyWorkspaceCTA />
    {:else if currentView === 'trash'}
      <TrashView />
    {:else if currentView === 'database' && currentDatabasePath}
      <DatabaseViewer databaseId={currentDatabasePath} />
    {:else if currentView === 'whiteboard' && currentWhiteboardPath}
      {#await loadWhiteboardEditor() then { default: WhiteboardEditor }}
        {#key currentWhiteboardPath}
          <WhiteboardEditor path={currentWhiteboardPath} />
        {/key}
      {:catch}
        <div class="empty-state"><p>Failed to load the whiteboard editor.</p></div>
      {/await}
    {:else if currentView === 'diagram' && currentDiagramPath}
      {#await loadDiagramEditor() then { default: DiagramEditor }}
        {#key currentDiagramPath}
          <DiagramEditor path={currentDiagramPath} />
        {/key}
      {:catch}
        <div class="empty-state"><p>Failed to load the diagram editor.</p></div>
      {/await}
    {:else if getSelectedPath()}
      <NoteEditor />
    {:else}
      <div class="empty-state">
        <h1>hnotes</h1>
        <p>Select a note from the tree to get started</p>
      </div>
    {/if}
  </main>
  </div>
  {#if isChatOpen()}
    <div class="resize-handle chat-resize-handle" class:active={isChatResizing} role="separator" aria-orientation="vertical" onmousedown={startChatResize}></div>
    <aside class="chat-panel" style="width: {chatPanelWidth}px; min-width: {getChatPanelMinWidth()}px; max-width: {getChatPanelMaxWidth()}px;">
      <AiChatPanel />
    </aside>
  {/if}
  <Toast />
  <SearchPanel />
  <CreateDatabaseModal />
  <CreateWhiteboardModal />
  <CreateDiagramModal />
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
    height: 100vh;
    overflow: hidden;
    background: var(--color-surface-sidebar, #fafafa);
  }

  .resize-handle {
    width: 5px;
    cursor: col-resize;
    flex-shrink: 0;
    position: relative;
    z-index: var(--z-index-sticky);
  }

  .resize-handle::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 2px;
    width: 1px;
    background: var(--color-border-primary, #e5e7eb);
  }

  .resize-handle:hover::after,
  .resize-handle.active::after {
    background: var(--color-interactive, #3b82f6);
    width: 3px;
    left: 1px;
  }

  .resize-handle.active {
    cursor: col-resize;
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
    border-radius: var(--border-radius-md);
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

  .main-area {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }

  .content {
    flex: 1;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary, #ffffff);
    min-width: 0;
    overflow: auto;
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

  .chat-resize-handle {
    cursor: col-resize;
  }

  .chat-resize-handle::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 2px;
    width: 1px;
    background: var(--color-border-primary, #e5e7eb);
  }

  .chat-resize-handle:hover::after,
  .chat-resize-handle.active::after {
    background: var(--color-interactive, #3b82f6);
    width: 3px;
    left: 1px;
  }

  .chat-resize-handle.active {
    cursor: col-resize;
  }

  .chat-panel {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
    background: var(--color-surface-sidebar, #fafafa);
    border-left: 1px solid var(--color-border-primary, #e5e7eb);
  }
</style>

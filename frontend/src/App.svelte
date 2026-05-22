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
  // MindmapOverlay also pulls in @xyflow/svelte; lazy-load it so it's only
  // fetched when the user opens the mindmap.
  const loadMindmapOverlay = () =>
    import('@components/mindmap/MindmapOverlay.svelte');
  import TabBar from '@components/TabBar.svelte';
  import { setSelectedPath, clearSelection } from '@stores/selectedNote.svelte';
  import { loadNote, clearViewer } from '@stores/noteViewer.svelte';
  import { pathExists, refreshTree } from '@stores/fileTree.svelte';
  import { switchNote, flushAutoSave } from '@stores/noteEditor.svelte';
  import { untrack, onMount } from 'svelte';
  import { initTheme } from '@stores/theme.svelte';
  import { initWorkspaces, getWorkspaces } from '@stores/workspaceStore.svelte';
  import {
    checkAuthStatus,
    getPincodeSet,
    getAuthenticated,
    isLoading as isAuthLoading,
    markSessionValid,
  } from '@stores/auth.svelte';
  import { syncPluginClients } from '@utils/pluginLoader';
  import LockScreen from '@components/LockScreen.svelte';
  import PincodeSetup from '@components/PincodeSetup.svelte';
  import { getSidebarWidth, setSidebarWidth, getMinWidth, getMaxWidth } from '@stores/sidebarWidth.svelte';
  import { isSidebarCollapsed, toggleSidebar } from '@stores/sidebar.svelte';
  import { getChatPanelWidth, setChatPanelWidth, getChatPanelMinWidth, getChatPanelMaxWidth } from '@stores/chatPanelWidth.svelte';
  import { openSearch, closeSearch, getIsOpen as isSearchOpen } from '@stores/search.svelte';
  import { openMindmap, isOpen as isMindmapOpen } from '@stores/mindmap.svelte';
  import { getIsOpen as isChatOpen } from '@stores/aiChatPanel.svelte';
  import EmptyWorkspaceCTA from '@components/EmptyWorkspaceCTA.svelte';
  import {
    getActiveTab,
    getOpenTabs,
    openTab,
    closeTab,
    tabKind,
    TAB_TRASH,
  } from '@stores/tabs.svelte';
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
    navigateToDatabase,
    navigateToWhiteboard,
    navigateToDiagram,
  } from '@stores/router.svelte';

  // Track the last path that was loaded to prevent $effect infinite loop.
  // In Svelte 5, $effect re-triggers when any reactive dependency read during
  // execution changes. loadNote() sets loading=true and clears content, which
  // are reactive state changes that would cause the $effect to re-run infinitely.
  let lastLoadedPath = $state<string | null>(null);

  // Track the previous active tab so we can detect tab switches
  let previousActiveTab = $state<string | null>(null);

  let isResizing = $state(false);
  let isChatResizing = $state(false);
  let sidebarWidth = $derived(getSidebarWidth());
  let sidebarCollapsed = $derived(isSidebarCollapsed());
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

  // Current active tab from tabs store
  let activeTab = $derived(getActiveTab());
  let activeTabKind = $derived(activeTab ? tabKind(activeTab) : null);

  // Database/whiteboard/diagram paths derived from active tab
  let currentDatabasePath = $derived(getCurrentDatabasePath());
  let currentWhiteboardPath = $derived(getCurrentWhiteboardPath());
  let currentDiagramPath = $derived(getCurrentDiagramPath());

  // When activeTab changes, load the appropriate content and update the router.
  // Flush auto-save before switching away from a note to prevent data loss.
  $effect(() => {
    const active = getActiveTab();
    if (active === previousActiveTab) return;

    const prev = previousActiveTab;
    previousActiveTab = active;

    if (!active) {
      // No active tab — clear viewer and switch away from note
      untrack(() => {
        switchNote();
      });
      lastLoadedPath = null;
      clearViewer();
      return;
    }

    const kind = tabKind(active);

    // Flush auto-save when leaving a note tab
    if (prev && tabKind(prev) === 'note') {
      untrack(() => {
        flushAutoSave();
      });
    }

    if (kind === 'note') {
      if (active !== lastLoadedPath) {
        lastLoadedPath = active;
        setSelectedPath(active);
        loadNote(active);
        untrack(() => {
          if (isRouterInitialized()) {
            navigateToPath(active);
          }
        });
      }
    } else if (kind === 'database') {
      const dbPath = active.replace(/\.hnotesdb$/i, '');
      untrack(() => {
        clearSelection();
        navigateToDatabase(dbPath);
      });
      lastLoadedPath = null;
    } else if (kind === 'whiteboard') {
      untrack(() => {
        clearSelection();
        navigateToWhiteboard(active);
      });
      lastLoadedPath = null;
    } else if (kind === 'diagram') {
      untrack(() => {
        clearSelection();
        navigateToDiagram(active);
      });
      lastLoadedPath = null;
    } else if (kind === 'trash') {
      untrack(() => {
        clearSelection();
        navigateToTrash();
      });
      lastLoadedPath = null;
    }
  });

  /** Navigate to the trash view */
  function handleOpenTrash(): void {
    openTab(TAB_TRASH);
  }

  /** Navigate back to notes view */
  function handleBackToNotes(): void {
    // Switch to the last open note tab, or clear to empty state
    const active = getActiveTab();
    if (active && tabKind(active) === 'note') {
      // Already on a note tab — do nothing
      return;
    }
    // Find the most recent note tab
    const tabs = getOpenTabs();
    const noteTab = [...tabs].reverse().find((t) => tabKind(t) === 'note');
    if (noteTab) {
      openTab(noteTab);
    }
    // If no note tabs, close the trash tab and let the empty state show
    if (active && tabKind(active) === 'trash') {
      closeTab(TAB_TRASH);
    }
  }

  // True once the authenticated initial-data fetch has succeeded at least
  // once. Stays true across mid-session re-locks so the editor / tab state
  // is preserved while the LockScreen overlays on top — re-logging in does
  // not unmount the app.
  let appInitialized = $state(false);

  /** Resolve the tab path the current URL points at, or null for the root URL.
   *  `validate` is false for the trash view (a virtual tab, not a real file). */
  function deepLinkTab(): { tab: string; validate: boolean } | null {
    const view = getRouterView();
    if (view === 'trash') return { tab: TAB_TRASH, validate: false };
    if (view === 'database') {
      const dbPath = getCurrentDatabasePath();
      return dbPath ? { tab: dbPath + '.hnotesdb', validate: true } : null;
    }
    if (view === 'whiteboard') {
      const wbPath = getCurrentWhiteboardPath();
      return wbPath ? { tab: wbPath, validate: true } : null;
    }
    if (view === 'diagram') {
      const dgPath = getCurrentDiagramPath();
      return dgPath ? { tab: dgPath, validate: true } : null;
    }
    const notePath = getRouterPath();
    return notePath ? { tab: notePath, validate: true } : null;
  }

  /**
   * Open the tab named by the initial URL — but only if it actually exists in
   * the active workspace.
   *
   * The URL encodes a path but NOT which workspace it belongs to. On reload the
   * active workspace is restored from the saved preference, which may not be the
   * workspace the URL path lives in (and the path may have since been renamed or
   * deleted). Opening it blindly loads it against the active workspace's root and
   * 404s — "not found" — until the user reselects. So we validate the path
   * against the active workspace's loaded tree first; if it isn't there we leave
   * whatever the workspace restored (its saved active tab) in place. `restoreTabs`
   * + the activeTab→loadNote effect have already loaded and URL-synced that tab.
   */
  async function handleInitialDeepLink(): Promise<void> {
    const target = deepLinkTab();
    if (!target) return;
    if (!target.validate) {
      openTab(target.tab);
      return;
    }
    // Ensure the active workspace's tree is loaded before checking existence.
    await refreshTree();
    if (pathExists(target.tab)) {
      openTab(target.tab);
      if (getRouterView() === 'notes') replacePath(target.tab);
    }
    // Otherwise: the URL points outside the active workspace (or at a stale
    // path). Do nothing — the restored active tab stands, and the activeTab
    // effect keeps the URL aligned with it.
  }

  /**
   * Load workspaces and finish app initialization. Only ever runs once the
   * session is known to be authenticated (the mount-time `/auth/status` check
   * or an explicit login / setup), so it never fetches workspaces while
   * unauthenticated — that earlier "probe" raced with login and could bounce
   * the user back to the lock screen via a late 401.
   *
   * Only flips `appInitialized` (which reveals the app) when the workspace
   * fetch actually succeeds. On failure the app stays uninitialized and the
   * caller's auth state decides whether the LockScreen shows.
   */
  async function loadAppData(): Promise<void> {
    if (appInitialized) return;
    const ok = await initWorkspaces();
    if (!ok) {
      // Workspace fetch failed (e.g. the session is no longer valid). The 401
      // interceptor has already flipped `authenticated` false, so the
      // LockScreen mounts; leave `appInitialized` false so a later successful
      // auth retries this.
      console.warn('[App] Workspace load failed; deferring app init.');
      return;
    }
    appInitialized = true;
    markSessionValid();
    // Reveal the app immediately (restored tabs are already loading); reconcile
    // the URL deep link against the active workspace once its tree is loaded.
    void handleInitialDeepLink().catch((err: unknown) => {
      console.warn('[App] Initial deep-link reconcile failed:', err);
    });
    // Load client JS for any enabled plugins so their slash commands and
    // settings panels are available without requiring a toggle. Failures
    // are non-fatal — the app works without plugins.
    void syncPluginClients().catch((err: unknown) => {
      console.warn('[App] Initial plugin sync failed:', err);
    });
  }

  // Whenever the session is authenticated and the app hasn't initialized yet,
  // load workspaces. This fires for: a valid session detected on mount
  // (checkAuthStatus sets `authenticated` from /auth/status), and after an
  // explicit login or first-run setup flips `authenticated` true. The
  // `appInitialized` guard keeps it to a single run.
  $effect(() => {
    if (getAuthenticated() && !appInitialized) {
      void loadAppData();
    }
  });

  // Initialize router on mount — parse initial URL for deep link support
  // and register popstate callback for browser back/forward buttons.
  onMount(() => {
    // Theme + router init don't require auth and need to run before any
    // UI renders to avoid FOUC.
    initTheme().catch((err: unknown) => {
      console.warn('[App] initTheme failed:', err);
    });
    initRouter();

    // Check auth state. /auth/status reports both whether a pincode is set
    // and whether this request's session cookie is valid. The $effect above
    // reacts to `authenticated`: a valid session (e.g. remember-me) loads the
    // app straight away; otherwise the LockScreen or PincodeSetup overlay
    // mounts and the app loads once the user authenticates. We deliberately
    // do NOT fetch workspaces here while unauthenticated — that probe raced
    // with login.
    void checkAuthStatus();

    // Register global keyboard shortcut: Ctrl+K / Cmd+K to open search
    function handleGlobalKeydown(event: KeyboardEvent): void {
      if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
        event.preventDefault();
        if (isSearchOpen()) {
          closeSearch();
        } else {
          openSearch();
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'b') {
        event.preventDefault();
        toggleSidebar();
      }
    }
    window.addEventListener('keydown', handleGlobalKeydown);

    // Register popstate callback for browser back/forward navigation.
    // navigateToPath() will skip pushState because the URL already changed.
    onPopstate((path) => {
      // Map browser back/forward to tab switches
      const view = getRouterView();
      if (view === 'trash') {
        openTab(TAB_TRASH);
      } else if (view === 'database') {
        const dbPath = getCurrentDatabasePath();
        if (dbPath) {
          openTab(dbPath + '.hnotesdb');
        }
      } else if (view === 'whiteboard') {
        const wbPath = getCurrentWhiteboardPath();
        if (wbPath) {
          openTab(wbPath);
        }
      } else if (view === 'diagram') {
        const dgPath = getCurrentDiagramPath();
        if (dgPath) {
          openTab(dgPath);
        }
      } else if (path) {
        openTab(path);
      } else {
        // Navigated to root — no tab to open, clear active
        closeTab(getActiveTab() ?? '');
      }
    });

    return () => {
      destroyRouter();
      window.removeEventListener('keydown', handleGlobalKeydown);
    };
  });

</script>

{#if appInitialized}
<div class="app-layout">
  <aside class="sidebar" class:collapsed={sidebarCollapsed} style="width: {sidebarCollapsed ? 0 : sidebarWidth}px; min-width: {sidebarCollapsed ? 0 : getMinWidth()}px; max-width: {sidebarCollapsed ? 0 : getMaxWidth()}px;">
    <div class="sidebar-inner">
      <div class="sidebar-header">
        <span class="sidebar-title">hnotes</span>
        <button class="collapse-btn" onclick={toggleSidebar} title="Collapse sidebar (Ctrl+B)" aria-label="Collapse sidebar">≪</button>
      </div>
      <div class="sidebar-top">
        <FileTree />
        <TagsPanel />
      </div>
      <div class="sidebar-bottom">
        <button
          class="nav-btn"
          onclick={openMindmap}
          disabled={getWorkspaces().length === 0}
          title="Open workspace mindmap"
          aria-label="Open workspace mindmap"
        >
          🧠 Mindmap
        </button>
        <button
          class="nav-btn"
          class:active={activeTabKind === 'trash'}
          onclick={activeTabKind === 'trash' ? handleBackToNotes : handleOpenTrash}
          title={activeTabKind === 'trash' ? 'Back to notes' : 'Open trash'}
          aria-label={activeTabKind === 'trash' ? 'Back to notes' : 'Open trash'}
        >
          {activeTabKind === 'trash' ? '📝 Notes' : '🗑️ Trash'}
        </button>
      </div>
    </div>
  </aside>
  {#if !sidebarCollapsed}
  <div class="resize-handle" class:active={isResizing} role="separator" aria-orientation="vertical" onmousedown={startResize}></div>
  {:else}
  <div class="sidebar-collapsed-strip">
    <button class="expand-btn" onclick={toggleSidebar} title="Expand sidebar (Ctrl+B)" aria-label="Expand sidebar">≫</button>
  </div>
  {/if}
  <div class="main-area">
    <TabBar />
    <main class="content">
    {#if getWorkspaces().length === 0}
      <EmptyWorkspaceCTA />
    {:else if activeTabKind === 'trash'}
      <TrashView />
    {:else if activeTabKind === 'database' && currentDatabasePath}
      <DatabaseViewer databaseId={currentDatabasePath} />
    {:else if activeTabKind === 'whiteboard' && currentWhiteboardPath}
      {#await loadWhiteboardEditor() then { default: WhiteboardEditor }}
        {#key currentWhiteboardPath}
          <WhiteboardEditor path={currentWhiteboardPath} />
        {/key}
      {:catch}
        <div class="empty-state"><p>Failed to load the whiteboard editor.</p></div>
      {/await}
    {:else if activeTabKind === 'diagram' && currentDiagramPath}
      {#await loadDiagramEditor() then { default: DiagramEditor }}
        {#key currentDiagramPath}
          <DiagramEditor path={currentDiagramPath} />
        {/key}
      {:catch}
        <div class="empty-state"><p>Failed to load the diagram editor.</p></div>
      {/await}
    {:else if activeTabKind === 'note' && activeTab}
      {#key activeTab}
        <NoteEditor />
      {/key}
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
  {#if isMindmapOpen()}
    {#await loadMindmapOverlay() then { default: MindmapOverlay }}
      <MindmapOverlay />
    {/await}
  {/if}
</div>
{/if}

<!-- Auth overlays: full-page, render on top of the main app (or in place
     of it before initialization). The conditions never overlap. -->
{#if !isAuthLoading() && getPincodeSet() === false}
  <PincodeSetup />
{:else if !isAuthLoading() && getPincodeSet() === true && !getAuthenticated()}
  <LockScreen />
{/if}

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
    transition: width 200ms ease-out, min-width 200ms ease-out;
  }

  .sidebar.collapsed {
    border-right: none;
  }

  .sidebar-inner {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 200px;
    overflow: hidden;
  }

  .sidebar-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    flex-shrink: 0;
  }

  .sidebar-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary, #374151);
  }

  .collapse-btn {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 14px;
    padding: 4px 6px;
    border-radius: var(--border-radius-sm, 4px);
    color: var(--color-text-secondary, #6b7280);
    line-height: 1;
  }

  .collapse-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .sidebar-collapsed-strip {
    width: 36px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding-top: 8px;
    background: var(--color-surface-sidebar, #fafafa);
    border-right: 1px solid var(--color-border-primary, #e5e7eb);
    z-index: var(--z-index-base);
  }

  .expand-btn {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 14px;
    padding: 4px 6px;
    border-radius: var(--border-radius-sm, 4px);
    color: var(--color-text-secondary, #6b7280);
    line-height: 1;
  }

  .expand-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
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

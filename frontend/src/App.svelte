<script lang="ts">
  /**
   * App.svelte — root component. Orchestrates auth, init, and the
   * sub-component tree. The bulk of the layout, view dispatch, and
   * keyboard shortcuts moved to AppShell, AppRouter, and AuthOverlay
   * in §49. This file is the orchestrator only.
   *
   * Responsibilities (after §49 refactor):
   *   - Boot: initTheme, initRouter, checkAuthStatus
   *   - When authenticated: load workspaces + active tab data, mount
   *     AppShell + the modals
   *   - Wire active-tab → load-note effect (handles note editing flow)
   *   - Wire popstate (browser back/forward) and deep-link handling
   *   - Mount auth overlay (LockScreen / PincodeSetup) when needed
   */
  import { untrack, onMount } from 'svelte';
  import AppShell from '@components/AppShell.svelte';
  import WorkspaceDialogs from '@components/WorkspaceDialogs.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import { followLayout, isNotebookFrame } from '@stores/frame.svelte';
  import AuthOverlay from '@components/AuthOverlay.svelte';
  import Toast from '@components/Toast.svelte';
  import SearchPanel from '@components/SearchPanel.svelte';
  import CommandPalette from '@components/CommandPalette.svelte';
  import { isPaletteOpen } from '@stores/commands.svelte';
  import QuickSwitcher from '@components/QuickSwitcher.svelte';
  import { isSwitcherOpen } from '@stores/quickSwitcher.svelte';
  import { registerBuiltinCommands } from '@stores/builtinCommands';
  import NewProjectModal from '@components/NewProjectModal.svelte';
  import LogToProjectModal from '@components/LogToProjectModal.svelte';
  import SourcesModal from '@components/SourcesModal.svelte';
  import CreateDatabaseModal from '@components/database/CreateDatabaseModal.svelte';
  import AiActionProposalModal from '@components/AiActionProposalModal.svelte';
  import CreateWhiteboardModal from '@components/CreateWhiteboardModal.svelte';
  import PdfPickerModal from '@components/PdfPickerModal.svelte';
  import GitHistoryModal from '@components/GitHistoryModal.svelte';
  import EmptyWorkspaceCTA from '@components/EmptyWorkspaceCTA.svelte';
  import StorageNotice from '@components/StorageNotice.svelte';
  import { initWorkspaces, getWorkspaces } from '@stores/workspaceStore.svelte';
  import {
    checkAuthStatus,
    getAuthenticated,
    markSessionValid,
  } from '@stores/auth.svelte';
  import { syncPluginClients } from '@utils/pluginLoader';
  import { getActiveTab, pageTitle, tabKind, tabForRoute, openTab, closeTab, TAB_TODAY } from '@stores/tabs.svelte';
  import type { RouteState } from '@stores/tabs.svelte';
  import { setSelectedPath, clearSelection } from '@stores/selectedNote.svelte';
  import { loadNote, clearViewer } from '@stores/noteViewer.svelte';
  import { refreshTree, pathExists, getCurrentRootPath } from '@stores/fileTree.svelte';
  import { switchNote, flushAutoSave, hasUnsavedChanges } from '@stores/noteEditor.svelte';
  import {
    initRouter,
    destroyRouter,
    onPopstate,
    navigateToPath,
    navigateToDatabase,
    navigateToWhiteboard,
    navigateToWrittenNote,
    navigateToPdf,
    navigateToPluginFile,
    navigateToTrash,
    navigateToToday,
    navigateToJournal,
    replacePath,
    isRouterInitialized,
    getCurrentView as getRouterView,
    getCurrentPath as getRouterPath,
    getCurrentDatabasePath,
    getCurrentWhiteboardPath,
    getCurrentWrittenNotePath,
    getCurrentPdfPath,
    getCurrentPluginFilePath,
  } from '@stores/router.svelte';
  import { isOpen as isGraphOpen } from '@stores/globalGraph.svelte';
  import { isBookOpen } from '@stores/notebook.svelte';

  // True once the authenticated initial-data fetch has succeeded at least
  // once. Stays true across mid-session re-locks so the editor / tab state
  // is preserved while the LockScreen overlays on top — re-logging in does
  // not unmount the app.
  let appInitialized = $state(false);

  // Track the previous active tab so the activeTab→loadNote effect below
  // can detect actual tab switches and short-circuit when the tab hasn't
  // changed. The only reactive read inside that effect is `getActiveTab()`,
  // so this guard is sufficient — `loadNote()`'s writes to its own store
  // (loading/content/banner/modified) aren't read by this effect and
  // therefore don't re-fire it.
  let previousActiveTab = $state<string | null>(null);

  // Change the frame when the layout changes, and try again once a note that
  // couldn't be saved is.
  $effect(() => {
    isNotebookLayout();
    hasUnsavedChanges();
    untrack(() => void followLayout());
  });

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
  // In-flight guard: loadAppData must run once even if the auth effect
  // re-fires while initWorkspaces() is still awaiting (appInitialized only
  // flips at the end). A second concurrent run would see initWorkspaces()
  // return early, before the workspace and its tabs are applied, and
  // reconcile the deep link against an empty tree.
  let appDataLoading = false;

  async function loadAppData(): Promise<void> {
    if (appInitialized || appDataLoading) return;
    appDataLoading = true;
    try {
      await loadAppDataOnce();
    } finally {
      appDataLoading = false;
    }
  }

  async function loadAppDataOnce(): Promise<void> {
    const ok = await initWorkspaces();
    if (!ok) {
      console.warn('[App] Workspace load failed; deferring app init.');
      return;
    }
    appInitialized = true;
    markSessionValid();
    void handleInitialDeepLink().catch((err: unknown) => {
      console.warn('[App] Initial deep-link reconcile failed:', err);
    });
    void syncPluginClients().catch((err: unknown) => {
      console.warn('[App] Initial plugin sync failed:', err);
    });
  }

  // §79 — plugins are enabled per workspace: after a workspace switch, load
  // the client parts enabled there and unload the rest. (The first sync runs
  // in loadAppDataOnce.)
  let pluginSyncRoot: string | null = null;
  $effect(() => {
    const root = getCurrentRootPath();
    if (!appInitialized) return;
    if (pluginSyncRoot === null) {
      pluginSyncRoot = root;
      return;
    }
    if (root === pluginSyncRoot) return;
    pluginSyncRoot = root;
    untrack(() => {
      void syncPluginClients().catch((err: unknown) => {
        console.warn('[App] Plugin sync after workspace change failed:', err);
      });
    });
  });

  // Whenever the session is authenticated and the app hasn't initialized yet,
  // load workspaces. This fires for: a valid session detected on mount
  // (checkAuthStatus sets `authenticated` from /auth/status), and after an
  // explicit login or first-run setup flips `authenticated` true. The
  // `appInitialized` guard keeps it to a single run.
  $effect(() => {
    if (getAuthenticated() && !appInitialized) {
      // untrack: loadAppData reads store runes (e.g. workspaceStore's
      // `initialized`) before its first await; tracking them would re-run
      // this effect mid-load.
      untrack(() => void loadAppData());
    }
  });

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
   * + the activeTab→loadNote effect have already loaded that tab; its URL is
   * synced at the end of this function (the effect's URL sync is held until then).
   */
  async function handleInitialDeepLink(): Promise<void> {
    // URL sync is held (urlSyncReady=false) until here, so the restored tab
    // has not overwritten the address bar: the router still holds the URL
    // the page was opened with.
    const target = tabForRoute(currentRoute());
    try {
      if (!target) {
        // The bare URL: start on Today (restored tabs stay open behind it).
        openTab(TAB_TODAY);
      } else if (!target.validate) {
        openTab(target.tab);
      } else {
        // Ensure the active workspace's tree is loaded before checking existence.
        await refreshTree();
        if (pathExists(target.tab)) openTab(target.tab);
        // Otherwise the URL points outside the active workspace (or at a
        // stale path): the restored active tab stands.
      }
    } finally {
      urlSyncReady = true;
      // Point the URL at whatever tab is now active, replacing (not pushing)
      // the entry so the initial URL leaves no stray history behind.
      const active = getActiveTab();
      if (active) untrack(() => syncUrlToTab(active, true));
    }
  }

  /** Snapshot of the router's current route, for tabForRoute(). */
  function currentRoute(): RouteState {
    return {
      view: getRouterView(),
      notePath: getRouterPath(),
      databasePath: getCurrentDatabasePath(),
      whiteboardPath: getCurrentWhiteboardPath(),
      writtenNotePath: getCurrentWrittenNotePath(),
      pdfPath: getCurrentPdfPath(),
      pluginFilePath: getCurrentPluginFilePath(),
    };
  }

  // False until the initial deep link has been reconciled. Until then the
  // activeTab effect must not write the URL: restoreTabs() activates the
  // workspace's saved tab first, and syncing its URL would overwrite the
  // deep link before handleInitialDeepLink() reads it. Plain variable — only
  // read inside untrack().
  let urlSyncReady = false;

  /** Make the browser URL match a tab. Notes can replace the history entry;
   *  the other views' navigate* functions push (and skip if already there). */
  function syncUrlToTab(tab: string, replace = false): void {
    if (!urlSyncReady || !isRouterInitialized()) return;
    switch (tabKind(tab)) {
      case 'note':
        if (replace) replacePath(tab);
        else navigateToPath(tab);
        break;
      case 'database':
        navigateToDatabase(tab.replace(/\.hnotesdb$/i, ''));
        break;
      case 'whiteboard':
        navigateToWhiteboard(tab);
        break;
      case 'writtenNote':
        navigateToWrittenNote(tab);
        break;
      case 'pdf':
        navigateToPdf(tab);
        break;
      case 'pluginFile':
        navigateToPluginFile(tab);
        break;
      case 'trash':
        navigateToTrash();
        break;
      case 'today':
        navigateToToday(replace);
        break;
      case 'journal':
        navigateToJournal();
        break;
    }
  }

  // Active tab → load note. When the user opens a note tab, set the
  // selection and load its content. When the user switches to a non-note
  // tab (database/whiteboard/writtenNote/trash), clear the viewer. When the
  // user switches between note tabs, flush the previous note's auto-save
  // before loading the new one.
  $effect(() => {
    const active = getActiveTab();
    if (active === previousActiveTab) return;

    const prev = previousActiveTab;
    previousActiveTab = active;

    if (!active) {
      untrack(() => {
        switchNote();
      });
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
      setSelectedPath(active);
      loadNote(active);
      untrack(() => syncUrlToTab(active));
    } else {
      untrack(() => {
        clearSelection();
        syncUrlToTab(active);
      });
    }
  });

  // Initialize router on mount — parse initial URL for deep link support
  // and register popstate callback for browser back/forward buttons.
  // (initTheme is now called from main.ts before the app mounts, to
  // eliminate FOUC — the saved theme mode is applied before the first
  // render. See §49.)
  onMount(() => {
    initRouter();
    void checkAuthStatus();
    // Seed the §65 command palette (after child onMounts have registered the
    // settings sections, so per-section "Open Settings: …" commands exist).
    registerBuiltinCommands();

    // Register popstate callback for browser back/forward navigation.
    onPopstate(() => {
      // The router store has already parsed the new URL. Map it to a tab
      // switch; the activeTab effect then loads it, and its URL sync is a
      // no-op because the URL already matches.
      const target = tabForRoute(currentRoute());
      if (target) {
        openTab(target.tab);
      } else {
        // Back at the root URL: no tab to show.
        const active = getActiveTab();
        if (active) closeTab(active);
      }
    });

    return () => {
      destroyRouter();
    };
  });
</script>

<svelte:head>
  <title>{getActiveTab() ? `${pageTitle(getActiveTab()!)} · hnotes` : 'hnotes'}</title>
</svelte:head>

{#if appInitialized}
  {#if isNotebookFrame()}
    {#await import('@components/notebook/NotebookShell.svelte') then { default: NotebookShell }}
      <NotebookShell />
    {:catch}
      <!-- The Notebook code couldn't be fetched: the notes still open. -->
      <AppShell />
    {/await}
  {:else}
    <AppShell />
  {/if}
  {#if getWorkspaces().length === 0}
    <EmptyWorkspaceCTA />
  {/if}
  <StorageNotice />
{/if}

<!-- Auth overlays: full-page, render on top of the main app (or in place
     of it before initialization). The conditions never overlap. -->
<AuthOverlay />

<!-- Persistent modals & overlays: mounted but hidden until their store
     opens them. Each uses its own store to determine visibility. -->
<Toast />
<SearchPanel />
<WorkspaceDialogs />
{#if isPaletteOpen()}<CommandPalette />{/if}
{#if isSwitcherOpen()}<QuickSwitcher />{/if}
<CreateDatabaseModal />
<NewProjectModal />
<LogToProjectModal />
<SourcesModal />
<AiActionProposalModal />
<PdfPickerModal />
<GitHistoryModal />
<CreateWhiteboardModal />
{#if isGraphOpen() && !isBookOpen()}
  {#await import('@components/graph/GlobalGraphOverlay.svelte') then { default: GlobalGraphOverlay }}
    <GlobalGraphOverlay />
  {/await}
{/if}

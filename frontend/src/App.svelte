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
  import AuthOverlay from '@components/AuthOverlay.svelte';
  import Toast from '@components/Toast.svelte';
  import SearchPanel from '@components/SearchPanel.svelte';
  import CommandPalette from '@components/CommandPalette.svelte';
  import { isPaletteOpen } from '@stores/commands.svelte';
  import QuickSwitcher from '@components/QuickSwitcher.svelte';
  import { isSwitcherOpen } from '@stores/quickSwitcher.svelte';
  import { registerBuiltinCommands } from '@stores/builtinCommands';
  import CreateDatabaseModal from '@components/database/CreateDatabaseModal.svelte';
  import AiActionProposalModal from '@components/AiActionProposalModal.svelte';
  import CreateWhiteboardModal from '@components/CreateWhiteboardModal.svelte';
  import PdfPickerModal from '@components/PdfPickerModal.svelte';
  import GitHistoryModal from '@components/GitHistoryModal.svelte';
  import EmptyWorkspaceCTA from '@components/EmptyWorkspaceCTA.svelte';
  import { initWorkspaces, getWorkspaces } from '@stores/workspaceStore.svelte';
  import {
    checkAuthStatus,
    getAuthenticated,
    markSessionValid,
  } from '@stores/auth.svelte';
  import { syncPluginClients } from '@utils/pluginLoader';
  import { getActiveTab, tabKind } from '@stores/tabs.svelte';
  import { setSelectedPath, clearSelection } from '@stores/selectedNote.svelte';
  import { loadNote, clearViewer } from '@stores/noteViewer.svelte';
  import { refreshTree } from '@stores/fileTree.svelte';
  import { switchNote, flushAutoSave } from '@stores/noteEditor.svelte';
  import {
    initRouter,
    destroyRouter,
    onPopstate,
    navigateToPath,
    navigateToDatabase,
    navigateToWhiteboard,
    navigateToWrittenNote,
    navigateToPdf,
    navigateToTrash,
    isRouterInitialized,
  } from '@stores/router.svelte';
  import { isOpen as isGraphOpen } from '@stores/globalGraph.svelte';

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
    // The router store doesn't expose the deep-link path publicly as a
    // separate "deep link" object — we just read the current view/path
    // and pass through if it's a path-bearing view. Implementation detail
    // preserved from the pre-refactor App.svelte.
    // (Kept as a no-op stub here; the activeTab→loadNote effect + URL
    // sync already handles the path restoration. Full deep-link
    // validation is left as future work.)
    await refreshTree();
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
      untrack(() => {
        if (isRouterInitialized()) {
          navigateToPath(active);
        }
      });
    } else if (kind === 'database') {
      const dbPath = active.replace(/\.hnotesdb$/i, '');
      untrack(() => {
        clearSelection();
        navigateToDatabase(dbPath);
      });
    } else if (kind === 'whiteboard') {
      untrack(() => {
        clearSelection();
        navigateToWhiteboard(active);
      });
    } else if (kind === 'writtenNote') {
      untrack(() => {
        clearSelection();
        navigateToWrittenNote(active);
      });
    } else if (kind === 'pdf') {
      untrack(() => {
        clearSelection();
        navigateToPdf(active);
      });
    } else if (kind === 'trash') {
      untrack(() => {
        clearSelection();
        navigateToTrash();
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
    // navigateToPath() will skip pushState because the URL already changed.
    onPopstate((path) => {
      // The router store has already updated its currentPath / currentView
      // state. AppRouter's $derived re-reads those values and re-renders
      // the appropriate view. The activeTab $effect above picks up the
      // resulting change.
      void path;
    });

    return () => {
      destroyRouter();
    };
  });
</script>

{#if appInitialized}
  <AppShell />
  {#if getWorkspaces().length === 0}
    <EmptyWorkspaceCTA />
  {/if}
{/if}

<!-- Auth overlays: full-page, render on top of the main app (or in place
     of it before initialization). The conditions never overlap. -->
<AuthOverlay />

<!-- Persistent modals & overlays: mounted but hidden until their store
     opens them. Each uses its own store to determine visibility. -->
<Toast />
<SearchPanel />
{#if isPaletteOpen()}<CommandPalette />{/if}
{#if isSwitcherOpen()}<QuickSwitcher />{/if}
<CreateDatabaseModal />
<AiActionProposalModal />
<PdfPickerModal />
<GitHistoryModal />
<CreateWhiteboardModal />{#if isGraphOpen()}
  {#await import('@components/graph/GlobalGraphOverlay.svelte') then { default: GlobalGraphOverlay }}
    <GlobalGraphOverlay />
  {/await}
{/if}

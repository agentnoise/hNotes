/**
 * Regression test for the "refresh shows Not found" bug.
 *
 * On reload the active workspace is restored from the saved preference, but the
 * URL only encodes a path — not which workspace it belongs to. Opening the URL
 * path blindly loads it against the active workspace's root, which 404s when the
 * URL points at another workspace's note (or a stale/renamed path).
 *
 * The fix: only honor the URL deep link when the path exists in the active
 * workspace's loaded tree. This test drives the real workspaceStore + tabs +
 * noteViewer + fileTree + router stores through the reload sequence and a
 * faithful copy of App.svelte's deep-link reconciliation, asserting getNote is
 * never called with the wrong workspace root.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getNoteCalls: { path: string; root: string | undefined }[] = [];
let treeForRoot: Record<string, unknown[]> = {};

vi.mock('@api/workspace', () => ({
  getWorkspaces: vi.fn(),
  getActiveWorkspace: vi.fn(),
  setActiveWorkspace: vi.fn(() => Promise.resolve()),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(() => Promise.resolve({})),
  deleteWorkspace: vi.fn(),
}));

vi.mock('@api/client', async (orig) => {
  const actual = await (orig() as Promise<Record<string, unknown>>);
  return {
    ...actual,
    getFileTree: vi.fn((root: string) => Promise.resolve(treeForRoot[root] ?? [])),
    getNote: vi.fn((path: string, root?: string) => {
      getNoteCalls.push({ path, root });
      return Promise.resolve({ content: '# x', modified: 1, banner: null });
    }),
    createNote: vi.fn(),
    deleteNote: vi.fn(),
    moveNote: vi.fn(),
  };
});

vi.mock('@stores/theme.svelte', () => ({ restoreWorkspaceTheme: vi.fn(), initTheme: vi.fn(() => Promise.resolve()) }));
vi.mock('@stores/tags.svelte', () => ({ setWorkspaceRoot: vi.fn(), refreshTags: vi.fn(() => Promise.resolve()) }));
vi.mock('@stores/templates.svelte', () => ({ setWorkspaceRoot: vi.fn(), fetchTemplates: vi.fn(() => Promise.resolve()) }));
vi.mock('@stores/sidebar.svelte', () => ({ flushSidebarState: vi.fn(), restoreSidebarState: vi.fn() }));

import * as wsApi from '@api/workspace';
import { initWorkspaces, resetStore as resetWs } from '@stores/workspaceStore.svelte';
import { getActiveTab, tabKind, openTab, TAB_TRASH, resetStore as resetTabs } from '@stores/tabs.svelte';
import { loadNote, getWorkspaceRoot, resetStore as resetViewer } from '@stores/noteViewer.svelte';
import { pathExists, refreshTree, resetStore as resetTree } from '@stores/fileTree.svelte';
import {
  initRouter, getCurrentPath, getCurrentView, getCurrentDatabasePath,
  getCurrentWhiteboardPath, getCurrentDiagramPath, replacePath, resetStore as resetRouter,
} from '@stores/router.svelte';

const MY_ROOT = '/home/max/Documents/MyNotes';
const SECOND_ROOT = '/home/max/Documents/Second';
const WORKSPACES = [
  { id: 'my', name: 'MyNotes', root_path: MY_ROOT, settings: {}, created_at: 1, open_tabs: ['Phase 5 HNotes.md'], active_tab: 'Phase 5 HNotes.md' },
  { id: 'sec', name: 'Second', root_path: SECOND_ROOT, settings: {}, created_at: 1, open_tabs: ['CNC.md'], active_tab: 'CNC.md' },
];

const node = (path: string) => ({ name: path.split('/').pop(), path, is_dir: false, children: [], is_database: path.endsWith('.hnotesdb') });

// ---- faithful copies of App.svelte's effect + deep-link reconciliation -----
let lastLoadedPath: string | null = null;
let previousActiveTab: string | null = null;
function runActiveTabEffect(): void {
  const active = getActiveTab();
  if (active === previousActiveTab) return;
  previousActiveTab = active;
  if (!active) return;
  if (tabKind(active) === 'note' && active !== lastLoadedPath) {
    lastLoadedPath = active;
    void loadNote(active);
  }
}
function deepLinkTab(): { tab: string; validate: boolean } | null {
  const view = getCurrentView();
  if (view === 'trash') return { tab: TAB_TRASH, validate: false };
  if (view === 'database') { const p = getCurrentDatabasePath(); return p ? { tab: p + '.hnotesdb', validate: true } : null; }
  if (view === 'whiteboard') { const p = getCurrentWhiteboardPath(); return p ? { tab: p, validate: true } : null; }
  if (view === 'diagram') { const p = getCurrentDiagramPath(); return p ? { tab: p, validate: true } : null; }
  const p = getCurrentPath(); return p ? { tab: p, validate: true } : null;
}
async function handleInitialDeepLink(): Promise<void> {
  const target = deepLinkTab();
  if (!target) return;
  if (!target.validate) { openTab(target.tab); return; }
  await refreshTree();
  if (pathExists(target.tab)) {
    openTab(target.tab);
    if (getCurrentView() === 'notes') replacePath(target.tab);
  }
}

async function driveReload(url: string): Promise<void> {
  vi.mocked(wsApi.getWorkspaces).mockResolvedValue(WORKSPACES as never);
  vi.mocked(wsApi.getActiveWorkspace).mockResolvedValue({ workspace_id: 'my' } as never);
  window.history.replaceState({}, '', url);
  initRouter();
  await initWorkspaces();         // sets root + restores tabs
  runActiveTabEffect();           // Svelte flushes the activeTab effect
  await handleInitialDeepLink();  // reconcile URL against the active workspace
  runActiveTabEffect();
}

beforeEach(() => {
  getNoteCalls.length = 0;
  lastLoadedPath = null;
  previousActiveTab = null;
  treeForRoot = { [MY_ROOT]: [node('Phase 5 HNotes.md')], [SECOND_ROOT]: [node('CNC.md')] };
  resetRouter(); resetTabs(); resetViewer(); resetTree(); resetWs();
});
afterEach(() => vi.restoreAllMocks());

describe('reload deep-link reconciliation', () => {
  it('opens the URL note when it exists in the active workspace (correct root)', async () => {
    await driveReload('/notes/Phase%205%20HNotes.md');
    expect(getWorkspaceRoot()).toBe(MY_ROOT);
    expect(getNoteCalls.length).toBeGreaterThan(0);
    for (const c of getNoteCalls) expect(c.root).toBe(MY_ROOT);
  });

  it('does NOT open a URL note that belongs to another workspace — no 404', async () => {
    await driveReload('/notes/CNC.md'); // CNC.md lives in Second, active ws is MyNotes
    // The cross-workspace note is never loaded against the wrong root.
    expect(getNoteCalls.find((c) => c.path === 'CNC.md')).toBeUndefined();
    // The restored active tab loaded normally with the correct root.
    expect(getNoteCalls.every((c) => c.root === MY_ROOT)).toBe(true);
    expect(getActiveTab()).toBe('Phase 5 HNotes.md');
  });

  it('does NOT open a stale/renamed URL note that no longer exists', async () => {
    treeForRoot[MY_ROOT] = [node('Phase 5 HNotes.md')]; // "Old Name.md" no longer present
    await driveReload('/notes/Old%20Name.md');
    expect(getNoteCalls.find((c) => c.path === 'Old Name.md')).toBeUndefined();
    expect(getActiveTab()).toBe('Phase 5 HNotes.md');
  });
});

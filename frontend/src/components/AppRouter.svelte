<script lang="ts">
  /**
   * AppRouter — the 5-way view dispatcher.
   *
   * Extracted from App.svelte in §49. Decides which view to render
   * inside the main area based on `activeTabKind` (from the tabs store):
   *   - 'note'        → <NoteEditor />
   *   - 'database'    → <DatabaseViewer databaseId={path} />
   *   - 'whiteboard'  → <WhiteboardEditor /> (lazy-loaded)
   *   - 'diagram'     → <DiagramEditor /> (lazy-loaded)
   *   - 'trash'       → <TrashView />
   *
   * Plus the empty-state fallback when no tab is active.
   *
   * The two lazy-loaded editors (Whiteboard, Diagram) get a proper
   * error boundary with a Retry button — the previous {:catch} branch
   * was a static "Failed to load" message with no recovery. The mindmap
   * overlay is also lazy-loaded and gets the same boundary.
   */
  import NoteEditor from '@components/NoteEditor.svelte';
  import TrashView from '@components/TrashView.svelte';
  import DatabaseViewer from '@components/database/DatabaseViewer.svelte';
  import { getActiveTab, tabKind } from '@stores/tabs.svelte';
  import { getWorkspaces } from '@stores/workspaceStore.svelte';
  import {
    getCurrentDatabasePath,
    getCurrentWhiteboardPath,
    getCurrentDiagramPath,
    getCurrentWrittenNotePath,
  } from '@stores/router.svelte';

  // Lazy loaders. Re-invoking the arrow function re-runs the import(),
  // which lets the error boundary's Retry button work. The mindmap
  // overlay is loaded in App.svelte (it mounts as a sibling overlay,
  // not inside the main area).
  const loadWhiteboardEditor = () =>
    import('@components/whiteboard/WhiteboardEditor.svelte');
  const loadDiagramEditor = () =>
    import('@components/diagram/DiagramEditor.svelte');

  let activeTab = $derived(getActiveTab());
  let activeTabKind = $derived(activeTab ? tabKind(activeTab) : null);
  let currentDatabasePath = $derived(getCurrentDatabasePath());
  let currentWhiteboardPath = $derived(getCurrentWhiteboardPath());
  let currentDiagramPath = $derived(getCurrentDiagramPath());
  let currentWrittenNotePath = $derived(getCurrentWrittenNotePath());

  // Force-reload counters for the error boundary's Retry button. Bumping
  // the number re-keys the {#await} block and re-runs the import.
  let whiteboardRetry = $state(0);
  let diagramRetry = $state(0);
  let writtenNoteRetry = $state(0);
</script>

{#if getWorkspaces().length === 0}
  <!-- EmptyWorkspaceCTA is mounted by App.svelte so it can overlay
       everything; AppRouter only handles the active-tab dispatch. -->
{:else if activeTabKind === 'trash'}
  <TrashView />
{:else if activeTabKind === 'database' && currentDatabasePath}
  <DatabaseViewer databaseId={currentDatabasePath} />
{:else if activeTabKind === 'whiteboard' && currentWhiteboardPath}
  {#key whiteboardRetry}
    {#await loadWhiteboardEditor() then { default: WhiteboardEditor }}
      {#key currentWhiteboardPath}
        <WhiteboardEditor path={currentWhiteboardPath} />
      {/key}
    {:catch}
      <div class="app-empty-state" role="alert">
        <p>Failed to load the whiteboard editor.</p>
        <button class="retry-btn" onclick={() => whiteboardRetry++}>
          Retry
        </button>
      </div>
    {/await}
  {/key}
{:else if activeTabKind === 'diagram' && currentDiagramPath}
  {#key diagramRetry}
    {#await loadDiagramEditor() then { default: DiagramEditor }}
      {#key currentDiagramPath}
        <DiagramEditor path={currentDiagramPath} />
      {/key}
    {:catch}
      <div class="app-empty-state" role="alert">
        <p>Failed to load the diagram editor.</p>
        <button class="retry-btn" onclick={() => diagramRetry++}>
          Retry
        </button>
      </div>
    {/await}
  {/key}
{:else if activeTabKind === 'writtenNote' && currentWrittenNotePath}
  <!-- §58/§59 — written notes (formerly "notebooks") reuse the
       WhiteboardEditor in `mode="notebook"`. The mode string is kept
       as "notebook" for compatibility with the editor's branching —
       only the user-facing terminology changed. Restricted layout
       (ruled bg, locked zoom, no shapes/images/frames) is enforced
       inside the editor; the file's own saved `mode` field takes
       precedence over the prop when the JSON loads. -->
  {#key writtenNoteRetry}
    {#await loadWhiteboardEditor() then { default: WhiteboardEditor }}
      {#key currentWrittenNotePath}
        <WhiteboardEditor path={currentWrittenNotePath} mode="notebook" />
      {/key}
    {:catch}
      <div class="app-empty-state" role="alert">
        <p>Failed to load the written-note editor.</p>
        <button class="retry-btn" onclick={() => writtenNoteRetry++}>
          Retry
        </button>
      </div>
    {/await}
  {/key}
{:else if activeTabKind === 'note' && activeTab}
  {#key activeTab}
    <NoteEditor />
  {/key}
{:else}
  <div class="app-empty-state">
    <h1>hnotes</h1>
    <p>Select a note from the tree to get started</p>
  </div>
{/if}

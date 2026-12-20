<script lang="ts">
  /**
   * AppRouter — the 5-way view dispatcher.
   *
   * Extracted from App.svelte in §49. Decides which view to render
   * inside the main area based on `activeTabKind` (from the tabs store):
   *   - 'note'        → <NoteEditor />
   *   - 'database'    → <DatabaseViewer databaseId={path} />
   *   - 'whiteboard'  → <WhiteboardEditor /> (lazy-loaded)
   *   - 'trash'       → <TrashView />
   *
   * Plus the empty-state fallback when no tab is active.
   *
   * The lazy-loaded WhiteboardEditor gets a proper error boundary with a
   * Retry button — the previous {:catch} branch was a static "Failed to
   * load" message with no recovery. The global graph overlay is also
   * lazy-loaded and gets the same boundary.
   */
  import JournalView from '@components/JournalView.svelte';
  import NoteEditor from '@components/NoteEditor.svelte';
  import TrashView from '@components/TrashView.svelte';
  import TodayView from '@components/TodayView.svelte';
  import DatabaseViewer from '@components/database/DatabaseViewer.svelte';
  import { getActiveTab, tabKind } from '@stores/tabs.svelte';
  import { getWorkspaces, getActiveWorkspaceId } from '@stores/workspaceStore.svelte';
  import {
    getCurrentDatabasePath,
    getCurrentWhiteboardPath,
    getCurrentWrittenNotePath,
    getCurrentPdfPath,
    getCurrentPluginFilePath,
  } from '@stores/router.svelte';
  import PluginFileView from '@components/PluginFileView.svelte';

  // Lazy loaders. Re-invoking the arrow function re-runs the import(),
  // which lets the error boundary's Retry button work. The global graph
  // overlay is loaded in App.svelte (it mounts as a sibling overlay,
  // not inside the main area). PdfViewer is code-split too — most of its
  // weight is PDF.js, so it only loads when a PDF is first opened.
  const loadWhiteboardEditor = () =>
    import('@components/whiteboard/WhiteboardEditor.svelte');
  const loadPdfViewer = () => import('@components/PdfViewer.svelte');

  let activeTab = $derived(getActiveTab());
  let activeTabKind = $derived(activeTab ? tabKind(activeTab) : null);
  let currentDatabasePath = $derived(getCurrentDatabasePath());
  let currentWhiteboardPath = $derived(getCurrentWhiteboardPath());
  let currentWrittenNotePath = $derived(getCurrentWrittenNotePath());
  let currentPdfPath = $derived(getCurrentPdfPath());
  let currentPluginFilePath = $derived(getCurrentPluginFilePath());

  // Force-reload counters for the error boundary's Retry button. Bumping
  // the number re-keys the {#await} block and re-runs the import.
  let whiteboardRetry = $state(0);
  let writtenNoteRetry = $state(0);
  let pdfRetry = $state(0);
</script>

{#if getWorkspaces().length === 0}
  <!-- EmptyWorkspaceCTA is mounted by App.svelte so it can overlay
       everything; AppRouter only handles the active-tab dispatch. -->
{:else if activeTabKind === 'trash'}
  <TrashView />
{:else if activeTabKind === 'journal'}
  {#key getActiveWorkspaceId()}
    <JournalView />
  {/key}
{:else if activeTabKind === 'today'}
  <!-- Re-mount per workspace: the daily note and lists belong to it. -->
  {#key getActiveWorkspaceId()}
    <TodayView />
  {/key}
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
{:else if activeTabKind === 'writtenNote' && currentWrittenNotePath}
  <!-- §58/§59 — written notes reuse the WhiteboardEditor in
       `mode="handwritten"`. Restricted layout (ruled bg, locked zoom,
       no shapes/images/frames) is enforced inside the editor; the
       file's own saved `mode` field takes precedence over the prop
       when the JSON loads. -->
  {#key writtenNoteRetry}
    {#await loadWhiteboardEditor() then { default: WhiteboardEditor }}
      {#key currentWrittenNotePath}
        <WhiteboardEditor path={currentWrittenNotePath} mode="handwritten" />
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
{:else if activeTabKind === 'pdf' && currentPdfPath}
  {#key pdfRetry}
    {#await loadPdfViewer() then { default: PdfViewer }}
      {#key currentPdfPath}
        <PdfViewer path={currentPdfPath} />
      {/key}
    {:catch}
      <div class="app-empty-state" role="alert">
        <p>Failed to load the PDF viewer.</p>
        <button class="retry-btn" onclick={() => pdfRetry++}>
          Retry
        </button>
      </div>
    {/await}
  {/key}
{:else if activeTabKind === 'pluginFile' && currentPluginFilePath}
  {#key currentPluginFilePath}
    <PluginFileView path={currentPluginFilePath} />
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

<script lang="ts">
  /**
   * FolderOverviewPanel — live statistics drawn above a folder overview
   * note's own text: counts, subfolders, recently changed notes, open tasks
   * and databases. Computed by the backend on each load
   * (`GET /folder-overview`); nothing is written into the note, so opening a
   * folder never changes a file. In the Notebook layout `FolderPlanner` shows
   * the lists.
   */
  import { getFolderOverview, type FolderOverview, type FolderSubfolder } from '@api/folderOverview';
  import FolderPlanner from '@components/notebook/FolderPlanner.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { findNodeByPath, ensureOverviewNote, getTree } from '@stores/fileTree.svelte';
  import { formatRelativeTime } from '@utils/format';
  import OpenTaskRow from '@components/OpenTaskRow.svelte';
  import { openTaskKey, isoDate } from '@utils/openTask';

  interface Props {
    /** Workspace-relative folder path. */
    folder: string;
  }
  let { folder }: Props = $props();

  let overview = $state<FolderOverview | null>(null);
  const today = isoDate(new Date());
  let failed = $state(false);
  let requestId = 0;
  let reloadTick = $state(0);

  // Reload when the folder changes, and when the file tree changes (a note
  // was added, moved or saved elsewhere), so the numbers stay live.
  $effect(() => {
    const current = folder;
    void getTree();
    void reloadTick;
    const id = ++requestId;
    const root = getActiveWorkspace()?.root_path;
    void getFolderOverview(current, root)
      .then((result) => {
        if (id !== requestId) return;
        overview = result;
        failed = false;
      })
      .catch(() => {
        if (id !== requestId) return;
        overview = null;
        failed = true;
      });
  });

  const ago = (ms: number | null): string => (ms === null ? '' : formatRelativeTime(ms / 1000));
  const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

  /** The stat line: only non-zero kinds; in Classic notes always, and the
   *  folders and tasks too, which have their own place in Notebook. */
  const stats = $derived.by((): string[] => {
    if (!overview) return [];
    const c = overview.counts;
    const planner = isNotebookLayout();
    const out = c.notes || !planner ? [plural(c.notes, 'note')] : [];
    if (overview.subfolders.length && !planner) out.push(plural(overview.subfolders.length, 'folder'));
    if (c.databases) out.push(plural(c.databases, 'database'));
    if (c.whiteboards) out.push(plural(c.whiteboards, 'whiteboard'));
    if (c.written_notes) out.push(plural(c.written_notes, 'written note'));
    if (c.pdfs) out.push(plural(c.pdfs, 'PDF'));
    if (overview.tasks.open && !planner) out.push(plural(overview.tasks.open, 'open task'));
    return out.length ? out : ['No files yet'];
  });

  const isEmpty = $derived(
    !!overview &&
      overview.recent.length === 0 &&
      overview.subfolders.length === 0 &&
      overview.databases.length === 0,
  );

  function openSubfolder(path: string, overviewPath: string | null): void {
    if (overviewPath) {
      openTab(overviewPath, { preview: true });
      return;
    }
    const node = findNodeByPath(path);
    if (node) void ensureOverviewNote(node, { preview: true });
  }

  function subfolderMeta(sf: FolderSubfolder): string {
    const parts = [plural(sf.notes, 'note')];
    if (sf.open_tasks) parts.push(plural(sf.open_tasks, 'task'));
    if (sf.last_modified !== null) parts.push(ago(sf.last_modified));
    return parts.join(' · ');
  }

  function noteLabel(path: string, name: string): string {
    // Show where a note sits below this folder when it isn't directly in it.
    const prefix = overview?.folder ? `${overview.folder}/` : '';
    const inner = path.startsWith(prefix) ? path.slice(prefix.length) : path;
    const slash = inner.lastIndexOf('/');
    return slash === -1 ? name : `${inner.slice(0, slash).split('/').join(' / ')} / ${name}`;
  }
</script>

{#if overview}
  <section class="folder-overview" class:folder-overview--planner={isNotebookLayout()} aria-label="Folder overview">
    <p class="fo-stats">
      {#each stats as s, i (s)}
        {#if i > 0}<span class="dot" aria-hidden="true"></span>{/if}
        <span>{s}</span>
      {/each}
      {#if overview.last_modified !== null && !isNotebookLayout()}
        <span class="dot" aria-hidden="true"></span>
        <span>updated {ago(overview.last_modified)}</span>
      {/if}
    </p>

    {#if isNotebookLayout()}
      <FolderPlanner {overview} {today} nameOf={noteLabel} onOpenFolder={openSubfolder} onChanged={() => reloadTick++} />
    {:else if isEmpty}
      <p class="fo-empty">This folder is empty.</p>
    {:else}
      <div class="fo-grid">
        {#if overview.subfolders.length}
          <div class="fo-block">
            <h2 class="stat-heading">Folders</h2>
            <ul class="stat-list">
              {#each overview.subfolders as sf (sf.path)}
                <li>
                  <button class="stat-item" onclick={() => openSubfolder(sf.path, sf.overview_path)} title={sf.path}>
                    <span class="stat-name">{sf.name}</span>
                    <span class="stat-meta">{subfolderMeta(sf)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if overview.recent.length}
          <div class="fo-block">
            <h2 class="stat-heading">Recently changed</h2>
            <ul class="stat-list">
              {#each overview.recent as note (note.path)}
                <li>
                  <button class="stat-item" onclick={() => openTab(note.path, { preview: true })} title={note.path}>
                    <span class="stat-name">{noteLabel(note.path, note.name)}</span>
                    <span class="stat-meta">{ago(note.modified)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if overview.tasks.open_items.length}
          <div class="fo-block">
            <h2 class="stat-heading">
              Open tasks{overview.tasks.open > overview.tasks.open_items.length ? ` · ${overview.tasks.open}` : ''}
            </h2>
            <ul class="stat-list">
              {#each overview.tasks.open_items as task (openTaskKey(task))}
                <OpenTaskRow {task} {today} withLocation={task.source === 'database'} onChanged={() => reloadTick++} />
              {/each}
            </ul>
          </div>
        {/if}

        {#if overview.databases.length}
          <div class="fo-block">
            <h2 class="stat-heading">Databases</h2>
            <ul class="stat-list">
              {#each overview.databases as db (db.path)}
                <li>
                  <button class="stat-item" onclick={() => openTab(db.path, { preview: true })} title={db.path}>
                    <span class="stat-name">{noteLabel(db.path, db.name)}</span>
                    <span class="stat-meta">{db.rows === null ? '' : plural(db.rows, 'row')}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}
      </div>
    {/if}
  </section>
{:else if failed}
  <p class="fo-empty">Folder statistics are unavailable.</p>
{/if}

<style>
  .folder-overview {
    margin: 4px 0 28px;
    padding-bottom: 22px;
    border-bottom: 1px solid var(--color-border-strong);
  }

  .folder-overview--planner {
    margin-bottom: 0;
    padding-bottom: 0;
    border-bottom: none;
  }
  .folder-overview--planner .fo-stats {
    margin: 0;
    font-family: var(--font-ui);
    font-size: 15px;
    letter-spacing: 0;
  }

  .fo-stats {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 9px;
    margin: 0 0 18px;
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.04em;
    color: var(--color-text-secondary);
  }

  .dot {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: var(--color-text-tertiary);
    flex-shrink: 0;
  }

  .fo-empty {
    margin: 0 0 24px;
    font-family: var(--font-ui);
    font-size: 13px;
    color: var(--color-text-tertiary);
  }

  .fo-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 22px 32px;
  }
</style>

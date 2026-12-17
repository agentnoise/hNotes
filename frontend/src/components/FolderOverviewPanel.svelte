<script lang="ts">
  /**
   * FolderOverviewPanel — live statistics drawn above a folder overview
   * note's own text: counts, subfolders, recently changed notes, open tasks
   * and databases. Computed by the backend on each load
   * (`GET /folder-overview`); nothing is written into the note, so opening a
   * folder never changes a file.
   */
  import { getFolderOverview, type FolderOverview } from '@api/folderOverview';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { findNodeByPath, ensureOverviewNote, getTree } from '@stores/fileTree.svelte';
  import { formatRelativeTime } from '@utils/format';

  interface Props {
    /** Workspace-relative folder path. */
    folder: string;
  }
  let { folder }: Props = $props();

  let overview = $state<FolderOverview | null>(null);
  let failed = $state(false);
  let requestId = 0;

  // Reload when the folder changes, and when the file tree changes (a note
  // was added, moved or saved elsewhere), so the numbers stay live.
  $effect(() => {
    const current = folder;
    void getTree();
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

  /** The stat line: only non-zero kinds, notes always. */
  const stats = $derived.by((): string[] => {
    if (!overview) return [];
    const c = overview.counts;
    const out = [plural(c.notes, 'note')];
    if (overview.subfolders.length) out.push(plural(overview.subfolders.length, 'folder'));
    if (c.databases) out.push(plural(c.databases, 'database'));
    if (c.whiteboards) out.push(plural(c.whiteboards, 'whiteboard'));
    if (c.written_notes) out.push(plural(c.written_notes, 'written note'));
    if (c.pdfs) out.push(plural(c.pdfs, 'PDF'));
    if (overview.tasks.open) out.push(plural(overview.tasks.open, 'open task'));
    return out;
  });

  const isEmpty = $derived(
    !!overview &&
      overview.recent.length === 0 &&
      overview.subfolders.length === 0 &&
      overview.databases.length === 0,
  );

  function openSubfolder(path: string, overviewPath: string | null): void {
    if (overviewPath) {
      openTab(overviewPath);
      return;
    }
    const node = findNodeByPath(path);
    if (node) void ensureOverviewNote(node);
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
  <section class="folder-overview" aria-label="Folder overview">
    <p class="fo-stats">
      {#each stats as s, i (s)}
        {#if i > 0}<span class="dot" aria-hidden="true"></span>{/if}
        <span>{s}</span>
      {/each}
      {#if overview.last_modified !== null}
        <span class="dot" aria-hidden="true"></span>
        <span>updated {ago(overview.last_modified)}</span>
      {/if}
    </p>

    {#if isEmpty}
      <p class="fo-empty">This folder is empty.</p>
    {:else}
      <div class="fo-grid">
        {#if overview.subfolders.length}
          <div class="fo-block">
            <h2 class="fo-heading">Folders</h2>
            <ul class="fo-list">
              {#each overview.subfolders as sf (sf.path)}
                <li>
                  <button class="fo-item" onclick={() => openSubfolder(sf.path, sf.overview_path)} title={sf.path}>
                    <span class="fo-name">{sf.name}</span>
                    <span class="fo-meta">{plural(sf.notes, 'note')}{sf.last_modified !== null ? ` · ${ago(sf.last_modified)}` : ''}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if overview.recent.length}
          <div class="fo-block">
            <h2 class="fo-heading">Recently changed</h2>
            <ul class="fo-list">
              {#each overview.recent as note (note.path)}
                <li>
                  <button class="fo-item" onclick={() => openTab(note.path)} title={note.path}>
                    <span class="fo-name">{noteLabel(note.path, note.name)}</span>
                    <span class="fo-meta">{ago(note.modified)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if overview.tasks.open_items.length}
          <div class="fo-block">
            <h2 class="fo-heading">
              Open tasks{overview.tasks.open > overview.tasks.open_items.length ? ` · ${overview.tasks.open}` : ''}
            </h2>
            <ul class="fo-list">
              {#each overview.tasks.open_items as task (`${task.path}:${task.line_number}`)}
                <li>
                  <button class="fo-item" onclick={() => openTab(task.path)} title={task.path}>
                    <span class="fo-name fo-task">{task.text}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if overview.databases.length}
          <div class="fo-block">
            <h2 class="fo-heading">Databases</h2>
            <ul class="fo-list">
              {#each overview.databases as db (db.path)}
                <li>
                  <button class="fo-item" onclick={() => openTab(db.path)} title={db.path}>
                    <span class="fo-name">{noteLabel(db.path, db.name)}</span>
                    <span class="fo-meta">{db.rows === null ? '' : plural(db.rows, 'row')}</span>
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

  .fo-heading {
    margin: 0 0 8px;
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  .fo-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .fo-item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 5px 6px;
    margin: 0 -6px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 14px;
    text-align: left;
    cursor: pointer;
  }

  .fo-item:hover,
  .fo-item:focus-visible {
    background: var(--color-surface-hover);
  }

  .fo-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fo-task::before {
    content: '☐ ';
    color: var(--color-text-tertiary);
  }

  .fo-meta {
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--color-text-tertiary);
  }
</style>

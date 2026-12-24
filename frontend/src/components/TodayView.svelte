<script lang="ts">
  /**
   * TodayView — the home page (the `__today__` tab, `/today`). Today's daily
   * note as a live editor, then pinned items, active projects, open tasks,
   * currently reading and recently changed notes. Lists come from the
   * read-only folder-overview endpoint; nothing here writes a file except
   * real edits in the daily note. In the Notebook layout `TodayPlanner` shows
   * the lists.
   */
  import OpenTaskRow from '@components/OpenTaskRow.svelte';
  import { openNewProject } from '@stores/newProject.svelte';
  import { openNewSource, openAddExistingSources, getSourcesVersion } from '@stores/sources.svelte';
  import { listSources, type SourcesList } from '@api/sources';
  import { readingNow, toReadCount, sourceMeta } from '@utils/sources';
  import TodayPlanner from '@components/notebook/TodayPlanner.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import DailyNoteEmbed from '@components/DailyNoteEmbed.svelte';
  import { getFolderOverview, type FolderOverview, type FolderSubfolder } from '@api/folderOverview';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { openTab, tabName } from '@stores/tabs.svelte';
  import { getTree, findNodeByPath, ensureOverviewNote, pathExists } from '@stores/fileTree.svelte';
  import { getPins, unpin } from '@stores/pins.svelte';
  import { resolveProjectsFolder, resolveReadingFolder, todayTaskOptions } from '@stores/todayPrefs.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { overviewDisplayName, overviewNotePath } from '@utils/overviewNote';
  import { formatRelativeTime } from '@utils/format';
  import { openTaskKey, isoDate } from '@utils/openTask';

  const now = new Date();
  const weekday = now.toLocaleDateString(undefined, { weekday: 'long' });
  const dateTitle = now.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const today = isoDate(now);

  let workspace = $state<FolderOverview | null>(null);
  let projects = $state<FolderOverview | null>(null);
  let reading = $state<FolderOverview | null>(null);
  let sources = $state<SourcesList | null>(null);
  let reloadTick = $state(0);
  let requestId = 0;

  const projectsFolder = $derived.by(() => {
    void getTree();
    return resolveProjectsFolder();
  });
  const readingFolder = $derived.by(() => {
    void getTree();
    return resolveReadingFolder();
  });

  // Load the lists; again when the tree changes or the daily note saves.
  $effect(() => {
    void getTree();
    void reloadTick;
    const pf = projectsFolder;
    const rf = readingFolder;
    const root = getActiveWorkspace()?.root_path;
    const id = ++requestId;
    const get = (folder: string | null) =>
      folder === null ? Promise.resolve(null) : getFolderOverview(folder, root).catch(() => null);
    const root$ = getFolderOverview('', root, todayTaskOptions()).catch(() => null);
    void getSourcesVersion();
    const src$ = rf === null ? Promise.resolve(null) : listSources(rf, root).catch(() => null);
    void Promise.all([root$, get(pf), get(rf), src$]).then(([w, p, r, s]) => {
      if (id !== requestId) return;
      workspace = w;
      projects = p;
      reading = r;
      sources = s;
    });
  });

  const ago = (ms: number | null): string => (ms === null ? '' : formatRelativeTime(ms / 1000));
  const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

  /** Active projects, most recently changed first. */
  const projectRows = $derived(
    (projects?.subfolders ?? []).slice().sort((a, b) => (b.last_modified ?? 0) - (a.last_modified ?? 0)),
  );

  function projectMeta(p: FolderSubfolder): string {
    const parts = [plural(p.notes, 'note')];
    if (p.open_tasks) parts.push(plural(p.open_tasks, 'task'));
    if (p.last_modified !== null) parts.push(ago(p.last_modified));
    return parts.join(' · ');
  }

  function openFolder(path: string, overviewPath: string | null): void {
    if (overviewPath) {
      openTab(overviewPath, { preview: true });
      return;
    }
    const node = findNodeByPath(path);
    if (node) void ensureOverviewNote(node, { preview: true });
  }

  interface PinRow {
    path: string;
    label: string;
    kind: string;
    missing: boolean;
  }

  const pinRows = $derived.by((): PinRow[] => {
    void getTree();
    return getPins().map((path) => {
      const folder = overviewDisplayName(path);
      const lower = path.toLowerCase();
      const kind = folder !== null
        ? 'folder'
        : lower.endsWith('.hnotesdb')
          ? 'database'
          : lower.endsWith('.whiteboard')
            ? 'whiteboard'
            : lower.endsWith('.pdf')
              ? 'PDF'
              : '';
      return { path, label: folder ?? tabName(path), kind, missing: !pathExists(path) };
    });
  });

  /** §77 What the Sources database says is being read. */
  const readingRows = $derived(sources?.db_path ? readingNow(sources.sources) : []);
  const toRead = $derived(sources?.db_path ? toReadCount(sources.sources) : 0);

  /** Drop the folder prefix from a note path for display. */
  function inside(folder: string, path: string, name: string): string {
    const prefix = folder ? `${folder}/` : '';
    const inner = path.startsWith(prefix) ? path.slice(prefix.length) : path;
    const slash = inner.lastIndexOf('/');
    return slash === -1 ? name : `${inner.slice(0, slash).split('/').join(' / ')} / ${name}`;
  }
</script>

<div class="today">
  <div class="today__measure">
    <header class="today__masthead">
      <p class="today__kicker">{weekday}</p>
      <h1 class="today__title">{dateTitle}</h1>
    </header>

    <DailyNoteEmbed onSaved={() => reloadTick++} />

    {#if isNotebookLayout()}
      <TodayPlanner
        {today}
        {workspace}
        pins={pinRows}
        {projectsFolder}
        projects={projects && projectRows}
        {readingFolder}
        {reading}
        {sources}
        onOpenFolder={(path, overview) =>
          openFolder(path, overview ?? (pathExists(overviewNotePath(path)) ? overviewNotePath(path) : null))}
        onChanged={() => reloadTick++}
      />
    {:else}
    <div class="today__grid">
      <section class="today__block" aria-label="Pinned">
        <h2 class="stat-heading">Pinned</h2>
        {#if pinRows.length}
          <ul class="stat-list">
            {#each pinRows as pin (pin.path)}
              <li class="today__pin">
                <button class="stat-item" class:missing={pin.missing} onclick={() => openTab(pin.path, { preview: true })} title={pin.path} disabled={pin.missing}>
                  <span class="stat-name">{pin.label}</span>
                  <span class="stat-meta">{pin.missing ? 'missing' : pin.kind}</span>
                </button>
                <button class="today__unpin" type="button" onclick={() => unpin(pin.path)} aria-label="Unpin {pin.label}" title="Unpin">×</button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="today__hint">Pin notes and folders from their page with the bookmark button.</p>
        {/if}
      </section>

      <section class="today__block" aria-label="Active projects">
        <h2 class="stat-heading">
          Active projects
          {#if projectsFolder}
            <button class="today__folder-link" type="button" onclick={() => openFolder(projectsFolder!, pathExists(overviewNotePath(projectsFolder!)) ? overviewNotePath(projectsFolder!) : null)}>{projectsFolder}</button>
          {/if}
          <button class="today__action" type="button" onclick={openNewProject}>+ New project</button>
        </h2>
        {#if projectsFolder === null}
          <p class="today__hint">
            No projects folder found. <button class="today__link" type="button" onclick={() => requestOpenSettings('today')}>Choose one in Settings</button>.
          </p>
        {:else if projectRows.length}
          <ul class="stat-list">
            {#each projectRows as p (p.path)}
              <li>
                <button class="stat-item" onclick={() => openFolder(p.path, p.overview_path)} title={p.path}>
                  <span class="stat-name">{p.name}</span>
                  <span class="stat-meta">{projectMeta(p)}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else if projects}
          <p class="today__hint">No project folders in {projectsFolder} yet.</p>
        {/if}
      </section>

      <section class="today__block" aria-label="Open tasks">
        <h2 class="stat-heading">
          Open tasks{workspace && workspace.tasks.open > workspace.tasks.open_items.length ? ` · ${workspace.tasks.open}` : ''}
        </h2>
        {#if workspace?.tasks.open_items.length}
          <ul class="stat-list">
            {#each workspace.tasks.open_items as task (openTaskKey(task))}
              <OpenTaskRow {task} {today} onChanged={() => reloadTick++} />
            {/each}
          </ul>
        {:else if workspace}
          <p class="today__hint">No open tasks. Checkboxes (<code>- [ ]</code>) in notes and open rows of task databases show up here.</p>
        {/if}
      </section>

      <section class="today__block" aria-label="Currently reading">
        <h2 class="stat-heading">
          Currently reading
          {#if readingFolder}
            <button class="today__folder-link" type="button" onclick={() => openFolder(readingFolder!, pathExists(overviewNotePath(readingFolder!)) ? overviewNotePath(readingFolder!) : null)}>{readingFolder}</button>
          {/if}
          <button class="today__action" type="button" onclick={openNewSource}>+ New source</button>
        </h2>
        {#if readingFolder === null}
          <p class="today__hint">
            No reading folder found. <button class="today__link" type="button" onclick={() => requestOpenSettings('today')}>Choose one in Settings</button>.
          </p>
        {:else if sources?.db_path}
          {#if readingRows.length}
            <ul class="stat-list">
              {#each readingRows.slice(0, 5) as s (s.row_id)}
                <li>
                  <button class="stat-item" onclick={() => openTab(s.note || sources!.db_path!, { preview: true })} title={s.note || s.title}>
                    <span class="stat-name">{s.title || s.note}</span>
                    <span class="stat-meta">{sourceMeta(s)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="today__hint">Nothing marked Reading in Sources.</p>
          {/if}
          <p class="today__hint">
            {toRead ? `${toRead} to read · ` : ''}<button class="today__link" type="button" onclick={() => openTab(sources!.db_path!, { preview: true })}>All sources</button>
          </p>
        {:else if reading?.recent.length}
          <ul class="stat-list">
            {#each reading.recent.slice(0, 5) as note (note.path)}
              <li>
                <button class="stat-item" onclick={() => openTab(note.path, { preview: true })} title={note.path}>
                  <span class="stat-name">{inside(readingFolder, note.path, note.name)}</span>
                  <span class="stat-meta">{ago(note.modified)}</span>
                </button>
              </li>
            {/each}
          </ul>
          <p class="today__hint">
            Keep a list of what you read: <button class="today__link" type="button" onclick={openNewSource}>New source</button> or
            <button class="today__link" type="button" onclick={openAddExistingSources}>add existing notes</button>.
          </p>
        {:else if reading}
          <p class="today__hint">No notes in {readingFolder} yet.</p>
        {/if}
      </section>

      <section class="today__block today__block--wide" aria-label="Recently changed">
        <h2 class="stat-heading">Recently changed</h2>
        {#if workspace?.recent.length}
          <ul class="stat-list today__recent">
            {#each workspace.recent as note (note.path)}
              <li>
                <button class="stat-item" onclick={() => openTab(note.path, { preview: true })} title={note.path}>
                  <span class="stat-name">{inside('', note.path, note.name)}</span>
                  <span class="stat-meta">{ago(note.modified)}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else if workspace}
          <p class="today__hint">Nothing yet.</p>
        {/if}
      </section>
    </div>
    {/if}
  </div>
</div>

<style>
  .today {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .today__measure {
    max-width: 880px;
    margin: 0 auto;
    padding: 56px 40px 80px;
  }

  .today__masthead {
    margin-bottom: 24px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--color-border-strong);
  }

  .today__kicker {
    margin: 0 0 13px;
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 12px;
    letter-spacing: 0.26em;
    text-transform: uppercase;
    color: var(--color-interactive);
    line-height: 1;
  }

  .today__title {
    margin: 0;
    font-family: var(--font-disp);
    font-weight: 600;
    font-size: 48px;
    line-height: 1.03;
    letter-spacing: -0.018em;
    color: var(--color-text-heading);
  }

  .today__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 28px 40px;
    margin-top: 28px;
  }

  .today__block--wide {
    grid-column: 1 / -1;
  }

  .today__recent {
    columns: 2 300px;
    column-gap: 40px;
  }
  .today__recent li {
    break-inside: avoid;
  }

  .today__action {
    float: right;
    padding: 0 4px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--color-interactive);
    font: inherit;
    letter-spacing: inherit;
    cursor: pointer;
  }

  .today__action:hover {
    background: var(--color-interactive-light);
  }

  .today__folder-link {
    margin-left: 6px;
    padding: 0 4px;
    border: none;
    border-radius: 4px;
    background: none;
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 400;
    letter-spacing: 0.04em;
    text-transform: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
  }
  .today__folder-link:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-secondary);
  }

  .today__hint {
    margin: 0;
    font-family: var(--font-ui);
    font-size: 13px;
    line-height: 1.5;
    color: var(--color-text-tertiary);
  }

  .today__link {
    padding: 0;
    border: none;
    background: none;
    color: var(--color-interactive);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }

  .today__pin {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .today__pin .stat-item {
    flex: 1;
    min-width: 0;
  }
  .today__pin .stat-item.missing {
    cursor: default;
    color: var(--color-text-tertiary);
    text-decoration: line-through;
  }

  .today__unpin {
    flex-shrink: 0;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--color-text-tertiary);
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
    opacity: 0;
  }
  .today__pin:hover .today__unpin,
  .today__unpin:focus-visible {
    opacity: 1;
  }
  .today__unpin:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  @media (max-width: 768px) {
    .today__measure {
      padding: 28px 18px 60px;
    }
    .today__title {
      font-size: 34px;
    }
  }
</style>

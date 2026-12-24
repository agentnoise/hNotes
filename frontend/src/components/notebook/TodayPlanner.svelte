<script lang="ts">
  /**
   * TodayPlanner — the lists of the Today page in the Notebook layout: a ruled
   * row per section, its name in the margin and what is in it beside that,
   * like a printed planner. On a narrow page the name goes above.
   * `TodayView` loads everything; Classic shows the same data its own way.
   */
  import type { Snippet } from 'svelte';
  import type { FolderOverview, FolderSubfolder } from '@api/folderOverview';
  import type { SourcesList } from '@api/sources';
  import OpenTaskRow from '@components/OpenTaskRow.svelte';
  import PageIcon from '@components/notebook/PageIcon.svelte';
  import { findNodeByPath, getTree } from '@stores/fileTree.svelte';
  import { openNewProject } from '@stores/newProject.svelte';
  import { unpin } from '@stores/pins.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { openAddExistingSources, openNewSource } from '@stores/sources.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { formatShortDate } from '@utils/format';
  import { folderColor, folderOfTab, pageName } from '@utils/notebookPages';
  import { dueLabel, dueState, openTaskKey, taskLocation } from '@utils/openTask';
  import { overviewFolderOf } from '@utils/overviewNote';
  import { readingNow, sourceMeta, toReadCount } from '@utils/sources';
  import Plus from 'lucide-svelte/icons/plus';
  import X from 'lucide-svelte/icons/x';

  interface Props {
    /** Local date, `YYYY-MM-DD`. */
    today: string;
    workspace: FolderOverview | null;
    pins: { path: string; label: string; missing: boolean }[];
    projectsFolder: string | null;
    projects: FolderSubfolder[] | null;
    readingFolder: string | null;
    reading: FolderOverview | null;
    sources: SourcesList | null;
    onOpenFolder: (path: string, overviewPath?: string | null) => void;
    onChanged: () => void;
  }
  let { today, workspace, pins, projectsFolder, projects, readingFolder, reading, sources, onOpenFolder, onChanged }: Props =
    $props();

  const MAX_READING = 5;

  const tasks = $derived(workspace?.tasks ?? null);
  const nowReading = $derived(sources?.db_path ? readingNow(sources.sources) : []);
  const toRead = $derived(sources?.db_path ? toReadCount(sources.sources) : 0);

  const fromMs = (ms: number | null): string => (ms === null ? '' : formatShortDate(ms / 1000));

  function pinned(path: string): string {
    void getTree();
    return formatShortDate(findNodeByPath(path)?.modified);
  }

  function projectAbout(p: FolderSubfolder): string {
    const open = p.open_tasks ? `${p.open_tasks} ${p.open_tasks === 1 ? 'task' : 'tasks'}` : '';
    return [open, fromMs(p.last_modified)].filter(Boolean).join(', ');
  }
</script>

{#snippet section(name: string, body: Snippet, more?: { count?: number; folder?: string | null; add?: string; onAdd?: () => void })}
  <section class="part" aria-label={name}>
    <div class="part__side">
      <h2 class="part__name">
        {#if more?.folder}
          <button type="button" class="part__folder" title={more.folder} onclick={() => onOpenFolder(more.folder!)}>{name}</button>
        {:else}
          {name}
        {/if}
        {#if more?.count}<span class="part__count">{more.count}</span>{/if}
      </h2>
      {#if more?.add}
        <button type="button" class="part__add" onclick={more.onAdd}>
          <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
          {more.add}
        </button>
      {/if}
    </div>
    <div class="part__body">{@render body()}</div>
  </section>
{/snippet}

{#snippet row(path: string, name: string, about: string, open: () => void, folder = false, missing = false)}
  <button type="button" class="line" class:line--missing={missing} title={path} disabled={missing} onclick={open}>
    <PageIcon {path} {folder} colored />
    <span class="line__name">{name}</span>
    <span class="line__about">{about}</span>
  </button>
{/snippet}

{#snippet pinnedBody()}
  {#if pins.length}
    <ul>
      {#each pins as pin (pin.path)}
        {@const own = overviewFolderOf(pin.path)}
        <li class="pin">
          {@render row(
            own ?? pin.path,
            own === null ? pageName(pin.path) : pin.label,
            pin.missing ? 'missing' : pinned(own ?? pin.path),
            () => openTab(pin.path, { preview: true }),
            own !== null,
            pin.missing,
          )}
          <button type="button" class="pin__off" aria-label="Unpin {pin.label}" title="Unpin" onclick={() => unpin(pin.path)}>
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <p>Pin a note or folder with the bookmark button on its page.</p>
  {/if}
{/snippet}

{#snippet tasksBody()}
  {#if tasks?.open_items.length}
    <ul>
      {#each tasks.open_items as task (openTaskKey(task))}
        <OpenTaskRow {task} {today} {onChanged}>
          {#snippet meta()}
            <span class="due" class:due--late={dueState(task, today) === 'overdue'}>
              <span class="due__folder" style:background="var(--nb-tab-{folderColor(getTree(), folderOfTab(task.path))})"></span>
              {dueLabel(task, today).replace(' · ', ' ') || taskLocation(task)}
            </span>
          {/snippet}
        </OpenTaskRow>
      {/each}
    </ul>
  {:else if tasks}
    <p>Nothing open. Unticked checkboxes in notes and open rows of task databases show up here.</p>
  {/if}
{/snippet}

{#snippet projectsBody()}
  {#if projectsFolder === null}
    <p>No projects folder found. <button type="button" class="link" onclick={() => requestOpenSettings('today')}>Choose one in Settings</button></p>
  {:else if projects?.length}
    <ul>
      {#each projects as p (p.path)}
        <li>{@render row(p.path, p.name, projectAbout(p), () => onOpenFolder(p.path, p.overview_path), true)}</li>
      {/each}
    </ul>
  {:else if projects}
    <p>No project folders in {projectsFolder} yet.</p>
  {/if}
{/snippet}

{#snippet readingBody()}
  {#if readingFolder === null}
    <p>No reading folder found. <button type="button" class="link" onclick={() => requestOpenSettings('today')}>Choose one in Settings</button></p>
  {:else if sources?.db_path}
    {@const list = sources.db_path}
    {#if nowReading.length}
      <ul>
        {#each nowReading.slice(0, MAX_READING) as s (s.row_id)}
          <li>{@render row(s.note || list, s.title || s.note, sourceMeta(s).replace(' · ', ', '), () => openTab(s.note || list, { preview: true }))}</li>
        {/each}
      </ul>
    {:else}
      <p>Nothing marked Reading in Sources.</p>
    {/if}
    <p>
      {toRead ? `${toRead} to read. ` : ''}<button type="button" class="link" onclick={() => openTab(list, { preview: true })}>All sources</button>
    </p>
  {:else if reading?.recent.length}
    <ul>
      {#each reading.recent.slice(0, MAX_READING) as note (note.path)}
        <li>{@render row(note.path, note.name, fromMs(note.modified), () => openTab(note.path, { preview: true }))}</li>
      {/each}
    </ul>
    <p><button type="button" class="link" onclick={openAddExistingSources}>Make a list of what you read</button></p>
  {:else if reading}
    <p>No notes in {readingFolder} yet.</p>
  {/if}
{/snippet}

{#snippet recentBody()}
  {#if workspace?.recent.length}
    <ul class="today__recent">
      {#each workspace.recent as note (note.path)}
        <li>{@render row(note.path, note.name, fromMs(note.modified), () => openTab(note.path, { preview: true }))}</li>
      {/each}
    </ul>
  {:else if workspace}
    <p>Nothing yet.</p>
  {/if}
{/snippet}

<div class="planner">
  {@render section('Pinned', pinnedBody)}
  {@render section('Open tasks', tasksBody, { count: tasks?.open })}
  {@render section('Active projects', projectsBody, { folder: projectsFolder, add: 'New project', onAdd: openNewProject })}
  {@render section('Currently reading', readingBody, { folder: readingFolder, add: 'New source', onAdd: openNewSource })}
  {@render section('Recently changed', recentBody)}
</div>

<style>
  .planner {
    container-type: inline-size;
    margin-top: 24px;
  }

  .part {
    display: grid;
    grid-template-columns: 146px minmax(0, 1fr);
    gap: 12px;
    padding: 14px 0 18px;
    border-top: 1px solid var(--color-border-interactive);
  }

  .part__name {
    margin: 4px 0 8px;
    font-size: 20px;
    font-weight: 800;
    line-height: 1.2;
    color: var(--color-text-heading);
  }

  .part__folder {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .part__folder:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .part__count {
    margin-left: 4px;
    font-size: 15px;
    font-weight: 500;
    color: var(--color-text-secondary);
  }

  .part__add {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 34px;
    padding: 0 11px 0 8px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }
  .part__add:hover {
    background: var(--color-surface-hover);
  }

  .part ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .part p {
    margin: 0;
    padding: 6px 10px;
    font-size: 15.5px;
    line-height: 1.45;
    color: var(--color-text-secondary);
  }

  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--color-text-link);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  .line,
  .part :global(.open-task__item) {
    box-sizing: border-box;
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-width: 0;
    min-height: 36px;
    margin: 0;
    padding: 4px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }
  .line:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }
  .line--missing {
    color: var(--color-text-secondary);
    text-decoration: line-through;
    cursor: default;
  }

  .line__name,
  .part :global(.open-task .stat-name) {
    flex: 1;
    min-width: 0;
    font-size: 17px;
    font-weight: 500;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .line__about,
  .due {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  /* The box lines up with the icons of the other sections. */
  .part :global(.open-task) {
    gap: 6px;
    padding-left: 10px;
  }
  .part :global(.open-task .open-task__item) {
    padding-left: 4px;
  }
  .part :global(.open-task__check),
  .part :global(.open-task__box) {
    width: 18px;
    height: 18px;
    border-color: var(--color-border-interactive);
  }
  /* The box can be hit from a little around it. */
  .part :global(.open-task__check) {
    position: relative;
  }
  .part :global(.open-task__check::after) {
    content: '';
    position: absolute;
    inset: -10px -6px -10px -10px;
  }

  .due--late {
    font-weight: 700;
    color: var(--color-text-danger-soft);
  }
  .due__folder {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 5px;
    border-radius: 3px;
  }

  .pin {
    position: relative;
    display: flex;
    align-items: center;
  }
  .pin__off {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }
  .pin__off:hover {
    background: var(--color-surface-hover);
  }
  /* Out of the way until it's wanted, so the dates line up. */
  @media (hover: hover) {
    .pin__off {
      position: absolute;
      right: 0;
      opacity: 0;
    }
    .pin__off:focus-visible,
    .pin:hover .pin__off {
      opacity: 1;
    }
    .pin:hover .line,
    .pin:focus-within .line {
      padding-right: 40px;
    }
  }

  @container (max-width: 470px) {
    .part {
      display: block;
      padding: 10px 0 14px;
    }
    .part__side {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 44px;
    }
    .part__name {
      margin: 0;
    }
    .line,
    .part :global(.open-task__item),
    .part p {
      padding-inline: 10px 0;
    }
    .part .line,
    .part p {
      padding-left: 0;
    }
    .part :global(.open-task) {
      padding-left: 0;
    }
  }

  @media (pointer: coarse) {
    .line,
    .part :global(.open-task__item),
    .part__add {
      min-height: 44px;
    }
    .pin__off {
      width: 44px;
      height: 44px;
    }
  }
</style>

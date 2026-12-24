<script lang="ts">
  /**
   * TodayPlanner — the lists of the Today page in the Notebook layout, in
   * sections like a printed planner (PlannerPart).
   * `TodayView` loads everything; Classic shows the same data its own way.
   */
  import type { FolderOverview, FolderSubfolder } from '@api/folderOverview';
  import type { SourcesList } from '@api/sources';
  import PlannerLine from '@components/notebook/PlannerLine.svelte';
  import PlannerPart from '@components/notebook/PlannerPart.svelte';
  import PlannerTasks from '@components/notebook/PlannerTasks.svelte';
  import { findNodeByPath, getTree } from '@stores/fileTree.svelte';
  import { openNewProject } from '@stores/newProject.svelte';
  import { unpin } from '@stores/pins.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { openAddExistingSources, openNewSource } from '@stores/sources.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { formatShortDate } from '@utils/format';
  import { pageName } from '@utils/notebookPages';
  import { overviewFolderOf } from '@utils/overviewNote';
  import { readingNow, sourceMeta, toReadCount } from '@utils/sources';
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

<div class="planner">
  <PlannerPart name="Pinned">
    {#if pins.length}
      <ul>
        {#each pins as pin (pin.path)}
          {@const own = overviewFolderOf(pin.path)}
          <li class="pin">
            <PlannerLine
              path={own ?? pin.path}
              name={own === null ? pageName(pin.path) : pin.label}
              about={pin.missing ? 'missing' : pinned(own ?? pin.path)}
              onOpen={() => openTab(pin.path, { preview: true })}
              folder={own !== null}
              missing={pin.missing}
            />
            <button type="button" class="pin__off" aria-label="Unpin {pin.label}" title="Unpin" onclick={() => unpin(pin.path)}>
              <X size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p>Pin a note or folder with the bookmark button on its page.</p>
    {/if}
  </PlannerPart>
  <PlannerPart name="Open tasks" count={tasks?.open}>
    {#if tasks?.open_items.length}
      <PlannerTasks tasks={tasks.open_items} {today} {onChanged} />
    {:else if tasks}
      <p>Nothing open. Unticked checkboxes in notes and open rows of task databases show up here.</p>
    {/if}
  </PlannerPart>
  <PlannerPart name="Active projects" folder={projectsFolder} onOpenFolder={() => onOpenFolder(projectsFolder!)} add="New project" onAdd={openNewProject}>
    {#if projectsFolder === null}
      <p>No projects folder found. <button type="button" class="link" onclick={() => requestOpenSettings('today')}>Choose one in Settings</button></p>
    {:else if projects?.length}
      <ul>
        {#each projects as p (p.path)}
          <li><PlannerLine path={p.path} name={p.name} about={projectAbout(p)} onOpen={() => onOpenFolder(p.path, p.overview_path)} folder /></li>
        {/each}
      </ul>
    {:else if projects}
      <p>No project folders in {projectsFolder} yet.</p>
    {/if}
  </PlannerPart>
  <PlannerPart name="Currently reading" folder={readingFolder} onOpenFolder={() => onOpenFolder(readingFolder!)} add="New source" onAdd={openNewSource}>
    {#if readingFolder === null}
      <p>No reading folder found. <button type="button" class="link" onclick={() => requestOpenSettings('today')}>Choose one in Settings</button></p>
    {:else if sources?.db_path}
      {@const list = sources.db_path}
      {#if nowReading.length}
        <ul>
          {#each nowReading.slice(0, MAX_READING) as s (s.row_id)}
            <li><PlannerLine path={s.note || list} name={s.title || s.note} about={sourceMeta(s).replace(' · ', ', ')} onOpen={() => openTab(s.note || list, { preview: true })} /></li>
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
          <li><PlannerLine path={note.path} name={note.name} about={fromMs(note.modified)} onOpen={() => openTab(note.path, { preview: true })} /></li>
        {/each}
      </ul>
      <p><button type="button" class="link" onclick={openAddExistingSources}>Make a list of what you read</button></p>
    {:else if reading}
      <p>No notes in {readingFolder} yet.</p>
    {/if}
  </PlannerPart>
  <PlannerPart name="Recently changed">
    {#if workspace?.recent.length}
      <ul class="today__recent">
        {#each workspace.recent as note (note.path)}
          <li><PlannerLine path={note.path} name={note.name} about={fromMs(note.modified)} onOpen={() => openTab(note.path, { preview: true })} /></li>
        {/each}
      </ul>
    {:else if workspace}
      <p>Nothing yet.</p>
    {/if}
  </PlannerPart>
</div>

<style>
  .planner {
    container-type: inline-size;
    margin-top: 24px;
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
    .pin:hover :global(.line),
    .pin:focus-within :global(.line) {
      padding-right: 40px;
    }
  }

  @media (pointer: coarse) {
    .pin__off {
      width: 44px;
      height: 44px;
    }
  }
</style>

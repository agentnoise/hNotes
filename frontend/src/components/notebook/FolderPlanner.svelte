<script lang="ts">
  /**
   * FolderPlanner — what is in a folder, above the folder's own text, in the
   * Notebook layout: the same sections as the Today page. `FolderOverviewPanel`
   * loads everything; Classic shows the same data its own way.
   */
  import type { FolderOverview, FolderSubfolder } from '@api/folderOverview';
  import PlannerLine from '@components/notebook/PlannerLine.svelte';
  import PlannerPart from '@components/notebook/PlannerPart.svelte';
  import PlannerTasks from '@components/notebook/PlannerTasks.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { findNodeByPath } from '@stores/fileTree.svelte';
  import { isOnePage, usesBothPages } from '@stores/notebook.svelte';
  import { countFiles, filesLabel } from '@utils/contents';
  import { formatShortDate } from '@utils/format';
  import { folderOfTab } from '@utils/notebookPages';

  interface Props {
    overview: FolderOverview;
    /** Local date, `YYYY-MM-DD`. */
    today: string;
    /** A page's name, with the subfolders it is in. */
    nameOf: (path: string, name: string) => string;
    onOpenFolder: (path: string, overviewPath: string | null) => void;
    onChanged: () => void;
  }
  let { overview, today, nameOf, onOpenFolder, onChanged }: Props = $props();

  const fromMs = (ms: number | null): string => (ms === null ? '' : formatShortDate(ms / 1000));
  const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

  /** What the left page lists isn't listed here again. This goes by the frame
   *  and not by what is on the left just now, so opening Contents moves nothing. */
  const listed = $derived(!isOnePage() && !usesBothPages());
  const folders = $derived(listed ? [] : overview.subfolders);
  const databases = $derived(listed ? overview.databases.filter((db) => folderOfTab(db.path) !== overview.folder) : overview.databases);

  function about(f: FolderSubfolder): string {
    const files = countFiles(findNodeByPath(f.path)?.children ?? []);
    return [files ? filesLabel(files) : '', f.open_tasks ? count(f.open_tasks, 'task') : '', fromMs(f.last_modified)]
      .filter(Boolean)
      .join(', ') || 'empty';
  }
</script>

<div class="planner">
  {#if overview.tasks.open_items.length}
    <PlannerPart name="Open tasks" count={overview.tasks.open}>
      <PlannerTasks tasks={overview.tasks.open_items} {today} {onChanged} />
    </PlannerPart>
  {/if}
  {#if overview.recent.length}
    <PlannerPart name="Recently changed">
      <ul>
        {#each overview.recent as note (note.path)}
          <li><PlannerLine path={note.path} name={nameOf(note.path, note.name)} about={fromMs(note.modified)} onOpen={() => openTab(note.path, { preview: true })} /></li>
        {/each}
      </ul>
    </PlannerPart>
  {/if}
  {#if folders.length}
    <PlannerPart name="Folders">
      <ul>
        {#each folders as f (f.path)}
          <li><PlannerLine path={f.path} name={f.name} about={about(f)} onOpen={() => onOpenFolder(f.path, f.overview_path)} folder /></li>
        {/each}
      </ul>
    </PlannerPart>
  {/if}
  {#if databases.length}
    <PlannerPart name="Databases">
      <ul>
        {#each databases as db (db.path)}
          <li><PlannerLine path={db.path} name={nameOf(db.path, db.name)} about={db.rows === null ? '' : count(db.rows, 'row')} onOpen={() => openTab(db.path, { preview: true })} /></li>
        {/each}
      </ul>
    </PlannerPart>
  {/if}
  <h2 class="planner__own">About this folder</h2>
</div>

<style>
  .planner {
    container-type: inline-size;
    margin: 14px 0 10px;
    font-family: var(--font-ui);
  }

  /* The folder's own text comes under this, across the page. */
  .planner__own {
    margin: 0;
    padding-top: 18px;
    border-top: 1px solid var(--color-border-interactive);
    font-family: var(--font-ui);
    font-size: 20px;
    font-weight: 800;
    line-height: 1.2;
    color: var(--color-text-heading);
  }
</style>

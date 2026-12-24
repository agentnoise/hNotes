<script lang="ts">
  /** PlannerTasks — open tasks in a section of a planner page, each with its
   *  due date, or where it is, at the end. */
  import type { FolderOpenTask } from '@api/folderOverview';
  import OpenTaskRow from '@components/OpenTaskRow.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { folderColor, folderOfTab } from '@utils/notebookPages';
  import { dueLabel, dueState, openTaskKey, taskLocation } from '@utils/openTask';

  interface Props {
    tasks: FolderOpenTask[];
    /** Local date, `YYYY-MM-DD`. */
    today: string;
    onChanged: () => void;
  }
  let { tasks, today, onChanged }: Props = $props();
</script>

<ul class="tasks">
  {#each tasks as task (openTaskKey(task))}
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

<style>
  .tasks {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .tasks :global(.open-task__item) {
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
  .tasks :global(.open-task .stat-name) {
    flex: 1;
    min-width: 0;
    font-size: 17px;
    font-weight: 500;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The box lines up with the icons of the other sections. */
  .tasks :global(.open-task) {
    gap: 6px;
    padding-left: 10px;
  }
  .tasks :global(.open-task .open-task__item) {
    padding-left: 4px;
  }
  .tasks :global(.open-task__check),
  .tasks :global(.open-task__box) {
    width: 18px;
    height: 18px;
    border-color: var(--color-border-interactive);
  }
  /* The box can be hit from a little around it. */
  .tasks :global(.open-task__check) {
    position: relative;
  }
  .tasks :global(.open-task__check::after) {
    content: '';
    position: absolute;
    inset: -10px -6px -10px -10px;
  }

  .due {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14.5px;
    color: var(--color-text-secondary);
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

  @container (max-width: 470px) {
    .tasks :global(.open-task__item) {
      padding-inline: 10px 0;
    }
    .tasks :global(.open-task) {
      padding-left: 0;
    }
  }

  @media (pointer: coarse) {
    .tasks :global(.open-task__item) {
      min-height: 44px;
    }
  }
</style>

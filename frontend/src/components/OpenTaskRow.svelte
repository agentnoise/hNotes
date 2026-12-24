<script lang="ts">
  /** One open task in a task list (Today, folder pages). Database tasks get
   *  a checkbox that ticks them done; clicking the text opens the task's
   *  note or database. */
  import type { Snippet } from 'svelte';
  import type { FolderOpenTask } from '@api/folderOverview';
  import { openTab } from '@stores/tabs.svelte';
  import { openTaskMeta, dueState } from '@utils/openTask';
  import { tickDatabaseTask } from '@utils/tickTask';

  interface Props {
    task: FolderOpenTask;
    today: string;
    withLocation?: boolean;
    /** What to show at the end, in place of status, due date and location. */
    meta?: Snippet;
    /** Reload the list after a tick or an undo. */
    onChanged: () => void;
  }
  let { task, today, withLocation = true, meta, onChanged }: Props = $props();

  let ticking = $state(false);
  let ticked = $state(false);

  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    ticked = true;
    if (!(await tickDatabaseTask(task, onChanged))) ticked = false;
    ticking = false;
  }
</script>

{#if !ticked}
  <li class="open-task">
    {#if task.source === 'database' && task.row_id}
      <button
        class="open-task__check"
        type="button"
        role="checkbox"
        aria-checked="false"
        aria-label={`Mark done: ${task.text}`}
        title="Mark done"
        disabled={ticking}
        onclick={tick}
      ></button>
    {:else}
      <span class="open-task__box" aria-hidden="true"></span>
    {/if}
    <button class="stat-item open-task__item" onclick={() => openTab(task.path, { preview: true })} title={task.path}>
      <span class="stat-name">{task.text}</span>
      {#if meta}
        {@render meta()}
      {:else}
        <span class="stat-meta" class:overdue={dueState(task, today) === 'overdue'}>{openTaskMeta(task, today, withLocation)}</span>
      {/if}
    </button>
  </li>
{/if}

<style>
  .open-task {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .open-task__check,
  .open-task__box {
    flex: none;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border: 1.5px solid var(--color-text-tertiary);
    border-radius: 3px;
  }

  .open-task__check {
    padding: 0;
    background: none;
    cursor: pointer;
  }

  .open-task__check:hover,
  .open-task__check:focus-visible {
    border-color: var(--color-interactive);
    background: var(--color-interactive-light);
  }

  /* Markdown tasks: shown, not ticked from here (open the note). */
  .open-task__box {
    border-style: dotted;
  }

  .open-task__item {
    flex: 1;
    min-width: 0;
    margin-left: 0;
  }
</style>

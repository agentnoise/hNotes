<script lang="ts">
  /** §76 — pick a project to log the selected text to. The entry goes under
   *  the day's heading in the project's Log.md; the note gets a link to it. */
  import Modal from '@components/Modal.svelte';
  import {
    isLogToProjectOpen,
    getLogDraft,
    closeLogToProject,
    submitLogToProject,
  } from '@stores/logToProject.svelte';
  import { resolveProjectsFolder } from '@stores/todayPrefs.svelte';
  import { getTree, findNodeByPath } from '@stores/fileTree.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { projectChoices, filterProjects } from '@utils/projectLog';

  let text = $state('');
  let date = $state('');
  let query = $state('');
  let picked = $state(0);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let filterEl: HTMLInputElement | null = $state(null);

  const folder = $derived.by(() => {
    void getTree();
    return resolveProjectsFolder();
  });
  const all = $derived.by(() => {
    void getTree();
    return projectChoices(folder ? findNodeByPath(folder) : null);
  });
  const shown = $derived(filterProjects(all, query));

  $effect(() => {
    if (isLogToProjectOpen()) {
      const d = getLogDraft();
      text = d?.text ?? '';
      date = d?.date ?? '';
      query = '';
      picked = 0;
      error = null;
      requestAnimationFrame(() => filterEl?.focus());
    }
  });

  $effect(() => {
    void query;
    picked = 0;
  });

  async function log(path: string): Promise<void> {
    if (busy) return;
    busy = true;
    error = await submitLogToProject(path, text, date);
    busy = false;
  }

  function onFilterKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      picked = Math.min(picked + 1, shown.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      picked = Math.max(picked - 1, 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const p = shown[picked];
      if (p) void log(p.path);
    }
  }
</script>

<Modal isOpen={isLogToProjectOpen()} onClose={closeLogToProject} titleId="log-project-title">
  <h3 id="log-project-title" class="modal-title">Log to project</h3>
  <label class="lp-label" for="lp-text">Entry</label>
  <textarea id="lp-text" class="lp-text" rows="4" bind:value={text}></textarea>
  <div class="lp-row">
    <label class="lp-label" for="lp-date">Under</label>
    <input id="lp-date" class="lp-date" type="date" bind:value={date} />
    <span class="lp-hint">in the project's Log.md, linked from this note</span>
  </div>

  {#if folder === null}
    <p class="lp-hint">
      No projects folder yet. Set one in
      <button class="lp-link" type="button" onclick={() => { closeLogToProject(); requestOpenSettings('today'); }}>Settings → Today</button>.
    </p>
  {:else}
    <input
      bind:this={filterEl}
      class="lp-filter"
      type="text"
      placeholder={`Project in ${folder}`}
      aria-label="Find a project"
      bind:value={query}
      onkeydown={onFilterKey}
    />
    <ul class="lp-list" role="listbox" aria-label="Projects">
      {#each shown as p, i (p.path)}
        <li>
          <button
            type="button"
            class="lp-item"
            class:picked={i === picked}
            role="option"
            aria-selected={i === picked}
            disabled={busy}
            onclick={() => log(p.path)}
            onmouseenter={() => (picked = i)}
          >{p.name}</button>
        </li>
      {:else}
        <li class="lp-hint">{all.length ? 'No project matches.' : `No project folders in ${folder}.`}</li>
      {/each}
    </ul>
  {/if}
  {#if error}<p class="lp-error" role="alert">{error}</p>{/if}
  <div class="lp-actions">
    <button class="btn-cancel" type="button" onclick={closeLogToProject}>Cancel</button>
  </div>
</Modal>

<style>
  .lp-label {
    display: block;
    margin: 0 0 4px;
    font-size: 12px;
    color: var(--color-text-secondary);
  }

  .lp-text,
  .lp-filter,
  .lp-date {
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: inherit;
  }

  .lp-text,
  .lp-filter {
    width: 100%;
  }

  .lp-text {
    resize: vertical;
    font-family: var(--font-mono);
    font-size: 13px;
  }

  .lp-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0 14px;
    flex-wrap: wrap;
  }

  .lp-row .lp-label {
    margin: 0;
  }

  .lp-date {
    padding: 4px 8px;
  }

  .lp-hint {
    margin: 0;
    font-size: 12px;
    color: var(--color-text-secondary);
  }

  .lp-link {
    border: none;
    background: none;
    padding: 0;
    color: var(--color-interactive);
    font: inherit;
    cursor: pointer;
  }

  .lp-list {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    max-height: 220px;
    overflow-y: auto;
  }

  .lp-list li.lp-hint {
    padding: 6px 10px;
  }

  .lp-item {
    display: block;
    width: 100%;
    padding: 6px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .lp-item.picked {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .lp-error {
    margin: 8px 0 0;
    font-size: 13px;
    color: var(--color-danger);
  }

  .lp-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 16px;
  }
</style>

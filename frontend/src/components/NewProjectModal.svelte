<script lang="ts">
  /** §74 — name a new project; it's made from the "Project" template in
   *  Today's projects folder and its page opens. */
  import Modal from '@components/Modal.svelte';
  import {
    isNewProjectOpen,
    closeNewProject,
    newProjectFolder,
    submitNewProject,
  } from '@stores/newProject.svelte';

  let name = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);
  let inputEl: HTMLInputElement | null = $state(null);

  $effect(() => {
    if (isNewProjectOpen()) {
      name = '';
      error = null;
      requestAnimationFrame(() => inputEl?.focus());
    }
  });

  async function submit(): Promise<void> {
    if (busy) return;
    busy = true;
    error = await submitNewProject(name);
    busy = false;
  }
</script>

<Modal isOpen={isNewProjectOpen()} onClose={closeNewProject} titleId="new-project-title">
  <h3 id="new-project-title" class="modal-title">New project</h3>
  <p class="new-project-where">In {newProjectFolder()}, with a page and a Task database.</p>
  <input
    bind:this={inputEl}
    class="new-project-input"
    type="text"
    placeholder="Project name"
    aria-label="Project name"
    bind:value={name}
    onkeydown={(e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void submit();
      }
    }}
  />
  {#if error}<p class="new-project-error" role="alert">{error}</p>{/if}
  <div class="new-project-actions">
    <button class="btn-cancel" type="button" onclick={closeNewProject}>Cancel</button>
    <button class="btn-confirm" type="button" onclick={submit} disabled={busy || !name.trim()}>
      {busy ? 'Creating…' : 'Create'}
    </button>
  </div>
</Modal>

<style>
  .new-project-where {
    margin: 0 0 12px;
    font-size: 13px;
    color: var(--color-text-secondary);
  }

  .new-project-input {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: inherit;
  }

  .new-project-error {
    margin: 8px 0 0;
    font-size: 13px;
    color: var(--color-danger);
  }

  .new-project-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
</style>

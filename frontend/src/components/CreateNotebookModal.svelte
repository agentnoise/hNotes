<script lang="ts">
  import Modal from '@components/Modal.svelte';
  import {
    getIsOpen,
    closeCreateNotebookModal,
    getParentPath,
    confirmCreateNotebook,
  } from '@stores/createNotebookModal.svelte';

  let itemName = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  const titleId = 'create-notebook-modal-title';
  const descriptionId = 'create-notebook-modal-description';

  $effect(() => {
    if (getIsOpen()) {
      itemName = '';
      requestAnimationFrame(() => {
        if (inputEl) {
          inputEl.focus();
          inputEl.select();
        }
      });
    }
  });

  function handleSubmit(): void {
    const trimmed = itemName.trim();
    if (trimmed) {
      confirmCreateNotebook(trimmed);
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function handleClose(): void {
    closeCreateNotebookModal();
  }

  let parentDisplay = $derived(
    getParentPath() ? ' in "' + getParentPath() + '"' : ''
  );
</script>

<Modal isOpen={getIsOpen()} onClose={handleClose} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">New Notebook{parentDisplay}</h3>
  <p id={descriptionId} class="modal-message">
    Enter a name for the new notebook.
  </p>
  <div class="modal-input-wrapper">
    <input
      class="modal-input"
      type="text"
      bind:value={itemName}
      bind:this={inputEl}
      onkeydown={handleKeydown}
      placeholder="Notebook name"
      aria-labelledby={titleId}
    />
  </div>
  <div class="modal-actions">
    <button class="btn-cancel" onclick={handleClose}>
      Cancel
    </button>
    <button class="btn-confirm" onclick={handleSubmit} disabled={!itemName.trim()}>
      Create
    </button>
  </div>
</Modal>

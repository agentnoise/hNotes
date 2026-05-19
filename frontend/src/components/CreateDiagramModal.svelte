<script lang="ts">
  import Modal from '@components/Modal.svelte';
  import {
    getIsOpen,
    closeCreateDiagramModal,
    getParentPath,
  } from '@stores/createDiagramModal.svelte';
  import { confirmCreateDiagram } from '@stores/createDiagramModal.svelte';

  let itemName = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  const titleId = 'create-diagram-modal-title';
  const descriptionId = 'create-diagram-modal-description';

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
      confirmCreateDiagram(trimmed);
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function handleClose(): void {
    closeCreateDiagramModal();
  }

  let parentDisplay = $derived(
    getParentPath() ? ' in "' + getParentPath() + '"' : ''
  );
</script>

<Modal isOpen={getIsOpen()} onClose={handleClose} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">New Diagram{parentDisplay}</h3>
  <p id={descriptionId} class="modal-message">
    Enter a name for the new diagram.
  </p>
  <div class="modal-input-wrapper">
    <input
      class="modal-input"
      type="text"
      bind:value={itemName}
      bind:this={inputEl}
      onkeydown={handleKeydown}
      placeholder="Diagram name"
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
<script lang="ts">
  import Modal from '@components/Modal.svelte';
  import {
    getIsOpen,
    closeCreateWhiteboardModal,
    getParentPath,
  } from '@stores/createWhiteboardModal.svelte';
  import { confirmCreateWhiteboard } from '@stores/createWhiteboardModal.svelte';

  let itemName = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  const titleId = 'create-whiteboard-modal-title';
  const descriptionId = 'create-whiteboard-modal-description';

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
      confirmCreateWhiteboard(trimmed);
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function handleClose(): void {
    closeCreateWhiteboardModal();
  }

  let parentDisplay = $derived(
    getParentPath() ? ' in "' + getParentPath() + '"' : ''
  );
</script>

<Modal isOpen={getIsOpen()} onClose={handleClose} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">New Whiteboard{parentDisplay}</h3>
  <p id={descriptionId} class="modal-message">
    Enter a name for the new whiteboard.
  </p>
  <div class="modal-input-wrapper">
    <input
      class="modal-input"
      type="text"
      bind:value={itemName}
      bind:this={inputEl}
      onkeydown={handleKeydown}
      placeholder="Whiteboard name"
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
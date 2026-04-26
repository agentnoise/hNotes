<script lang="ts">
  import {
    getMultiSelectedPaths,
    getMultiSelectionCount,
    clearMultiSelection,
  } from '@stores/multiSelect.svelte';
  import { batchTrash, batchMove } from '@api/client';
  import { refreshTree, getCurrentRootPath } from '@stores/fileTree.svelte';
  import { showToast } from '@stores/toast.svelte';

  let moving = $state(false);
  let showMoveModal = $state(false);
  let destination = $state('');

  async function handleTrash(): Promise<void> {
    const paths = getMultiSelectedPaths();
    if (paths.length === 0) return;

    try {
      const root = getCurrentRootPath() || undefined;
      const result = await batchTrash(paths, root);
      clearMultiSelection();
      await refreshTree();
      if (result.failed.length > 0) {
        showToast(`${result.failed.length} of ${paths.length} item(s) failed to trash.`);
      }
    } catch (err) {
      showToast('Failed to trash selected items.');
      console.error('Batch trash failed:', err);
    }
  }

  function openMoveModal(): void {
    destination = '';
    showMoveModal = true;
  }

  function cancelMove(): void {
    showMoveModal = false;
    destination = '';
  }

  async function handleMove(): Promise<void> {
    const paths = getMultiSelectedPaths();
    if (paths.length === 0 || !destination.trim()) return;

    moving = true;
    try {
      const root = getCurrentRootPath() || undefined;
      const result = await batchMove(paths, destination.trim(), root);
      clearMultiSelection();
      showMoveModal = false;
      destination = '';
      await refreshTree();
      if (result.failed.length > 0) {
        showToast(`${result.failed.length} of ${paths.length} item(s) failed to move.`);
      }
    } catch (err) {
      showToast('Failed to move selected items.');
      console.error('Batch move failed:', err);
    } finally {
      moving = false;
    }
  }

  function handleClear(): void {
    clearMultiSelection();
  }

  /** Focus trap: keep Tab cycling within the modal */
  function handleOverlayKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      cancelMove();
      return;
    }
    if (e.key !== 'Tab') return;

    const modal = document.getElementById('move-modal-dialog');
    if (!modal) return;

    const focusable = modal.querySelectorAll<HTMLElement>(
      'input, button, [tabindex]:not([tabindex="-1"])',
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  /** Auto-focus the destination input when modal opens */
  $effect(() => {
    if (showMoveModal) {
      // Use requestAnimationFrame to ensure the DOM has rendered
      requestAnimationFrame(() => {
        const input = document.getElementById('move-destination');
        if (input) input.focus();
      });
    }
  });
</script>

{#if getMultiSelectionCount() > 0}
  <div class="action-bar">
    <span class="count">{getMultiSelectionCount()} item{getMultiSelectionCount() !== 1 ? 's' : ''} selected</span>
    <div class="actions">
      <button class="action-btn trash-btn" onclick={handleTrash} title="Move to trash">
        🗑️ Trash
      </button>
      <button class="action-btn move-btn" onclick={openMoveModal} title="Move to folder">
        📂 Move to…
      </button>
      <button class="action-btn clear-btn" onclick={handleClear} title="Clear selection">
        ✕
      </button>
    </div>
  </div>
{/if}

{#if showMoveModal}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="modal-overlay" onclick={cancelMove} onkeydown={handleOverlayKeydown}>
    <div
      id="move-modal-dialog"
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-modal-title"
      onclick={(e) => e.stopPropagation()}
    >
      <h3 id="move-modal-title">Move {getMultiSelectionCount()} item{getMultiSelectionCount() !== 1 ? 's' : ''}</h3>
      <label class="label" for="move-destination">Destination folder path:</label>
      <input
        id="move-destination"
        type="text"
        bind:value={destination}
        placeholder="e.g. projects"
        onkeydown={(e) => { if (e.key === 'Enter') handleMove(); }}
      />
      <div class="modal-actions">
        <button class="btn btn-primary" onclick={handleMove} disabled={moving || !destination.trim()}>
          {moving ? 'Moving…' : 'Move'}
        </button>
        <button class="btn btn-secondary" onclick={cancelMove} disabled={moving}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .action-bar {
    position: sticky;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    background: var(--color-surface-secondary, #f9fafb);
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    z-index: 10;
    gap: 8px;
  }

  .count {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
    white-space: nowrap;
  }

  .actions {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .action-btn {
    background: none;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 4px;
    cursor: pointer;
    padding: 3px 8px;
    font-size: 12px;
    color: var(--color-text-primary, #374151);
    line-height: 1.3;
  }

  .action-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .trash-btn:hover {
    background: var(--color-danger-ghost-subtle, rgba(239, 68, 68, 0.1));
    color: var(--color-danger, #dc2626);
    border-color: var(--color-danger, #dc2626);
  }

  .clear-btn {
    padding: 3px 6px;
    font-size: 13px;
    font-weight: bold;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .clear-btn:hover {
    color: var(--color-text-primary, #374151);
  }

  .modal-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background: var(--color-overlay, rgba(0, 0, 0, 0.5));
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }

  .modal {
    background: var(--color-surface-primary, #ffffff);
    border-radius: 8px;
    padding: 20px;
    min-width: 320px;
    max-width: 420px;
    box-shadow: var(--shadow-modal, 0 8px 32px rgba(0, 0, 0, 0.2));
  }

  .modal h3 {
    margin: 0 0 12px 0;
    font-size: 16px;
    color: var(--color-text-heading, #111827);
  }

  .label {
    display: block;
    font-size: 13px;
    color: var(--color-text-secondary, #6b7280);
    margin-bottom: 4px;
  }

  input {
    width: 100%;
    padding: 6px 10px;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: 4px;
    font-size: 14px;
    color: var(--color-text-primary, #374151);
    background: var(--color-surface-primary, #ffffff);
    margin-bottom: 16px;
  }

  input:focus {
    outline: none;
    border-color: var(--color-border-focus, #3b82f6);
  }

  .modal-actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }

  .btn {
    padding: 6px 14px;
    border-radius: 4px;
    font-size: 13px;
    cursor: pointer;
    border: 1px solid var(--color-border-secondary, #d1d5db);
  }

  .btn-primary {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border-color: var(--color-interactive, #3b82f6);
  }

  .btn-primary:hover {
    background: var(--color-interactive-hover, #2563eb);
  }

  .btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-secondary {
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }

  .btn-secondary:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }
</style>
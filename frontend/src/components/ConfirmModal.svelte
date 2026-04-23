<script lang="ts">
  import Modal from './Modal.svelte';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Dialog title */
    title: string;
    /** Dialog message */
    message: string;
    /** Callback when user confirms */
    onConfirm: () => void;
    /** Callback when user cancels */
    onCancel: () => void;
    /** Custom confirm button label (default: "Confirm") */
    confirmLabel?: string;
    /** Custom cancel button label (default: "Cancel") */
    cancelLabel?: string;
    /** Whether the confirm action is destructive (shows red button) */
    destructive?: boolean;
  }

  let {
    isOpen,
    title,
    message,
    onConfirm,
    onCancel,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    destructive = false,
  }: Props = $props();

  /** Unique IDs for ARIA attributes */
  const titleId = 'confirm-modal-title';
  const descriptionId = 'confirm-modal-description';
</script>

<Modal {isOpen} onClose={onCancel} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">{title}</h3>
  <p id={descriptionId} class="modal-message">{message}</p>
  <div class="modal-actions">
    <button class="btn-cancel" onclick={onCancel}>
      {cancelLabel}
    </button>
    <button class={destructive ? 'btn-danger' : 'btn-confirm'} onclick={onConfirm}>
      {confirmLabel}
    </button>
  </div>
</Modal>

<style>
  .modal-title {
    margin: 0 0 12px;
    font-size: 18px;
    color: var(--color-text-primary, #374151);
  }

  .modal-message {
    margin: 0 0 20px;
    font-size: 14px;
    color: var(--color-text-secondary, #6b7280);
    line-height: 1.5;
  }

  .modal-actions {
    display: flex;
    gap: 10px;
    justify-content: flex-end;
  }

  .btn-cancel {
    background: var(--color-interactive-muted, #e5e7eb);
    color: var(--color-interactive-muted-fg, #374151);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .btn-cancel:hover {
    background: var(--color-interactive-muted-hover, #d1d5db);
  }

  .btn-confirm {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .btn-confirm:hover {
    background: var(--color-interactive-hover, #2563eb);
  }

  .btn-danger {
    background: var(--color-danger-bright, #ef4444);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .btn-danger:hover {
    background: var(--color-danger, #dc2626);
  }
</style>

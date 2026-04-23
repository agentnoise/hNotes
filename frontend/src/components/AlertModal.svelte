<script lang="ts">
  import Modal from './Modal.svelte';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Dialog title */
    title: string;
    /** Dialog message */
    message: string;
    /** Callback when user dismisses the alert */
    onClose: () => void;
    /** Label for the close button (default: "OK") */
    closeLabel?: string;
  }

  let {
    isOpen,
    title,
    message,
    onClose,
    closeLabel = 'OK',
  }: Props = $props();

  /** Unique IDs for ARIA attributes */
  const titleId = 'alert-modal-title';
  const descriptionId = 'alert-modal-description';
</script>

<Modal {isOpen} {onClose} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">{title}</h3>
  <p id={descriptionId} class="modal-message">{message}</p>
  <div class="modal-actions">
    <button class="btn-confirm" onclick={onClose}>
      {closeLabel}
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
</style>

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

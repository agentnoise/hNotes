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

<script lang="ts">
  import Modal from './Modal.svelte';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Dialog title */
    title: string;
    /** Dialog message */
    message: string;
    /** Default value for the input (pre-selected for easy replacement) */
    defaultValue?: string;
    /** Callback when user submits */
    onSubmit: (value: string) => void;
    /** Callback when user cancels */
    onCancel: () => void;
    /** Placeholder text for the input */
    placeholder?: string;
    /** Label for the submit button (default: "OK") */
    submitLabel?: string;
    /** Label for the cancel button (default: "Cancel") */
    cancelLabel?: string;
    /** Optional callback when user clicks the "Remove" button.
     *  When provided, a destructive remove button is shown. */
    onRemove?: () => void;
    /** Label for the remove button (default: "Remove") */
    removeLabel?: string;
  }

  let {
    isOpen,
    title,
    message,
    defaultValue = '',
    onSubmit,
    onCancel,
    placeholder = '',
    submitLabel = 'OK',
    cancelLabel = 'Cancel',
    onRemove,
    removeLabel = 'Remove',
  }: Props = $props();

  /** Unique IDs for ARIA attributes */
  const titleId = 'prompt-modal-title';
  const descriptionId = 'prompt-modal-description';
  const inputId = 'prompt-modal-input';

  /** Current input value */
  let inputValue = $state('');

  /** Reference to the input element for focus and selection */
  let inputEl: HTMLInputElement | null = $state(null);

  // Sync inputValue with defaultValue when modal opens
  $effect(() => {
    if (isOpen) {
      inputValue = defaultValue;
      // Select all text after DOM renders to allow easy replacement
      requestAnimationFrame(() => {
        if (inputEl) {
          inputEl.focus();
          inputEl.select();
        }
      });
    }
  });

  function handleSubmit(): void {
    const trimmed = inputValue.trim();
    if (trimmed) {
      onSubmit(trimmed);
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }
</script>

<Modal {isOpen} onClose={onCancel} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">{title}</h3>
  <p id={descriptionId} class="modal-message">{message}</p>
  <div class="modal-input-wrapper">
    <input
      id={inputId}
      class="modal-input"
      type="text"
      bind:value={inputValue}
      bind:this={inputEl}
      onkeydown={handleKeydown}
      {placeholder}
      aria-labelledby={titleId}
    />
  </div>
  <div class="modal-actions">
    {#if onRemove}
      <button class="btn-danger" onclick={onRemove}>
        {removeLabel}
      </button>
      <div class="modal-actions__spacer"></div>
    {/if}
    <button class="btn-cancel" onclick={onCancel}>
      {cancelLabel}
    </button>
    <button class="btn-confirm" onclick={handleSubmit}>
      {submitLabel}
    </button>
  </div>
</Modal>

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

  <style>
  .modal-title {
    margin: 0 0 12px;
    font-size: 18px;
    color: var(--color-text-primary, #374151);
  }

  .modal-message {
    margin: 0 0 16px;
    font-size: 14px;
    color: var(--color-text-secondary, #6b7280);
    line-height: 1.5;
  }

  .modal-input-wrapper {
    margin-bottom: 20px;
  }

  .modal-input {
    width: 100%;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: 6px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
    box-sizing: border-box;
  }

  .modal-input:focus {
    border-color: var(--color-border-focus, #3b82f6);
    box-shadow: var(--shadow-focus-ring, 0 0 0 2px rgba(59, 130, 246, 0.1));
  }

  .modal-actions {
    display: flex;
    gap: 10px;
    justify-content: flex-end;
    align-items: center;
  }

  .modal-actions__spacer {
    flex: 1;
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

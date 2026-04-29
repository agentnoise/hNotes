<script lang="ts">
  import Modal from './Modal.svelte';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Type of item to create: 'note' or 'folder' */
    type: 'note' | 'folder';
    /** Parent path for the new item (null = root) */
    parentPath: string | null;
    /** Callback when user confirms creation */
    onCreate: (name: string) => void;
    /** Callback when user cancels */
    onCancel: () => void;
  }

  let {
    isOpen,
    type,
    parentPath,
    onCreate,
    onCancel,
  }: Props = $props();

  /** Unique IDs for ARIA attributes */
  const titleId = 'create-item-modal-title';
  const descriptionId = 'create-item-modal-description';
  const inputId = 'create-item-modal-input';

  /** Default name based on type */
  let defaultName = $derived(type === 'note' ? 'Untitled.md' : 'New Folder');

  /** Current input value */
  let inputValue = $state('');

  /** Reference to the input element for focus and selection */
  let inputEl: HTMLInputElement | null = $state(null);

  // Sync inputValue with default name when modal opens
  $effect(() => {
    if (isOpen) {
      inputValue = defaultName;
      // Select all text after DOM renders to allow easy replacement
      requestAnimationFrame(() => {
        if (inputEl) {
          inputEl.focus();
          inputEl.select();
        }
      });
    }
  });

  /** Ensure notes have .md extension */
  function processName(name: string): string {
    if (type === 'note' && !name.endsWith('.md')) {
      return name + '.md';
    }
    return name;
  }

  function handleSubmit(): void {
    const trimmed = inputValue.trim();
    if (trimmed) {
      onCreate(processName(trimmed));
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  /** Human-readable label for the type */
  let typeLabel = $derived(type === 'note' ? 'Note' : 'Folder');

  /** Parent path display */
  let parentDisplay = $derived(
    parentPath ? ' in "' + parentPath + '"' : ''
  );
</script>

<Modal {isOpen} onClose={onCancel} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">Create {typeLabel}{parentDisplay}</h3>
  <p id={descriptionId} class="modal-message">
    Enter a name for the new {typeLabel.toLowerCase()}.
  </p>
  <div class="modal-input-wrapper">
    <input
      id={inputId}
      class="modal-input"
      type="text"
      bind:value={inputValue}
      bind:this={inputEl}
      onkeydown={handleKeydown}
      placeholder={type === 'note' ? 'Note name (e.g., My Note.md)' : 'Folder name'}
      aria-labelledby={titleId}
    />
  </div>
  <div class="modal-actions">
    <button class="btn-cancel" onclick={onCancel}>
      Cancel
    </button>
    <button class="btn-confirm" onclick={handleSubmit}>
      Create {typeLabel}
    </button>
  </div>
</Modal>

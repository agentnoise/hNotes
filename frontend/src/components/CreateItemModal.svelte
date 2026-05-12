<script lang="ts">
  import Modal from './Modal.svelte';
  import {
    getNoteTemplates,
    getFolderTemplates,
    fetchTemplates,
  } from '@stores/templates.svelte';
  import type { TemplateEntry } from '@app-types/index';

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
    /** Currently selected template (null = no template) */
    selectedTemplate?: TemplateEntry | null;
    /** Callback when a template is selected */
    onTemplateSelect?: (template: TemplateEntry | null) => void;
  }

  let {
    isOpen,
    type,
    parentPath,
    onCreate,
    onCancel,
    selectedTemplate = null,
    onTemplateSelect,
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

  let templateList = $derived(type === 'note' ? getNoteTemplates() : getFolderTemplates());

  // Sync inputValue with default name when modal opens; fetch templates
  $effect(() => {
    if (isOpen) {
      inputValue = defaultName;
      fetchTemplates().catch(() => {});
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

  function handleTemplateClick(template: TemplateEntry): void {
    if (onTemplateSelect) {
      onTemplateSelect(template === selectedTemplate ? null : template);
    }
    let name = template.name;
    if (type === 'note' && !name.endsWith('.md')) {
      name += '.md';
    }
    inputValue = name;
    requestAnimationFrame(() => {
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    });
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

  {#if templateList.length > 0}
    <div class="template-section">
      <label class="modal-label">Templates</label>
      <div class="template-list">
        {#each templateList as template}
          <button
            class="template-item"
            class:template-item-selected={selectedTemplate?.path === template.path}
            onclick={() => handleTemplateClick(template)}
            title="Create from template: {template.name}"
          >
            {template.name}
          </button>
        {/each}
      </div>
    </div>
  {/if}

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

<style>
  .template-section {
    margin-bottom: 12px;
  }

  .template-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .template-item {
    background: var(--color-surface-secondary, #f9fafb);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 13px;
    cursor: pointer;
    transition: all 0.15s ease;
    color: var(--color-text-primary, #374151);
  }

  .template-item:hover {
    border-color: var(--color-interactive, #3b82f6);
    background: var(--color-interactive-subtle, #eff6ff);
  }

  .template-item-selected {
    border-color: var(--color-interactive, #3b82f6);
    background: var(--color-interactive-subtle, #eff6ff);
    font-weight: 500;
  }
</style>
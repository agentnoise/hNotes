<script lang="ts">
  import Modal from './Modal.svelte';
  import {
    getNoteTemplates,
    getFolderTemplates,
    fetchTemplates,
  } from '@stores/templates.svelte';
  import { getError as getTemplateError } from '@stores/templates.svelte';
  import type { TemplateEntry } from '@app-types/index';
  import type { NoteSubtype } from '@stores/createItemModal.svelte';
  import FileText from 'lucide-svelte/icons/file-text';
  import Book from 'lucide-svelte/icons/book';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Type of item to create: 'note' or 'folder' */
    type: 'note' | 'folder';
    /** §59 — for note creation, picks Markdown (.md) vs Handwritten
     *  (.wnote). Ignored when type === 'folder'. */
    noteSubtype: NoteSubtype;
    setNoteSubtype: (next: NoteSubtype) => void;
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
    noteSubtype,
    setNoteSubtype,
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

  /** Default name based on type + subtype. Handwritten notes don't
   *  carry the `.md` suffix since the backend stamps `.wnote`. */
  let defaultName = $derived(
    type === 'note'
      ? noteSubtype === 'handwritten'
        ? 'Untitled'
        : 'Untitled.md'
      : 'New Folder'
  );

  /** Current input value */
  let inputValue = $state('');

  /** Reference to the input element for focus and selection */
  let inputEl: HTMLInputElement | null = $state(null);

  let templateList = $derived(type === 'note' ? getNoteTemplates() : getFolderTemplates());

  let templateLoadError = $state<string | null>(null);

  // Sync inputValue with default name when modal opens; fetch templates
  $effect(() => {
    if (isOpen) {
      inputValue = defaultName;
      templateLoadError = null;
      fetchTemplates().catch(() => {
        templateLoadError = getTemplateError() ?? 'Failed to load templates';
      });
      requestAnimationFrame(() => {
        if (inputEl) {
          inputEl.focus();
          inputEl.select();
        }
      });
    }
  });

  /** Ensure markdown notes have the .md extension; handwritten notes
   *  pass through untouched (the backend adds .wnote). */
  function processName(name: string): string {
    if (type === 'note' && noteSubtype === 'markdown' && !name.endsWith('.md')) {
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

  {#if type === 'note'}
    <!-- §59 — Markdown vs Handwritten picker. Markdown produces the
         standard .md flow; Handwritten creates a .wnote restricted
         whiteboard. The control swaps inputValue to the new default
         so the user doesn't get stuck with "Untitled.md" after
         flipping to Handwritten. -->
    <div class="subtype-group" role="radiogroup" aria-label="Note type">
      <button
        type="button"
        class="subtype-btn"
        class:subtype-btn-active={noteSubtype === 'markdown'}
        aria-pressed={noteSubtype === 'markdown'}
        onclick={() => {
          setNoteSubtype('markdown');
          inputValue = 'Untitled.md';
        }}
      ><FileText size={14} strokeWidth={1.75} /> Markdown</button>
      <button
        type="button"
        class="subtype-btn"
        class:subtype-btn-active={noteSubtype === 'handwritten'}
        aria-pressed={noteSubtype === 'handwritten'}
        onclick={() => {
          setNoteSubtype('handwritten');
          inputValue = 'Untitled';
        }}
      ><Book size={14} strokeWidth={1.75} /> Handwritten</button>
    </div>
  {/if}

  {#if templateLoadError}
    <p class="template-load-error" role="alert">{templateLoadError}</p>
  {/if}

  {#if templateList.length > 0 && !(type === 'note' && noteSubtype === 'handwritten')}
    <div class="template-section">
      <label class="modal-label">Templates</label>
      <div class="template-list">
        {#each templateList as template}
          <button
            class="template-item"
            class:template-item-selected={selectedTemplate?.path === template.path}
            aria-pressed={selectedTemplate?.path === template.path}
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
      placeholder={type === 'note'
        ? noteSubtype === 'handwritten' ? 'Note name' : 'Note name (e.g., My Note.md)'
        : 'Folder name'}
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
  /* §59 — Markdown / Handwritten subtype picker. Stacks horizontally
     above the templates list when the user is creating a note. */
  .subtype-group {
    display: flex;
    gap: 6px;
    margin: 0 0 12px;
  }
  .subtype-btn {
    flex: 1;
    padding: 8px 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 13px;
    text-align: center;
  }
  .subtype-btn:hover { background: var(--color-surface-hover); }
  .subtype-btn-active {
    background: var(--color-primary);
    color: var(--color-text-inverse);
    border-color: var(--color-primary);
  }
</style>
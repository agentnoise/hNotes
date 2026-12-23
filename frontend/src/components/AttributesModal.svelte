<script lang="ts">
  /**
   * AttributesModal — a modal for inspecting and editing YAML frontmatter
   * key-value pairs for the current note.
   *
   * Wraps Modal.svelte for consistent overlay, focus-trap, and animations.
   * The open/close state is read reactively from the attributesModal store
   * via $derived and passed to Modal.svelte as a prop.
   *
   * Displays all frontmatter keys (except `banner`) with their current values
   * in editable fields. The `tags` key is displayed as comma-separated text
   * (no brackets) and saved via setTagsInFrontmatter. Supports adding new
   * attributes and removing existing ones.
   *
   * On save, all frontmatter changes are applied via setFrontmatterKey /
   * removeFrontmatterKey / setTagsInFrontmatter and the note is saved via
   * setEditorContent.
   */

  import { untrack } from 'svelte';
  import Modal from './Modal.svelte';
  import X from 'lucide-svelte/icons/x';
  import { parseFrontmatter, setFrontmatterKey, removeFrontmatterKey, setTagsInFrontmatter, extractTags } from '@utils/frontmatter';
  import {
    getEditingPath,
    getEditorContent,
    setEditorContent,
  } from '@stores/noteEditor.svelte';
  import { getActiveTab } from '@stores/tabs.svelte';
  import {
    getIsOpen,
    getTargetPath,
    closeAttributesModal,
  } from '@stores/attributesModal.svelte';

  interface AttributeEntry {
    id: number;
    key: string;
    value: string;
    isNew: boolean;
  }

  // Opened for a given note: wait until the editor holds it.
  let targetPath = $derived(getTargetPath());
  let isOpen = $derived(getIsOpen() && (targetPath === null || targetPath === getEditingPath()));

  // The user went to another note while it was loading (or it failed to load).
  $effect(() => {
    if (targetPath !== null && getActiveTab() !== targetPath) closeAttributesModal();
  });

  let nextEntryId = $state(1);
  let entries = $state<AttributeEntry[]>([]);
  let removedKeys = $state<Set<string>>(new Set());

  const titleId = 'attributes-modal-title';
  const descriptionId = 'attributes-modal-description';

  function loadEntries(): void {
    const content = getEditorContent();
    const fm = parseFrontmatter(content);
    if (fm) {
      entries = Object.entries(fm)
        .filter(([key]) => key !== 'banner')
        .map(([key, value]) => {
          let displayValue = value;
          if (key === 'tags') {
            const tagsArray = extractTags(content);
            displayValue = tagsArray.join(', ');
          }
          return {
            id: nextEntryId++,
            key,
            value: displayValue,
            isNew: false,
          };
        });
    } else {
      entries = [];
    }
    removedKeys = new Set();
  }

  function addAttribute(): void {
    entries = [...entries, { id: nextEntryId++, key: '', value: '', isNew: true }];
  }

  function removeKey(id: number): void {
    const entry = entries.find(e => e.id === id);
    if (!entry) return;
    if (!entry.isNew) {
      removedKeys = new Set([...removedKeys, entry.key]);
    }
    entries = entries.filter(e => e.id !== id);
  }

  function updateEntryValue(id: number, newValue: string): void {
    entries = entries.map(e => e.id === id ? { ...e, value: newValue } : e);
  }

  function updateEntryKey(id: number, newKey: string): void {
    entries = entries.map(e => e.id === id ? { ...e, key: newKey } : e);
  }

  function handleSave(): void {
    let content = getEditorContent();

    for (const key of removedKeys) {
      content = removeFrontmatterKey(content, key);
    }

    for (const entry of entries) {
      const value = entry.value.trim();
      if (entry.key === 'tags') {
        const tags = value.split(',').map((t: string) => t.trim()).filter((t: string) => t.length > 0);
        content = setTagsInFrontmatter(content, tags);
      } else {
        if (value) {
          content = setFrontmatterKey(content, entry.key, value);
        } else {
          content = removeFrontmatterKey(content, entry.key);
        }
      }
    }

    setEditorContent(content);
    closeAttributesModal();
  }

  function handleCancel(): void {
    closeAttributesModal();
  }

  // Load entries when modal opens. Use untrack() so loadEntries()
  // does NOT create a reactive dependency on editorContent.
  $effect(() => {
    if (isOpen) {
      untrack(() => loadEntries());
    }
  });

  const canSave = $derived(
    entries.every(e => e.key.trim().length > 0) &&
    (function () {
      const keys = entries.map(e => e.key.trim());
      return keys.length === new Set(keys).size;
    })()
  );
</script>

<Modal isOpen={isOpen} onClose={closeAttributesModal} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">Attributes</h3>
  <p id={descriptionId} class="modal-description">
    Edit the frontmatter key-value pairs for this note. Changes are saved when you click "Save".
  </p>

  <div class="attributes-list">
    {#if entries.length === 0}
      <p class="attributes-empty">This note has no frontmatter attributes.</p>
      <p class="attributes-empty-note">Keys with empty values are not displayed.</p>
    {/if}

    {#each entries as entry (entry.id)}
      <div class="attribute-row">
        {#if entry.key === 'tags'}
          <label class="attribute-key">tags</label>
          <input
            class="modal-input attribute-value"
            type="text"
            value={entry.value}
            oninput={(e) => { updateEntryValue(entry.id, (e.target as HTMLInputElement).value); }}
            placeholder="design, ideas, project"
            aria-label="tags value"
          />
        {:else}
          <input
            class="modal-input attribute-key-input"
            type="text"
            value={entry.key}
            disabled={!entry.isNew}
            oninput={(e) => { updateEntryKey(entry.id, (e.target as HTMLInputElement).value); }}
            placeholder="key"
            aria-label="{entry.key || 'New'} key"
          />
          <input
            class="modal-input attribute-value"
            type="text"
            value={entry.value}
            oninput={(e) => { updateEntryValue(entry.id, (e.target as HTMLInputElement).value); }}
            placeholder="value"
            aria-label="{entry.key || 'New'} value"
          />
        {/if}
        <button
          class="attribute-remove-btn"
          onclick={() => removeKey(entry.id)}
          title="Remove attribute"
          aria-label="Remove {entry.key || 'new'} attribute"
        >
          <X size={13} strokeWidth={2} />
        </button>
      </div>
    {/each}
  </div>

  <div class="attribute-add-section">
    <button
      class="btn-add-attribute"
      onclick={addAttribute}
      title="Add new attribute"
      aria-label="Add new attribute"
    >
      + Add Attribute
    </button>
  </div>

  <div class="modal-actions">
    <button class="btn-cancel" onclick={handleCancel}>Cancel</button>
    <button class="btn-confirm" onclick={handleSave} disabled={!canSave}>Save</button>
  </div>
</Modal>

<style>
  .modal-description {
    margin: 0 0 16px;
    font-size: 14px;
    color: var(--color-text-secondary);
    line-height: 1.5;
  }

  .attributes-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 16px;
    max-height: 40vh;
    overflow-y: auto;
  }

  .attributes-empty {
    color: var(--color-text-tertiary);
    font-size: 14px;
    font-style: italic;
    margin: 0;
  }

  .attributes-empty-note {
    color: var(--color-text-tertiary);
    font-size: 12px;
    margin: 4px 0 0;
  }

  .attribute-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .attribute-key {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
    width: 120px;
    flex-shrink: 0;
    padding: 6px 8px;
    background: var(--color-surface-tertiary);
    border-radius: var(--border-radius-sm);
  }

  .attribute-key-input {
    width: 120px;
    flex-shrink: 0;
  }

  .attribute-value {
    flex: 1;
    min-width: 0;
  }

  .attribute-remove-btn {
    background: none;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    padding: 4px 6px;
    font-size: 14px;
    border-radius: var(--border-radius-sm);
    flex-shrink: 0;
    transition: color 0.15s ease, background-color 0.15s ease;
  }

  .attribute-remove-btn:hover {
    color: var(--color-danger);
    background: var(--color-danger-light);
  }

  .attribute-add-section {
    padding-top: 8px;
    border-top: 1px solid var(--color-border-secondary);
    margin-bottom: 16px;
  }

  .btn-add-attribute {
    background: var(--color-interactive);
    color: var(--color-text-inverse);
    border: none;
    border-radius: var(--border-radius-md);
    padding: 6px 14px;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .btn-add-attribute:hover {
    background: var(--color-interactive-hover);
  }
</style>
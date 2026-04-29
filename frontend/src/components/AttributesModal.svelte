<script lang="ts">
  /**
   * AttributesModal — a modal for inspecting and editing YAML frontmatter
   * key-value pairs for the current note.
   *
   * Displays all frontmatter keys with their current values in editable fields.
   * Supports adding new keys and removing existing ones. The `tags` key renders
   * as a read-only label with comma-separated editing (editing tags is done
   * via the TagsEditor). The `banner` key renders as a read-only display with
   * a hint to use the BannerImagePicker.
   *
   * On save, all frontmatter changes are applied via setFrontmatterKey /
   * removeFrontmatterKey and the note is saved via setEditorContent.
   *
   * Props:
   *   isOpen — whether the modal is open
   *   onClose — callback to close the modal
   */

  import Modal from './Modal.svelte';
  import { parseFrontmatter, setFrontmatterKey, removeFrontmatterKey, setTagsInFrontmatter } from '@utils/frontmatter';
  import {
    getEditorContent,
    setEditorContent,
  } from '@stores/noteEditor.svelte';

  /** Entry type with a stable unique ID for {#each} keying */
  interface AttributeEntry {
    /** Stable unique ID for Svelte {#each} keying */
    id: number;
    /** Frontmatter key name */
    key: string;
    /** Frontmatter value as string */
    value: string;
    /** Whether this entry was added in the current edit session */
    isNew: boolean;
  }

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Callback to close the modal */
    onClose: () => void;
  }

  let { isOpen, onClose }: Props = $props();

  /** Auto-incrementing counter for stable entry IDs */
  let nextEntryId = $state(1);

  /** Local copy of frontmatter keys and values for editing */
  let entries = $state<AttributeEntry[]>([]);

  /** Track which keys have been removed during this edit session */
  let removedKeys = $state<Set<string>>(new Set());

  /** Track the new key name being entered */
  let newKeyName = $state('');

  /** Track the new key value being entered */
  let newKeyValue = $state('');

  /** Duplicate key error message for inline validation */
  let duplicateKeyError = $state('');

  /** Unique IDs for ARIA attributes */
  const titleId = 'attributes-modal-title';
  const descriptionId = 'attributes-modal-description';

  /** Whether the new key name would create a duplicate */
  function isNewKeyDuplicate(): boolean {
    const key = newKeyName.trim();
    if (!key) return false;
    return entries.some(e => e.key === key);
  }

  /** Parse the editor content and populate entries */
  function loadEntries(): void {
    const content = getEditorContent();
    const fm = parseFrontmatter(content);
    if (fm) {
      entries = Object.entries(fm).map(([key, value]) => ({
        id: nextEntryId++,
        key,
        value,
        isNew: false,
      }));
    } else {
      entries = [];
    }
    removedKeys = new Set();
    newKeyName = '';
    newKeyValue = '';
    duplicateKeyError = '';
  }

  /** Add a new key-value pair */
  function addKey(): void {
    const key = newKeyName.trim();
    const value = newKeyValue.trim();
    if (!key) return;

    // P1-001: Prevent duplicate keys
    if (entries.some(e => e.key === key)) {
      duplicateKeyError = `Key "${key}" already exists`;
      return;
    }

    entries = [...entries, { id: nextEntryId++, key, value, isNew: true }];
    newKeyName = '';
    newKeyValue = '';
    duplicateKeyError = '';
  }

  /** Remove a key by index */
  function removeKey(id: number): void {
    const entry = entries.find(e => e.id === id);
    if (!entry) return;
    if (!entry.isNew) {
      removedKeys = new Set([...removedKeys, entry.key]);
    }
    entries = entries.filter(e => e.id !== id);
  }

  /** Update an entry's value by ID using array replacement (P1-002) */
  function updateEntryValue(id: number, newValue: string): void {
    entries = entries.map(e => e.id === id ? { ...e, value: newValue } : e);
  }

  /** Update an entry's key by ID using array replacement (P1-002) */
  function updateEntryKey(id: number, newKey: string): void {
    entries = entries.map(e => e.id === id ? { ...e, key: newKey } : e);
  }

  /** Save all changes to the note content */
  function handleSave(): void {
    let content = getEditorContent();

    // Remove keys that were deleted
    for (const key of removedKeys) {
      content = removeFrontmatterKey(content, key);
    }

    // Update or add keys (skip tags — handle separately, skip banner — read-only)
    for (const entry of entries) {
      const value = entry.value.trim();
      if (entry.key === 'tags') {
        // Tags are stored as inline YAML arrays
        if (value.startsWith('[')) {
          content = setFrontmatterKey(content, 'tags', value);
        } else {
          // Comma-separated string → convert to inline array
          const tags = value.split(',').map((t: string) => t.trim()).filter((t: string) => t.length > 0);
          content = setTagsInFrontmatter(content, tags);
        }
      } else if (entry.key === 'banner') {
        // Banner is read-only in this modal; skip saving changes to it
        // (banner should be changed via BannerImagePicker)
        continue;
      } else {
        if (value) {
          content = setFrontmatterKey(content, entry.key, value);
        } else {
          // Empty value → remove the key
          content = removeFrontmatterKey(content, entry.key);
        }
      }
    }

    setEditorContent(content);
    onClose();
  }

  /** Cancel and close */
  function handleCancel(): void {
    onClose();
  }

  // Reload entries when modal opens
  $effect(() => {
    if (isOpen) {
      loadEntries();
    }
  });

  /** Whether the save button should be enabled (P2-004) */
  const canSave = $derived(
    // No entries with empty key names
    entries.every(e => e.key.trim().length > 0) &&
    // No duplicate keys among entries
    (function () {
      const keys = entries.map(e => e.key.trim());
      return keys.length === new Set(keys).size;
    })()
  );
</script>

<Modal {isOpen} onClose={handleCancel} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">Attributes</h3>
  <p id={descriptionId} class="modal-description">
    Edit the frontmatter key-value pairs for this note. Changes are saved when you click "Save".
  </p>

  <div class="attributes-list">
    {#if entries.length === 0 && !newKeyName}
      <p class="attributes-empty">This note has no frontmatter attributes.</p>
      <p class="attributes-empty-note">Keys with empty values are not displayed.</p>
    {/if}

    {#each entries as entry (entry.id)}
      <div class="attribute-row">
        {#if entry.key === 'tags'}
          <!-- Tags key: show read-only label, editable as comma-separated -->
          <label class="attribute-key">tags</label>
          <input
            class="modal-input attribute-value"
            type="text"
            value={entry.value}
            oninput={(e) => { updateEntryValue(entry.id, (e.target as HTMLInputElement).value); }}
            placeholder="design, ideas, project"
            aria-label="tags value"
          />
        {:else if entry.key === 'banner'}
          <!-- Banner key (P2-003): read-only display with hint -->
          <label class="attribute-key">banner</label>
          <span class="attribute-value-readonly" title={entry.value}>
            {entry.value || '(not set)'}
          </span>
          <span class="attribute-hint">Use the banner image picker to change this value.</span>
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
          aria-label="Remove {entry.key} attribute"
        >
          ✕
        </button>
      </div>
    {/each}
  </div>

  <!-- Add new key section -->
  <div class="attribute-add-row">
    <input
      class="modal-input attribute-key-input"
      type="text"
      placeholder="New key"
      bind:value={newKeyName}
      onkeydown={(e) => { if (e.key === 'Enter' && newKeyName.trim() && !isNewKeyDuplicate()) { addKey(); } }}
      aria-label="New key"
    />
    <input
      class="modal-input attribute-value"
      type="text"
      placeholder="New value"
      bind:value={newKeyValue}
      onkeydown={(e) => { if (e.key === 'Enter' && newKeyName.trim() && !isNewKeyDuplicate()) { addKey(); } }}
      aria-label="New value"
    />
    <button
      class="attribute-add-btn"
      onclick={addKey}
      disabled={!newKeyName.trim() || isNewKeyDuplicate()}
      title="Add new attribute"
      aria-label="Add new attribute"
    >
      +
    </button>
  </div>
  {#if duplicateKeyError}
    <p class="attribute-error">{duplicateKeyError}</p>
  {/if}

  <div class="modal-actions">
    <button class="btn-cancel" onclick={handleCancel}>Cancel</button>
    <button class="btn-confirm" onclick={handleSave} disabled={!canSave}>Save</button>
  </div>
</Modal>

<style>
  .modal-description {
    margin: 0 0 16px;
    font-size: 14px;
    color: var(--color-text-secondary, #6b7280);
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
    color: var(--color-text-tertiary, #9ca3af);
    font-size: 14px;
    font-style: italic;
    margin: 0;
  }

  .attributes-empty-note {
    color: var(--color-text-tertiary, #9ca3af);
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
    color: var(--color-text-primary, #374151);
    min-width: 80px;
    padding: 6px 8px;
    background: var(--color-surface-tertiary, #f3f4f6);
    border-radius: 4px;
  }

  .attribute-key-input {
    min-width: 100px;
    flex-shrink: 0;
  }

  .attribute-value {
    flex: 1;
    min-width: 0;
  }

  .attribute-value-readonly {
    font-size: 13px;
    color: var(--color-text-secondary, #6b7280);
    padding: 6px 8px;
    background: var(--color-surface-tertiary, #f3f4f6);
    border-radius: 4px;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .attribute-hint {
    font-size: 11px;
    color: var(--color-text-tertiary, #9ca3af);
    font-style: italic;
    flex-shrink: 0;
  }

  .attribute-remove-btn {
    background: none;
    border: none;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    padding: 4px 6px;
    font-size: 14px;
    border-radius: 4px;
    flex-shrink: 0;
    transition: color 0.15s ease, background-color 0.15s ease;
  }

  .attribute-remove-btn:hover {
    color: var(--color-danger, #dc2626);
    background: var(--color-danger-light, #fef2f2);
  }

  .attribute-add-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--color-border-secondary, #d1d5db);
  }

  .attribute-add-btn {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    border-radius: 4px;
    width: 32px;
    height: 32px;
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 0.15s ease;
  }

  .attribute-add-btn:hover {
    background: var(--color-interactive-hover, #2563eb);
  }

  .attribute-add-btn:disabled {
    background: var(--color-interactive-muted, #e5e7eb);
    color: var(--color-text-tertiary, #9ca3af);
    cursor: not-allowed;
  }

  .attribute-error {
    color: var(--color-danger, #dc2626);
    font-size: 12px;
    margin: 4px 0 0;
  }
</style>
<script lang="ts">
  /**
   * AttributesModal — a modal for inspecting and editing YAML frontmatter
   * key-value pairs for the current note.
   *
   * Renders its own overlay and dialog directly (does not wrap Modal.svelte)
   * to ensure store reactivity works correctly — the open/close state is
   * read from the attributesModal store via $derived, so there is zero prop
   * indirection.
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
  import { parseFrontmatter, setFrontmatterKey, removeFrontmatterKey, setTagsInFrontmatter, extractTags } from '@utils/frontmatter';
  import {
    getEditorContent,
    setEditorContent,
  } from '@stores/noteEditor.svelte';
  import {
    getIsOpen,
    closeAttributesModal,
  } from '@stores/attributesModal.svelte';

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

  /** Whether the modal is open (read reactively from store) */
  let isOpen = $derived(getIsOpen());

  /** Auto-incrementing counter for stable entry IDs */
  let nextEntryId = $state(1);

  /** Local copy of frontmatter keys and values for editing */
  let entries = $state<AttributeEntry[]>([]);

  /** Track which keys have been removed during this edit session */
  let removedKeys = $state<Set<string>>(new Set());

  /** Reference to the dialog element for focus trapping */
  let dialogEl: HTMLDivElement | null = $state(null);

  /** Previously focused element to restore focus on close */
  let previouslyFocusedEl: HTMLElement | null = null;

  /** Focusable elements within the modal */
  let focusableEls: HTMLElement[] = [];

  /** Unique IDs for ARIA attributes */
  const titleId = 'attributes-modal-title';
  const descriptionId = 'attributes-modal-description';

  /** Find all focusable elements within the modal */
  function getFocusableElements(): HTMLElement[] {
    if (!dialogEl) return [];
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');
    return Array.from(dialogEl.querySelectorAll(selector));
  }

  /** Parse the editor content and populate entries.
   *  Filters out `banner` (managed by BannerImagePicker).
   *  For `tags`, displays as comma-separated text (no brackets). */
  function loadEntries(): void {
    const content = getEditorContent();
    const fm = parseFrontmatter(content);
    if (fm) {
      entries = Object.entries(fm)
        .filter(([key]) => key !== 'banner')
        .map(([key, value]) => {
          let displayValue = value;
          if (key === 'tags') {
            // Use extractTags to parse the raw value into an array,
            // then join as comma-separated text for user-friendly display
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

  /** Add a new empty entry for the user to fill in */
  function addAttribute(): void {
    entries = [...entries, { id: nextEntryId++, key: '', value: '', isNew: true }];
  }

  /** Remove a key by entry ID */
  function removeKey(id: number): void {
    const entry = entries.find(e => e.id === id);
    if (!entry) return;
    if (!entry.isNew) {
      removedKeys = new Set([...removedKeys, entry.key]);
    }
    entries = entries.filter(e => e.id !== id);
  }

  /** Update an entry's value by ID using array replacement */
  function updateEntryValue(id: number, newValue: string): void {
    entries = entries.map(e => e.id === id ? { ...e, value: newValue } : e);
  }

  /** Update an entry's key by ID using array replacement */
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

    // Update or add keys (skip banner — already filtered out)
    for (const entry of entries) {
      const value = entry.value.trim();
      if (entry.key === 'tags') {
        // Comma-separated string → convert to inline array
        const tags = value.split(',').map((t: string) => t.trim()).filter((t: string) => t.length > 0);
        content = setTagsInFrontmatter(content, tags);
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
    closeAttributesModal();
  }

  /** Cancel and close */
  function handleCancel(): void {
    closeAttributesModal();
  }

  /** Handle keyboard events inside the modal overlay */
  function handleOverlayKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAttributesModal();
      return;
    }

    if (event.key === 'Tab') {
      focusableEls = getFocusableElements();
      if (focusableEls.length === 0) return;

      const firstEl = focusableEls[0];
      const lastEl = focusableEls[focusableEls.length - 1];

      if (event.shiftKey) {
        if (document.activeElement === firstEl) {
          event.preventDefault();
          lastEl.focus();
        }
      } else {
        if (document.activeElement === lastEl) {
          event.preventDefault();
          firstEl.focus();
        }
      }
    }
  }

  /** Handle overlay click (close only if clicking directly on overlay, not dialog) */
  function handleOverlayClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      closeAttributesModal();
    }
  }

  // When modal opens, save previously focused element, load entries, focus dialog.
  // Use untrack() so loadEntries() (which reads getEditorContent(), a $state)
  // does NOT create a reactive dependency on editorContent — the effect should
  // only re-run when isOpen changes, not when the editor content changes.
  $effect(() => {
    if (isOpen) {
      previouslyFocusedEl = document.activeElement as HTMLElement;
      untrack(() => loadEntries());
      requestAnimationFrame(() => {
        focusableEls = getFocusableElements();
        if (focusableEls.length > 0) {
          focusableEls[0].focus();
        } else if (dialogEl) {
          dialogEl.focus();
        }
      });
    } else if (previouslyFocusedEl) {
      previouslyFocusedEl.focus();
      previouslyFocusedEl = null;
    }
  });

  /** Whether the save button should be enabled */
  const canSave = $derived(
    entries.every(e => e.key.trim().length > 0) &&
    (function () {
      const keys = entries.map(e => e.key.trim());
      return keys.length === new Set(keys).size;
    })()
  );
</script>

{#if isOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
  <div
    class="modal-overlay"
    onclick={handleOverlayClick}
    onkeydown={handleOverlayKeydown}
  >
    <div
      class="modal-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      tabindex="-1"
      bind:this={dialogEl}
    >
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
              ✕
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
    </div>
  </div>
{/if}

<style>
  .modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: var(--color-overlay, rgba(0, 0, 0, 0.5));
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    animation: modal-fade-in 0.15s ease-out;
  }

  .modal-dialog {
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    border-radius: var(--modal-radius, 12px);
    padding: var(--modal-padding, 24px);
    max-width: var(--modal-max-width, 420px);
    width: 90%;
    box-shadow: var(--shadow-modal, 0 8px 32px rgba(0, 0, 0, 0.2));
    animation: modal-slide-in 0.15s ease-out;
    outline: none;
  }

  @keyframes modal-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes modal-slide-in {
    from {
      opacity: 0;
      transform: scale(0.95) translateY(8px);
    }
    to {
      opacity: 1;
      transform: scale(1) translateY(0);
    }
  }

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
    width: 120px;
    flex-shrink: 0;
    padding: 6px 8px;
    background: var(--color-surface-tertiary, #f3f4f6);
    border-radius: 4px;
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

  .attribute-add-section {
    padding-top: 8px;
    border-top: 1px solid var(--color-border-secondary, #d1d5db);
    margin-bottom: 16px;
  }

  .btn-add-attribute {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    border-radius: 6px;
    padding: 6px 14px;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .btn-add-attribute:hover {
    background: var(--color-interactive-hover, #2563eb);
  }
</style>
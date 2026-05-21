<script lang="ts">
  /**
   * CellEditorNoteLink — text input for database note_link cells.
   * Click-to-edit enters edit mode. Blur or Enter saves; Escape cancels.
   * Display mode shows a wikilink-style link.
   * Phase 2: just accepts a text path. Autocomplete/picker comes in Phase 3.
   */
  import type { ColumnDef } from '@app-types/index';
  import { openTab } from '@stores/tabs.svelte';

  interface Props {
    value: unknown;
    column: ColumnDef;
    onSave: (value: string) => void;
  }

  let { value, column, onSave }: Props = $props();

  let editing = $state(false);
  let editValue = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  const displayValue = $derived(typeof value === 'string' ? value : '');

  function startEdit(): void {
    editing = true;
    editValue = displayValue;
    requestAnimationFrame(() => {
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    });
  }

  function handleSave(): void {
    editing = false;
    if (editValue !== displayValue) {
      onSave(editValue);
    }
  }

  function handleCancel(): void {
    editing = false;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSave();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      handleCancel();
    }
  }

  function handleLinkClick(event: MouseEvent): void {
    event.stopPropagation();
    if (displayValue) {
      // Validate basic path format — must not contain traversal or start with /
      const trimmed = displayValue.trim();
      if (trimmed.startsWith('/') || trimmed.includes('..')) {
        return; // Invalid path — don't navigate
      }
      // openTab() triggers the activeTab→loadNote effect in App.svelte.
      // navigateToPath alone only updates the URL — the editor would
      // sit on "Preparing editor…" forever.
      openTab(trimmed);
    }
  }

  /** Encode the path for use in an href attribute (split-map-join pattern) */
  function encodedPath(path: string): string {
    return path.split('/').map(encodeURIComponent).join('/');
  }
</script>

{#if editing}
  <input
    class="db-cell-input"
    type="text"
    bind:value={editValue}
    bind:this={inputEl}
    onblur={handleSave}
    onkeydown={handleKeydown}
    placeholder="path/to/note.md"
  />
{:else if displayValue}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-notelink-wrapper">
    <a class="db-notelink" href="/notes/{encodedPath(displayValue)}" onclick={handleLinkClick}>
      [[{displayValue}]]
    </a>
    <span class="db-cell-edit-trigger" onclick={startEdit} role="button" tabindex="0">
    </span>
  </span>
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-display" onclick={startEdit} role="button" tabindex="0">
    <span class="db-cell-placeholder">{column.name}</span>
  </span>
{/if}

<style>
  .db-cell-input {
    width: 100%;
    padding: 2px 4px;
    border: 1px solid var(--color-border-focus, #3b82f6);
    border-radius: var(--border-radius-sm);
    font-size: 13px;
    font-family: var(--font-mono);
    color: var(--color-text-primary, #374151);
    background: var(--color-surface-primary, #ffffff);
    outline: none;
    box-sizing: border-box;
  }

  .db-notelink-wrapper {
    display: flex;
    align-items: center;
    min-height: 1.4em;
  }

  .db-notelink {
    color: var(--color-text-wikilink, #7c3aed);
    text-decoration: none;
    font-size: 13px;
    border-bottom: 1px dashed var(--color-text-wikilink, #7c3aed);
    cursor: pointer;
  }

  .db-notelink:hover {
    color: var(--color-primary-accent-dark, #5b21b6);
    border-bottom-style: solid;
    background: var(--color-primary-subtle-hover, #f5f3ff);
    border-radius: var(--border-radius-sm);
  }

  .db-cell-edit-trigger {
    display: none;
  }

  .db-cell-display {
    cursor: pointer;
    display: block;
    min-height: 1.4em;
  }

  .db-cell-placeholder {
    color: var(--color-text-placeholder, #adb5bd);
    font-style: italic;
  }
</style>
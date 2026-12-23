<script lang="ts">
  /**
   * CellEditorText — inline text input for database text cells.
   * Double-click or click-to-edit enters edit mode.
   * Blur or Enter saves; Escape cancels.
   */
  import type { ColumnDef } from '@app-types/index';

  interface Props {
    value: unknown;
    column: ColumnDef;
    onSave: (value: string) => void;
  }

  let { value, column, onSave }: Props = $props();

  let editing = $state(false);
  let editValue = $state('');
  let inputEl: HTMLInputElement | HTMLTextAreaElement | null = $state(null);

  /** A one-line field would join the lines of the text for good. */
  let manyLines = $state(false);

  const displayValue = $derived(typeof value === 'string' ? value : String(value ?? ''));

  function startEdit(): void {
    editing = true;
    editValue = displayValue;
    manyLines = displayValue.includes('\n');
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
    if (event.key === 'Enter' && !(manyLines && event.shiftKey)) {
      event.preventDefault();
      handleSave();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      handleCancel();
    }
  }
</script>

{#if editing && manyLines}
  <textarea
    class="db-cell-input"
    rows={Math.min(8, editValue.split('\n').length)}
    bind:value={editValue}
    bind:this={inputEl}
    onblur={handleSave}
    onkeydown={handleKeydown}
  ></textarea>
{:else if editing}
  <input
    class="db-cell-input"
    type="text"
    bind:value={editValue}
    bind:this={inputEl}
    onblur={handleSave}
    onkeydown={handleKeydown}
    placeholder={column.name}
  />
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-display" onclick={startEdit} role="button" tabindex="0">
    {#if displayValue}
      {displayValue}
    {:else}
      <span class="db-cell-placeholder">{column.name}</span>
    {/if}
  </span>
{/if}

<style>
  .db-cell-input {
    width: 100%;
    padding: 2px 4px;
    border: 1px solid var(--color-border-focus);
    border-radius: var(--border-radius-sm);
    font-size: 13px;
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    outline: none;
    box-sizing: border-box;
  }

  .db-cell-display {
    cursor: pointer;
    display: block;
    min-height: 1.4em;
  }

  .db-cell-placeholder {
    color: var(--color-text-placeholder);
    font-style: italic;
  }
</style>
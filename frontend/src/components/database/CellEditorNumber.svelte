<script lang="ts">
  /**
   * CellEditorNumber — inline number input for database number cells.
   * Click-to-edit enters edit mode. Blur or Enter saves; Escape cancels.
   */
  import type { ColumnDef } from '@app-types/index';

  interface Props {
    value: unknown;
    column: ColumnDef;
    onSave: (value: number) => void;
  }

  let { value, column, onSave }: Props = $props();

  let editing = $state(false);
  let editValue = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  const displayValue = $derived(typeof value === 'number' ? String(value) : '');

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
    const num = parseFloat(editValue);
    if (!isNaN(num)) {
      onSave(num);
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
</script>

{#if editing}
  <input
    class="db-cell-input"
    type="number"
    bind:value={editValue}
    bind:this={inputEl}
    onblur={handleSave}
    onkeydown={handleKeydown}
    placeholder={column.name}
    step="any"
  />
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-display" onclick={startEdit} role="button" tabindex="0">
    {#if displayValue}
      {displayValue}
    {:else}
      <span class="db-cell-placeholder">0</span>
    {/if}
  </span>
{/if}

<style>
  .db-cell-input {
    width: 100%;
    padding: 2px 4px;
    border: 1px solid var(--color-border-focus, #3b82f6);
    border-radius: var(--border-radius-sm);
    font-size: 13px;
    color: var(--color-text-primary, #374151);
    background: var(--color-surface-primary, #ffffff);
    outline: none;
    box-sizing: border-box;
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
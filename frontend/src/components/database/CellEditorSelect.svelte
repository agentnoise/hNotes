<script lang="ts">
  /**
   * CellEditorSelect — dropdown select for database select cells.
   * Click-to-edit enters edit mode. Select or Blur saves; Escape cancels.
   */
  import type { ColumnDef } from '@app-types/index';
  import { optionColor } from '@utils/databaseRow';

  interface Props {
    value: unknown;
    column: ColumnDef;
    onSave: (value: string) => void;
  }

  let { value, column, onSave }: Props = $props();

  let editing = $state(false);
  let editValue = $state('');
  let selectEl: HTMLSelectElement | null = $state(null);

  const displayValue = $derived(typeof value === 'string' ? value : '');
  const options = $derived(column.options ?? []);

  function startEdit(): void {
    editing = true;
    editValue = displayValue;
    requestAnimationFrame(() => {
      if (selectEl) {
        selectEl.focus();
      }
    });
  }

  function handleSave(): void {
    editing = false;
    onSave(editValue);
  }

  function handleCancel(): void {
    editing = false;
  }

  function handleChange(): void {
    handleSave();
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleCancel();
    }
  }
</script>

{#if editing}
  <select
    class="db-cell-select"
    bind:value={editValue}
    bind:this={selectEl}
    onblur={handleSave}
    onchange={handleChange}
    onkeydown={handleKeydown}
  >
    <option value="">—</option>
    {#each options as option}
      <option value={option}>{option}</option>
    {/each}
  </select>
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-display" onclick={startEdit} role="button" tabindex="0">
    {#if displayValue}
      <span class="db-select-pill" style:--option="var(--nb-tab-{optionColor(options, displayValue)})">{displayValue}</span>
    {:else}
      <span class="db-cell-placeholder">{column.name}</span>
    {/if}
  </span>
{/if}

<style>
  .db-cell-select {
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

  .db-select-pill {
    display: inline-block;
    padding: 1px 8px;
    border-radius: var(--border-radius-lg);
    font-size: 12px;
    background: var(--color-db-select-bg);
    color: var(--color-db-select-text);
    border: 1px solid var(--color-db-select-border);
    white-space: nowrap;
  }

  .db-cell-placeholder {
    color: var(--color-text-placeholder);
    font-style: italic;
  }
</style>
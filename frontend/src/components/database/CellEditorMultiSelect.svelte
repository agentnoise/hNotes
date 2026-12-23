<script lang="ts">
  /**
   * CellEditorMultiSelect — multi-select dropdown with pills for database multi_select cells.
   * Click-to-edit enters edit mode showing checkboxes. Click outside saves; Escape cancels.
   */
  import type { ColumnDef } from '@app-types/index';
  import { optionColor } from '@utils/databaseRow';

  interface Props {
    value: unknown;
    column: ColumnDef;
    onSave: (value: string[]) => void;
  }

  let { value, column, onSave }: Props = $props();

  let editing = $state(false);
  let editValues = $state<string[]>([]);
  let containerEl: HTMLDivElement | null = $state(null);

  const displayValues = $derived(
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  );
  const options = $derived(column.options ?? []);

  function startEdit(): void {
    editing = true;
    editValues = [...displayValues];
    requestAnimationFrame(() => {
      if (containerEl) {
        containerEl.focus();
      }
    });
  }

  function handleSave(): void {
    editing = false;
    // Compare arrays
    const changed = editValues.length !== displayValues.length ||
      editValues.some((v, i) => v !== displayValues[i]);
    if (changed) {
      onSave(editValues);
    }
  }

  function handleCancel(): void {
    editing = false;
  }

  function toggleOption(option: string): void {
    const idx = editValues.indexOf(option);
    if (idx === -1) {
      editValues = [...editValues, option];
    } else {
      editValues = editValues.filter(v => v !== option);
    }
  }

  function handleClickOutside(event: MouseEvent): void {
    if (containerEl && !containerEl.contains(event.target as Node)) {
      handleSave();
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleCancel();
    }
  }

  // Register click-outside listener when editing
  $effect(() => {
    if (editing) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  });
</script>

{#if editing}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="db-multiselect-dropdown" bind:this={containerEl} tabindex="-1" onkeydown={handleKeydown}>
    {#each options as option}
      <label class="db-multiselect-option">
        <input
          type="checkbox"
          checked={editValues.includes(option)}
          onchange={() => toggleOption(option)}
        />
        <span>{option}</span>
      </label>
    {/each}
  </div>
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-display" onclick={startEdit} role="button" tabindex="0">
    {#if displayValues.length > 0}
      {#each displayValues as val}
        <span class="db-multiselect-pill" style:--option="var(--nb-tab-{optionColor(options, val)})">{val}</span>
      {/each}
    {:else}
      <span class="db-cell-placeholder">{column.name}</span>
    {/if}
  </span>
{/if}

<style>
  .db-multiselect-dropdown {
    position: absolute;
    z-index: var(--z-index-sidebar);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-focus);
    border-radius: var(--border-radius-md);
    padding: 4px 0;
    box-shadow: var(--shadow-dropdown);
    min-width: 140px;
    outline: none;
  }

  .db-multiselect-option {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    font-size: 13px;
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .db-multiselect-option:hover {
    background: var(--color-surface-hover);
  }

  .db-cell-display {
    cursor: pointer;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    min-height: 1.4em;
  }

  .db-multiselect-pill {
    display: inline-block;
    padding: 1px 6px;
    border-radius: var(--border-radius-lg);
    font-size: 11px;
    background: var(--color-db-multiselect-bg);
    color: var(--color-db-multiselect-text);
    white-space: nowrap;
  }

  .db-cell-placeholder {
    color: var(--color-text-placeholder);
    font-style: italic;
  }
</style>
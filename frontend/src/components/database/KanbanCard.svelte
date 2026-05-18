<script lang="ts">
  /**
   * KanbanCard — compact card for a single row in a kanban column.
   * Shows key row fields: title (first text/non-grouping column), badges,
   * checkbox indicator, date. Click to expand an inline editor for all fields.
   * Supports HTML5 drag-and-drop between columns.
   */
  import type { ColumnDef, DatabaseRow } from '@app-types/index';
  import { defaultCellValue } from '@app-types/index';
  import {
    updateCell as storeUpdateCell,
  } from '@stores/database.svelte';
  import CellEditorText from './CellEditorText.svelte';
  import CellEditorNumber from './CellEditorNumber.svelte';
  import CellEditorSelect from './CellEditorSelect.svelte';
  import CellEditorMultiSelect from './CellEditorMultiSelect.svelte';
  import CellEditorDate from './CellEditorDate.svelte';
  import CellEditorCheckbox from './CellEditorCheckbox.svelte';
  import CellEditorUrl from './CellEditorUrl.svelte';
  import CellEditorNoteLink from './CellEditorNoteLink.svelte';

  interface Props {
    row: DatabaseRow;
    columns: ColumnDef[];
    /** The column used for grouping (excluded from card display) */
    groupingColumnId: string;
    /** Database ID for API calls */
    dbId: string;
  }

  let { row, columns, groupingColumnId, dbId }: Props = $props();

  let expanded = $state(false);

  /** Non-grouping columns for display */
  const displayColumns = $derived(
    columns.filter(c => c.id !== groupingColumnId)
  );

  /** Title: value of the first text column (or first non-grouping column if no text) */
  const titleColumn = $derived(
    displayColumns.find(c => c.type === 'text') ?? displayColumns[0] ?? null
  );

  /** Badge columns: select and multi_select */
  const badgeColumns = $derived(
    displayColumns.filter(c => c.type === 'select' || c.type === 'multi_select')
  );

  /** Checkbox columns */
  const checkboxColumns = $derived(
    displayColumns.filter(c => c.type === 'checkbox')
  );

  /** Date columns */
  const dateColumns = $derived(
    displayColumns.filter(c => c.type === 'date')
  );

  function getCellValue(column: ColumnDef): unknown {
    const value = row.fields[column.id];
    if (value === null || value === undefined) {
      return defaultCellValue(column.type);
    }
    return value;
  }

  function getTitle(): string {
    if (!titleColumn) return '';
    const val = getCellValue(titleColumn);
    return typeof val === 'string' ? val : String(val ?? '');
  }

  function toggleExpand(): void {
    expanded = !expanded;
  }

  function handleCellSave(columnId: string, value: unknown): void {
    storeUpdateCell(dbId, row.id, columnId, value);
  }

  // --- Drag support ---
  function handleDragStart(event: DragEvent): void {
    if (!event.dataTransfer) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', JSON.stringify({
      rowId: row.id,
      sourceColumnValue: row.fields[groupingColumnId] ?? '',
    }));
    // Visual feedback: semi-transparent while dragging
    const target = event.currentTarget as HTMLElement;
    target.style.opacity = String('0.5');
  }

  function handleDragEnd(event: DragEvent): void {
    const target = event.currentTarget as HTMLElement;
    target.style.opacity = '1';
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
<div
  class="kanban-card"
  class:kanban-card--expanded={expanded}
  draggable="true"
  ondragstart={handleDragStart}
  ondragend={handleDragEnd}
>
  {#if !expanded}
    <!-- Compact card view -->
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div class="kanban-card-compact" onclick={toggleExpand} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleExpand(); } }} role="button" tabindex="0">
      <div class="kanban-card-title">{getTitle() || 'Untitled'}</div>
      <div class="kanban-card-badges">
        {#each badgeColumns as col}
          {@const val = getCellValue(col)}
          {#if col.type === 'select' && typeof val === 'string' && val}
            <span class="kanban-badge kanban-badge--select">{val}</span>
          {:else if col.type === 'multi_select' && Array.isArray(val)}
            {#each val as v}
              {#if typeof v === 'string' && v}
                <span class="kanban-badge kanban-badge--multiselect">{v}</span>
              {/if}
            {/each}
          {/if}
        {/each}
      </div>
      <div class="kanban-card-meta">
        {#each checkboxColumns as col}
          {@const val = getCellValue(col)}
          <span class="kanban-card-checkbox" class:kanban-card-checkbox--checked={!!val}>
            {#if !!val}✓{:else}○{/if}
            <span class="kanban-card-checkbox-label">{col.name}</span>
          </span>
        {/each}
        {#each dateColumns as col}
          {@const val = getCellValue(col)}
          {#if typeof val === 'string' && val}
            <span class="kanban-card-date">📅 {val}</span>
          {/if}
        {/each}
      </div>
    </div>
  {:else}
    <!-- Expanded inline editor -->
    <div class="kanban-card-expanded">
      <div class="kanban-card-expanded-header">
        <span class="kanban-card-expanded-title">Edit Row</span>
        <button class="kanban-card-close" onclick={toggleExpand} title="Close">✕</button>
      </div>
      <div class="kanban-card-fields">
        {#each columns as column}
          <div class="kanban-card-field">
            <label class="kanban-card-field-label">{column.name}</label>
            <div class="kanban-card-field-value">
              {#if column.type === 'text'}
                <CellEditorText
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'number'}
                <CellEditorNumber
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: number) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'select'}
                <CellEditorSelect
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'multi_select'}
                <CellEditorMultiSelect
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string[]) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'date'}
                <CellEditorDate
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'checkbox'}
                <CellEditorCheckbox
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: boolean) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'url'}
                <CellEditorUrl
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string) => handleCellSave(column.id, val)}
                />
              {:else if column.type === 'note_link'}
                <CellEditorNoteLink
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string) => handleCellSave(column.id, val)}
                />
              {:else}
                <CellEditorText
                  value={getCellValue(column)}
                  {column}
                  onSave={(val: string) => handleCellSave(column.id, val)}
                />
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .kanban-card {
    background: var(--color-db-kanban-card-bg, #ffffff);
    border: 1px solid var(--color-db-kanban-card-border, #e5e7eb);
    border-radius: var(--border-radius-md);
    box-shadow: var(--color-db-kanban-card-shadow, 0 1px 3px rgba(0, 0, 0, 0.1));
    margin-bottom: 8px;
    cursor: grab;
    transition: box-shadow 0.15s ease, transform 0.15s ease;
  }

  .kanban-card:hover {
    box-shadow: var(--shadow-md, 0 4px 6px -1px rgba(0, 0, 0, 0.1));
  }

  .kanban-card--expanded {
    cursor: default;
  }

  .kanban-card-compact {
    padding: 8px 10px;
  }

  .kanban-card-title {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary, #374151);
    margin-bottom: 4px;
    word-break: break-word;
  }

  .kanban-card-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 4px;
  }

  .kanban-badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: var(--border-radius-lg);
    font-size: 11px;
    white-space: nowrap;
  }

  .kanban-badge--select {
    background: var(--color-db-select-bg, #e0e7ff);
    color: var(--color-db-select-text, #3730a3);
  }

  .kanban-badge--multiselect {
    background: var(--color-db-multiselect-bg, #dbeafe);
    color: var(--color-db-multiselect-text, #1e40af);
  }

  .kanban-card-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    font-size: 11px;
    color: var(--color-text-secondary, #6b7280);
  }

  .kanban-card-checkbox {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .kanban-card-checkbox--checked {
    color: var(--color-success-text, #059669);
  }

  .kanban-card-checkbox-label {
    font-size: 11px;
  }

  .kanban-card-date {
    font-family: var(--font-mono);
    font-size: 11px;
  }

  /* Expanded editor */
  .kanban-card-expanded {
    padding: 12px;
  }

  .kanban-card-expanded-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }

  .kanban-card-expanded-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-heading, #111827);
  }

  .kanban-card-close {
    background: none;
    border: none;
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    color: var(--color-text-secondary, #6b7280);
    padding: 2px 4px;
    border-radius: var(--border-radius-sm);
    transition: background 0.15s ease;
  }

  .kanban-card-close:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .kanban-card-fields {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .kanban-card-field {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .kanban-card-field-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .kanban-card-field-value {
    min-height: 28px;
  }
</style>
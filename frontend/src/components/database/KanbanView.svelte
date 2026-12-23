<script lang="ts">
  /**
   * KanbanView — groups database rows by a Select or Multi-select column's values.
   * Each group is a vertical column with header + cards.
   * Supports drag-and-drop between columns, column picker for grouping.
   */
  import type { ColumnDef, DatabaseRow } from '@app-types/index';
  import KanbanCard from './KanbanCard.svelte';
  import {
    updateCell as storeUpdateCell,
    addRow as storeAddRow,
  } from '@stores/database.svelte';

  interface Props {
    dbId: string;
    columns: ColumnDef[];
    rows: DatabaseRow[];
    /** Show a row on a page of its own (Notebook), in place of in its card. */
    onOpenRow?: (rowId: string) => void;
    openRowId?: string | null;
  }

  let { dbId, columns, rows, onOpenRow, openRowId = null }: Props = $props();

  /** Select and multi_select columns eligible for grouping */
  const groupingCandidates = $derived(
    columns.filter(c => c.type === 'select' || c.type === 'multi_select')
  );

  /** Currently selected grouping column ID */
  let groupingColumnId = $state<string | null>(null);

  /** Auto-select the first select/multi_select column if none is chosen */
  const effectiveGroupingColumnId = $derived(
    groupingColumnId ?? (groupingCandidates[0]?.id ?? null)
  );

  /** The column definition for the effective grouping column */
  const groupingColumn = $derived(
    columns.find(c => c.id === effectiveGroupingColumnId) ?? null
  );

  /** Whether the column picker dropdown is shown */
  let showColumnPicker = $state(false);

  /** Column that is currently a drag-over target */
  let dragOverColumnValue = $state<string | null>(null);

  /** Build grouped data: optionValue → rows[] */
  const grouped = $derived(() => {
    const col = groupingColumn;
    if (!col) return new Map<string, DatabaseRow[]>();

    const groups = new Map<string, DatabaseRow[]>();
    const options = col.options ?? [];

    // Initialize groups for each option value
    for (const option of options) {
      groups.set(option, []);
    }

    // "Uncategorized" group
    groups.set('__uncategorized__', []);

    for (const row of rows) {
      const cellValue = row.fields[col.id];
      if (col.type === 'select') {
        const val = typeof cellValue === 'string' ? cellValue : '';
        if (val && groups.has(val)) {
          groups.get(val)!.push(row);
        } else if (val && !groups.has(val)) {
          // Value not in options — also goes to uncategorized
          groups.get('__uncategorized__')!.push(row);
        } else {
          groups.get('__uncategorized__')!.push(row);
        }
      } else if (col.type === 'multi_select') {
        const vals = Array.isArray(cellValue)
          ? cellValue.filter((v): v is string => typeof v === 'string')
          : [];
        if (vals.length === 0) {
          groups.get('__uncategorized__')!.push(row);
        } else {
          // A row with multiple values appears in each matching column
          let matched = false;
          for (const v of vals) {
            if (groups.has(v)) {
              groups.get(v)!.push(row);
              matched = true;
            }
          }
          if (!matched) {
            groups.get('__uncategorized__')!.push(row);
          }
        }
      } else {
        groups.get('__uncategorized__')!.push(row);
      }
    }

    return groups;
  });

  /** Ordered list of group keys for rendering (excluding empty groups except Uncategorized if it has items) */
  const groupKeys = $derived(() => {
    const g = grouped();
    const keys: string[] = [];
    if (groupingColumn) {
      for (const option of (groupingColumn.options ?? [])) {
        keys.push(option);
      }
    }
    // Always add uncategorized last if it has items
    const uncategorizedRows = g.get('__uncategorized__');
    if (uncategorizedRows && uncategorizedRows.length > 0) {
      keys.push('__uncategorized__');
    }
    return keys;
  });

  function getGroupLabel(key: string): string {
    if (key === '__uncategorized__') return 'Uncategorized';
    return key;
  }

  function getGroupCount(key: string): number {
    return grouped().get(key)?.length ?? 0;
  }

  function selectGroupingColumn(columnId: string): void {
    groupingColumnId = columnId;
    showColumnPicker = false;
  }

  function toggleColumnPicker(): void {
    showColumnPicker = !showColumnPicker;
  }

  function handleAddCard(groupKey: string): void {
    // Add a new row, then set the grouping column value
    storeAddRow(dbId).then(rowId => {
      if (rowId && groupingColumn && groupKey !== '__uncategorized__') {
        storeUpdateCell(dbId, rowId, groupingColumn.id, groupKey);
      }
      if (rowId) onOpenRow?.(rowId);
    });
  }

  // --- Drag-and-drop handlers on columns ---

  function handleColumnDragOver(event: DragEvent, groupKey: string): void {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    dragOverColumnValue = groupKey;
  }

  function handleColumnDragLeave(event: DragEvent, _groupKey: string): void {
    // Only clear highlight if we're actually leaving the column
    // (not moving to a child element within the column)
    const relatedTarget = event.relatedTarget as HTMLElement | null;
    if (relatedTarget && event.currentTarget && (event.currentTarget as HTMLElement).contains(relatedTarget)) {
      return;
    }
    dragOverColumnValue = null;
  }

  function handleColumnDrop(event: DragEvent, groupKey: string): void {
    event.preventDefault();
    dragOverColumnValue = null;

    if (!event.dataTransfer || !groupingColumn) return;

    try {
      const data = JSON.parse(event.dataTransfer.getData('text/plain'));
      const rowId: string = data.rowId;
      const newValue = groupKey === '__uncategorized__' ? '' : groupKey;

      // Update the grouping column value
      storeUpdateCell(dbId, rowId, groupingColumn.id, newValue);
    } catch {
      // Invalid drag data — ignore
    }
  }

  // Close column picker on outside click
  $effect(() => {
    function handleClickOutside(): void {
      showColumnPicker = false;
    }
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  });
</script>

{#if groupingCandidates.length === 0}
  <!-- No select/multi_select columns -->
  <div class="kanban-empty">
    <p>Add a Select or Multi-select column to enable kanban view.</p>
  </div>
{:else if rows.length === 0 && !groupingColumn}
  <div class="kanban-empty">
    <p>No grouped data. Add a Select column to use kanban view.</p>
  </div>
{:else}
  <div class="kanban-container">
    <!-- Kanban header with column picker -->
    <div class="kanban-header">
      <div class="kanban-grouping-picker">
        <span class="kanban-grouping-label">Group by:</span>
        <div class="kanban-picker-wrapper">
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <button
            class="kanban-picker-btn"
            onclick={(e) => { e.stopPropagation(); toggleColumnPicker(); }}
          >
            {groupingColumn?.name ?? 'Select column'}
            <span class="kanban-picker-arrow">▼</span>
          </button>
          {#if showColumnPicker}
            <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
            <div class="kanban-picker-dropdown" onclick={(e) => e.stopPropagation()}>
              {#each groupingCandidates as col}
                <button
                  class="dropdown-item"
                  class:dropdown-item--active={col.id === effectiveGroupingColumnId}
                  onclick={() => selectGroupingColumn(col.id)}
                >
                  {col.name}
                  {#if col.type === 'multi_select'}(multi){/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>

    <!-- Kanban columns -->
    <div class="kanban-columns">
      {#each groupKeys() as groupKey}
        <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
        <div
          class="kanban-column"
          class:kanban-column--drag-over={dragOverColumnValue === groupKey}
          ondragover={(e) => handleColumnDragOver(e, groupKey)}
          ondragleave={(e) => handleColumnDragLeave(e, groupKey)}
          ondrop={(e) => handleColumnDrop(e, groupKey)}
        >
          <div class="kanban-column-header">
            <span class="kanban-column-title">{getGroupLabel(groupKey)}</span>
            <span class="kanban-column-count">{onOpenRow ? getGroupCount(groupKey) : `(${getGroupCount(groupKey)})`}</span>
          </div>
          <div class="kanban-column-cards">
            {#each (grouped().get(groupKey) ?? []) as row (row.id)}
              <KanbanCard
                {row}
                columns={columns}
                groupingColumnId={effectiveGroupingColumnId ?? ''}
                {dbId}
                onOpen={onOpenRow && (() => onOpenRow(row.id))}
                open={openRowId === row.id}
              />
            {/each}
            <button class="kanban-add-card" onclick={() => handleAddCard(groupKey)}>
              + Add card
            </button>
          </div>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* Almanac §7 `.kb` — newspaper columns, no card-on-board look. */
  .kanban-container {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .kanban-header {
    display: flex;
    align-items: center;
    padding: 8px 24px;
    border-bottom: 1px solid var(--color-border-primary);
    flex-shrink: 0;
  }

  .kanban-grouping-picker {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  /* Group-by control — mono (spec §7 `.groupby`). */
  .kanban-grouping-label {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--color-text-secondary);
  }

  .kanban-picker-wrapper {
    position: relative;
  }

  .kanban-picker-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 400;
    background: transparent;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    cursor: pointer;
    color: var(--color-text-primary);
    transition: background 0.15s ease;
  }

  .kanban-picker-btn:hover {
    background: var(--color-surface-hover);
  }

  .kanban-picker-arrow {
    font-size: 10px;
    color: var(--color-text-tertiary);
  }

  .kanban-picker-dropdown {
    position: absolute;
    top: 100%;
    left: 0;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    padding: 4px 0;
    min-width: 160px;
    z-index: var(--z-index-modal);
  }

  .dropdown-item--active {
    font-weight: 600;
    color: var(--color-interactive);
  }

  /* Columns — 268px, separated by 1px vertical hair rules (no gaps). */
  .kanban-columns {
    display: flex;
    gap: 0;
    padding: 18px 0 18px 24px;
    overflow-x: auto;
    overflow-y: auto;
    flex: 1;
    align-items: flex-start;
  }

  .kanban-column {
    width: 268px;
    flex-shrink: 0;
    padding: 0 22px;
    border-right: 1px solid var(--color-border-primary);
    transition: background 0.15s ease;
  }

  .kanban-column:first-child {
    padding-left: 0;
  }

  .kanban-column:last-child {
    border-right: none;
  }

  .kanban-column--drag-over {
    background: var(--color-db-kanban-drop-target);
  }

  /* Column head: status dot + ui small-caps title + mono count + 2px strong
     bottom rule (spec §7 `.khead`). */
  .kanban-column-header {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding-bottom: 12px;
    margin-bottom: 14px;
    border-bottom: 2px solid var(--color-border-strong);
  }

  .kanban-column-title {
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-primary);
  }

  .kanban-column-count {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--color-text-tertiary);
  }

  .kanban-column-cards {
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  /* Add card — dashed border, ui small-caps (spec §7 `.kadd`). */
  .kanban-add-card {
    display: block;
    width: 100%;
    padding: 9px;
    margin-top: 12px;
    font-family: var(--font-ui);
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
    background: none;
    border: 1px dashed var(--color-border-primary);
    border-radius: 0;
    cursor: pointer;
    text-align: center;
    transition: all 0.15s ease;
  }

  .kanban-add-card:hover {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  /* Empty state */
  .kanban-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-tertiary);
    text-align: center;
    padding: 24px;
    font-family: var(--font-read);
    font-size: 15px;
  }
</style>
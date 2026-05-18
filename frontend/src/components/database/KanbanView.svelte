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
  }

  let { dbId, columns, rows }: Props = $props();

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
            <span class="kanban-column-count">({getGroupCount(groupKey)})</span>
          </div>
          <div class="kanban-column-cards">
            {#each (grouped().get(groupKey) ?? []) as row (row.id)}
              <KanbanCard
                {row}
                columns={columns}
                groupingColumnId={effectiveGroupingColumnId ?? ''}
                {dbId}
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
  .kanban-container {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .kanban-header {
    display: flex;
    align-items: center;
    padding: 8px 16px;
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    flex-shrink: 0;
  }

  .kanban-grouping-picker {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .kanban-grouping-label {
    font-size: 13px;
    color: var(--color-text-secondary, #6b7280);
  }

  .kanban-picker-wrapper {
    position: relative;
  }

  .kanban-picker-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    font-size: 13px;
    font-weight: 500;
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    color: var(--color-text-primary, #374151);
    transition: background 0.15s ease;
  }

  .kanban-picker-btn:hover {
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
  }

  .kanban-picker-arrow {
    font-size: 10px;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .kanban-picker-dropdown {
    position: absolute;
    top: 100%;
    left: 0;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #dddddd);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 160px;
    z-index: var(--z-index-modal);
  }

  .dropdown-item--active {
    font-weight: 600;
    color: var(--color-interactive, #3b82f6);
    background: var(--color-interactive-subtle, #eff6ff);
  }

  /* Kanban columns layout */
  .kanban-columns {
    display: flex;
    gap: 12px;
    padding: 12px 16px;
    overflow-x: auto;
    overflow-y: auto;
    flex: 1;
    align-items: flex-start;
  }

  .kanban-column {
    min-width: 260px;
    max-width: 300px;
    flex: 0 0 260px;
    background: var(--color-db-kanban-column-bg, #f9fafb);
    border: 1px solid var(--color-db-kanban-column-border, #e5e7eb);
    border-radius: var(--border-radius-lg);
    padding: 8px;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .kanban-column--drag-over {
    border-color: var(--color-interactive, #3b82f6);
    box-shadow: 0 0 0 2px var(--color-db-kanban-drop-target, rgba(59, 130, 246, 0.15));
    background: var(--color-db-kanban-drop-target, rgba(59, 130, 246, 0.15));
  }

  .kanban-column-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 4px 8px;
    border-bottom: 1px solid var(--color-db-kanban-column-border, #e5e7eb);
    margin-bottom: 8px;
  }

  .kanban-column-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-heading, #111827);
  }

  .kanban-column-count {
    font-size: 12px;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .kanban-column-cards {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .kanban-add-card {
    display: block;
    width: 100%;
    padding: 6px 8px;
    margin-top: 4px;
    font-size: 12px;
    color: var(--color-text-tertiary, #9ca3af);
    background: none;
    border: 1px dashed var(--color-db-kanban-column-border, #e5e7eb);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .kanban-add-card:hover {
    color: var(--color-interactive, #3b82f6);
    border-color: var(--color-interactive, #3b82f6);
    background: var(--color-interactive-subtle, #eff6ff);
  }

  /* Empty state */
  .kanban-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-db-empty-text, #9ca3af);
    text-align: center;
    padding: 24px;
  }
</style>
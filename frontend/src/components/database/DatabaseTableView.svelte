<script lang="ts">
  /**
   * DatabaseTableView — the spreadsheet rendering of a database.
   *
   * Owns: the <thead>/<tbody> markup, the eight cell-editor branches,
   * the per-row delete-confirm prompt, and the small pure helpers
   * (`getCellValue`, `getSortIndicator`). The cell editors themselves
   * are imported from sibling files unchanged.
   *
   * Owns NO database-store side effects — every action is a callback.
   * `confirmDeleteRowId` is bindable so the parent can clear it after
   * a successful delete (via the store flow) without round-tripping
   * through another callback.
   */
  import type { ColumnType, ColumnDef } from '@app-types/index';
  import { defaultCellValue } from '@app-types/index';
  import CellEditor from './CellEditor.svelte';
  import Trash2 from 'lucide-svelte/icons/trash-2';

  interface Row {
    id: string;
    fields: Record<string, unknown>;
  }

  interface Props {
    /** Column definitions, in render order. */
    columns: ColumnDef[];
    /** Already-sorted + filtered rows to render. */
    rows: Row[];
    /** True iff filters are active. Drives the empty-state message. */
    hasActiveFilters: boolean;
    /** Currently-sorted column id (drives the th highlight + indicator). */
    sortColumnId: string | null;
    /** Current sort direction. Combined with sortColumnId for the arrow. */
    sortDirection: 'asc' | 'desc' | null;
    /** Row id whose delete-confirm prompt is showing, or null. Bindable
     *  so the parent's store-flow can reset it after the actual delete. */
    confirmDeleteRowId: string | null;

    /** Click on a column header — toggles sort. */
    onColumnHeaderClick: (columnId: string) => void;
    /** Right-click on a column header — opens the context menu. */
    onContextMenu: (event: MouseEvent, columnId: string) => void;
    /** + button in the trailing actions header. */
    onAddColumnClick: (event: MouseEvent) => void;
    /** Persist a single-cell edit through the parent's store flow. */
    onCellSave: (rowId: string, columnId: string, value: unknown) => void;
    /** Commit a row delete after the user clicks Yes. */
    onDeleteRow: (rowId: string) => void;
  }

  let {
    columns,
    rows,
    hasActiveFilters,
    sortColumnId,
    sortDirection,
    confirmDeleteRowId = $bindable(),
    onColumnHeaderClick,
    onContextMenu,
    onAddColumnClick,
    onCellSave,
    onDeleteRow,
  }: Props = $props();

  /** Coerce a cell value through the type's default when the field is
   *  null / undefined — the cell editors expect a concrete value, never
   *  `undefined`. */
  function getCellValue(
    rowFields: Record<string, unknown>,
    column: { id: string; type: ColumnType },
  ): unknown {
    const value = rowFields[column.id];
    if (value === null || value === undefined) {
      return defaultCellValue(column.type);
    }
    return value;
  }

  /** Up / down triangle for the currently-sorted column. */
  function getSortIndicator(columnId: string): string {
    if (sortColumnId !== columnId || !sortDirection) return '';
    return sortDirection === 'asc' ? ' ▲' : ' ▼';
  }
</script>

<div class="db-table-container">
  <table class="db-table">
    <thead>
      <tr>
        {#each columns as column}
          <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
          <th
            class="db-th"
            class:db-th--sorted={sortColumnId === column.id}
            onclick={() => onColumnHeaderClick(column.id)}
            oncontextmenu={(e) => onContextMenu(e, column.id)}
          >
            {column.name}{getSortIndicator(column.id)}
            <span class="db-th-type">{column.type === 'multi_select' ? 'multi-select' : column.type}</span>
          </th>
        {/each}
        <th class="db-th db-th--actions">
          <button class="db-btn db-btn--small" onclick={onAddColumnClick} title="Add column">
            +
          </button>
        </th>
        <th class="db-th db-th--row-actions"></th>
      </tr>
    </thead>
    <tbody>
      {#if rows.length === 0}
        <tr>
          <td
            class="db-td db-td--empty"
            colspan={columns.length + 2}
          >
            {hasActiveFilters ? 'No rows match the current filters.' : 'No data yet. Add a row to get started.'}
          </td>
        </tr>
      {:else}
        {#each rows as row (row.id)}
          <tr class="db-row">
            {#each columns as column}
              <td class="db-td">
                <CellEditor
                  value={getCellValue(row.fields, column)}
                  {column}
                  onSave={(val) => onCellSave(row.id, column.id, val)}
                />
              </td>
            {/each}
            <td class="db-td db-td--actions"></td>
            <td class="db-td db-td--row-actions">
              {#if confirmDeleteRowId === row.id}
                <div class="db-confirm-delete">
                  <span>Delete?</span>
                  <button
                    class="db-btn db-btn--danger db-btn--small"
                    onclick={() => onDeleteRow(row.id)}
                  >Yes</button>
                  <button
                    class="db-btn db-btn--small"
                    onclick={() => { confirmDeleteRowId = null; }}
                  >No</button>
                </div>
              {:else}
                <button
                  class="db-btn db-btn--icon"
                  onclick={() => { confirmDeleteRowId = row.id; }}
                  title="Delete row"
                ><Trash2 size={13} strokeWidth={1.75} /></button>
              {/if}
            </td>
          </tr>
        {/each}
      {/if}
    </tbody>
  </table>
</div>

<style>
  /* Almanac §7 `.tbl` — ledger-style table. Class names match the
     pre-extraction parent so theme tokens still apply identically. */
  .db-table-container {
    flex: 1;
    overflow: auto;
    padding: 0;
  }
  .db-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: auto;
  }
  /* Headers: ui small-caps 11/.18em + 2px strong bottom rule + mono (type). */
  .db-th {
    padding: 11px 18px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-primary);
    background: transparent;
    border-bottom: 2px solid var(--color-border-strong);
    border-right: none;
    text-align: left;
    white-space: nowrap;
    user-select: none;
    cursor: pointer;
  }
  .db-th--sorted {
    color: var(--color-interactive);
  }
  .db-th:last-child {
    border-right: none;
  }
  .db-th-type {
    font-family: var(--font-mono);
    font-weight: 400;
    font-size: 9px;
    letter-spacing: 0.05em;
    text-transform: lowercase;
    color: var(--color-text-tertiary);
    margin-left: 7px;
  }
  .db-th--actions {
    width: 30px;
    min-width: 30px;
    padding: 6px 8px;
    text-align: center;
  }
  .db-th--row-actions {
    width: 60px;
    min-width: 60px;
  }
  /* Body cells: serif 15, 1px hair row rules. */
  .db-td {
    padding: 12px 18px;
    font-family: var(--font-read);
    font-size: 15px;
    color: var(--color-text-primary);
    border-bottom: 1px solid var(--color-border-primary);
    border-right: none;
    min-height: 28px;
    vertical-align: middle;
  }
  .db-td:last-child {
    border-right: none;
  }
  .db-td--empty {
    text-align: center;
    color: var(--color-text-tertiary);
    font-style: italic;
    padding: 24px 12px;
  }
  .db-td--actions {
    padding: 2px;
  }
  .db-td--row-actions {
    padding: 2px 4px;
    text-align: center;
  }
  .db-row:hover .db-td {
    background: var(--color-surface-hover);
  }
  /* Buttons — zero radius. */
  .db-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 12px;
    border: 1px solid var(--color-db-border);
    border-radius: 0;
    background: var(--color-db-add-btn-bg);
    color: var(--color-db-add-btn-text);
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }
  .db-btn:hover {
    background: var(--color-db-add-btn-hover);
  }
  .db-btn--small {
    padding: 2px 6px;
  }
  .db-btn--danger {
    color: var(--color-danger);
    border-color: var(--color-border-danger);
  }
  .db-btn--icon {
    padding: 2px 4px;
    border: none;
    background: transparent;
    font-size: 13px;
    opacity: 0;
    transition: opacity 0.15s ease;
  }
  .db-row:hover .db-btn--icon {
    opacity: 1;
  }
  .db-confirm-delete {
    display: flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--color-danger);
  }
</style>

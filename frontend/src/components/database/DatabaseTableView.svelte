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
  import CellEditorText from './CellEditorText.svelte';
  import CellEditorNumber from './CellEditorNumber.svelte';
  import CellEditorSelect from './CellEditorSelect.svelte';
  import CellEditorMultiSelect from './CellEditorMultiSelect.svelte';
  import CellEditorDate from './CellEditorDate.svelte';
  import CellEditorCheckbox from './CellEditorCheckbox.svelte';
  import CellEditorUrl from './CellEditorUrl.svelte';
  import CellEditorNoteLink from './CellEditorNoteLink.svelte';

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
                {#if column.type === 'text'}
                  <CellEditorText
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'number'}
                  <CellEditorNumber
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: number) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'select'}
                  <CellEditorSelect
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'multi_select'}
                  <CellEditorMultiSelect
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string[]) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'date'}
                  <CellEditorDate
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'checkbox'}
                  <CellEditorCheckbox
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: boolean) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'url'}
                  <CellEditorUrl
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string) => onCellSave(row.id, column.id, val)}
                  />
                {:else if column.type === 'note_link'}
                  <CellEditorNoteLink
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string) => onCellSave(row.id, column.id, val)}
                  />
                {:else}
                  <!-- Fallback for any future column type — never trips
                       today but keeps the table renderable if a new
                       type lands in the schema before the editor here
                       gets updated. -->
                  <CellEditorText
                    value={getCellValue(row.fields, column)}
                    {column}
                    onSave={(val: string) => onCellSave(row.id, column.id, val)}
                  />
                {/if}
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
                >🗑️</button>
              {/if}
            </td>
          </tr>
        {/each}
      {/if}
    </tbody>
  </table>
</div>

<style>
  /* Class names match the pre-extraction parent so theme tokens still
     apply identically; the table-only rules moved here from the parent. */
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
  .db-th {
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-db-header-text, #111827);
    background: var(--color-db-header-bg, #f3f4f6);
    border-bottom: 2px solid var(--color-db-border, #d1d5db);
    border-right: 1px solid var(--color-db-border, #d1d5db);
    text-align: left;
    white-space: nowrap;
    user-select: none;
    cursor: pointer;
  }
  .db-th--sorted {
    background: var(--color-db-cell-active, #eff6ff);
  }
  .db-th:last-child {
    border-right: none;
  }
  .db-th-type {
    font-weight: 400;
    font-size: 10px;
    text-transform: none;
    letter-spacing: 0;
    color: var(--color-text-tertiary, #9ca3af);
    margin-left: 4px;
  }
  .db-th--actions {
    width: 30px;
    min-width: 30px;
    padding: 4px 6px;
    text-align: center;
  }
  .db-th--row-actions {
    width: 60px;
    min-width: 60px;
  }
  .db-td {
    padding: 4px 8px;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    border-right: 1px solid var(--color-db-border, #d1d5db);
    min-height: 28px;
    vertical-align: top;
  }
  .db-td:last-child {
    border-right: none;
  }
  .db-td--empty {
    text-align: center;
    color: var(--color-db-empty-text, #9ca3af);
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
    background: var(--color-db-cell-hover, rgba(0, 0, 0, 0.04));
  }
  /* Buttons (kept here because the table owns the add-column + and the
     row delete icon). Class names match the parent's pre-extraction
     family so a theme update to .db-btn applies everywhere. */
  .db-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 12px;
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: var(--border-radius-md);
    background: var(--color-db-add-btn-bg, #eff6ff);
    color: var(--color-db-add-btn-text, #3b82f6);
    font-size: 13px;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }
  .db-btn:hover {
    background: var(--color-db-add-btn-hover, #dbeafe);
  }
  .db-btn--small {
    padding: 2px 6px;
    font-size: 12px;
  }
  .db-btn--danger {
    color: var(--color-danger-bright, #ef4444);
    border-color: var(--color-border-danger, #fca5a5);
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
    font-size: 12px;
    color: var(--color-danger-bright, #ef4444);
  }
</style>

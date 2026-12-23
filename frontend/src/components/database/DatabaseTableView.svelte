<script lang="ts">
  /**
   * DatabaseTableView — the spreadsheet rendering of a database.
   *
   * Owns: the <thead>/<tbody> markup, the eight cell-editor branches,
   * ticking rows and the row menu, and the sort arrow. The cell editors themselves
   * are imported from sibling files unchanged.
   *
   * Owns NO database-store side effects — every action is a callback.
   * Which rows are ticked is known only here, so it's forgotten when the
   * view closes. A row that's no longer shown is unticked.
   */
  import type { ColumnDef, DatabaseRow } from '@app-types/index';
  import { tickRows, tickedShown } from '@utils/rowSelection';
  import CellEditor from './CellEditor.svelte';
  import DatabaseRowMenu from './DatabaseRowMenu.svelte';
  import { cellValue, rowTitle, titleColumn } from '@utils/databaseRow';
  import Trash2 from 'lucide-svelte/icons/trash-2';

  interface Props {
    /** Column definitions, in render order. */
    columns: ColumnDef[];
    /** Already-sorted + filtered rows to render. */
    rows: Pick<DatabaseRow, 'id' | 'fields'>[];
    /** True iff filters are active. Drives the empty-state message. */
    hasActiveFilters: boolean;
    /** Currently-sorted column id (drives the th highlight + indicator). */
    sortColumnId: string | null;
    /** Current sort direction. Combined with sortColumnId for the arrow. */
    sortDirection: 'asc' | 'desc' | null;

    /** Click on a column header — toggles sort. */
    onColumnHeaderClick: (columnId: string) => void;
    /** Right-click on a column header — opens the context menu. */
    onContextMenu: (event: MouseEvent, columnId: string) => void;
    /** + button in the trailing actions header. */
    onAddColumnClick: (event: MouseEvent) => void;
    /** Persist a single-cell edit through the parent's store flow. */
    onCellSave: (rowId: string, columnId: string, value: unknown) => void;
    /** Delete these rows. */
    onDeleteRows: (rowIds: string[]) => void;
    /** Show a row on a page of its own (Notebook). Its name opens it. */
    onOpenRow?: (rowId: string) => void;
    /** The row that is shown there. */
    openRowId?: string | null;
  }

  let {
    columns,
    rows,
    hasActiveFilters,
    sortColumnId,
    sortDirection,
    onColumnHeaderClick,
    onContextMenu,
    onAddColumnClick,
    onCellSave,
    onDeleteRows,
    onOpenRow,
    openRowId = null,
  }: Props = $props();

  const nameId = $derived(onOpenRow ? titleColumn(columns)?.id : undefined);

  let selected = $state.raw<ReadonlySet<string>>(new Set());
  /** Where a shift-click starts from. */
  let lastTicked: string | null = null;
  let menu = $state<{ x: number; y: number; rowIds: string[] } | null>(null);

  const shownIds = $derived(rows.map((r) => r.id));
  const ticked = $derived(tickedShown(selected, shownIds));

  $effect(() => {
    if (ticked.length !== selected.size) selected = new Set(ticked);
  });

  function handleTick(event: MouseEvent, rowId: string): void {
    const on = (event.currentTarget as HTMLInputElement).checked;
    selected = tickRows(selected, shownIds, rowId, on, event.shiftKey ? lastTicked : null);
    lastTicked = rowId;
  }

  function handleTickAll(event: MouseEvent): void {
    selected = new Set((event.currentTarget as HTMLInputElement).checked ? shownIds : []);
    lastTicked = null;
  }

  function handleRowMenu(event: MouseEvent, rowId: string): void {
    // Leave the browser's own menu to text being edited, links and selections.
    const target = event.target as HTMLElement;
    if (target.closest('input:not([type="checkbox"]), textarea, select, a') || window.getSelection()?.toString()) return;
    event.preventDefault();
    menu = { x: event.clientX, y: event.clientY, rowIds: selected.has(rowId) ? ticked : [rowId] };
  }

  /** Up / down triangle for the currently-sorted column. */
  function getSortIndicator(columnId: string): string {
    if (sortColumnId !== columnId || !sortDirection) return '';
    return sortDirection === 'asc' ? ' ▲' : ' ▼';
  }
</script>

{#if ticked.length > 0}
  <div class="db-selection" role="toolbar" aria-label="Selected rows">
    <span>{ticked.length} selected</span>
    <button class="db-btn db-btn--danger" onclick={() => onDeleteRows(ticked)}>Delete</button>
    <button class="db-btn" onclick={() => { selected = new Set(); }}>Clear</button>
  </div>
{/if}

{#if menu}
  <DatabaseRowMenu
    x={menu.x}
    y={menu.y}
    count={menu.rowIds.length}
    onOpen={onOpenRow && menu.rowIds.length === 1 ? () => { onOpenRow(menu!.rowIds[0]); menu = null; } : undefined}
    onDelete={() => { onDeleteRows(menu!.rowIds); menu = null; }}
    onClose={() => { menu = null; }}
  />
{/if}

<div class="db-table-container">
  <table class="db-table">
    <thead>
      <tr>
        <th class="db-th db-tick">
          <input
            type="checkbox"
            aria-label="Select all rows"
            disabled={rows.length === 0}
            checked={rows.length > 0 && ticked.length === rows.length}
            indeterminate={ticked.length > 0 && ticked.length < rows.length}
            onclick={handleTickAll}
          />
        </th>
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
            colspan={columns.length + 3}
          >
            {hasActiveFilters ? 'No rows match the current filters.' : 'No data yet. Add a row to get started.'}
          </td>
        </tr>
      {:else}
        {#each rows as row (row.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <tr
            class="db-row"
            class:db-row--ticked={selected.has(row.id)}
            class:db-row--open={openRowId === row.id}
            oncontextmenu={(e) => handleRowMenu(e, row.id)}
          >
            <td class="db-td db-tick">
              <input
                type="checkbox"
                aria-label="Select row"
                checked={selected.has(row.id)}
                onclick={(e) => handleTick(e, row.id)}
              />
            </td>
            {#each columns as column}
              <td class="db-td">
                {#if column.id === nameId}
                  <button type="button" class="db-row-name" onclick={() => onOpenRow?.(row.id)}>
                    {rowTitle(row, columns) || 'Untitled'}
                  </button>
                {:else}
                  <CellEditor
                    value={cellValue(row, column)}
                    {column}
                    onSave={(val) => onCellSave(row.id, column.id, val)}
                  />
                {/if}
              </td>
            {/each}
            <td class="db-td db-td--actions"></td>
            <td class="db-td db-td--row-actions">
              <button
                class="db-btn db-btn--icon"
                onclick={() => onDeleteRows([row.id])}
                title="Delete row"
                aria-label="Delete row"
              ><Trash2 size={13} strokeWidth={1.75} /></button>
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
  .db-th.db-tick,
  .db-td.db-tick {
    width: 34px;
    min-width: 34px;
    padding: 6px 0 6px 12px;
    cursor: default;
    user-select: none;
  }
  .db-tick input {
    width: 15px;
    height: 15px;
    margin: 0;
    vertical-align: middle;
    accent-color: var(--color-interactive);
    cursor: pointer;
  }
  .db-row--ticked .db-td {
    background: var(--color-surface-hover);
  }
  .db-selection {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-border-primary);
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--color-text-secondary);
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
  .db-row:hover .db-btn--icon,
  .db-btn--icon:focus-visible {
    opacity: 1;
  }
  /* No mouse to hover with. */
  @media (hover: none) {
    .db-btn--icon {
      opacity: 1;
    }
  }
</style>

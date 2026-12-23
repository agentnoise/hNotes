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
    deleteRows as storeDeleteRows,
    updateCell as storeUpdateCell,
  } from '@stores/database.svelte';
  import { optionColor } from '@utils/databaseRow';
  import CellEditor from './CellEditor.svelte';
  import DatabaseRowMenu from './DatabaseRowMenu.svelte';
  import X from 'lucide-svelte/icons/x';
  import Trash2 from 'lucide-svelte/icons/trash-2';

  interface Props {
    row: DatabaseRow;
    columns: ColumnDef[];
    /** The column used for grouping (excluded from card display) */
    groupingColumnId: string;
    /** Database ID for API calls */
    dbId: string;
    /** Show the row on a page of its own (Notebook), in place of in here. */
    onOpen?: () => void;
    /** It is shown there now. */
    open?: boolean;
  }

  let { row, columns, groupingColumnId, dbId, onOpen, open = false }: Props = $props();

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

  /** The next thing to know about the row after its name. */
  const subtitle = $derived.by(() => {
    if (!onOpen) return '';
    const column = displayColumns.find((c) => c.type === 'text' && c !== titleColumn);
    return column ? String(getCellValue(column) ?? '').trim() : '';
  });

  function toggleExpand(): void {
    if (onOpen) {
      onOpen();
      return;
    }
    expanded = !expanded;
  }

  function handleCellSave(columnId: string, value: unknown): void {
    storeUpdateCell(dbId, row.id, columnId, value);
  }

  let menu = $state<{ x: number; y: number } | null>(null);

  function handleDelete(): void {
    menu = null;
    void storeDeleteRows(dbId, [row.id]);
  }

  function handleContextMenu(event: MouseEvent): void {
    // Leave the browser's own menu to text being edited, links and selections.
    const target = event.target as HTMLElement;
    if (target.closest('input:not([type="checkbox"]), textarea, select, a') || window.getSelection()?.toString()) return;
    event.preventDefault();
    menu = { x: event.clientX, y: event.clientY };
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
  class:kanban-card--open={open}
  draggable="true"
  ondragstart={handleDragStart}
  ondragend={handleDragEnd}
  oncontextmenu={handleContextMenu}
>
  {#if !expanded}
    <!-- Compact card view -->
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div class="kanban-card-compact" onclick={toggleExpand} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleExpand(); } }} role="button" tabindex="0">
      <div class="kanban-card-title">{getTitle() || 'Untitled'}</div>
      {#if subtitle}<div class="kanban-card-subtitle">{subtitle}</div>{/if}
      <div class="kanban-card-badges">
        {#each badgeColumns as col}
          {@const val = getCellValue(col)}
          {#if col.type === 'select' && typeof val === 'string' && val}
            <span class="kanban-badge kanban-badge--select" style:--option="var(--nb-tab-{optionColor(col.options ?? [], val)})">{val}</span>
          {:else if col.type === 'multi_select' && Array.isArray(val)}
            {#each val as v}
              {#if typeof v === 'string' && v}
                <span class="kanban-badge kanban-badge--multiselect" style:--option="var(--nb-tab-{optionColor(col.options ?? [], v)})">{v}</span>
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
            <span class="kanban-card-date">{onOpen ? val : `📅 ${val}`}</span>
          {/if}
        {/each}
      </div>
    </div>
  {:else}
    <!-- Expanded inline editor -->
    <div class="kanban-card-expanded">
      <div class="kanban-card-expanded-header">
        <span class="kanban-card-expanded-title">Edit Row</span>
        <button class="kanban-card-close kanban-card-delete" onclick={handleDelete} title="Delete row" aria-label="Delete row">
          <Trash2 size={13} strokeWidth={1.75} />
        </button>
        <button class="kanban-card-close" onclick={toggleExpand} title="Close" aria-label="Close">
          <X size={13} strokeWidth={2} />
        </button>
      </div>
      <div class="kanban-card-fields">
        {#each columns as column}
          <div class="kanban-card-field">
            <label class="kanban-card-field-label">{column.name}</label>
            <div class="kanban-card-field-value">
              <CellEditor
                value={getCellValue(column)}
                {column}
                onSave={(val) => handleCellSave(column.id, val)}
              />
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>

{#if menu}
  <DatabaseRowMenu x={menu.x} y={menu.y} count={1} onOpen={onOpen && (() => { menu = null; onOpen(); })} onDelete={handleDelete} onClose={() => { menu = null; }} />
{/if}

<style>
  /* Almanac §7 `.kcard` — bordered, no fill, no radius. */
  .kanban-card {
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: none;
    margin-bottom: 12px;
    cursor: grab;
    transition: background 0.15s ease;
  }

  .kanban-card:hover {
    background: var(--color-surface-secondary);
  }

  .kanban-card--expanded {
    cursor: default;
  }

  .kanban-card-compact {
    padding: 13px 14px;
  }

  /* Title — serif 15.5/500 (spec §7 `.ctitle`). */
  .kanban-card-title {
    font-family: var(--font-read);
    font-size: 15.5px;
    font-weight: 500;
    line-height: 1.25;
    color: var(--color-text-primary);
    margin-bottom: 9px;
    word-break: break-word;
  }

  .kanban-card-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 4px;
  }

  /* Badges — bordered stamps, zero radius (Almanac `.stamp` family). */
  .kanban-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 0;
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    white-space: nowrap;
    border: 1px solid var(--color-border-primary);
    background: transparent;
    color: var(--color-text-secondary);
  }

  .kanban-badge--select {
    color: var(--color-text-secondary);
  }

  .kanban-badge--multiselect {
    color: var(--color-text-tertiary);
  }

  /* Meta — mono 10.5 (spec §7 `.cmeta`). */
  .kanban-card-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    align-items: center;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--color-text-tertiary);
  }

  .kanban-card-checkbox {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .kanban-card-checkbox--checked {
    color: var(--color-interactive);
  }

  .kanban-card-checkbox-label {
    font-size: 10.5px;
  }

  .kanban-card-date {
    font-family: var(--font-mono);
    font-size: 10.5px;
  }

  /* Expanded editor */
  .kanban-card-expanded {
    padding: 12px 14px;
  }

  .kanban-card-expanded-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }

  .kanban-card-expanded-title {
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  .kanban-card-close {
    background: none;
    border: none;
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    color: var(--color-text-tertiary);
    padding: 2px 4px;
    border-radius: 0;
    transition: color 0.15s ease;
  }

  .kanban-card-delete {
    margin-left: auto;
  }

  .kanban-card-close:hover {
    color: var(--color-interactive);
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
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--color-text-tertiary);
  }

  .kanban-card-field-value {
    min-height: 28px;
  }
</style>
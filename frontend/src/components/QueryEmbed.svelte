<script lang="ts">
  /**
   * QueryEmbed (§67) — the unified query renderer. Runs a `query` fence against
   * a source (`notes` or a database path) via `POST /query` and renders the rows
   * as table / list / board. Database results keep editable cells; notes results
   * are read-only and open the note on click (via the hidden `_path` column).
   * Re-runs when the query or the relevant source revision changes.
   */
  import { runUnifiedQuery } from '@api/client';
  import { getAnyDbRevision, getDbRevision, updateCell, getWorkspaceRoot } from '@stores/database.svelte';
  import { getNotesRevision } from '@stores/notesRevision.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { setPendingScroll } from '@stores/pendingScroll.svelte';
  import type { DbQueryColumn, UnifiedQueryResponse, ColumnDef, ColumnType, DatavizChartType } from '@app-types/index';
  import type { QueryView } from '@utils/queryConfig';
  import CellEditor from './database/CellEditor.svelte';
  import ChartRenderer from './dataviz/ChartRenderer.svelte';

  interface Props {
    from: string;
    sql: string;
    view: QueryView;
    board?: string;
    chartType?: DatavizChartType;
    parseError?: string | null;
  }

  let { from, sql, view, board, chartType, parseError = null }: Props = $props();

  let result = $state<UnifiedQueryResponse | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);

  const isNotes = $derived(from === 'notes');

  // Re-run on query change or the relevant source revision bump.
  $effect(() => {
    void sql;
    if (from === 'notes' || from === '$tasks') void getNotesRevision();
    void (from === '$tasks' ? getAnyDbRevision() : getDbRevision(from));
    if (parseError) {
      loading = false;
      return;
    }
    void run();
  });

  let latestRun = 0;

  async function run(): Promise<void> {
    const thisRun = ++latestRun;
    loading = true;
    error = null;
    try {
      const answer = await runUnifiedQuery(from, sql, getWorkspaceRoot() || undefined);
      if (thisRun !== latestRun) return; // a newer run is on its way
      result = answer;
    } catch (e) {
      if (thisRun !== latestRun) return;
      result = null;
      error = e instanceof Error ? e.message : 'Query failed';
    } finally {
      if (thisRun === latestRun) loading = false;
    }
  }

  // --- shared column helpers (mirror DbQueryEmbed) ---
  function isEditableColumn(col: DbQueryColumn): boolean {
    return col.col_id !== null && col.type !== null;
  }
  function toColumnDef(col: DbQueryColumn): ColumnDef {
    return { id: col.col_id ?? col.name, name: col.name, type: (col.type ?? 'text') as ColumnType, options: col.options };
  }
  function columnHeader(name: string): string {
    return name === '_db_path' ? 'Source' : name;
  }
  function colIndex(name: string): number {
    return result ? result.columns.findIndex((c) => c.name === name) : -1;
  }
  /** Case-insensitive column lookup — used for the generic "go to source"
   *  affordance, which keys off the visible `path` / `line_number` columns a
   *  database-source query (e.g. `from: $tasks`) may surface. The notes
   *  source's hidden `_path` plumbing is matched exactly by `colIndex`. */
  function colIndexCI(name: string): number {
    if (!result) return -1;
    const lower = name.toLowerCase();
    return result.columns.findIndex((c) => c.name.toLowerCase() === lower);
  }
  const rowIdIndex = $derived(colIndex('_row_id'));
  const pathIndex = $derived(colIndex('_path'));
  /** Visible `path` column for the generic go-to-source affordance (database
   *  source only — notes already uses the hidden `_path`). `-1` when absent. */
  const visiblePathIndex = $derived(colIndexCI('path'));
  /** Optional `line_number` column paired with `path` for scroll-to-line. */
  const lineIndex = $derived(colIndexCI('line_number'));
  const visibleColumnIndices = $derived.by((): number[] => {
    if (!result) return [];
    return result.columns
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.name === '_db_path' || !c.name.startsWith('_'))
      .map(({ i }) => i);
  });
  /** First visible column index — the label column for list/board. */
  const labelIndex = $derived.by((): number => {
    const nameIdx = colIndex('name');
    if (nameIdx >= 0) return nameIdx;
    return visibleColumnIndices[0] ?? 0;
  });

  function renderReadOnly(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? '✓' : '';
    if (Array.isArray(value)) return value.join(', ');
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function handleSave(rowIdx: number, colIdx: number, value: unknown): void {
    if (!result) return;
    const col = result.columns[colIdx];
    if (!isEditableColumn(col) || rowIdIndex === -1) return;
    const rowId = result.rows[rowIdx][rowIdIndex];
    if (typeof rowId !== 'string') return;
    void updateCell(from, rowId, col.col_id as string, value);
  }

  /** Whether rows should render as clickable "go to source" handles. True
   *  when either the notes-source hidden `_path` plumbing or a database-source
   *  visible `path` column is present. */
  const hasPath = $derived(pathIndex >= 0 || visiblePathIndex >= 0);

  /** Resolve the source-note path for a row from whichever handle is present.
   *  Returns the empty string when no handle is available. */
  function rowPath(row: unknown[]): string {
    if (pathIndex >= 0) {
      const v = row[pathIndex];
      if (typeof v === 'string' && v) return v;
    }
    if (visiblePathIndex >= 0) {
      const v = row[visiblePathIndex];
      if (typeof v === 'string' && v) return v;
    }
    return '';
  }

  function openRow(row: unknown[]): void {
    const path = rowPath(row);
    if (!path) return;
    if (lineIndex >= 0) {
      const lineVal = row[lineIndex];
      // `line_number` is stored as a 1-based integer; tolerate string coercion.
      const line = typeof lineVal === 'number' ? lineVal : parseInt(String(lineVal), 10);
      if (Number.isFinite(line) && line > 0) {
        setPendingScroll(path, line);
      }
    }
    openTab(path, { preview: true });
  }

  // Board grouping by the configured column.
  const groups = $derived.by(() => {
    if (view !== 'board' || !board || !result) return [];
    const bi = colIndex(board);
    if (bi < 0) return [];
    const map = new Map<string, unknown[][]>();
    for (const row of result.rows) {
      const k = renderReadOnly(row[bi]) || '—';
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(row);
    }
    return [...map.entries()].map(([title, rows]) => ({ title, rows }));
  });
</script>

<div class="qe" contenteditable="false">
  {#if parseError}
    <div class="qe-error"><strong>query:</strong> {parseError}</div>
  {:else if error}
    <div class="qe-error"><strong>query:</strong> {error}</div>
  {:else if loading && !result}
    <div class="qe-muted">Running…</div>
  {:else if result}
    {@const r = result}
    {#if view === 'chart' && chartType}
      <ChartRenderer {chartType} data={r} />
    {:else if r.rows.length === 0}
      <div class="qe-muted">No matching {isNotes ? 'notes' : 'rows'}.</div>
    {:else if view === 'list'}
      <ul class="qe-list">
        {#each r.rows as row, i (i)}
          <li>
            {#if hasPath}
              <button type="button" class="qe-link" onclick={() => openRow(row)}>{renderReadOnly(row[labelIndex])}</button>
            {:else}
              <span class="qe-line">{renderReadOnly(row[labelIndex])}</span>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if view === 'board'}
      <div class="qe-board">
        {#each groups as group (group.title)}
          <div class="qe-col">
            <div class="qe-col-head">{group.title} <span class="qe-count">{group.rows.length}</span></div>
            {#each group.rows as row, i (i)}
              {#if hasPath}
                <button type="button" class="qe-card" onclick={() => openRow(row)}>{renderReadOnly(row[labelIndex])}</button>
              {:else}
                <div class="qe-card qe-card--static">{renderReadOnly(row[labelIndex])}</div>
              {/if}
            {/each}
          </div>
        {/each}
      </div>
    {:else}
      <table class="qe-table">
        <thead>
          <tr>{#each visibleColumnIndices as ci (ci)}<th>{columnHeader(r.columns[ci].name)}</th>{/each}</tr>
        </thead>
        <tbody>
          {#each r.rows as row, rowIdx (rowIdx)}
            <tr
              class:clickable={hasPath}
              tabindex={hasPath ? 0 : undefined}
              role={hasPath ? 'link' : undefined}
              onclick={hasPath ? () => openRow(row) : undefined}
              onkeydown={hasPath ? (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRow(row); } } : undefined}
            >
              {#each visibleColumnIndices as ci (ci)}
                {@const col = r.columns[ci]}
                <td>
                  {#if r.editable && isEditableColumn(col)}
                    <CellEditor value={row[ci]} column={toColumnDef(col)} onSave={(v) => handleSave(rowIdx, ci, v)} />
                  {:else}
                    {renderReadOnly(row[ci])}
                  {/if}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    <div class="qe-foot">
      {#if !isNotes && r.editable}<span class="qe-badge">editable</span>{/if}
      {r.rows.length} {isNotes ? 'note' : 'row'}{r.rows.length === 1 ? '' : 's'}
    </div>
  {/if}
</div>

<style>
  .qe { margin: 8px 0; font-family: var(--font-read); font-size: 14px; color: var(--color-text-primary); }
  .qe-error { padding: 8px 10px; border: 1px solid var(--color-border-danger); background: var(--color-danger-light); color: var(--color-danger); font-size: 13px; }
  .qe-muted { color: var(--color-text-tertiary); font-style: italic; font-size: 13px; }
  .qe-table { width: 100%; border-collapse: collapse; border: 1px solid var(--color-border-strong); }
  .qe-table th { text-align: left; font-family: var(--font-ui); font-weight: 700; font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--color-text-secondary); padding: 6px 10px; border-bottom: 2px solid var(--color-border-strong); }
  .qe-table td { padding: 6px 10px; border-bottom: 1px solid var(--color-border-primary); }
  .qe-table tr.clickable { cursor: pointer; }
  .qe-table tr.clickable:hover { background: var(--color-surface-hover); }
  .qe-table tr.clickable:focus-visible { outline: 2px solid var(--color-interactive); outline-offset: -2px; }
  .qe-list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--color-border-primary); }
  .qe-list li { border-bottom: 1px solid var(--color-border-primary); }
  .qe-list li:last-child { border-bottom: none; }
  .qe-link, .qe-card { display: block; width: 100%; text-align: left; background: transparent; border: none; cursor: pointer; color: var(--color-text-link); font-family: var(--font-read); font-size: 14px; padding: 7px 10px; }
  .qe-line { display: block; padding: 7px 10px; }
  .qe-link:hover, .qe-card:hover { background: var(--color-surface-hover); }
  .qe-board { display: flex; gap: 12px; overflow-x: auto; }
  .qe-col { flex: 0 0 220px; border: 1px solid var(--color-border-primary); }
  .qe-col-head { font-family: var(--font-ui); font-weight: 700; font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--color-text-secondary); padding: 6px 10px; border-bottom: 2px solid var(--color-border-strong); }
  .qe-count { font-family: var(--font-mono); color: var(--color-text-tertiary); }
  .qe-card { border-bottom: 1px solid var(--color-border-primary); }
  .qe-card--static { color: var(--color-text-primary); cursor: default; }
  .qe-foot { margin-top: 4px; font-family: var(--font-mono); font-size: 10.5px; color: var(--color-text-tertiary); display: flex; gap: 8px; align-items: center; }
  .qe-badge { padding: 1px 6px; border-radius: 0; background: var(--color-success-light); color: var(--color-success-text); text-transform: uppercase; letter-spacing: 0.06em; }
</style>

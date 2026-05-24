<script lang="ts">
  /**
   * DbQueryEmbed — render a SQL query result inside a note.
   *
   * Mounted by `NoteViewer` for each `[data-dbquery-embed]` placeholder
   * produced by the markdown extension. Calls `queryDatabase` and renders
   * the rows in a small table. When the backend marks the result `editable`
   * and a column resolves to a known `col_id`, the matching cell editor is
   * embedded inline; saves go through the database store's `updateCell`
   * (which bumps the per-path revision so the embed re-fetches).
   */
  import { queryDatabase } from '@api/client';
  import { getDbRevision, updateCell, getWorkspaceRoot } from '@stores/database.svelte';
  import type { DbQueryColumn, DbQueryResponse, ColumnDef, ColumnType } from '@app-types/index';

  import CellEditorText from './CellEditorText.svelte';
  import CellEditorNumber from './CellEditorNumber.svelte';
  import CellEditorSelect from './CellEditorSelect.svelte';
  import CellEditorMultiSelect from './CellEditorMultiSelect.svelte';
  import CellEditorDate from './CellEditorDate.svelte';
  import CellEditorCheckbox from './CellEditorCheckbox.svelte';
  import CellEditorUrl from './CellEditorUrl.svelte';
  import CellEditorNoteLink from './CellEditorNoteLink.svelte';

  interface Props {
    path: string;
    sql: string;
    /** Every `@from` entry from the fence (literals or globs). When non-empty
     *  the query goes through the multi-source path on the server: the URL
     *  `path` is just a positional anchor and the actual sources are these. */
    paths?: string[];
    /** `@on-missing skip|error` from the fence. Only used in multi mode. */
    onMissing?: 'skip' | 'error';
  }

  let { path, sql, paths, onMissing }: Props = $props();

  /** Multi-source mode when the user wrote multiple `@from` lines OR a single
   *  one containing a glob metacharacter. The server still does the real
   *  glob expansion — we just decide which call shape to send. */
  const isMulti = $derived(
    (paths?.length ?? 0) > 1 || (paths?.length === 1 && /[*?{[]/.test(paths[0])),
  );

  let result = $state<DbQueryResponse | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);

  /** Re-run the query whenever path/sql change OR the database revision bumps. */
  $effect(() => {
    const rev = getDbRevision(path);
    void rev; // make this $effect reactive on revision changes
    void runQuery();
  });

  async function runQuery(): Promise<void> {
    loading = true;
    error = null;
    try {
      const opts = isMulti ? { from: paths, onMissing } : undefined;
      result = await queryDatabase(path, sql, getWorkspaceRoot() || undefined, opts);
    } catch (err) {
      result = null;
      error = err instanceof Error ? err.message : 'Query failed';
    } finally {
      loading = false;
    }
  }

  /** True iff a result column carries a real underlying column we can edit. */
  function isEditableColumn(col: DbQueryColumn): boolean {
    return col.col_id !== null && col.type !== null;
  }

  /** Convert a query-result column into a ColumnDef suitable for the cell editors. */
  function toColumnDef(col: DbQueryColumn): ColumnDef {
    return {
      id: col.col_id ?? col.name,
      name: col.name,
      type: (col.type ?? 'text') as ColumnType,
      options: col.options,
    };
  }

  /** Find the index of `_row_id` in the projection so we can address the row
   *  to PATCH on save. Returns -1 if the projection doesn't include it. */
  const rowIdIndex = $derived.by((): number => {
    if (!result) return -1;
    return result.columns.findIndex((c) => c.name === '_row_id');
  });

  /** Indices of columns that should actually be displayed. Hides any column
   *  whose name starts with `_` — these are SQLite internals (`_row_id`,
   *  `_created_at`, `_updated_at`, `_position`) the user shouldn't have to
   *  look at when running `SELECT * FROM data`. To surface one explicitly,
   *  alias it: `SELECT _created_at AS Created FROM data`. */
  const visibleColumnIndices = $derived.by((): number[] => {
    if (!result) return [];
    return result.columns
      .map((c, i) => ({ c, i }))
      // Hide SQLite internals (`_row_id`, `_created_at`, etc.) — but always
      // surface `_db_path` since it's the "which database did this row come
      // from?" answer the multi-source view exists to provide.
      .filter(({ c }) => c.name === '_db_path' || !c.name.startsWith('_'))
      .map(({ i }) => i);
  });

  /** Header label for a result column. `_db_path` is shown as "Source" so
   *  the user doesn't see an internal-looking name in a table they wrote. */
  function columnHeader(name: string): string {
    return name === '_db_path' ? 'Source' : name;
  }

  function handleSave(rowIdx: number, colIdx: number, value: unknown): void {
    if (!result) return;
    const col = result.columns[colIdx];
    if (!isEditableColumn(col)) return;
    if (rowIdIndex === -1) return;
    const rowId = result.rows[rowIdx][rowIdIndex];
    if (typeof rowId !== 'string') return;
    void updateCell(path, rowId, col.col_id as string, value);
  }

  function renderReadOnly(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? '✓' : '';
    if (Array.isArray(value)) return value.join(', ');
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }
</script>

<div class="dbquery-embed" data-testid="dbquery-embed">
  {#if loading && result === null}
    <div class="dbquery-embed__loading">Loading…</div>
  {:else if error}
    <div class="dbquery-embed__error" role="alert">
      <strong>dbquery error:</strong>
      {error}
    </div>
  {:else if result}
    {@const r = result}
    <div class="dbquery-embed__meta">
      {#if r.sources.length > 1}
        <span class="dbquery-embed__path">{r.sources.length} sources</span>
      {:else}
        <span class="dbquery-embed__path">{r.sources[0] ?? path}</span>
      {/if}
      {#if r.editable}
        <span class="dbquery-embed__badge dbquery-embed__badge--editable">editable</span>
      {:else}
        <span class="dbquery-embed__badge">read-only</span>
      {/if}
      <span class="dbquery-embed__count">{r.rows.length} row{r.rows.length === 1 ? '' : 's'}</span>
      {#if r.skipped.length > 0}
        <span
          class="dbquery-embed__skipped"
          title={r.skipped.map((s) => `${s.path}: ${s.reason}`).join('\n')}
        >
          {r.skipped.length} skipped
        </span>
      {/if}
    </div>

    {#if r.rows.length === 0}
      <div class="dbquery-embed__empty">No matching rows.</div>
    {:else}
      <div class="dbquery-embed__scroll">
        <table class="dbquery-embed__table">
          <thead>
            <tr>
              {#each visibleColumnIndices as ci (ci)}
                <th>{columnHeader(r.columns[ci].name)}</th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each r.rows as row, rowIdx (rowIdx)}
              <tr>
                {#each visibleColumnIndices as ci (ci)}
                  {@const col = r.columns[ci]}
                  {@const cellValue = row[ci]}
                  <td>
                    {#if r.editable && isEditableColumn(col)}
                      {@const colDef = toColumnDef(col)}
                      {#if col.type === 'text'}
                        <CellEditorText
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'number'}
                        <CellEditorNumber
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'select'}
                        <CellEditorSelect
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'multi_select'}
                        <CellEditorMultiSelect
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'date'}
                        <CellEditorDate
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'checkbox'}
                        <CellEditorCheckbox
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'url'}
                        <CellEditorUrl
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else if col.type === 'note_link'}
                        <CellEditorNoteLink
                          value={cellValue}
                          column={colDef}
                          onSave={(v) => handleSave(rowIdx, ci, v)}
                        />
                      {:else}
                        {renderReadOnly(cellValue)}
                      {/if}
                    {:else}
                      {renderReadOnly(cellValue)}
                    {/if}
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</div>

<style>
  .dbquery-embed {
    margin: 1em 0;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary, #ffffff);
    overflow: hidden;
  }

  .dbquery-embed__loading,
  .dbquery-embed__empty {
    padding: 0.75rem 1rem;
    color: var(--color-text-tertiary, #9ca3af);
    font-size: 0.85rem;
    font-style: italic;
  }

  .dbquery-embed__error {
    padding: 0.75rem 1rem;
    background: var(--color-danger-light, #fef2f2);
    color: var(--color-danger, #dc2626);
    font-size: 0.85rem;
  }

  .dbquery-embed__meta {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.75rem;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
    font-size: 0.75rem;
    color: var(--color-text-secondary, #6b7280);
  }

  .dbquery-embed__path {
    font-family: var(--font-mono);
  }

  .dbquery-embed__badge {
    padding: 0.05rem 0.4rem;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-tertiary, #f3f4f6);
    color: var(--color-text-tertiary, #9ca3af);
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .dbquery-embed__badge--editable {
    background: var(--color-success-light, #ecfdf5);
    color: var(--color-success-text, #059669);
  }

  .dbquery-embed__count {
    margin-left: auto;
  }

  .dbquery-embed__skipped {
    padding: 0.05rem 0.4rem;
    border-radius: 999px;
    background: var(--color-warning-light, #fffbeb);
    color: var(--color-warning, #d97706);
    font-size: 0.75rem;
    cursor: help;
  }

  .dbquery-embed__scroll {
    overflow-x: auto;
  }

  .dbquery-embed__table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }

  .dbquery-embed__table th,
  .dbquery-embed__table td {
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    text-align: left;
    vertical-align: top;
  }

  .dbquery-embed__table th {
    font-weight: 600;
    color: var(--color-text-heading, #111827);
    background: var(--color-surface-secondary, #f9fafb);
  }

  .dbquery-embed__table tr:last-child td {
    border-bottom: none;
  }
</style>

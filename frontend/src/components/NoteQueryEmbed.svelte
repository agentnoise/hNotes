<script lang="ts">
  /**
   * NoteQueryEmbed (§60) — runs a notequery SELECT over the projected `notes`
   * table and renders the matching notes as a table / list / board. Read-only;
   * clicking a note opens it. Re-runs when the query or the notes change.
   */
  import { runNoteQuery } from '@api/client';
  import { getWorkspaceRoot } from '@stores/database.svelte';
  import { getNotesRevision } from '@stores/notesRevision.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import type { NoteQueryResponse, NoteQueryCell } from '@app-types/index';
  import type { NotequeryView } from '@utils/notequeryConfig';

  interface Props {
    sql: string;
    view: NotequeryView;
    fields: string[];
    board?: string;
    /** Parse error from the fence config; shown instead of running. */
    parseError?: string | null;
  }

  let { sql, view, fields, board, parseError = null }: Props = $props();

  let result = $state<NoteQueryResponse | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function run(): Promise<void> {
    if (parseError) return;
    loading = true;
    error = null;
    try {
      result = await runNoteQuery(sql, getWorkspaceRoot() || undefined);
    } catch (e) {
      error = e instanceof Error ? e.message : 'Query failed';
      result = null;
    } finally {
      loading = false;
    }
  }

  // Re-run when the query changes or the vault's notes revision bumps.
  $effect(() => {
    void sql;
    void getNotesRevision();
    run();
  });

  function display(v: NoteQueryCell): string {
    return v == null ? '' : String(v);
  }

  function open(row: Record<string, NoteQueryCell>): void {
    const path = row.path;
    if (typeof path === 'string' && path) openTab(path);
  }

  // Board grouping (client-side) by the configured key.
  const groups = $derived.by(() => {
    if (view !== 'board' || !board || !result) return [];
    const map = new Map<string, Record<string, NoteQueryCell>[]>();
    for (const row of result.rows) {
      const k = display(row[board]) || '—';
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(row);
    }
    return [...map.entries()].map(([title, rows]) => ({ title, rows }));
  });

  function rowLabel(row: Record<string, NoteQueryCell>): string {
    return display(row.name) || display(row.path) || 'Untitled';
  }
</script>

<div class="nq" contenteditable="false">
  {#if parseError}
    <div class="nq-error"><strong>notequery:</strong> {parseError}</div>
  {:else if error}
    <div class="nq-error"><strong>notequery:</strong> {error}</div>
  {:else if loading && !result}
    <div class="nq-muted">Running…</div>
  {:else if result}
    {@const rows = result.rows}
    {#if rows.length === 0}
      <div class="nq-muted">No matching notes.</div>
    {:else if view === 'list'}
      <ul class="nq-list">
        {#each rows as row (row.path)}
          <li>
            <button type="button" class="nq-link" onclick={() => open(row)}>{rowLabel(row)}</button>
          </li>
        {/each}
      </ul>
    {:else if view === 'board'}
      <div class="nq-board">
        {#each groups as group (group.title)}
          <div class="nq-col">
            <div class="nq-col-head">{group.title} <span class="nq-count">{group.rows.length}</span></div>
            {#each group.rows as row (row.path)}
              <button type="button" class="nq-card" onclick={() => open(row)}>{rowLabel(row)}</button>
            {/each}
          </div>
        {/each}
      </div>
    {:else}
      <table class="nq-table">
        <thead>
          <tr>{#each fields as f (f)}<th>{f}</th>{/each}</tr>
        </thead>
        <tbody>
          {#each rows as row (row.path)}
            <tr onclick={() => open(row)}>
              {#each fields as f (f)}<td>{display(row[f])}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    <div class="nq-foot">{rows.length} note{rows.length === 1 ? '' : 's'}</div>
  {/if}
</div>

<style>
  .nq {
    margin: 8px 0;
    font-family: var(--font-read);
    font-size: 14px;
    color: var(--color-text-primary);
  }
  .nq-error {
    padding: 8px 10px;
    border: 1px solid var(--color-border-danger);
    background: var(--color-danger-light);
    color: var(--color-danger);
    font-size: 13px;
  }
  .nq-muted {
    color: var(--color-text-tertiary);
    font-style: italic;
    font-size: 13px;
  }
  .nq-table {
    width: 100%;
    border-collapse: collapse;
    border: 1px solid var(--color-border-strong);
  }
  .nq-table th {
    text-align: left;
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
    padding: 6px 10px;
    border-bottom: 2px solid var(--color-border-strong);
  }
  .nq-table td {
    padding: 6px 10px;
    border-bottom: 1px solid var(--color-border-primary);
  }
  .nq-table tbody tr {
    cursor: pointer;
  }
  .nq-table tbody tr:hover {
    background: var(--color-surface-hover);
  }
  .nq-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--color-border-primary);
  }
  .nq-list li {
    border-bottom: 1px solid var(--color-border-primary);
  }
  .nq-list li:last-child {
    border-bottom: none;
  }
  .nq-link,
  .nq-card {
    display: block;
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    cursor: pointer;
    color: var(--color-text-link);
    font-family: var(--font-read);
    font-size: 14px;
    padding: 7px 10px;
  }
  .nq-link:hover,
  .nq-card:hover {
    background: var(--color-surface-hover);
  }
  .nq-board {
    display: flex;
    gap: 12px;
    overflow-x: auto;
  }
  .nq-col {
    flex: 0 0 220px;
    border: 1px solid var(--color-border-primary);
  }
  .nq-col-head {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
    padding: 6px 10px;
    border-bottom: 2px solid var(--color-border-strong);
  }
  .nq-count {
    font-family: var(--font-mono);
    color: var(--color-text-tertiary);
  }
  .nq-card {
    border-bottom: 1px solid var(--color-border-primary);
  }
  .nq-foot {
    margin-top: 4px;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--color-text-tertiary);
  }
</style>

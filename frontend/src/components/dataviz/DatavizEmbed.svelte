<script lang="ts">
  /**
   * DatavizEmbed — render a chart visualization inside a note.
   *
   * Mounted by NoteViewer for each `[data-dataviz-embed]` placeholder
   * and by CodeBlockNodeView for `dataviz` code blocks in the editor.
   * Calls `queryDatabase` with SQL generated from the chart config
   * and renders a ChartRenderer component.
   */
  import { getDatabase, queryDatabase } from '@api/client';
  import { getDbRevision, getWorkspaceRoot } from '@stores/database.svelte';
  import type { DbQueryResponse, DatavizConfig } from '@app-types/index';
  import { generateDatavizSQL } from '@utils/datavizConfig';
  import ChartRenderer from './ChartRenderer.svelte';

  interface Props {
    path: string;
    config: DatavizConfig;
  }

  let { path, config }: Props = $props();

  let result = $state<DbQueryResponse | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);

  $effect(() => {
    const rev = getDbRevision(path);
    void rev;
    void runQuery();
  });

  async function runQuery(): Promise<void> {
    loading = true;
    error = null;
    try {
      const root = getWorkspaceRoot() || undefined;
      const db = await getDatabase(path, root);
      const map = new Map<string, string>();
      for (const col of db.schema.columns) {
        map.set(col.name, col.id);
      }

      const generatedSql = generateDatavizSQL(config, map);
      result = await queryDatabase(path, generatedSql, root);
    } catch (err) {
      result = null;
      error = err instanceof Error ? err.message : 'Query failed';
    } finally {
      loading = false;
    }
  }
</script>

<div class="dataviz-embed">
  <div class="dataviz-header">
    <span class="dataviz-path">{path}</span>
    <span class="dataviz-chart-badge">{config.chart}</span>
    {#if result}
      <span class="dataviz-count">{result.rows.length} rows</span>
    {/if}
  </div>

  <div class="dataviz-body">
    {#if loading}
      <div class="dataviz-loading">Loading chart...</div>
    {:else if error}
      <div class="dataviz-error" role="alert">
        <strong>dataviz error:</strong> {error}
      </div>
    {:else if result && result.rows.length === 0}
      <div class="dataviz-empty">No data returned.</div>
    {:else if result}
      <ChartRenderer chartType={config.chart} data={result} />
    {/if}
  </div>
</div>

<style>
  .dataviz-embed {
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    margin: 4px 0;
    overflow: hidden;
  }

  .dataviz-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    font-size: 12px;
  }

  .dataviz-path {
    color: var(--color-text-secondary);
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .dataviz-chart-badge {
    font-size: 10px;
    font-weight: 600;
    color: var(--color-primary);
    background: var(--color-surface-active);
    border: 1px solid var(--color-primary);
    border-radius: var(--border-radius-sm);
    padding: 1px 6px;
    text-transform: uppercase;
  }

  .dataviz-count {
    font-size: 11px;
    color: var(--color-text-tertiary);
    margin-left: auto;
  }

  .dataviz-body {
    padding: 12px;
  }

  .dataviz-loading {
    text-align: center;
    padding: 24px;
    color: var(--color-text-secondary);
    font-size: 13px;
  }

  .dataviz-error {
    padding: 8px 12px;
    color: var(--color-danger);
    font-size: 13px;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
  }

  .dataviz-empty {
    text-align: center;
    padding: 24px;
    color: var(--color-text-tertiary);
    font-size: 13px;
    font-style: italic;
  }
</style>
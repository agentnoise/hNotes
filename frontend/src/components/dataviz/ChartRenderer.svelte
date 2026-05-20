<script lang="ts">
  /**
   * ChartRenderer — renders a Chart.js chart from a DbQueryResponse.
   *
   * Props:
   *  - chartType: which chart type to render
   *  - data: the query response (columns + rows)
   */
  import type { DatavizChartType } from '@app-types/index';
  import type { DbQueryResponse } from '@app-types/index';

  interface Props {
    chartType: DatavizChartType;
    data: DbQueryResponse;
  }

  let { chartType, data }: Props = $props();

  let canvasEl: HTMLCanvasElement | undefined = $state();
  let chartInstance: any | null = $state(null);
  let tableContainer: HTMLDivElement | undefined = $state();
  let renderError = $state<string | null>(null);

  $effect(() => {
    if (chartType === 'table') {
      renderTable();
      destroyChart();
      return;
    }
    void renderChart();
  });

  function destroyChart(): void {
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
  }

  function getThemeColors(): { text: string; grid: string } {
    if (typeof window === 'undefined') return { text: '#374151', grid: '#e5e7eb' };
    const style = getComputedStyle(document.documentElement);
    return {
      text: style.getPropertyValue('--color-text-secondary').trim() || '#6b7280',
      grid: style.getPropertyValue('--color-border-primary').trim() || '#e5e7eb',
    };
  }

  async function renderChart(): Promise<void> {
    renderError = null;
    const canvas = canvasEl;
    if (!canvas) return;

    try {
      // Chart.js v4 is tree-shakable: importing `chart.js` gives only the core
      // class — controllers/elements/scales/plugins must be registered, or
      // `new Chart()` throws "<type> is not a registered controller".
      const ChartMod = await import('chart.js');
      const Chart = ChartMod.Chart;
      Chart.register(...ChartMod.registerables);

      // Inline slice labels (pie only). Plugin is registered globally and
      // gated per-chart via the `datalabels` options block in buildChartData.
      const DataLabelsMod = await import('chartjs-plugin-datalabels');
      Chart.register(DataLabelsMod.default);

      // Matrix (heatmap) and treemap controllers/elements are not auto-registered
      // by their side-effect imports — the module exports them by name and we
      // must hand them to Chart.register, or new Chart() throws
      // "<type> is not a registered controller".
      if (chartType === 'heatmap') {
        const MatrixMod = await import('chartjs-chart-matrix');
        Chart.register(MatrixMod.MatrixController, MatrixMod.MatrixElement);
      }
      if (chartType === 'treemap') {
        const TreemapMod = await import('chartjs-chart-treemap');
        Chart.register(TreemapMod.TreemapController, TreemapMod.TreemapElement);
      }

      destroyChart();

      const theme = getThemeColors();
      const columns = data.columns.filter((c) => !c.name.startsWith('_'));
      const rows = data.rows;

      const chartTypeStr = chartType === 'area' ? 'line' : chartType === 'heatmap' ? 'matrix' : chartType;
      const config = buildChartData(chartType, chartTypeStr, columns, rows, theme);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      chartInstance = new (Chart as any)(ctx, config);
    } catch (err) {
      renderError = err instanceof Error ? err.message : 'Chart render failed';
      console.error('[ChartRenderer] Failed to render chart:', err);
    }
  }

  function buildChartData(
    vizType: DatavizChartType,
    chartJsType: string,
    columns: { name: string }[],
    rows: unknown[][],
    theme: { text: string; grid: string },
  ): Record<string, unknown> {
    const xIdx = 0;
    const yIdx = columns.length > 1 ? 1 : 0;
    const labels = rows.map((row) => String(row[xIdx] ?? ''));
    const values = rows.map((row) => Number(row[yIdx]) || 0);
    const yLabel = columns[yIdx]?.name ?? 'Y';

    const baseOptions: Record<string, unknown> = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: theme.text } },
        // Default: datalabels off. Per-chart blocks below opt in (pie).
        datalabels: { display: false },
      },
    };

    const scaleOptions: Record<string, unknown> = {
      x: { ticks: { color: theme.text }, grid: { color: theme.grid } },
      y: { ticks: { color: theme.text }, grid: { color: theme.grid } },
    };

    const withScales = { ...baseOptions, scales: scaleOptions };

    const pieDatalabels = {
      color: '#ffffff',
      font: { weight: 'bold', size: 12 },
      textStrokeColor: 'rgba(0,0,0,0.6)',
      textStrokeWidth: 2,
      formatter: (value: number, ctx: { chart: { data: { datasets: { data: number[] }[] } } }) => {
        const data = ctx.chart.data.datasets[0].data;
        const total = data.reduce((a, b) => a + (Number(b) || 0), 0);
        if (total === 0) return '';
        const pct = (value / total) * 100;
        return pct < 3 ? '' : `${pct.toFixed(1)}%`;
      },
    };

    const pieOptions = {
      ...baseOptions,
      plugins: {
        ...(baseOptions.plugins as Record<string, unknown>),
        datalabels: pieDatalabels,
      },
    };

    switch (vizType) {
      case 'bar':
        return { type: 'bar', data: { labels, datasets: [{ label: yLabel, data: values }] }, options: withScales };
      case 'line':
        return { type: 'line', data: { labels, datasets: [{ label: yLabel, data: values, fill: false, tension: 0.1 }] }, options: withScales };
      case 'area':
        return { type: 'line', data: { labels, datasets: [{ label: yLabel, data: values, fill: true, tension: 0.3 }] }, options: withScales };
      case 'pie':
        return { type: 'pie', data: { labels, datasets: [{ data: values }] }, options: pieOptions };
      case 'scatter':
        return {
          type: 'scatter',
          data: {
            datasets: [{
              label: yLabel,
              data: rows.map((row) => ({ x: Number(row[xIdx]) || 0, y: Number(row[yIdx]) || 0 })),
            }],
          },
          options: withScales,
        };
      case 'heatmap':
        return {
          type: 'matrix',
          data: {
            datasets: [{
              label: yLabel,
              data: rows.map((row) => ({
                x: Number(row[xIdx]) || 0,
                y: Number(row[yIdx]) || 0,
                v: Number(row.length > 2 ? row[2] : row[yIdx]) || 0,
              })),
            }],
          },
          options: baseOptions,
        };
      case 'treemap':
        return {
          type: 'treemap',
          data: {
            datasets: [{
              label: yLabel,
              tree: rows.map((row, i) => ({
                label: String(row[xIdx] ?? `Item ${i + 1}`),
                value: Number(row[yIdx]) || 0,
              })),
              key: 'value',
              groups: ['label'],
            }],
          },
          options: baseOptions,
        };
      default:
        return { type: chartJsType, data: { labels, datasets: [{ label: yLabel, data: values }] }, options: withScales };
    }
  }

  function renderTable(): void {
    const container = tableContainer;
    if (!container) return;
    const columns = data.columns.filter((c) => !c.name.startsWith('_'));
    let html = '<table class="dataviz-table"><thead><tr>';
    for (const col of columns) {
      html += `<th>${esc(col.name)}</th>`;
    }
    html += '</tr></thead><tbody>';
    for (const row of data.rows) {
      html += '<tr>';
      for (let i = 0; i < columns.length; i++) {
        html += `<td>${esc(fmt(row[i]))}</td>`;
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    container.innerHTML = html;
  }

  function fmt(val: unknown): string {
    if (val === null || val === undefined) return '';
    if (typeof val === 'boolean') return val ? '✓' : '';
    if (Array.isArray(val)) return val.join(', ');
    return String(val);
  }

  function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
</script>

{#if chartType === 'table'}
  <div class="dataviz-table-container" bind:this={tableContainer}></div>
{:else}
  <div class="dataviz-chart-container">
    <canvas bind:this={canvasEl}></canvas>
    {#if renderError}
      <div class="dataviz-render-error" role="alert">
        <strong>chart render failed:</strong> {renderError}
      </div>
    {/if}
  </div>
{/if}

<style>
  .dataviz-chart-container {
    position: relative;
    width: 100%;
    height: 280px;
  }

  .dataviz-render-error {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px 12px;
    color: var(--color-danger, #dc2626);
    font-size: 13px;
    text-align: center;
    background: var(--color-surface-secondary, #f9fafb);
    border-radius: var(--border-radius-sm, 4px);
  }

  .dataviz-table-container :global(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .dataviz-table-container :global(th) {
    text-align: left;
    padding: 6px 8px;
    font-weight: 600;
    font-size: 12px;
    color: var(--color-text-secondary);
    border-bottom: 2px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
  }

  .dataviz-table-container :global(td) {
    padding: 4px 8px;
    border-bottom: 1px solid var(--color-border-secondary);
    color: var(--color-text-primary);
  }

  .dataviz-table-container :global(tbody tr:hover) {
    background: var(--color-surface-hover);
  }
</style>
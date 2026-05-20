/**
 * Dataviz configuration parser and SQL generator.
 *
 * Parses `dataviz` fenced code blocks (YAML-like key-value pairs after the
 * `-- @from <path>` directive) and generates SQL SELECT statements that
 * can be sent to the existing `POST /api/v1/databases/:path/query` endpoint.
 *
 * Syntax mirrors `dbquery` for the `-- @from` directive. The rest of the
 * body uses simple `key: value` lines instead of SQL.
 */

import type { DatavizChartType, DatavizConfig } from '@app-types/index';

const VALID_CHART_TYPES: DatavizChartType[] = [
  'bar', 'line', 'pie', 'scatter', 'area', 'table', 'heatmap', 'treemap',
];

const AGGREGATION_Y_VALUES = ['count', 'avg', 'sum', 'min', 'max'];

/**
 * Parse a `dataviz` fenced code block body.
 * Extracts the `-- @from <path>` directive and YAML-like key-value config.
 *
 * Returns `{ path, config }` on success, or `{ path, config: null, error }`
 * if the config is invalid or incomplete.
 */
export function parseDatavizFence(body: string): {
  path: string | null;
  config: DatavizConfig | null;
  error: string | null;
} {
  const pathMatch = body.match(/^[\t ]*--[\t ]*@from\b\s*:?\s*(\S+)/m);
  const path = pathMatch ? pathMatch[1] : null;

  if (!path) {
    return { path: null, config: null, error: 'Missing -- @from <path> directive.' };
  }

  const lines = body.split('\n');
  const kv: Record<string, string> = {};

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('--')) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const value = trimmed.slice(colonIdx + 1).trim();
    if (key && value) {
      kv[key] = value;
    }
  }

  if (!kv.chart) {
    return { path, config: null, error: 'Missing "chart" type (e.g. chart: bar).' };
  }

  const chartType = kv.chart.toLowerCase();
  if (!VALID_CHART_TYPES.includes(chartType as DatavizChartType)) {
    return {
      path,
      config: null,
      error: `Invalid chart type "${kv.chart}". Valid: ${VALID_CHART_TYPES.join(', ')}.`,
    };
  }

  if (!kv.x) {
    return { path, config: null, error: 'Missing "x" column (e.g. x: Status).' };
  }

  if (!kv.y) {
    return { path, config: null, error: 'Missing "y" column or aggregate (e.g. y: Count).' };
  }

  const config: DatavizConfig = {
    chart: chartType as DatavizChartType,
    x: kv.x,
    y: kv.y,
  };

  for (const [key, value] of Object.entries(kv)) {
    if (key !== 'chart' && key !== 'x' && key !== 'y') {
      config[key] = value;
    }
  }

  return { path, config, error: null };
}

/**
 * Generate a SQL SELECT statement from a dataviz config.
 *
 * `columns` maps user-facing column display names (e.g. "Name") to
 * their SQLite column IDs (e.g. "col_a1b2c3d4"). When provided,
 * user-facing names in `config.x` and `config.y` are translated to
 * the real column IDs so the query can run against the `data` table.
 *
 * - Aggregation (y is "Count", "Avg", "Sum", "Min", "Max"):
 *   `SELECT {x}, {agg}({y_col}) AS {y} FROM data GROUP BY {x}`
 * - Scatter/heatmap (two numeric columns):
 *   `SELECT {x}, {y} FROM data`
 * - Table: `SELECT * FROM data`
 * - All others (bar, line, pie, area, treemap) with non-aggregate y:
 *   `SELECT {x}, {y} FROM data`
 */
export function generateDatavizSQL(
  config: DatavizConfig,
  columns?: Map<string, string>,
): string {
  if (config.chart === 'table') {
    return 'SELECT * FROM data';
  }

  const yLower = config.y.toLowerCase();
  const isAggregation = AGGREGATION_Y_VALUES.includes(yLower);
  const xCol = resolveColumnRef(config.x, columns);

  if (isAggregation) {
    const aggFunc = yLower.toUpperCase();
    return `SELECT ${xCol}, ${aggFunc}(*) AS ${quoteIdent(config.y)} FROM data GROUP BY ${xCol}`;
  }

  const yCol = resolveColumnRef(config.y, columns);
  return `SELECT ${xCol}, ${yCol} FROM data`;
}

/**
 * Resolve a user-facing column name to its SQLite column ID.
 *
 * If `columns` is provided and the name matches a display name in the
 * map, return the `col_<uuid>` value. Otherwise, fall back to the name
 * as-is (with standard SQL escaping for special characters).
 */
function resolveColumnRef(name: string, columns?: Map<string, string>): string {
  if (columns) {
    const colId = columns.get(name);
    if (colId) {
      return colId;
    }
  }
  return escapeColumnRef(name);
}

/**
 * Escape a column reference to handle columns with spaces or special chars.
 * Wraps in double-quotes if the name isn't a simple identifier.
 */
function escapeColumnRef(name: string): string {
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    return name;
  }
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Quote an identifier for use as a SQL alias.
 */
function quoteIdent(name: string): string {
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    return name;
  }
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Get the list of valid chart types.
 */
export function getValidChartTypes(): DatavizChartType[] {
  return [...VALID_CHART_TYPES];
}
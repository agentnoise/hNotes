/**
 * §67 Unified Query Engine — parse a `query` fenced block and build a SQL
 * `SELECT` for the chosen source.
 *
 *   from:   notes              # source: `notes`, or a database path
 *   folder: research           # (notes) restrict to a folder subtree
 *   tag:    project            # (notes) restrict to a tag
 *   where:  status = draft     # repeatable; AND-combined
 *   sort:   created desc
 *   limit:  50
 *   fields: name, status
 *   view:   table | list | board
 *   board:  status             # required for view: board
 *   sql:    SELECT … FROM …     # escape hatch — used verbatim, shape keys ignored;
 *                              # runs on until the next `key:` line
 *
 * Column names are *logical*: for `from: notes` the backend has implicit
 * columns (path/name/folder/created/modified/word_count/tags) and frontmatter
 * keys (resolved via `json_extract`); for a database source the backend
 * resolves bracket-quoted logical names to `col_id`.
 */

import type { DatavizChartType } from '@app-types/index';

export type QueryView = 'table' | 'list' | 'board' | 'chart';
export type QueryOp = '=' | '!=' | '>' | '<' | '>=' | '<=' | 'contains';

const VALID_CHART_TYPES = new Set<string>([
  'bar', 'line', 'pie', 'scatter', 'area', 'heatmap', 'treemap',
]);
/** A `y:` that combines a column's numbers per x: `sum(Hours)` or `sum Hours`.
 *  `count` counts rows; anything else is a value column (x vs y). */
const AGG_RE = /^(avg|sum|min|max)(?:\s*\((.+)\)|\s+(.+))$/i;
const AGG_NAMES = new Set(['avg', 'sum', 'min', 'max']);

export interface QueryPredicate {
  key: string;
  op: QueryOp;
  value: string;
}

export interface QueryConfig {
  /** Source: `notes` or a database path. */
  from: string;
  folder?: string;
  tag?: string;
  where: QueryPredicate[];
  sort?: { key: string; dir: 'asc' | 'desc' };
  limit?: number;
  fields: string[];
  view: QueryView;
  board?: string;
  /** Chart params (view: chart). */
  chartType?: DatavizChartType;
  x?: string;
  y?: string;
  /** Raw SQL escape hatch — when set, the shape keys above are ignored. */
  rawSql?: string;
}

const NOTE_IMPLICIT = new Set([
  'path', 'name', 'folder', 'created', 'modified', 'word_count', 'tags',
]);
const NOTE_NUMERIC = new Set(['created', 'modified', 'word_count']);
/** Note columns stored as epoch milliseconds — displayed as local datetimes. */
const NOTE_DATE = new Set(['created', 'modified']);
/** The start of a `key: value` line. The server's `Rewriter::new_query`
 *  (src/links.rs) reads fences by the same rules: keep the two in step. */
const SETTING_RE = /^\w+\s*:/;
/** Names go into SQL as `[name]` or `"name"`, so not the characters that end those. */
const KEY_RE = /^[^[\]"`\\\p{Cc}]+$/u;
const SIMPLE_KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

function isValidKey(key: string): boolean {
  return KEY_RE.test(key);
}

function parsePredicate(raw: string): QueryPredicate | null {
  // The first operator counts; `contains` is one only as a word of its own.
  const m = raw.match(/^(.+?)(?:\s*(>=|<=|!=|=|>|<)\s*|\s+(contains)\s+)(.+)$/i);
  if (!m) return null;
  const key = m[1].trim();
  const op = (m[2] ?? m[3]).toLowerCase() as QueryOp;
  const value = m[4].trim();
  if (!key || !value || !isValidKey(key)) return null;
  return { key, op, value };
}

function parseSort(raw: string): { key: string; dir: 'asc' | 'desc' } | null {
  const m = raw.match(/^(.+?)(?:\s+(asc|desc))?$/i);
  if (!m || !isValidKey(m[1])) return null;
  return { key: m[1], dir: m[2]?.toLowerCase() === 'desc' ? 'desc' : 'asc' };
}

function parseAggregate(y: string): { fn: string; key: string } | null {
  const m = y.match(AGG_RE);
  const key = (m?.[2] ?? m?.[3])?.trim();
  return m && key && isValidKey(key) ? { fn: m[1].toUpperCase(), key } : null;
}

/** Parse a `query` fence body into a config (or an error message). */
export function parseQueryFence(body: string): { config: QueryConfig | null; error: string | null } {
  const where: QueryPredicate[] = [];
  let from: string | undefined;
  let folder: string | undefined;
  let tag: string | undefined;
  let sort: { key: string; dir: 'asc' | 'desc' } | undefined;
  let limit: number | undefined;
  let fields: string[] | undefined;
  let view: QueryView = 'table';
  let board: string | undefined;
  let chartType: string | undefined;
  let x: string | undefined;
  let y: string | undefined;
  let rawSql: string | undefined;
  let inSql = false;

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('--')) continue;
    if (inSql && !SETTING_RE.test(line)) {
      rawSql = rawSql ? `${rawSql}\n${line}` : line;
      continue;
    }
    inSql = false;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'sql') {
      inSql = true;
      rawSql = value || undefined;
      continue;
    }
    if (!value) continue;

    switch (key) {
      case 'from': from = value; break;
      case 'folder': folder = value; break;
      case 'tag': tag = value; break;
      case 'where': {
        const p = parsePredicate(value);
        if (!p) return { config: null, error: `Invalid "where: ${value}"` };
        where.push(p);
        break;
      }
      case 'sort': {
        const s = parseSort(value);
        if (!s) return { config: null, error: `Invalid "sort: ${value}"` };
        sort = s;
        break;
      }
      case 'limit': {
        const n = parseInt(value, 10);
        if (Number.isFinite(n) && n > 0) limit = n;
        break;
      }
      case 'fields': fields = value.split(',').map((s) => s.trim()).filter(Boolean); break;
      case 'view': {
        const v = value.toLowerCase();
        if (v === 'list' || v === 'board' || v === 'chart') view = v as QueryView;
        break;
      }
      case 'board': board = value; break;
      case 'chart': chartType = value.toLowerCase(); break;
      case 'x': x = value; break;
      case 'y': y = value; break;
      default: break;
    }
  }

  if (!from) return { config: null, error: 'Missing `from:` (use `from: notes` or a database path).' };
  if (view === 'board' && !board) {
    return { config: null, error: 'view: board requires a `board: <key>` group-by field.' };
  }
  if (view === 'chart') {
    if (!chartType || !VALID_CHART_TYPES.has(chartType)) {
      return { config: null, error: `view: chart requires a valid \`chart:\` type (${[...VALID_CHART_TYPES].join(', ')}).` };
    }
    if (!x || !isValidKey(x)) return { config: null, error: 'view: chart requires an `x:` field.' };
    if (y && AGG_NAMES.has(y.toLowerCase())) {
      return { config: null, error: `\`y: ${y}\` needs a column, like \`y: ${y}(word_count)\`.` };
    }
    if (!y || !isValidKey(y)) {
      return { config: null, error: 'view: chart requires a `y:` field (a column, count, or avg/sum/min/max of a column).' };
    }
  }

  const referenced = [
    ...(fields ?? []), ...where.map((w) => w.key), ...(sort ? [sort.key] : []), ...(board ? [board] : []),
  ];
  const bad = referenced.find((k) => !isValidKey(k));
  if (bad) return { config: null, error: `Invalid field name "${bad}"` };

  let displayFields = fields && fields.length > 0 ? fields : [];
  if (displayFields.length === 0) {
    const inferred = new Set<string>(['name']);
    where.forEach((w) => inferred.add(w.key));
    if (sort) inferred.add(sort.key);
    if (board) inferred.add(board);
    displayFields = [...inferred];
  }

  return {
    config: {
      from, folder, tag, where, sort, limit, fields: displayFields, view, board,
      chartType: chartType as DatavizChartType | undefined, x, y, rawSql,
    },
    error: null,
  };
}

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

const isNotes = (config: QueryConfig): boolean => config.from === 'notes';

/** Column expression for a key, per source. */
function colExpr(config: QueryConfig, key: string): string {
  if (!isNotes(config)) return `[${key}]`; // database: logical name, resolved server-side
  if (NOTE_IMPLICIT.has(key)) return key;
  return `json_extract(fm, ${sqlString(SIMPLE_KEY_RE.test(key) ? `$.${key}` : `$."${key}"`)})`;
}

/** SELECT-list expression (aliased so the result column is named `key`). */
function selectExpr(config: QueryConfig, key: string): string {
  if (!isNotes(config)) return `[${key}]`;
  // created/modified are epoch ms — display as a local datetime (filters/sort
  // still use the raw numeric column via colExpr).
  if (NOTE_DATE.has(key)) {
    return `strftime('%Y-%m-%d %H:%M', ${key} / 1000, 'unixepoch', 'localtime') AS "${key}"`;
  }
  return NOTE_IMPLICIT.has(key) ? key : `${colExpr(config, key)} AS "${key}"`;
}

function predicateSql(config: QueryConfig, p: QueryPredicate): string {
  const col = colExpr(config, p.key);
  if (p.op === 'contains') return `${col} LIKE ${sqlString(`%${p.value}%`)}`;
  const numeric = isNotes(config) && NOTE_NUMERIC.has(p.key) && /^-?\d+(\.\d+)?$/.test(p.value);
  return `${col} ${p.op} ${numeric ? p.value : sqlString(p.value)}`;
}

/**
 * Build the SQL SELECT for a config. For `from: notes`, the note path is
 * selected as `_path` (hidden in display, used to open the note on click); for
 * a database source, only the requested logical columns are selected (the
 * backend injects `_row_id` for editability).
 */
/** Build the WHERE clause body (without the `WHERE` keyword), or '' if none. */
function whereBody(config: QueryConfig): string {
  const notes = isNotes(config);
  const clauses: string[] = [];
  if (notes && config.folder) {
    const f = config.folder.replace(/\/+$/, '');
    clauses.push(`(folder = ${sqlString(f)} OR folder LIKE ${sqlString(`${f}/%`)})`);
  }
  if (notes && config.tag) {
    clauses.push(`(',' || ifnull(tags, '') || ',') LIKE ${sqlString(`%,${config.tag},%`)}`);
  }
  for (const p of config.where) clauses.push(predicateSql(config, p));
  return clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
}

/** Chart SQL: `count` and `sum(column)` etc. grouped by x; else x vs y points. */
function buildChartSQL(config: QueryConfig): string {
  const notes = isNotes(config);
  const table = notes ? 'notes' : 'data';
  const xExpr = colExpr(config, config.x!);
  const where = whereBody(config);
  const aggregate = parseAggregate(config.y!);

  if (aggregate || config.y!.toLowerCase() === 'count') {
    const agg = aggregate ? `${aggregate.fn}(CAST(${colExpr(config, aggregate.key)} AS REAL))` : 'COUNT(*)';
    return `SELECT ${xExpr} AS "${config.x}", ${agg} AS "${config.y}" FROM ${table}${where} GROUP BY ${xExpr}`;
  }
  // x vs y value points; coerce a note's y to numeric for the axis.
  const yExpr = notes ? `CAST(${colExpr(config, config.y!)} AS REAL)` : colExpr(config, config.y!);
  return `SELECT ${xExpr} AS "${config.x}", ${yExpr} AS "${config.y}" FROM ${table}${where}`;
}

export function buildQuerySQL(config: QueryConfig): string {
  if (config.rawSql) return config.rawSql;
  if (config.view === 'chart') return buildChartSQL(config);

  const notes = isNotes(config);
  const table = notes ? 'notes' : 'data';

  const selectKeys = [...config.fields];
  if (config.board && !selectKeys.includes(config.board)) selectKeys.push(config.board);
  const seen = new Set<string>();
  const parts = selectKeys
    .filter((k) => (seen.has(k) ? false : (seen.add(k), true)))
    .map((k) => selectExpr(config, k));
  if (notes) parts.unshift('path AS _path'); // nav handle, hidden in display
  const selectList = parts.join(', ');

  let sql = `SELECT ${selectList} FROM ${table}${whereBody(config)}`;
  if (config.sort) sql += ` ORDER BY ${colExpr(config, config.sort.key)} ${config.sort.dir.toUpperCase()}`;
  if (config.limit) sql += ` LIMIT ${config.limit}`;
  return sql;
}

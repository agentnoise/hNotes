/**
 * §60 Notes-as-Database Queries — parse a `notequery` fenced block's YAML-ish
 * config and build a read-only SQL `SELECT` over the backend's projected
 * `notes` table.
 *
 * Syntax (all keys optional):
 *   from:   folder/path           filter to notes under this folder
 *   tag:    project               notes carrying this tag
 *   where:  status = draft        predicate (repeatable; AND-combined)
 *   where:  created >= 2026-01-01
 *   sort:   created desc
 *   limit:  20
 *   fields: name, status, created columns to display
 *   view:   table | list | board
 *   board:  status               group-by key (required for view: board)
 *
 * Frontmatter keys map to `json_extract(fm, '$.<key>')`; the implicit columns
 * (path, name, folder, created, modified, word_count, tags) map directly.
 */

export type NotequeryView = 'table' | 'list' | 'board';
export type NotequeryOp = '=' | '!=' | '>' | '<' | '>=' | '<=' | 'contains';

export interface NotequeryPredicate {
  key: string;
  op: NotequeryOp;
  value: string;
}

export interface NotequeryConfig {
  from?: string;
  tag?: string;
  where: NotequeryPredicate[];
  sort?: { key: string; dir: 'asc' | 'desc' };
  limit?: number;
  /** Columns to display (resolved — never empty). */
  displayFields: string[];
  view: NotequeryView;
  board?: string;
}

const IMPLICIT_COLUMNS = new Set([
  'path', 'name', 'folder', 'created', 'modified', 'word_count', 'tags',
]);
const NUMERIC_COLUMNS = new Set(['created', 'modified', 'word_count']);
const KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

function isValidKey(key: string): boolean {
  return KEY_RE.test(key);
}

function parsePredicate(raw: string): NotequeryPredicate | null {
  // key  op  value  — longest operators first.
  const m = raw.match(/^(\S+)\s*(>=|<=|!=|=|>|<|contains)\s+(.+)$/i)
    ?? raw.match(/^(\S+)\s*(>=|<=|!=|=|>|<)\s*(.+)$/);
  if (!m) return null;
  const key = m[1].trim();
  const op = m[2].toLowerCase() as NotequeryOp;
  const value = m[3].trim();
  if (!key || !value || !isValidKey(key)) return null;
  return { key, op, value };
}

function parseSort(raw: string): { key: string; dir: 'asc' | 'desc' } | null {
  const parts = raw.split(/\s+/);
  const key = parts[0]?.trim();
  if (!key || !isValidKey(key)) return null;
  const dir = (parts[1] ?? 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc';
  return { key, dir };
}

/** Parse a notequery fence body into a config (or an error message). */
export function parseNotequeryFence(
  body: string,
): { config: NotequeryConfig | null; error: string | null } {
  const where: NotequeryPredicate[] = [];
  let from: string | undefined;
  let tag: string | undefined;
  let sort: { key: string; dir: 'asc' | 'desc' } | undefined;
  let limit: number | undefined;
  let fields: string[] | undefined;
  let view: NotequeryView = 'table';
  let board: string | undefined;

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('--')) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (!value) continue;

    switch (key) {
      case 'from':
        from = value;
        break;
      case 'tag':
        tag = value;
        break;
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
      case 'fields':
        fields = value.split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case 'view':
        if (value.toLowerCase() === 'list' || value.toLowerCase() === 'board') {
          view = value.toLowerCase() as NotequeryView;
        }
        break;
      case 'board':
        board = value;
        break;
      default:
        break;
    }
  }

  if (view === 'board' && !board) {
    return { config: null, error: 'view: board requires a `board: <key>` group-by field.' };
  }

  // Validate every referenced key.
  const allKeys = [
    ...(fields ?? []),
    ...where.map((w) => w.key),
    ...(sort ? [sort.key] : []),
    ...(board ? [board] : []),
  ];
  const bad = allKeys.find((k) => !isValidKey(k));
  if (bad) return { config: null, error: `Invalid field name "${bad}"` };

  // Default display fields: name + the keys referenced in where/sort/board.
  let displayFields = fields && fields.length > 0 ? fields : [];
  if (displayFields.length === 0) {
    const inferred = new Set<string>(['name']);
    where.forEach((w) => inferred.add(w.key));
    if (sort) inferred.add(sort.key);
    if (board) inferred.add(board);
    displayFields = [...inferred];
  }

  return {
    config: { from, tag, where, sort, limit, displayFields, view, board },
    error: null,
  };
}

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

/** SQL expression for a key — implicit column or a frontmatter json_extract. */
function colExpr(key: string): string {
  return IMPLICIT_COLUMNS.has(key) ? key : `json_extract(fm, '$.${key}')`;
}

/** SELECT-list expression, aliased so the result column is named `key`. */
function selectExpr(key: string): string {
  return IMPLICIT_COLUMNS.has(key) ? key : `json_extract(fm, '$.${key}') AS "${key}"`;
}

function predicateSql(p: NotequeryPredicate): string {
  const col = colExpr(p.key);
  if (p.op === 'contains') {
    return `${col} LIKE ${sqlString(`%${p.value}%`)}`;
  }
  const numeric = NUMERIC_COLUMNS.has(p.key) && /^-?\d+(\.\d+)?$/.test(p.value);
  const rhs = numeric ? p.value : sqlString(p.value);
  return `${col} ${p.op} ${rhs}`;
}

/** Build the read-only SELECT for a parsed config. Always selects `path`
 *  (for row navigation) plus the display fields and board key. */
export function buildNotequerySQL(config: NotequeryConfig): string {
  const selectKeys = ['path', ...config.displayFields];
  if (config.board) selectKeys.push(config.board);
  const seen = new Set<string>();
  const selectList = selectKeys
    .filter((k) => (seen.has(k) ? false : (seen.add(k), true)))
    .map(selectExpr)
    .join(', ');

  const clauses: string[] = [];
  if (config.from) {
    const f = config.from.replace(/\/+$/, '');
    clauses.push(`(folder = ${sqlString(f)} OR folder LIKE ${sqlString(`${f}/%`)})`);
  }
  if (config.tag) {
    clauses.push(`(',' || ifnull(tags, '') || ',') LIKE ${sqlString(`%,${config.tag},%`)}`);
  }
  for (const p of config.where) clauses.push(predicateSql(p));

  let sql = `SELECT ${selectList} FROM notes`;
  if (clauses.length > 0) sql += ` WHERE ${clauses.join(' AND ')}`;
  if (config.sort) sql += ` ORDER BY ${colExpr(config.sort.key)} ${config.sort.dir.toUpperCase()}`;
  if (config.limit) sql += ` LIMIT ${config.limit}`;
  return sql;
}

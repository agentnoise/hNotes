/**
 * siyuanDb.ts — Converter from SiYuan Attribute View JSON to .hnotesdb SQLite files.
 *
 * Uses sql.js (WASM SQLite compiled for the browser) to create in-memory SQLite
 * databases matching the hnotes `.hnotesdb` schema, then exports them as Uint8Array
 * binary buffers suitable for upload via the multipart import endpoint.
 *
 * SiYuan AV column type → hnotes ColumnType mapping:
 *   block     → text         (block.content becomes cell text value)
 *   text      → text
 *   select    → select       (options preserved, colors dropped)
 *   mSelect   → multi_select (options preserved)
 *   number    → number
 *   checkbox  → checkbox
 *   date      → date         (Unix ms → ISO 8601 string)
 *   url       → url
 *   relation  → note_link   (block IDs resolved to wikilinks)
 *   rollup    → dropped     (computed, no hnotes equivalent)
 *   template  → text        (evaluated to plain string)
 */

import initSqlJs, { type Database } from 'sql.js';
import { sanitizeForFilename } from './siyuanAssets';

let sqlJsInitialized = false;
let sqlJsModule: { Database: new (data?: ArrayLike<number>) => import('sql.js').Database } | null = null;

/**
 * Initialize sql.js WASM module. Must be called before any database operations.
 * Can be called multiple times — subsequent calls are no-ops.
 * The WASM file is served from /sql-wasm-browser.wasm (browser bundle).
 */
export async function initSqlJsOnce(): Promise<void> {
  if (sqlJsInitialized) return;
  sqlJsModule = await initSqlJs({
    locateFile: (file: string) => {
      return `/${file}`;
    },
  });
  sqlJsInitialized = true;
}

/**
 * Test-only — pre-initialize sql.js with a caller-supplied wasm buffer so
 * Node test environments bypass the browser fetch path. The browser bundle
 * (picked by vitest via the `browser` resolve condition) tries to fetch the
 * wasm by URL, which jsdom can't satisfy. Passing `wasmBinary` skips fetch.
 *
 * Do NOT call from production code. After this resolves, subsequent
 * `initSqlJsOnce()` calls no-op because `sqlJsInitialized` is set.
 */
export async function __initSqlJsForTesting(wasmBinary: Uint8Array): Promise<void> {
  if (sqlJsInitialized) return;
  sqlJsModule = await initSqlJs({
    wasmBinary,
  } as Parameters<typeof initSqlJs>[0]);
  sqlJsInitialized = true;
}

/**
 * Format SiYuan AV select/multi_select options for the `options` column in
 * `_hnotesdb_columns`.
 *
 * Backend's `ColumnDef.options` is `Vec<String>`; an array of strings is the
 * canonical wire shape. SiYuan stores options as `{name, color}` objects, so
 * we project to the name string. Previously this serialized `{name}`-wrapped
 * objects, which the backend silently parsed as an empty Vec — every
 * imported Select column lost its options and kanban grouping collapsed
 * every row into "Uncategorized".
 */
export function formatSelectOptionsForBackend(
  options: SiyuanSelectOption[] | undefined,
): string {
  if (!options) return '[]';
  return JSON.stringify(options.map((o) => o.name));
}

/**
 * Decode a SiYuan AV date value to a `YYYY-MM-DD` string for the hnotes Date
 * column. SiYuan stores dates as `{content: <unix-ms>, isNotEmpty, ...}`
 * objects; the previous extractor read `value.date` as a plain number and
 * silently dropped every date (`new Date({...})` is Invalid Date).
 *
 * Returns `YYYY-MM-DD` using **local-timezone date parts** to match what
 * `<input type="date">` (the native hnotes Date editor) produces. SiYuan
 * picks dates in the user's local timezone, so reading local-date parts
 * preserves the user's intent on re-import. Time-of-day is intentionally
 * dropped — hnotes Date cells don't display or accept a time component.
 *
 * Returns null when:
 *   - the value is undefined/null,
 *   - the date is explicitly empty (`isNotEmpty === false`),
 *   - `content` is missing or non-finite,
 *   - the resulting Date is invalid.
 *
 * The legacy `number` shape is also accepted, so any non-SiYuan caller or
 * older data doesn't break.
 */
export function extractSiyuanDate(raw: SiyuanValue['date']): string | null {
  if (raw == null) return null;
  let ms: number | undefined;
  if (typeof raw === 'number') {
    ms = raw;
  } else if (typeof raw === 'object') {
    if (raw.isNotEmpty === false) return null;
    if (typeof raw.content === 'number') ms = raw.content;
  }
  if (ms === undefined || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Decode a SiYuan AV number value to a JS `number` for the hnotes Number
 * column. SiYuan stores numbers as `{content: 12.9, isNotEmpty: true,
 * format, formattedContent}` objects — the previous extractor did
 * `String(value.number)` which produced the literal `"[object Object]"`
 * (and on top of that the converter created the column as TEXT, so even
 * a correct string would have been filtered out by the frontend's
 * `typeof === 'number'` editor check).
 *
 * Returns null when:
 *   - the value is undefined/null,
 *   - the cell is explicitly empty (`isNotEmpty === false`),
 *   - `content` is missing or not a finite number.
 *
 * The legacy plain-number shape is accepted for safety.
 */
export function extractSiyuanNumber(raw: SiyuanValue['number']): number | null {
  if (raw == null) return null;
  let n: number | undefined;
  if (typeof raw === 'number') {
    n = raw;
  } else if (typeof raw === 'object') {
    if (raw.isNotEmpty === false) return null;
    if (typeof raw.content === 'number') n = raw.content;
  }
  if (n === undefined || !Number.isFinite(n)) return null;
  return n;
}

/** Get the initialized sql.js module (throws if not initialized). */
export function getSqlJs(): { Database: new (data?: ArrayLike<number>) => import('sql.js').Database } {
  if (!sqlJsModule) throw new Error('sql.js not initialized — call initSqlJsOnce() first');
  return sqlJsModule;
}

/** SiYuan AV key definition (from keyValues[].key in AV JSON). */
export interface SiyuanColumnKey {
  id: string;
  name: string;
  type: string;
  icon?: string;
  desc?: string;
  numberFormat?: string;
  template?: string;
  options?: SiyuanSelectOption[];
}

/** SiYuan AV select option (within key.options). */
export interface SiyuanSelectOption {
  name: string;
  color?: string;
  desc?: string;
}

/** SiYuan AV value (from keyValues[].values[]). */
export interface SiyuanValue {
  id: string;
  keyID: string;
  blockID: string;
  type: string;
  isDetached?: boolean;
  createdAt?: number;
  updatedAt?: number;
  block?: { id: string; content: string; created?: number; updated?: number };
  mSelect?: { content: string; color?: string }[];
  /** SiYuan number cell shape. `content` is the numeric value (may be a
   *  decimal). `isNotEmpty=false` means the cell was explicitly cleared.
   *  The legacy `number` shape (plain number) is tolerated for safety. */
  number?:
    | number
    | null
    | {
        content?: number;
        isNotEmpty?: boolean;
        format?: string;
        formattedContent?: string;
      };
  checkbox?: boolean;
  /** SiYuan date cell shape. `content` is Unix ms. `isNotEmpty` distinguishes
   *  a cleared cell (false) from one set to the epoch. `content2` /
   *  `hasEndDate` describe an optional range end; hnotes' single-date column
   *  ignores them. Legacy `number` form is tolerated for safety. */
  date?:
    | number
    | {
        content?: number;
        isNotEmpty?: boolean;
        hasEndDate?: boolean;
        content2?: number;
        isNotEmpty2?: boolean;
        isNotTime?: boolean;
        formattedContent?: string;
      };
  url?: { content?: string } | string;
  text?: { content?: string } | string;
  relation?: { blockIDs?: string[]; contents?: unknown[] };
}

/** Result of converting a SiYuan AV to .hnotesdb. */
export interface ConvertedDatabase {
  /** The database name (sanitized for filesystem). */
  name: string;
  /** The .hnotesdb file content as a Uint8Array. */
  data: Uint8Array;
}

/**
 * Map a SiYuan AV column type to an hnotes ColumnType.
 * Returns null for types that should be dropped (rollup).
 */
// `crypto.randomUUID()` is gated behind secure contexts (https/localhost),
// so it's undefined when hnotes is served over plain http on a LAN IP.
// `crypto.getRandomValues` has no such restriction.
function randomHexId(hexLen: number): string {
  const bytes = new Uint8Array(Math.ceil(hexLen / 2));
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out.slice(0, hexLen);
}

export function mapColumnType(siyuanType: string): string | null {
  switch (siyuanType) {
    case 'block':
    case 'text':
    case 'template':
      return 'text';
    case 'select':
      return 'select';
    case 'mSelect':
      return 'multi_select';
    case 'number':
      return 'number';
    case 'checkbox':
      return 'checkbox';
    case 'date':
      return 'date';
    case 'url':
      return 'url';
    case 'relation':
      return 'note_link';
    case 'rollup':
      return null;
    default:
      return 'text';
  }
}

/**
 * Convert a SiYuan Attribute View JSON object to an .hnotesdb SQLite file.
 *
 * @param avObject  Parsed JSON from storage/av/*.json
 * @param defaultView  "kanban" or "table" (from the NodeAttributeView that references this AV)
 * @param blockRefs  Map of SiYuan block IDs → titles (for resolving relation columns)
 * @returns ConvertedDatabase with name and binary data
 */
export async function convertSiyuanAvToHnotesdb(
  avObject: Record<string, unknown>,
  defaultView: 'kanban' | 'table' = 'table',
  blockRefs: Map<string, string> = new Map(),
): Promise<ConvertedDatabase> {
  await initSqlJsOnce();

  const db = new (getSqlJs()).Database();
  try {
    bootstrapSchema(db);

    const avName = (avObject.name as string) || 'Untitled';
    const keyValues = (avObject.keyValues as Array<Record<string, unknown>>) ?? [];

    const columns = keyValues
      .map((kv) => kv.key as unknown as SiyuanColumnKey | undefined)
      .filter((k): k is SiyuanColumnKey => k != null);

    const columnMap = new Map<string, SiyuanColumnKey>();
    for (const col of columns) {
      columnMap.set(col.id, col);
    }

    const hnotesColumns: { id: string; name: string; type: string; options: string }[] = [];
    const colIdMap = new Map<string, string>();

    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const hnotesType = mapColumnType(col.type);
      if (hnotesType === null) continue;

      const colId = `col_${randomHexId(24)}`;
      colIdMap.set(col.id, colId);

      const options = formatSelectOptionsForBackend(col.options);

      hnotesColumns.push({
        id: colId,
        name: col.type === 'block' ? col.name : col.name,
        type: hnotesType,
        options,
      });
    }

    for (const col of hnotesColumns) {
      db.run(
        'INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?, ?, ?, ?, ?)',
        [col.id, col.name, col.type, col.options, hnotesColumns.indexOf(col)],
      );
    }

    // Match the backend's SQLite affinity per column type. Previously every
    // column was TEXT, so the backend's decode_cell for Number columns took
    // the string fallback and the frontend's `typeof === 'number'` editor
    // check filtered the value out as blank. Backend: number→REAL,
    // checkbox→INTEGER, everything else→TEXT (see src/databases/sqlite.rs
    // sqlite_affinity).
    //
    // The old code also added dead `<col_id>_num`/`<col_id>_chk` shadow
    // columns that were never written or read — removed.
    for (const col of hnotesColumns) {
      const affinity =
        col.type === 'number' ? 'REAL'
        : col.type === 'checkbox' ? 'INTEGER'
        : 'TEXT';
      db.run(`ALTER TABLE data ADD COLUMN "${col.id}" ${affinity}`, []);
    }

    const rowIds = new Set<string>();
    for (const kv of keyValues) {
      const values = (kv.values as SiyuanValue[]) ?? [];
      for (const v of values) {
        if (v.blockID) rowIds.add(v.blockID);
      }
    }

    db.run(
      "INSERT INTO _hnotesdb_meta (key, value) VALUES ('name', ?)",
      [avName],
    );
    db.run(
      "INSERT INTO _hnotesdb_meta (key, value) VALUES ('default_view', ?)",
      [defaultView],
    );
    db.run(
      "INSERT INTO _hnotesdb_meta (key, value) VALUES ('format_version', ?)",
      ['1'],
    );

    let position = 0;
    const sortedRowIds = Array.from(rowIds);

    for (const rowId of sortedRowIds) {
      const createdAt = getRowTimestamp(sortedRowIds, rowId, keyValues, true);
      const updatedAt = getRowTimestamp(sortedRowIds, rowId, keyValues, false);

      db.run(
        'INSERT INTO data (_row_id, _created_at, _updated_at, _position) VALUES (?, ?, ?, ?)',
        [rowId, createdAt, updatedAt, position],
      );
      position++;
    }

    for (const kv of keyValues) {
      const siyuanKey = kv.key as SiyuanColumnKey;
      if (!siyuanKey) continue;

      const hnotesType = mapColumnType(siyuanKey.type);
      if (hnotesType === null) continue;

      const colId = colIdMap.get(siyuanKey.id);
      if (!colId) continue;

      const values = (kv.values as SiyuanValue[]) ?? [];
      const stmt = db.prepare(`UPDATE data SET "${colId}" = ? WHERE _row_id = ?`);

      for (const v of values) {
        if (!v.blockID) continue;
        const cellValue = extractCellValue(v, hnotesType, blockRefs);
        if (cellValue !== null) {
          stmt.bind([cellValue, v.blockID]);
          stmt.step();
          stmt.reset();
        }
      }
      stmt.free();
    }

    const data = db.export() as Uint8Array;
    return { name: sanitizeForFilename(avName), data };
  } finally {
    db.close();
  }
}

function bootstrapSchema(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS _hnotesdb_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS _hnotesdb_columns (
      id       TEXT PRIMARY KEY,
      name     TEXT NOT NULL,
      type     TEXT NOT NULL,
      options  TEXT,
      position INTEGER NOT NULL
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS data (
      _row_id     TEXT PRIMARY KEY,
      _created_at TEXT NOT NULL,
      _updated_at TEXT NOT NULL,
      _position   INTEGER NOT NULL
    )
  `);
}

function extractCellValue(
  value: SiyuanValue,
  hnotesType: string,
  blockRefs: Map<string, string>,
): string | number | null {
  switch (hnotesType) {
    case 'text':
    case 'note_link': {
      if (value.block?.content) return value.block.content;
      if (typeof value.text === 'string') return value.text;
      if (typeof value.text === 'object' && value.text?.content) return value.text.content;
      if (typeof value.url === 'string') return value.url;
      if (typeof value.url === 'object' && value.url?.content) return value.url.content;

      if (hnotesType === 'note_link' && value.relation?.blockIDs) {
        const titles = value.relation.blockIDs
          .map((id: string) => blockRefs.get(id) || id)
          .join(', ');
        return titles || null;
      }
      return null;
    }
    case 'select':
      if (value.mSelect?.length) return value.mSelect[0].content;
      return null;
    case 'multi_select':
      if (value.mSelect?.length) {
        return JSON.stringify(value.mSelect.map((s) => s.content));
      }
      return '[]';
    case 'number':
      return extractSiyuanNumber(value.number);
    case 'checkbox':
      if (value.checkbox != null) return value.checkbox ? '1' : '0';
      return '0';
    case 'date':
      return extractSiyuanDate(value.date);
    case 'url':
      if (typeof value.url === 'string') return value.url;
      if (typeof value.url === 'object' && value.url?.content) return value.url.content;
      if (value.block?.content) return value.block.content;
      return null;
    default:
      return null;
  }
}

function getRowTimestamp(
  _rowIds: string[],
  rowId: string,
  keyValues: Array<Record<string, unknown>>,
  isCreated: boolean,
): string {
  for (const kv of keyValues) {
    const values = (kv.values as SiyuanValue[]) ?? [];
    for (const v of values) {
      if (v.blockID === rowId) {
        const ts = isCreated ? v.createdAt : v.updatedAt;
        if (ts) return new Date(ts).toISOString();
      }
    }
  }
  return new Date().toISOString();
}

/** Reset sql.js module state (for test isolation). */
export function resetSqlJs(): void {
  sqlJsInitialized = false;
  sqlJsModule = null;
}


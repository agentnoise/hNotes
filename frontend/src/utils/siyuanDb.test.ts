import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import {
  __initSqlJsForTesting,
  convertSiyuanAvToHnotesdb,
  extractSiyuanDate,
  extractSiyuanNumber,
  formatSelectOptionsForBackend,
  getSqlJs,
  mapColumnType,
  type SiyuanColumnKey,
  type SiyuanValue,
} from './siyuanDb';

describe('siyuanDb', () => {
  describe('mapColumnType', () => {
    it('maps block type to text', () => {
      expect(mapColumnType('block')).toBe('text');
    });

    it('maps text type to text', () => {
      expect(mapColumnType('text')).toBe('text');
    });

    it('maps template type to text', () => {
      expect(mapColumnType('template')).toBe('text');
    });

    it('maps select type', () => {
      expect(mapColumnType('select')).toBe('select');
    });

    it('maps mSelect type to multi_select', () => {
      expect(mapColumnType('mSelect')).toBe('multi_select');
    });

    it('maps number type', () => {
      expect(mapColumnType('number')).toBe('number');
    });

    it('maps checkbox type', () => {
      expect(mapColumnType('checkbox')).toBe('checkbox');
    });

    it('maps date type', () => {
      expect(mapColumnType('date')).toBe('date');
    });

    it('maps url type', () => {
      expect(mapColumnType('url')).toBe('url');
    });

    it('maps relation type to note_link', () => {
      expect(mapColumnType('relation')).toBe('note_link');
    });

    it('returns null for rollup (dropped)', () => {
      expect(mapColumnType('rollup')).toBeNull();
    });

    it('defaults unknown types to text', () => {
      expect(mapColumnType('unknown_type')).toBe('text');
    });
  });

  describe('SiyuanColumnKey interface', () => {
    it('accepts valid column keys', () => {
      const col: SiyuanColumnKey = {
        id: 'col-123',
        name: 'Status',
        type: 'select',
        options: [
          { name: 'To Do', color: '1' },
          { name: 'Done', color: '2' },
        ],
      };
      expect(col.type).toBe('select');
      expect(col.options).toHaveLength(2);
    });

    it('accepts column keys without optional fields', () => {
      const col: SiyuanColumnKey = {
        id: 'col-456',
        name: 'Task',
        type: 'block',
      };
      expect(col.type).toBe('block');
    });
  });

  describe('SiyuanValue interface', () => {
    it('accepts block values', () => {
      const val: SiyuanValue = {
        id: 'val-1',
        keyID: 'col-123',
        blockID: 'row-1',
        type: 'block',
        isDetached: true,
        createdAt: 1747769640636,
        updatedAt: 1762032132567,
        block: {
          id: 'row-1',
          content: 'Print walls',
          created: 1747769640636,
          updated: 1762032132567,
        },
      };
      expect(val.block?.content).toBe('Print walls');
    });

    it('accepts select values', () => {
      const val: SiyuanValue = {
        id: 'val-2',
        keyID: 'col-789',
        blockID: 'row-2',
        type: 'select',
        mSelect: [{ content: 'Done', color: '2' }],
      };
      expect(val.mSelect?.[0].content).toBe('Done');
    });

    it('accepts number values', () => {
      const val: SiyuanValue = {
        id: 'val-3',
        keyID: 'col-012',
        blockID: 'row-3',
        type: 'number',
        number: 42,
      };
      expect(val.number).toBe(42);
    });

    it('accepts checkbox values', () => {
      const val: SiyuanValue = {
        id: 'val-4',
        keyID: 'col-345',
        blockID: 'row-4',
        type: 'checkbox',
        checkbox: true,
      };
      expect(val.checkbox).toBe(true);
    });

    it('accepts date values', () => {
      const val: SiyuanValue = {
        id: 'val-5',
        keyID: 'col-678',
        blockID: 'row-5',
        type: 'date',
        date: 1747769640636,
      };
      expect(val.date).toBe(1747769640636);
    });

    it('accepts url values', () => {
      const val: SiyuanValue = {
        id: 'val-6',
        keyID: 'col-901',
        blockID: 'row-6',
        type: 'url',
        url: { content: 'https://example.com' },
      };
      expect(val.url).toEqual({ content: 'https://example.com' });
    });

    it('accepts relation values', () => {
      const val: SiyuanValue = {
        id: 'val-7',
        keyID: 'col-234',
        blockID: 'row-7',
        type: 'relation',
        relation: { blockIDs: ['20250721-abc'], contents: [] },
      };
      expect(val.relation?.blockIDs).toHaveLength(1);
    });
  });

  // Regression for the SiYuan import bug where Select column options were
  // serialized as `[{"name":"..."}]` (objects) instead of plain strings.
  // The backend's ColumnDef reads `options: Vec<String>` via
  // `serde_json::from_str` and silently falls back to an empty Vec when
  // the JSON shape doesn't match — so every imported Select column lost
  // its options and the kanban view collapsed every row into
  // "Uncategorized".
  describe('formatSelectOptionsForBackend', () => {
    it('serializes options as a JSON array of plain strings', () => {
      const out = formatSelectOptionsForBackend([
        { name: 'Todo', color: '1' },
        { name: 'Done', color: '2' },
      ]);
      const parsed = JSON.parse(out) as unknown[];
      expect(Array.isArray(parsed)).toBe(true);
      for (const opt of parsed) {
        expect(typeof opt).toBe('string');
      }
      expect(parsed).toEqual(['Todo', 'Done']);
    });

    it('returns "[]" when options is undefined', () => {
      expect(formatSelectOptionsForBackend(undefined)).toBe('[]');
    });

    it('returns "[]" when options is an empty array', () => {
      expect(formatSelectOptionsForBackend([])).toBe('[]');
    });

    it('drops the SiYuan color metadata (backend has no color field)', () => {
      const out = formatSelectOptionsForBackend([
        { name: 'urgent', color: '7', desc: 'red' },
      ]);
      // No `{name, color, desc}` objects — just the strings.
      expect(out).toBe('["urgent"]');
      expect(out).not.toContain('color');
      expect(out).not.toContain('desc');
    });
  });

  // Regression for the SiYuan import bug where every Date cell was dropped
  // silently. The extractor read `value.date` as a plain number, but SiYuan
  // actually stores `{content: <unix-ms>, isNotEmpty, ...}`. `new Date({...})`
  // is Invalid Date → returned null → no date was ever written to the
  // imported .hnotesdb.
  describe('extractSiyuanDate', () => {
    /** Build the expected YYYY-MM-DD from a unix-ms timestamp using local-tz
     *  date parts. Mirrors the helper's implementation so the test is
     *  deterministic across timezones (a hardcoded "2025-08-15" would
     *  flake when the test machine sits in UTC+14 or further). */
    function expectedYmd(ms: number): string {
      const d = new Date(ms);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    it('returns YYYY-MM-DD from the object shape SiYuan exports', () => {
      // From Projects.sy.zip / Task AV / "Due Date" column:
      //   "date": { "content": 1755234000000, "isNotEmpty": true, ... }
      const ms = 1755234000000;
      const out = extractSiyuanDate({
        content: ms,
        isNotEmpty: true,
        hasEndDate: false,
        isNotTime: true,
      });
      expect(out).toBe(expectedYmd(ms));
    });

    it('strips the time component (no T/Z/HH:mm in the output)', () => {
      // hnotes Date cells use <input type="date"> and never display time.
      const out = extractSiyuanDate({ content: 1755266400000, isNotEmpty: true });
      expect(out).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(out).not.toContain('T');
      expect(out).not.toContain('Z');
      expect(out).not.toContain(':');
    });

    it('returns null when isNotEmpty is false (explicit cleared cell)', () => {
      expect(
        extractSiyuanDate({
          content: 1755234000000,
          isNotEmpty: false,
        }),
      ).toBeNull();
    });

    it('returns null when content is missing', () => {
      expect(extractSiyuanDate({ isNotEmpty: true })).toBeNull();
    });

    it('returns null on null/undefined input', () => {
      expect(extractSiyuanDate(null as unknown as SiyuanValue['date'])).toBeNull();
      expect(extractSiyuanDate(undefined)).toBeNull();
    });

    it('tolerates the legacy number form for forward-compat', () => {
      const ms = 1755234000000;
      expect(extractSiyuanDate(ms)).toBe(expectedYmd(ms));
    });

    it('returns null on non-finite content (NaN, Infinity)', () => {
      expect(extractSiyuanDate({ content: NaN })).toBeNull();
      expect(extractSiyuanDate({ content: Infinity })).toBeNull();
    });
  });

  // Regression for the SiYuan import bug where Number cells stored
  // "[object Object]" because the extractor did `String(value.number)`
  // and `value.number` is actually `{content, isNotEmpty, format, ...}`.
  describe('extractSiyuanNumber', () => {
    it('reads the numeric content from the object shape SiYuan exports', () => {
      // From Projects.sy.zip / Print Status Tracking / "Duration Minutes":
      //   "number": { "content": 12.9, "isNotEmpty": true, "format": "", ... }
      expect(
        extractSiyuanNumber({
          content: 12.9,
          isNotEmpty: true,
          format: '',
          formattedContent: '12.9',
        }),
      ).toBe(12.9);
    });

    it('preserves decimal precision', () => {
      expect(extractSiyuanNumber({ content: 1.78, isNotEmpty: true })).toBe(1.78);
      expect(extractSiyuanNumber({ content: 1.75, isNotEmpty: true })).toBe(1.75);
    });

    it('preserves integers', () => {
      expect(extractSiyuanNumber({ content: 42, isNotEmpty: true })).toBe(42);
      expect(extractSiyuanNumber({ content: 0, isNotEmpty: true })).toBe(0);
    });

    it('preserves negative numbers', () => {
      expect(extractSiyuanNumber({ content: -3.14, isNotEmpty: true })).toBe(-3.14);
    });

    it('returns null when isNotEmpty is false (cleared cell)', () => {
      expect(
        extractSiyuanNumber({ content: 12.9, isNotEmpty: false }),
      ).toBeNull();
    });

    it('returns null when content is missing', () => {
      expect(extractSiyuanNumber({ isNotEmpty: true })).toBeNull();
    });

    it('returns null on null/undefined input', () => {
      expect(extractSiyuanNumber(null)).toBeNull();
      expect(extractSiyuanNumber(undefined)).toBeNull();
    });

    it('tolerates the legacy plain-number shape for forward-compat', () => {
      expect(extractSiyuanNumber(12.9)).toBe(12.9);
    });

    it('returns null on non-finite content (NaN, Infinity)', () => {
      expect(extractSiyuanNumber({ content: NaN })).toBeNull();
      expect(extractSiyuanNumber({ content: Infinity })).toBeNull();
    });
  });

  // End-to-end check: build an AV with a Number column, run the converter,
  // open the resulting SQLite, and confirm the column has REAL affinity
  // and stores the value as an actual number (not "[object Object]" TEXT).
  describe('convertSiyuanAvToHnotesdb (Number column round-trip)', () => {
    beforeAll(async () => {
      // sql.js's browser bundle (which vitest picks via the `browser`
      // resolve condition) can't fetch its wasm under jsdom — pass the
      // bytes directly via the test-only init hook.
      const wasm = fs.readFileSync(
        path.resolve(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm'),
      );
      await __initSqlJsForTesting(new Uint8Array(wasm));
    });

    it('stores Number cells in a REAL column with full decimal precision', async () => {
      const avObject = {
        spec: 4,
        id: 'av-number-test',
        name: 'Prints',
        keyValues: [
          {
            key: {
              id: 'col-num',
              name: 'Duration Minutes',
              type: 'number',
            },
            values: [
              {
                id: 'v1',
                keyID: 'col-num',
                blockID: 'row-a',
                type: 'number',
                number: { content: 12.9, isNotEmpty: true, format: '', formattedContent: '12.9' },
              },
              {
                id: 'v2',
                keyID: 'col-num',
                blockID: 'row-b',
                type: 'number',
                number: { content: 1.75, isNotEmpty: true, format: '', formattedContent: '1.75' },
              },
            ],
          },
        ],
      };

      const result = await convertSiyuanAvToHnotesdb(avObject, 'table', new Map());
      const db = new (getSqlJs()).Database(result.data);
      try {
        // Column should be REAL affinity (matches backend's
        // sqlite_affinity for ColumnType::Number).
        const colRow = db.exec(
          "SELECT id FROM _hnotesdb_columns WHERE type='number'",
        )[0]?.values[0];
        const colId = String(colRow?.[0]);
        expect(colId).toBeTruthy();

        // Cell value must be stored as REAL with the right magnitude, not
        // as "[object Object]" text.
        const cells = db.exec(
          `SELECT _row_id, "${colId}", typeof("${colId}") FROM data ORDER BY _row_id`,
        )[0]?.values ?? [];
        expect(cells).toHaveLength(2);
        for (const [, value, type] of cells) {
          expect(type).toBe('real');
          expect(typeof value).toBe('number');
        }
        // Specific values round-trip with no precision loss.
        const byRow = new Map(cells.map((r) => [String(r[0]), Number(r[1])]));
        expect(byRow.get('row-a')).toBe(12.9);
        expect(byRow.get('row-b')).toBe(1.75);
      } finally {
        db.close();
      }
    });
  });
});
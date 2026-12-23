import { describe, it, expect } from 'vitest';
import { parseQueryFence, buildQuerySQL } from './queryConfig';

function build(body: string): string {
  const { config, error } = parseQueryFence(body);
  expect(error).toBeNull();
  return buildQuerySQL(config!);
}

describe('parseQueryFence', () => {
  it('requires a from: source', () => {
    expect(parseQueryFence('where: status = draft').error).toMatch(/from:/);
  });

  it('parses source, filters, sort, limit, fields, view', () => {
    const { config } = parseQueryFence(
      `from: notes
       folder: research
       tag: project
       where: status = draft
       sort: created desc
       limit: 10
       fields: name, status
       view: list`,
    );
    expect(config).toMatchObject({
      from: 'notes', folder: 'research', tag: 'project', limit: 10,
      sort: { key: 'created', dir: 'desc' }, fields: ['name', 'status'], view: 'list',
    });
  });

  it('board view requires a board key', () => {
    expect(parseQueryFence('from: notes\nview: board').error).toMatch(/board/);
  });
});

describe('buildQuerySQL — notes source', () => {
  it('selects path AS _path + json_extract for frontmatter', () => {
    const sql = build('from: notes\nfields: name, status');
    expect(sql).toContain('SELECT path AS _path, name, json_extract(fm, \'$.status\') AS "status" FROM notes');
  });

  it('folder + tag + predicate filters', () => {
    const sql = build('from: notes\nfolder: research\ntag: idea\nwhere: status = draft');
    expect(sql).toContain("(folder = 'research' OR folder LIKE 'research/%')");
    expect(sql).toContain("(',' || ifnull(tags, '') || ',') LIKE '%,idea,%'");
    expect(sql).toContain("json_extract(fm, '$.status') = 'draft'");
  });

  it('numeric implicit column compares unquoted; contains → LIKE', () => {
    expect(build('from: notes\nwhere: word_count > 100')).toContain('word_count > 100');
    expect(build('from: notes\nwhere: title contains plan')).toContain("json_extract(fm, '$.title') LIKE '%plan%'");
  });

  it('created/modified display as local datetimes but sort on the raw column', () => {
    const sql = build('from: notes\nfields: name, created\nsort: created desc');
    expect(sql).toContain('strftime(\'%Y-%m-%d %H:%M\', created / 1000, \'unixepoch\', \'localtime\') AS "created"');
    expect(sql).toContain('ORDER BY created DESC'); // raw column, not the formatted alias
  });
});

describe('buildQuerySQL — database source', () => {
  it('uses bracket-quoted logical columns over the data table (no _path)', () => {
    const sql = build('from: projects/tasks\nfields: title, status\nwhere: status = open');
    expect(sql).toContain('FROM data');
    expect(sql).toContain('SELECT [title], [status] FROM data');
    expect(sql).toContain("WHERE [status] = 'open'");
    expect(sql).not.toContain('_path');
    expect(sql).not.toContain('json_extract');
  });
});

describe('names with spaces and other characters', () => {
  it('in every setting, for a database', () => {
    const sql = build('from: jobs\nfields: Task, Due date\nwhere: Due date<=2026-01-01\nsort: Due date desc');
    expect(sql).toBe("SELECT [Task], [Due date] FROM data WHERE [Due date] <= '2026-01-01' ORDER BY [Due date] DESC");
    expect(build('from: jobs\nview: chart\nchart: bar\nx: Größe (cm)\ny: count')).toContain('SELECT [Größe (cm)] AS "Größe (cm)"');
  });

  it('for notes', () => {
    const sql = build("from: notes\nfields: due date\nwhere: maker's mark contains a = b");
    expect(sql).toContain(`json_extract(fm, '$."due date"') AS "due date"`);
    expect(sql).toContain(`json_extract(fm, '$."maker''s mark"') LIKE '%a = b%'`);
  });

  it('splits a condition at the first operator', () => {
    const where = (w: string) => parseQueryFence(`from: jobs\nwhere: ${w}`).config?.where[0];
    expect(where('a!=b')).toEqual({ key: 'a', op: '!=', value: 'b' });
    expect(where('Contains nuts = yes')).toEqual({ key: 'Contains nuts', op: '=', value: 'yes' });
    expect(where('a = b contains c')).toEqual({ key: 'a', op: '=', value: 'b contains c' });
  });

  it('refuses characters that could end the quoted name', () => {
    for (const bad of ['a] FROM data --', 'a"b', 'a`b', 'a[0']) {
      expect(parseQueryFence(`from: notes\nfields: ${bad}`).error).toMatch(/Invalid field/);
      expect(parseQueryFence(`from: notes\nwhere: ${bad} = 1`).error).toMatch(/Invalid/);
      expect(parseQueryFence(`from: notes\nview: chart\nchart: bar\nx: ${bad}\ny: count`).error).toMatch(/x:/);
      expect(parseQueryFence(`from: notes\nview: chart\nchart: bar\nx: a\ny: sum(${bad})`).error).toMatch(/y:/);
    }
  });
});

describe('chart view', () => {
  it('sum, avg, min and max of a column', () => {
    const y = (from: string, v: string) => build(`from: ${from}\nview: chart\nchart: bar\nx: status\ny: ${v}`);
    expect(y('jobs', 'sum(Hours spent)')).toBe(
      'SELECT [status] AS "status", SUM(CAST([Hours spent] AS REAL)) AS "sum(Hours spent)" FROM data GROUP BY [status]');
    expect(y('notes', 'avg word_count')).toContain('AVG(CAST(word_count AS REAL)) AS "avg word_count"');
    expect(y('notes', 'max(score)')).toContain("MAX(CAST(json_extract(fm, '$.score') AS REAL))");
    expect(parseQueryFence('from: notes\nview: chart\nchart: bar\nx: status\ny: sum').error).toMatch(/needs a column/);
  });

  it('requires chart/x/y', () => {
    expect(parseQueryFence('from: notes\nview: chart').error).toMatch(/chart:/);
    expect(parseQueryFence('from: notes\nview: chart\nchart: bar').error).toMatch(/x:/);
    expect(parseQueryFence('from: notes\nview: chart\nchart: bar\nx: status').error).toMatch(/y:/);
  });

  it('count aggregation → COUNT(*) GROUP BY (notes uses json_extract)', () => {
    const sql = build('from: notes\nview: chart\nchart: bar\nx: status\ny: count');
    expect(sql).toContain('SELECT json_extract(fm, \'$.status\') AS "status", COUNT(*) AS "count" FROM notes');
    expect(sql).toContain("GROUP BY json_extract(fm, '$.status')");
  });

  it('database chart uses bracketed logical columns', () => {
    const sql = build('from: tasks.hnotesdb\nview: chart\nchart: pie\nx: status\ny: count');
    expect(sql).toContain('SELECT [status] AS "status", COUNT(*) AS "count" FROM data GROUP BY [status]');
  });

  it('non-aggregate y → x vs y points (notes y cast to REAL)', () => {
    const sql = build('from: notes\nview: chart\nchart: scatter\nx: created\ny: score');
    expect(sql).toContain('CAST(json_extract(fm, \'$.score\') AS REAL) AS "score"');
  });
});

describe('buildQuerySQL — escape hatch + sort/limit', () => {
  it('uses raw sql verbatim when provided', () => {
    const sql = build('from: notes\nsql: SELECT name FROM notes WHERE 1=1');
    expect(sql).toBe('SELECT name FROM notes WHERE 1=1');
  });

  it('reads sql over several lines, up to the next setting', () => {
    const sql = build(
      "from: $tasks\nsql: SELECT text, path\n     FROM tasks\n\n     -- open ones\n     WHERE done = 0 AND text != 'a: b'\nview: list",
    );
    expect(sql).toBe("SELECT text, path\nFROM tasks\nWHERE done = 0 AND text != 'a: b'");
    const { config } = parseQueryFence('sql:\n  SELECT name\n  FROM notes\nfrom: notes\nview: list');
    expect(config).toMatchObject({ rawSql: 'SELECT name\nFROM notes', from: 'notes', view: 'list' });
  });

  it('renders sort + limit', () => {
    const sql = build('from: notes\nsort: created desc\nlimit: 5');
    expect(sql).toContain('ORDER BY created DESC');
    expect(sql).toContain('LIMIT 5');
  });
});

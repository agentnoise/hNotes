import { describe, it, expect } from 'vitest';
import { parseNotequeryFence, buildNotequerySQL } from './notequeryConfig';

function build(body: string): string {
  const { config, error } = parseNotequeryFence(body);
  expect(error).toBeNull();
  return buildNotequerySQL(config!);
}

describe('parseNotequeryFence', () => {
  it('parses keys, repeatable where, sort, limit, fields, view', () => {
    const { config, error } = parseNotequeryFence(
      `from: research
       tag: project
       where: status = draft
       where: word_count > 100
       sort: created desc
       limit: 25
       fields: name, status, created
       view: list`,
    );
    expect(error).toBeNull();
    expect(config).toMatchObject({
      from: 'research',
      tag: 'project',
      sort: { key: 'created', dir: 'desc' },
      limit: 25,
      displayFields: ['name', 'status', 'created'],
      view: 'list',
    });
    expect(config!.where).toEqual([
      { key: 'status', op: '=', value: 'draft' },
      { key: 'word_count', op: '>', value: '100' },
    ]);
  });

  it('defaults view to table and infers display fields from where/sort', () => {
    const { config } = parseNotequeryFence('where: status = draft\nsort: author asc');
    expect(config!.view).toBe('table');
    expect(config!.displayFields).toEqual(['name', 'status', 'author']);
  });

  it('errors on a malformed where, invalid key, or board without group key', () => {
    expect(parseNotequeryFence('where: status').error).toMatch(/Invalid "where/);
    expect(parseNotequeryFence("where: bad key = x").error).toMatch(/Invalid/);
    expect(parseNotequeryFence('view: board').error).toMatch(/board/);
  });
});

describe('buildNotequerySQL', () => {
  it('always selects path and aliases frontmatter columns', () => {
    const sql = build('fields: name, status');
    expect(sql).toContain('SELECT path, name, json_extract(fm, \'$.status\') AS "status" FROM notes');
  });

  it('folder filter matches the folder and its descendants', () => {
    const sql = build('from: research/papers');
    expect(sql).toContain(
      "WHERE (folder = 'research/papers' OR folder LIKE 'research/papers/%')",
    );
  });

  it('tag filter uses comma-bounded matching', () => {
    const sql = build('tag: idea');
    expect(sql).toContain("(',' || ifnull(tags, '') || ',') LIKE '%,idea,%'");
  });

  it('frontmatter predicate uses json_extract; numeric implicit column is unquoted', () => {
    expect(build('where: status = draft')).toContain("json_extract(fm, '$.status') = 'draft'");
    expect(build('where: word_count > 100')).toContain('word_count > 100');
  });

  it('contains becomes a LIKE; sort + limit render', () => {
    const sql = build('where: title contains plan\nsort: created desc\nlimit: 5');
    expect(sql).toContain("json_extract(fm, '$.title') LIKE '%plan%'");
    expect(sql).toContain('ORDER BY created DESC');
    expect(sql).toContain('LIMIT 5');
  });

  it('escapes single quotes in values', () => {
    expect(build("where: title = it's")).toContain("= 'it''s'");
  });
});

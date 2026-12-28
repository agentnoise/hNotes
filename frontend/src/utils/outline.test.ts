import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { currentHeading, headingsIn, headingsOf, sameHeading } from './outline';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    heading: { group: 'block', content: 'text*', attrs: { level: { default: 1 } } },
    text: {},
  },
});
const h = (level: number, text: string) => schema.node('heading', { level }, text ? schema.text(text) : []);

describe('headingsOf', () => {
  it('lists headings with their place, counting depth from the highest level used', () => {
    const doc = schema.node('doc', null, [h(2, 'Parts'), schema.node('paragraph', null, schema.text('One')), h(3, 'Tube'), h(2, '')]);
    expect(headingsOf(doc)).toEqual([
      { text: 'Parts', depth: 0, pos: 0 },
      { text: 'Tube', depth: 1, pos: 12 },
    ]);
  });
  it('is empty for a note without headings', () => {
    expect(headingsOf(schema.node('doc', null, [schema.node('paragraph')]))).toEqual([]);
  });
});

describe('headingsIn', () => {
  it('reads them from Markdown, without marks, frontmatter, code and empty ones', () => {
    const note = ['---', '# not: this', '---', '## **Parts** and `code`', '```', '# in code', '~~~', '```', '### See [[Lamp|the lamp]] ##', '#tag', '#', '## [Site](https://x.y) \\*', '> ## quoted'].join('\n');
    expect(headingsIn(note)).toEqual([
      { text: 'Parts and code', depth: 0, pos: 0 },
      { text: 'See the lamp', depth: 1, pos: 1 },
      { text: 'Site *', depth: 0, pos: 2 },
    ]);
  });
  it('leaves names with underscores and lone stars alone', () => {
    expect(headingsIn('# snake_case_name\n# 2 * 3 * 4').map((h) => h.text)).toEqual(['snake_case_name', '2 * 3 * 4']);
  });
});

describe('sameHeading', () => {
  const list = (...names: string[]) => names.map((text, pos) => ({ text, pos, depth: 0 }));
  it('finds the same text, also when it is there twice', () => {
    expect(sameHeading(list('A', 'Log', 'Log'), 2, list('New', 'A', 'Log', 'B', 'Log'))).toBe(4);
  });
  it('is the same place when the text is gone, and -1 without headings', () => {
    expect(sameHeading(list('A', 'B'), 1, list('X', 'Y', 'Z'))).toBe(1);
    expect(sameHeading(list('A'), 0, [])).toBe(-1);
  });
});

describe('currentHeading', () => {
  it('is the last one in the upper third of the page', () => {
    expect(currentHeading([-500, 100, 400], 600, false)).toBe(1);
    expect(currentHeading([250, 400], 600, false)).toBe(-1);
  });
  it('is the last one in sight at the end of the note', () => {
    expect(currentHeading([-500, 100, 400], 600, true)).toBe(2);
  });
});

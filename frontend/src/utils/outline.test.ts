import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { currentHeading, headingsOf } from './outline';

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

describe('currentHeading', () => {
  it('is the last one in the upper third of the page', () => {
    expect(currentHeading([-500, 100, 400], 600, false)).toBe(1);
    expect(currentHeading([250, 400], 600, false)).toBe(-1);
  });
  it('is the last one in sight at the end of the note', () => {
    expect(currentHeading([-500, 100, 400], 600, true)).toBe(2);
  });
});

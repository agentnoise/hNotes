import { describe, expect, it } from 'vitest';
import { addToEnd, isQuestion, keepLines, noteName, slipToNote, takeOut } from './capture';

describe('noteName', () => {
  it('drops Markdown marks and what names and links cannot have', () => {
    expect(noteName('# Kiln notes')).toBe('Kiln notes');
    expect(noteName('- [ ] **Call** Ana')).toBe('Call Ana');
    expect(noteName('See [[Garden/Beds|the beds]] and [a page](https://x.test/a)')).toBe('See the beds and a page');
    expect(noteName('a/b\\c: "d" #e?')).toBe('a b c d e');
    expect(noteName('../../.hidden')).toBe('hidden');
    expect(noteName(' ?? ')).toBe('');
  });

  it('cuts a long line between words', () => {
    const name = noteName('word '.repeat(40));
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith('word')).toBe(true);
    expect(noteName('x'.repeat(200))).toHaveLength(80);
  });
});

describe('isQuestion', () => {
  it('knows a question from a name', () => {
    for (const q of ['why does heat help', 'Kiln power?', 'Is it dry']) expect(isQuestion(q)).toBe(true);
    for (const n of ['Kiln notes', 'Island trip', 'Whatever']) expect(isQuestion(n)).toBe(false);
  });
});

describe('slipToNote', () => {
  it('uses the first line as the name only', () => {
    expect(slipToNote('Ask Ana\nShe has a kiln.')).toEqual({ name: 'Ask Ana', body: 'She has a kiln.' });
    expect(slipToNote('# Ask Ana')).toEqual({ name: 'Ask Ana', body: '' });
  });

  it('keeps a first line that the name cannot say in full', () => {
    expect(slipToNote('Which fern?\nIn the wood')).toEqual({ name: 'Which fern', body: 'Which fern?\n\nIn the wood' });
    expect(slipToNote('- [ ] call Ana')).toEqual({ name: 'call Ana', body: '- [ ] call Ana' });
    expect(slipToNote('???')).toEqual({ name: 'Untitled', body: '???' });
  });
});

describe('keepLines', () => {
  it('keeps plain lines apart, and lists, quotes, tables and code together', () => {
    expect(keepLines('one\ntwo\n\nthree')).toBe('one\n\ntwo\n\nthree');
    expect(keepLines('buy\n- milk\n- eggs\n  brown\nthen home')).toBe('buy\n\n- milk\n- eggs\n  brown\n\nthen home');
    expect(keepLines('| a |\n| - |\n> q\n> r')).toBe('| a |\n| - |\n> q\n> r');
    expect(keepLines('```\na\nb\n```\nafter')).toBe('```\na\nb\n```\n\nafter');
  });
});

describe('adding to a note and taking it out', () => {
  it('ends as it began', () => {
    const before = '---\ntags: [a]\n---\n\nMorning.\n';
    const after = addToEnd(before, 'Kiln');
    expect(after).toBe('---\ntags: [a]\n---\n\nMorning.\n\nKiln\n');
    expect(takeOut(after, 'Kiln')).toBe(before);
    expect(takeOut(addToEnd('', 'Kiln'), 'Kiln')).toBe('');
  });

  it('leaves what was written after it, and says when it is gone', () => {
    expect(takeOut('a\n\nKiln\n\nb\n', 'Kiln')).toBe('a\n\nb\n');
    expect(takeOut('a\n', 'Kiln')).toBeNull();
  });
});

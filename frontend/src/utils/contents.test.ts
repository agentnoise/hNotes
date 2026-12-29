import { describe, expect, it } from 'vitest';
import type { FileNode } from '@app-types/index';
import { besideDays, chaptersOf, countFiles, filesLabel, firstLines, journalLines } from '@utils/contents';

const file = (path: string): FileNode => ({ name: path.split('/').pop()!, path, is_dir: false }) as FileNode;
const dir = (path: string, children: FileNode[]): FileNode => ({ name: path.split('/').pop()!, path, is_dir: true, children }) as FileNode;

describe('chaptersOf', () => {
  it('has a chapter per top-level folder, with all its files counted, then the loose files', () => {
    const tree = [dir('B', [dir('B/x', [file('B/x/1.md')]), file('B/2.md')]), file('loose.md'), dir('A', [])];
    expect(chaptersOf(tree).map((c) => [c.path, c.name, c.files])).toEqual([
      ['B', 'B', 2],
      ['A', 'A', 0],
      ['', 'Loose files', 1],
    ]);
  });
});

describe('the count of a folder', () => {
  it('is the files in it and in the folders below, never the folders', () => {
    expect(countFiles([dir('B/x', [file('B/x/1.md'), file('B/x/2.pdf'), dir('B/x/y', [])]), file('B/3.hnotesdb')])).toBe(3);
    expect(countFiles([dir('B/x', [])])).toBe(0);
  });
  it('is put in words', () => {
    expect([0, 1, 4].map(filesLabel)).toEqual(['No files', '1 file', '4 files']);
  });
});

describe('firstLines', () => {
  it('never hides just one', () => {
    expect(firstLines(Array(11).fill(0))).toHaveLength(11);
    expect(firstLines(Array(12).fill(0))).toHaveLength(10);
  });
});

describe('the journal', () => {
  const days = ['2026-12-02', '2026-12-01', '2026-11-30', '2026-10-01', '2026-08-09', '2026-07-01'].map((date) => ({ date, path: `J/D/${date}.md` }));
  it('lists three months, then the rest together', () => {
    expect(journalLines(days)).toEqual([
      { name: 'month', month: '2026-12', days: 2 },
      { name: 'month', month: '2026-11', days: 1 },
      { name: 'month', month: '2026-10', days: 1 },
      { name: 'earlier', month: '2026-08', days: 2 },
    ]);
    expect(journalLines([])).toEqual([]);
  });
  it('knows what is not a day', () => {
    const nodes = [dir('J/D', [...days.map((d) => file(d.path)), file('J/D/Ideas.md')]), file('J/Plan.md')];
    expect(besideDays(nodes, 'J/D', days).map((n) => n.path)).toEqual(['J/D/Ideas.md', 'J/Plan.md']);
  });
});

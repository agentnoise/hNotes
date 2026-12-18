import { describe, expect, it } from 'vitest';
import type { FileNode } from '../types';
import { filterProjects, logDateFor, projectChoices, withoutLogLinks } from './projectLog';

const today = new Date(2026, 11, 18);

describe('logDateFor', () => {
  it('uses a daily note’s own date', () => {
    expect(logDateFor('Journal/daily/2026/12/2026-12-02.md', today)).toBe('2026-12-02');
    expect(logDateFor('Journal/daily/2025/06/2025-06-09/2025-06-09.md', today)).toBe('2025-06-09');
  });
  it('falls back to today', () => {
    expect(logDateFor('Projects/Lamp/Notes.md', today)).toBe('2026-12-18');
    expect(logDateFor('Journal/2026-02-30.md', today)).toBe('2026-12-18');
    expect(logDateFor(null, today)).toBe('2026-12-18');
  });
});

const dir = (name: string, modified: number): FileNode => ({
  name,
  path: `Projects/Active/${name}`,
  is_dir: true,
  children: [],
  modified,
});

describe('projectChoices', () => {
  const folder: FileNode = {
    name: 'Active',
    path: 'Projects/Active',
    is_dir: true,
    children: [
      dir('Lamp', 5),
      dir('Desk', 9),
      dir('.hidden', 10),
      { name: 'Notes.md', path: 'Projects/Active/Notes.md', is_dir: false, children: null },
    ],
  };
  it('lists visible folders, newest first', () => {
    expect(projectChoices(folder).map((c) => c.name)).toEqual(['Desk', 'Lamp']);
    expect(projectChoices(null)).toEqual([]);
  });
  it('filters by words', () => {
    const all = projectChoices({ ...folder, children: [dir('MK3s To CoreXy', 1), dir('Lamp', 2)] });
    expect(filterProjects(all, 'corexy mk3').map((c) => c.name)).toEqual(['MK3s To CoreXy']);
    expect(filterProjects(all, '  ')).toHaveLength(2);
  });
});

describe('withoutLogLinks', () => {
  it('drops links earlier logs added', () => {
    expect(withoutLogLinks('Read 40 pages. → [[Projects/Active/Desk/Log#2026-12-18|Desk]]')).toBe('Read 40 pages.');
    expect(withoutLogLinks('A → [[P/Lamp/Log#2026-12-17|Lamp]] → [[P/Desk/Log#2026-12-18]]\n\nB')).toBe('A\n\nB');
  });
  it('keeps other links and arrows', () => {
    expect(withoutLogLinks('See → [[Lamp]] and [[P/Log#notes|x]]')).toBe('See → [[Lamp]] and [[P/Log#notes|x]]');
  });
});

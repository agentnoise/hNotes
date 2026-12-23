import { describe, it, expect } from 'vitest';
import type { FileNode } from '@app-types/index';
import {
  folderColor,
  folderContents,
  folderOfTab,
  kindLabel,
  opensAcross,
  pageName,
  pagePlace,
  recentPages,
} from './notebookPages';

const file = (path: string): FileNode => ({ path, name: path.split('/').pop()!, is_dir: false }) as FileNode;
const dir = (path: string, children: FileNode[], extra: Partial<FileNode> = {}): FileNode =>
  ({ path, name: path.split('/').pop()!, is_dir: true, children, ...extra }) as FileNode;

const tree: FileNode[] = [
  dir('Journal', []),
  dir(
    'Projects',
    [dir('Projects/Active', [file('Projects/Active/Lamp.md')]), file('Projects/A.md'), file('Projects/B.pdf')],
    { overview_path: 'Projects/.Projects.md' },
  ),
  dir('Reading', [], { icon: { color: 'amber' } as FileNode['icon'] }),
  file('loose.md'),
];

describe('folderOfTab', () => {
  it('is the folder around a page', () => {
    expect(folderOfTab('Projects/Active/Lamp.md')).toBe('Projects/Active');
    expect(folderOfTab('loose.md')).toBe('');
  });
  it("is the folder itself for a folder's own page", () => {
    expect(folderOfTab('Projects/.Projects.md')).toBe('Projects');
  });
  it('is the workspace for Today, Trash and nothing', () => {
    expect(folderOfTab(null)).toBe('');
    expect(folderOfTab('__today__')).toBe('');
  });
});

describe('folderContents', () => {
  it('lists nested folders, the top level, and nothing for a missing folder', () => {
    expect(folderContents(tree, 'Projects/Active').map((n) => n.name)).toEqual(['Lamp.md']);
    expect(folderContents(tree, '')).toBe(tree);
    expect(folderContents(tree, 'Projects/Gone')).toEqual([]);
  });
});

describe('folderColor', () => {
  it('follows the top folder all the way down', () => {
    expect(folderColor(tree, 'Projects/Active')).toBe(folderColor(tree, 'Projects'));
  });
  it('differs between neighbours without a color of their own', () => {
    expect(folderColor(tree, 'Journal')).not.toBe(folderColor(tree, 'Projects'));
  });
  it("uses the folder's own color, and neutral for the workspace", () => {
    expect(folderColor(tree, 'Reading')).toBe('amber');
    expect(folderColor(tree, '')).toBe('neutral');
  });
});

describe('pagePlace', () => {
  it("goes back from the first page to the folder's own page", () => {
    expect(pagePlace(tree, 'Projects/A.md')).toEqual({
      previous: 'Projects/.Projects.md',
      next: 'Projects/B.pdf',
      number: 1,
      total: 2,
    });
  });
  it("starts at the folder's own page and ends at the last one", () => {
    expect(pagePlace(tree, 'Projects/.Projects.md')).toMatchObject({ previous: null, next: 'Projects/A.md', number: 0 });
    expect(pagePlace(tree, 'Projects/B.pdf')?.next).toBeNull();
  });
  it('has none for Today or a page that is gone', () => {
    expect(pagePlace(tree, '__today__')).toBeNull();
    expect(pagePlace(tree, 'Projects/Gone.md')).toBeNull();
  });
});

describe('names and kinds', () => {
  it('drops the extension and names a folder page after its folder', () => {
    expect(pageName('a/Parts.hnotesdb')).toBe('Parts');
    expect(pageName('a/v1.2 plan.md')).toBe('v1.2 plan');
    expect(pageName('Projects/.Projects.md')).toBe('Projects');
  });
  it('labels files that are not notes', () => {
    expect(kindLabel('a.md')).toBe('');
    expect(kindLabel('a.pdf')).toBe('PDF');
  });
  it('gives both pages to databases, boards and PDFs', () => {
    expect(opensAcross('a.hnotesdb')).toBe(true);
    expect(opensAcross('a.md')).toBe(false);
    expect(opensAcross(null)).toBe(false);
  });
  it('lists the pages used last, newest first, without the open one', () => {
    expect(recentPages(['a.md', 'b.md', 'c.md'], 'b.md').map((p) => p.name)).toEqual(['c', 'a']);
  });
});

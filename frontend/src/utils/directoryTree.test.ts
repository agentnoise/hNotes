import { describe, it, expect } from 'vitest';
import type { FileNode } from '@app-types/index';
import {
  resolveDirectoryContext,
  buildDirectoryContent,
} from './directoryTree';

const file = (path: string, extra: Partial<FileNode> = {}): FileNode => ({
  name: path.split('/').pop() ?? path,
  path,
  is_dir: false,
  children: null,
  ...extra,
});
const dir = (path: string, children: FileNode[], extra: Partial<FileNode> = {}): FileNode => ({
  name: path.split('/').pop() ?? path,
  path,
  is_dir: true,
  children,
  overview_path: `${path}/.${path.split('/').pop()}.md`,
  ...extra,
});

// Projects/
//   Active/                 (overview Projects/Active/.Active.md)
//     CNC Tray.md
//     Notes.hnotesdb         (database)
//   Ideas.whiteboard
//   README.md
// Top.md
const TREE: FileNode[] = [
  dir('Projects', [
    dir('Projects/Active', [
      file('Projects/Active/CNC Tray.md'),
      file('Projects/Active/Notes.hnotesdb', { is_database: true }),
    ]),
    file('Projects/Ideas.whiteboard', { is_whiteboard: true }),
    file('Projects/README.md'),
  ]),
  file('Top.md'),
];

describe('resolveDirectoryContext', () => {
  it('a folder overview note resolves to that folder’s children', () => {
    const ctx = resolveDirectoryContext('Projects/.Projects.md', TREE);
    expect(ctx?.folderName).toBe('Projects');
    expect(ctx?.children.map((c) => c.name).sort()).toEqual(['Active', 'Ideas.whiteboard', 'README.md']);
  });

  it('a regular note resolves to its containing folder', () => {
    const ctx = resolveDirectoryContext('Projects/Active/CNC Tray.md', TREE);
    expect(ctx?.folderName).toBe('Active');
    expect(ctx?.children.map((c) => c.name)).toContain('CNC Tray.md');
  });

  it('a root-level note resolves to the top-level tree', () => {
    const ctx = resolveDirectoryContext('Top.md', TREE);
    expect(ctx?.folderName).toBe('');
    expect(ctx?.children.map((c) => c.name).sort()).toEqual(['Projects', 'Top.md']);
  });

  it('no selection resolves to the top-level tree', () => {
    const ctx = resolveDirectoryContext(null, TREE);
    expect(ctx?.children).toBe(TREE);
  });

  it('returns null when the containing folder is not in the tree', () => {
    expect(resolveDirectoryContext('Ghost/missing.md', TREE)).toBeNull();
  });
});

describe('buildDirectoryContent', () => {
  it('returns null content + zero count for an empty folder', () => {
    const built = buildDirectoryContent([]);
    expect(built.content).toBeNull();
    expect(built.count).toBe(0);
  });

  it('builds a bulletList, folders first then alphabetical', () => {
    const ctx = resolveDirectoryContext('Projects/.Projects.md', TREE)!;
    const built = buildDirectoryContent(ctx.children);
    expect(built.content?.type).toBe('bulletList');
    // top-level order: Active (dir) → Ideas.whiteboard → README.md
    const labels = built.content!.content!.map(
      (li) => li.content![0].content![0].text,
    );
    expect(labels).toEqual(['Active', 'Ideas', 'README']);
  });

  it('leaf items become wikilinks with the bare name (extension stripped)', () => {
    const ctx = resolveDirectoryContext('Projects/Active/.Active.md', TREE)!;
    const built = buildDirectoryContent(ctx.children);
    const cncLink = built.content!.content!.find(
      (li) => li.content![0].content![0].text === 'CNC Tray',
    );
    expect(cncLink!.content![0].content![0].marks).toEqual([
      { type: 'wikilink', attrs: { target: 'CNC Tray' } },
    ]);
    // database leaf also linked, extension stripped
    const dbLink = built.content!.content!.find(
      (li) => li.content![0].content![0].text === 'Notes',
    );
    expect(dbLink!.content![0].content![0].marks![0].type).toBe('wikilink');
  });

  it('folders are bold labels and nest their children', () => {
    const ctx = resolveDirectoryContext('Projects/.Projects.md', TREE)!;
    const built = buildDirectoryContent(ctx.children);
    const activeItem = built.content!.content![0]; // "Active" dir, sorted first
    const label = activeItem.content![0].content![0];
    expect(label.text).toBe('Active');
    expect(label.marks).toEqual([{ type: 'bold' }]);
    // second child of the listItem is the nested bulletList
    const nested = activeItem.content![1];
    expect(nested.type).toBe('bulletList');
    const nestedLeaves = nested.content!.map((li) => li.content![0].content![0].text);
    expect(nestedLeaves).toEqual(['CNC Tray', 'Notes']);
  });

  it('counts only linkable leaves, recursively', () => {
    const ctx = resolveDirectoryContext('Projects/.Projects.md', TREE)!;
    // CNC Tray, Notes(db), Ideas(whiteboard), README = 4
    expect(buildDirectoryContent(ctx.children).count).toBe(4);
  });

  it('a folder containing only empty sub-folders still renders (count 0)', () => {
    const tree: FileNode[] = [dir('A', [dir('A/B', []), dir('A/C', [])])];
    const ctx = resolveDirectoryContext('A/.A.md', tree)!;
    const built = buildDirectoryContent(ctx.children);
    expect(built.content?.type).toBe('bulletList');
    expect(built.count).toBe(0);
    expect(built.content!.content!.map((li) => li.content![0].content![0].text)).toEqual(['B', 'C']);
  });
});

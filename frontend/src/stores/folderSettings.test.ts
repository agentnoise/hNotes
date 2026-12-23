import { beforeEach, describe, it, expect, vi } from 'vitest';
import type { FileNode } from '@app-types/index';

const config = vi.hoisted(() => ({ apply: (_: unknown): void => {}, saved: [] as unknown[] }));
vi.mock('./workspaceConfig.svelte', () => ({
  registerConfigBinding: (b: { apply: (v: unknown) => void }) => (config.apply = b.apply),
  setConfigDoc: (_: string, value: unknown) => config.saved.push(JSON.parse(JSON.stringify(value))),
}));

import {
  getFolderOrder,
  getFolderPictures,
  getFolderTabs,
  orderFolders,
  placeFolder,
  renameFolderSettings,
  resetFolderOrder,
  setFolderPicture,
  setFolderTab,
} from './folderSettings.svelte';

const node = (path: string, children?: FileNode[]): FileNode =>
  ({ path, name: path.split('/').pop()!, is_dir: !!children, children: children ?? null }) as FileNode;
const names = (nodes: FileNode[]): string[] => nodes.map((n) => n.name);

beforeEach(() => {
  config.apply(undefined);
  config.saved = [];
});

describe('order', () => {
  const tree = [node('A', [node('A/x', []), node('A/y', [])]), node('B', []), node('C', []), node('n.md')];

  it('leaves the tree alone until there is one', () => {
    expect(orderFolders(tree, {})).toBe(tree);
  });
  it('sorts folders at every level, new ones last, files after them', () => {
    const out = orderFolders(tree, { '': ['C', 'Gone', 'A'], A: ['y'] });
    expect(names(out)).toEqual(['C', 'A', 'B', 'n.md']);
    expect(names(out[1].children!)).toEqual(['y', 'x']);
  });
  it('puts a folder before or after another', () => {
    placeFolder('', ['A', 'B', 'C'], 'C', 'A', 'before');
    expect(getFolderOrder()['']).toEqual(['C', 'A', 'B']);
    placeFolder('', ['C', 'A', 'B'], 'C', 'A', 'after');
    expect(getFolderOrder()['']).toEqual(['A', 'C', 'B']);
    resetFolderOrder();
    expect(getFolderOrder()).toEqual({});
  });
});

describe('tabs and pictures', () => {
  it('keeps only what differs from the usual', () => {
    setFolderTab('A', false);
    setFolderTab('A/x', true);
    expect(getFolderTabs()).toEqual({ A: false, 'A/x': true });
    setFolderTab('A', true);
    setFolderTab('A/x', false);
    expect(getFolderTabs()).toEqual({});
    setFolderPicture('A', 'windmill');
    setFolderPicture('A', null);
    expect(getFolderPictures()).toEqual({});
  });
});

describe('renames and moves', () => {
  beforeEach(() => {
    config.apply({
      order: { '': ['B', 'A'], A: ['y', 'x'] },
      tabs: { 'A/x': true },
      pictures: { A: 'windmill', AB: 'florence' },
    });
  });
  it('follows a renamed folder, which keeps its place', () => {
    renameFolderSettings('A', 'Art');
    expect(config.saved).toEqual([
      { order: { '': ['B', 'Art'], Art: ['y', 'x'] }, tabs: { 'Art/x': true }, pictures: { Art: 'windmill', AB: 'florence' } },
    ]);
  });
  it('follows a folder moved into another, and frees its old place', () => {
    renameFolderSettings('A', 'B/A');
    expect(getFolderOrder()).toEqual({ '': ['B'], 'B/A': ['y', 'x'] });
    expect(getFolderPictures()['B/A']).toBe('windmill');
  });
  it('writes nothing when a note is renamed', () => {
    renameFolderSettings('A/note.md', 'A/other.md');
    expect(config.saved).toEqual([]);
  });
});

it('ignores parts of the file it cannot read', () => {
  config.apply({ order: { '': 'A' }, tabs: [], pictures: { A: 3, B: 'florence' } });
  expect(getFolderOrder()).toEqual({});
  expect(getFolderTabs()).toEqual({});
  expect(getFolderPictures()).toEqual({ B: 'florence' });
});

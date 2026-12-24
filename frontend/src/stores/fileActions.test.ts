import { beforeEach, describe, expect, it, vi } from 'vitest';

const dir = (path: string, children: unknown[] = []) => ({ name: path.split('/').pop(), path, is_dir: true, children });
vi.mock('./fileTree.svelte', () => ({ getTree: () => [dir('A', [dir('A/x'), dir('A/y')]), dir('B'), dir('C')] }));
vi.mock('./folderSettings.svelte', () => ({ getFolderTabs: () => ({ B: false }), placeFolder: vi.fn(), setFolderTab: vi.fn() }));

import { closeFolderPopup, fileMenu, getFileQuestion, getFolderPopup, moveFolder } from './fileActions.svelte';
import { placeFolder, setFolderTab } from './folderSettings.svelte';

const item = (items: ReturnType<typeof fileMenu>, label: string) => items.find((i) => i.label === label)!;

describe('fileMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeFolderPopup();
  });

  it('renames and deletes a page, and no more', () => {
    expect(fileMenu('A/n.md', false).map((i) => i.label)).toEqual(['Rename', 'Move to trash']);
  });

  it('moves a folder among its neighbours, not past the ends', () => {
    const items = fileMenu('A', true);
    expect(item(items, 'Move up').disabled).toBe(true);
    item(items, 'Move down').run();
    expect(placeFolder).toHaveBeenCalledWith('', ['A', 'B', 'C'], 'A', 'B', 'after');
    expect(item(fileMenu('A/y', true), 'Move down').disabled).toBe(true);
  });

  it('passes over folders without a tab when opened on a tab', () => {
    item(fileMenu('C', true, () => null, ['A', 'C']), 'Move up').run();
    expect(placeFolder).toHaveBeenCalledWith('', ['A', 'B', 'C'], 'C', 'A', 'before');
  });

  it('switches the tab on and off', () => {
    const tab = item(fileMenu('B', true), 'Tab on the edge');
    expect(tab.on).toBe(false);
    tab.run();
    expect(setFolderTab).toHaveBeenCalledWith('B', true);
  });

  it('opens the look beside what the menu was opened on, and asks before the trash', () => {
    const anchor = document.createElement('button');
    const items = fileMenu('B', true, () => anchor);
    item(items, 'Color, icon and picture').run();
    expect(getFolderPopup()).toEqual({ show: 'look', folder: 'B', anchor });
    item(items, 'Move to trash').run();
    expect(getFileQuestion()).toEqual({ ask: 'trash', path: 'B', folder: true });
  });

  it('only orders folders inside the same folder', () => {
    moveFolder('A/x', 'B', 'before');
    expect(placeFolder).not.toHaveBeenCalled();
  });
});

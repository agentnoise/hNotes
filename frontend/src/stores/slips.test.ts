import { beforeEach, describe, expect, it, vi } from 'vitest';

let workspace = 'one';
vi.mock('@stores/workspaceStore.svelte', () => ({ getActiveWorkspaceId: () => workspace }));

import { getSlips, MAX_SLIPS, renameSlips, resetSlips, visitSlip } from './slips.svelte';

const all = (): boolean => true;

beforeEach(() => {
  vi.useFakeTimers({ now: 1000 });
  localStorage.clear();
  workspace = 'one';
  resetSlips();
});

function visit(path: string, exists: (path: string) => boolean = all): void {
  vi.advanceTimersByTime(1000);
  visitSlip(path, exists);
}

describe('slips', () => {
  it('leaves a page where it is when it is used again', () => {
    for (const p of ['a', 'b', 'c', 'a']) visit(p);
    expect(getSlips()).toEqual(['a', 'b', 'c']);
  });

  it('gives a new page the place of the one left alone longest', () => {
    const pages = Array.from({ length: MAX_SLIPS }, (_, i) => `p${i}`);
    pages.forEach((p) => visit(p));
    visit('p0');
    visit('new');
    expect(getSlips()).toEqual(['p0', 'new', ...pages.slice(2)]);
  });

  it('drops pages that are gone when a page is added', () => {
    visit('a');
    visit('b');
    visit('c', (p) => p !== 'a');
    expect(getSlips()).toEqual(['b', 'c']);
  });

  it('is kept over a reload, for each workspace', () => {
    visit('a');
    workspace = 'two';
    expect(getSlips()).toEqual([]);
    workspace = 'one';
    resetSlips();
    expect(getSlips()).toEqual(['a']);
  });

  it('ignores what it cannot read', () => {
    localStorage.setItem('hnotes-notebook-slips-one', '[{"path":1},null,{"path":"a","at":2}]');
    expect(getSlips()).toEqual(['a']);
    localStorage.setItem('hnotes-notebook-slips-one', 'not json');
    expect(getSlips()).toEqual([]);
  });

  it('follows a renamed page and folder', () => {
    visit('Old/a.md');
    visit('b.md');
    renameSlips('Old', 'New');
    renameSlips('b.md', 'c.md');
    expect(getSlips()).toEqual(['New/a.md', 'c.md']);
  });
});

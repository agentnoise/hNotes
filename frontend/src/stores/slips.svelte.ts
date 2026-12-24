/**
 * Slips store — the pages used last, shown as slips along the top of the open
 * book. A slip keeps its place while it is there: a new page goes after the
 * others or, when they are full, where the page left alone longest was.
 *
 * Kept per device and workspace, like the size of a panel.
 */
import { safeGetItem, safeSetItem } from '@utils/storage';
import { pathAfterMove } from '@utils/overviewNote';
import { getActiveWorkspaceId } from '@stores/workspaceStore.svelte';

interface Slip {
  path: string;
  /** When it was last shown, in milliseconds. */
  at: number;
}

export const MAX_SLIPS = 5;

let slips = $state.raw<Record<string, Slip[]>>({});

const keyFor = (workspace: string): string => `hnotes-notebook-slips-${workspace}`;

function isSlip(value: unknown): value is Slip {
  const slip = value as Slip | null;
  return typeof slip?.path === 'string' && typeof slip.at === 'number';
}

function saved(workspace: string): Slip[] {
  try {
    const value: unknown = JSON.parse(safeGetItem(keyFor(workspace)) ?? '[]');
    return Array.isArray(value) ? value.filter(isSlip).slice(0, MAX_SLIPS) : [];
  } catch {
    return [];
  }
}

function current(): Slip[] {
  const workspace = getActiveWorkspaceId() ?? '';
  return slips[workspace] ?? saved(workspace);
}

function store(next: Slip[]): void {
  const workspace = getActiveWorkspaceId() ?? '';
  slips = { ...slips, [workspace]: next };
  safeSetItem(keyFor(workspace), JSON.stringify(next));
}

/** The pages on slips in this workspace, in their places. Some may be gone. */
export function getSlips(): string[] {
  return current().map((s) => s.path);
}

/** A page was shown. `exists` says which slips still have a page: the others
 *  give up their place first. */
export function visitSlip(path: string, exists: (path: string) => boolean): void {
  const slip: Slip = { path, at: Date.now() };
  const now = current();
  if (now.some((s) => s.path === path)) {
    store(now.map((s) => (s.path === path ? slip : s)));
    return;
  }
  const there = now.filter((s) => exists(s.path));
  if (there.length < MAX_SLIPS) {
    store([...there, slip]);
    return;
  }
  const oldest = there.reduce((a, b) => (b.at < a.at ? b : a));
  store(there.map((s) => (s === oldest ? slip : s)));
}

/** Keep slips on a moved or renamed page, or what is in such a folder. */
export function renameSlips(oldPath: string, newPath: string): void {
  const now = current();
  if (!now.some((s) => pathAfterMove(s.path, oldPath, newPath) !== null)) return;
  store(now.map((s) => ({ ...s, path: pathAfterMove(s.path, oldPath, newPath) ?? s.path })));
}

/** Forget what is in memory (for test isolation). */
export function resetSlips(): void {
  slips = {};
}

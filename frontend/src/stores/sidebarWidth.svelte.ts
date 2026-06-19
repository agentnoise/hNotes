/**
 * Sidebar width store — persists the file-tree sidebar width to localStorage.
 * Mirrors chatPanelWidth.svelte.ts; both run through `persistedNumber` so
 * the load/clamp/save dance is defined once.
 */
import { persistedNumber } from './persistedState.svelte';

const MIN_WIDTH = 200;
const MAX_WIDTH = 600;

const width = persistedNumber('hnotes-sidebar-width', {
  default: 276,
  min: MIN_WIDTH,
  max: MAX_WIDTH,
});

export function getSidebarWidth(): number {
  return width.get();
}

export function setSidebarWidth(value: number): void {
  width.set(value);
}

export function getMinWidth(): number {
  return MIN_WIDTH;
}

export function getMaxWidth(): number {
  return MAX_WIDTH;
}

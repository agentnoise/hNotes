/**
 * Selected note store — tracks which note is currently active.
 * Uses Svelte 5 runes for shared reactive state.
 */

/** Path of the currently selected note (null when nothing is selected) */
let selectedPath = $state<string | null>(null);

/** Get the current selected note path */
export function getSelectedPath(): string | null {
  return selectedPath;
}

/** Set the selected note path */
export function setSelectedPath(path: string | null): void {
  selectedPath = path;
}

/** Check if a given path is the currently selected note */
export function isSelected(path: string): boolean {
  return selectedPath === path;
}

/** Clear the selection */
export function clearSelection(): void {
  selectedPath = null;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  selectedPath = null;
}

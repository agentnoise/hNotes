/**
 * §62 Phase 1b — version-history modal state. Opened from a note's masthead for
 * the current note path; also carries a reactive "restored" signal so the note
 * editor can reload from disk after a restore (avoids the autosave-conflict
 * dance when the file changes underneath an open editor).
 */

let isOpen = $state(false);
let historyPath = $state<string | null>(null);
/** Bumped after a successful restore so NoteEditor can refresh the open note. */
let restoreSignal = $state<{ path: string; nonce: number } | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function getHistoryPath(): string | null {
  return historyPath;
}

/** Open the history modal for a workspace-relative note path. */
export function openGitHistory(path: string): void {
  historyPath = path;
  isOpen = true;
}

export function closeGitHistory(): void {
  isOpen = false;
}

/** The latest restore signal (path + nonce), or null. */
export function getRestoreSignal(): { path: string; nonce: number } | null {
  return restoreSignal;
}

/** Announce that `path` was restored to an earlier version. */
export function notifyRestored(path: string): void {
  restoreSignal = { path, nonce: (restoreSignal?.nonce ?? 0) + 1 };
}

/**
 * After a rename or move, the server points `[[links]]` in other notes and
 * databases at the new path. This refreshes whichever of those is on screen
 * and tells the user how many changed.
 */

import { getCurrentDatabasePath, loadDatabase } from './database.svelte';
import { notifyRestored } from './gitHistoryModal.svelte';
import { getEditingPath, hasUnsavedChanges } from './noteEditor.svelte';
import { showToast } from './toast.svelte';

/** `paths`: the notes and databases whose links were updated. */
export function applyLinkUpdates(paths: string[]): void {
  if (paths.length === 0) return;
  // Edits typed meanwhile stay; saving them reports the conflict.
  const note = getEditingPath();
  if (note !== null && paths.includes(note) && !hasUnsavedChanges()) notifyRestored(note);
  const database = getCurrentDatabasePath();
  if (database !== null && paths.includes(database)) void loadDatabase(database);
  showToast(`Links updated in ${paths.length} ${paths.length === 1 ? 'file' : 'files'}`);
}

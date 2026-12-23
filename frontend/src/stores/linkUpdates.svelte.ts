/**
 * After a rename or move, the server points `[[links]]` in other notes and
 * databases at the new path. This refreshes whichever of those is on screen
 * and tells the user what changed, and which links stopped working.
 */

import type { LinkReport } from '@app-types/index';
import { getCurrentDatabasePath, loadDatabase } from './database.svelte';
import { notifyRestored } from './gitHistoryModal.svelte';
import { getEditingPath, hasUnsavedChanges } from './noteEditor.svelte';
import { getAnnotatedPdf, reloadAnnotations } from './pdfViewer.svelte';
import { showToast } from './toast.svelte';

/** Characters that end or split a `[[link]]`. */
const UNLINKABLE = /[#|\]]/;
const WARNING_MS = 12000;

const files = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;

/** What to tell the user, or null. `newPath`: the renamed item, for a rename. */
export function linkMessage(report: LinkReport, newPath?: string): { text: string; warning: boolean } | null {
  const updated = report.links_updated.length;
  const broken = report.links_broken.length;
  const badName = newPath !== undefined && UNLINKABLE.test(newPath.split('/').pop() ?? '');
  const parts: string[] = [];
  if (updated > 0) parts.push(`Links updated in ${files(updated)}`);
  if (broken > 0) {
    parts.push(
      badName
        ? `Links in ${files(broken)} stopped working: links can't use #, | or ] in a name. Rename it back to fix them`
        : `Links in ${files(broken)} couldn't be updated`,
    );
  } else if (badName) {
    parts.push("Notes can't link to this name: links can't use #, | or ]");
  }
  return parts.length ? { text: parts.join('. '), warning: broken > 0 || badName } : null;
}

export function applyLinkUpdates(report: LinkReport, newPath?: string): void {
  const paths = report.links_updated;
  // Edits typed meanwhile stay; saving them reports the conflict.
  const note = getEditingPath();
  if (note !== null && paths.includes(note) && !hasUnsavedChanges()) notifyRestored(note);
  const database = getCurrentDatabasePath();
  if (database !== null && paths.includes(database)) void loadDatabase(database);
  const pdf = getAnnotatedPdf();
  if (pdf !== null && paths.includes(pdf)) void reloadAnnotations();
  const message = linkMessage(report, newPath);
  if (message) showToast(message.text, undefined, message.warning ? WARNING_MS : undefined);
}

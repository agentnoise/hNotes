/**
 * Auto Attributes (§58) seeding glue — bridges the global `editorPrefs`
 * preference + active workspace into the note-creation flow.
 *
 * Two entry points for the two creation shapes:
 *  - `seedNewNoteContent` — for blank/known initial content (plain new notes,
 *    blank daily notes): returns the content with auto-attributes folded in.
 *  - `seedAutoAttributesIntoNote` — for notes created server-side from a
 *    template: reads the created note, merges non-destructively, writes back.
 *
 * Both no-op cheaply (no I/O) when the feature is off or the list is empty.
 */
import { getNote, updateNote } from '@api/client';
import { isAutoAttributesEnabled, getAutoAttributes } from './editorPrefs.svelte';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { applyAutoAttributes, type AutoAttrContext } from '@utils/autoAttributes';

function contextFor(title: string): AutoAttrContext {
  return { title, workspace: getActiveWorkspace()?.name ?? '' };
}

/** Fold auto-attributes into known initial content (blank/new notes). */
export function seedNewNoteContent(content: string, title: string): string {
  if (!isAutoAttributesEnabled()) return content;
  const attrs = getAutoAttributes();
  if (attrs.length === 0) return content;
  return applyAutoAttributes(content, attrs, contextFor(title));
}

/** Merge auto-attributes into an already-created note (template path):
 *  read → merge non-destructively → write back only if changed. */
export async function seedAutoAttributesIntoNote(
  path: string,
  title: string,
  root?: string,
): Promise<void> {
  if (!isAutoAttributesEnabled()) return;
  const attrs = getAutoAttributes();
  if (attrs.length === 0) return;
  const { content, modified } = await getNote(path, root);
  const merged = applyAutoAttributes(content, attrs, contextFor(title));
  if (merged !== content) {
    await updateNote(path, { content: merged, expected_modified: modified ?? undefined }, root);
  }
}

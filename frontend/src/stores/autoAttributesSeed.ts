/**
 * Auto Attributes (§58) seeding glue — bridges the global `editorPrefs` rules
 * + active workspace into the note-creation flow.
 *
 * Two entry points for the two creation shapes:
 *  - `seedNewNoteContent` — for blank/known initial content (plain new notes,
 *    blank daily notes): returns the content with matching rules folded in.
 *  - `seedAutoAttributesIntoNote` — for notes created server-side from a
 *    template: reads the created note, merges non-destructively, writes back.
 *
 * Both no-op cheaply (no I/O) when the feature is off or no rule matches. The
 * note's parent folder and base name (derived from its path) drive which rules
 * apply (§58 expansion — folder/name globs, attributes + tags).
 */
import { getNote, updateNote } from '@api/client';
import { isAutoAttributesEnabled, getAutoAttributeRules } from './editorPrefs.svelte';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { applyAutoAttributeRules, type AutoAttrContext } from '@utils/autoAttributes';

/** Split a workspace-relative note path into `{ title, folder }`:
 *  the base name minus `.md`, and the `/`-joined parent folder ('' at root). */
function splitPath(path: string): { title: string; folder: string } {
  const norm = path.replace(/\\/g, '/').replace(/^\/+/, '');
  const slash = norm.lastIndexOf('/');
  const folder = slash === -1 ? '' : norm.slice(0, slash);
  const base = slash === -1 ? norm : norm.slice(slash + 1);
  return { title: base.replace(/\.md$/i, ''), folder };
}

function contextFor(path: string): AutoAttrContext {
  const { title, folder } = splitPath(path);
  return { title, folder, workspace: getActiveWorkspace()?.name ?? '' };
}

/** Fold matching auto-attribute rules into known initial content (blank/new
 *  notes). `path` is the workspace-relative path of the note being created. */
export function seedNewNoteContent(content: string, path: string): string {
  if (!isAutoAttributesEnabled()) return content;
  const rules = getAutoAttributeRules();
  if (rules.length === 0) return content;
  return applyAutoAttributeRules(content, rules, contextFor(path));
}

/** Merge matching rules into an already-created note (template path):
 *  read → merge non-destructively → write back only if changed. */
export async function seedAutoAttributesIntoNote(path: string, root?: string): Promise<void> {
  if (!isAutoAttributesEnabled()) return;
  const rules = getAutoAttributeRules();
  if (rules.length === 0) return;
  const { content, modified } = await getNote(path, root);
  const merged = applyAutoAttributeRules(content, rules, contextFor(path));
  if (merged !== content) {
    await updateNote(path, { content: merged, expected_modified: modified ?? undefined }, root);
  }
}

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
 * apply (§58 expansion — folder/name globs, attributes + tags). Folder
 * overview notes are seeded too (`seedFolderOverview` on folder creation),
 * matched as a note named after the folder, inside that folder.
 */
import { getNote, updateNote, getFileTree } from '@api/client';
import { isAutoAttributesEnabled, getAutoAttributeRules } from './editorPrefs.svelte';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { applyAutoAttributeRules, type AutoAttrContext } from '@utils/autoAttributes';
import type { FileNode } from '@app-types/index';

/** Split a workspace-relative note path into `{ title, folder }`:
 *  the base name minus `.md`, and the `/`-joined parent folder ('' at root). */
function splitPath(path: string): { title: string; folder: string } {
  const norm = path.replace(/\\/g, '/').replace(/^\/+/, '');
  const slash = norm.lastIndexOf('/');
  const folder = slash === -1 ? '' : norm.slice(0, slash);
  const base = slash === -1 ? norm : norm.slice(slash + 1);
  return { title: base.replace(/\.md$/i, ''), folder };
}

/** Workspace-relative path of a folder's overview note
 *  (`projects` → `projects/.projects.md`), mirroring the backend's
 *  `overview_note_name`. */
export function overviewNotePath(folderPath: string): string {
  const norm = folderPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const name = norm.split('/').pop() ?? norm;
  return `${norm}/.${name}.md`;
}

/** True when `path` is a folder's overview note (`a/b/.b.md`). */
export function isOverviewNotePath(path: string): boolean {
  const { folder } = splitPath(path);
  if (!folder) return false;
  const norm = path.replace(/\\/g, '/').replace(/^\/+/, '');
  return overviewNotePath(folder) === norm;
}

/** Rule-matching context for a note. A folder overview note
 *  (`projects/.projects.md`) stands in for its folder, so its title is the
 *  folder's name (`projects`, not `.projects`) — name globs and `{{title}}`
 *  then see the folder name. Its folder is the folder itself, so a rule for
 *  `projects` seeds that folder's overview like any other note in it. */
export function contextFor(path: string): AutoAttrContext {
  const { title, folder } = splitPath(path);
  const folderName = folder.split('/').pop() ?? '';
  const isOverview = folder !== '' && title === `.${folderName}`;
  return {
    title: isOverview ? folderName : title,
    folder,
    workspace: getActiveWorkspace()?.name ?? '',
  };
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

/** Seed a folder's overview note after the folder was created (the backend
 *  creates the overview empty alongside the folder). Best-effort: a failure is
 *  logged and never fails the folder creation itself. */
export async function seedFolderOverview(folderPath: string, root?: string): Promise<void> {
  try {
    await seedAutoAttributesIntoNote(overviewNotePath(folderPath), root);
  } catch (e) {
    console.error(`Auto-attributes: failed to seed overview for '${folderPath}'`, e);
  }
}

/** Outcome of a retroactive "Run now" pass. */
export interface AutoAttrRunResult {
  /** Markdown notes examined. */
  scanned: number;
  /** Notes whose frontmatter the rules changed. */
  updated: number;
  /** Notes that couldn't be read or written (logged, skipped). */
  failed: number;
}

/** Collect every markdown note path in the tree (skips folders, databases,
 *  whiteboards, written notes, PDFs — auto-attributes only touch `.md`).
 *  Folder overview notes are hidden from the tree's children, so they're
 *  picked up from each folder's `overview_path`. */
function collectNotePaths(nodes: FileNode[], out: string[]): void {
  for (const node of nodes) {
    if (node.is_dir) {
      if (node.overview_path) out.push(node.overview_path);
      if (node.children) collectNotePaths(node.children, out);
    } else if (node.path.toLowerCase().endsWith('.md')) {
      out.push(node.path);
    }
  }
}

/**
 * §58 "Run now" — apply the current rules retroactively to every existing
 * markdown note. Same non-destructive merge as seed-on-create (existing
 * frontmatter/tags win; only missing keys/tags are added), so it's safe to run
 * repeatedly. Ignores the enabled toggle — this is an explicit user action —
 * but no-ops when there are no rules. Sequential to avoid `expected_modified`
 * races and backend load; a per-note failure is counted and skipped.
 */
export async function runAutoAttributesNow(root?: string): Promise<AutoAttrRunResult> {
  const rules = getAutoAttributeRules();
  const result: AutoAttrRunResult = { scanned: 0, updated: 0, failed: 0 };
  if (rules.length === 0) return result;

  const tree = await getFileTree(root);
  const paths: string[] = [];
  collectNotePaths(tree, paths);
  result.scanned = paths.length;

  for (const path of paths) {
    try {
      const { content, modified } = await getNote(path, root);
      const merged = applyAutoAttributeRules(content, rules, contextFor(path));
      if (merged !== content) {
        await updateNote(path, { content: merged, expected_modified: modified ?? undefined }, root);
        result.updated += 1;
      }
    } catch (e) {
      console.error(`Auto-attributes run: failed on '${path}'`, e);
      result.failed += 1;
    }
  }
  return result;
}

/**
 * §76 "Log to project…": copy the selected text (or the paragraph the cursor
 * is in) into a project's `Log.md` under the day's date, then add a link to
 * that entry right after the text in the note. The text stays where it was.
 *
 * Editors that can log (the note editor, Today's daily-note embed) register
 * themselves with {@link setLogEditor} when created or focused; the command
 * works on the last one focused.
 */
import type { Editor } from '@tiptap/core';
import { logToProject } from '@api/projectLog';
import { ApiRequestError } from '@api/client';
import { logDateFor, withoutLogLinks } from '@utils/projectLog';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { refreshTree } from './fileTree.svelte';
import { showToast } from './toast.svelte';

interface LogSource {
  editor: Editor;
  /** The note being edited. */
  path: string;
}

interface Draft {
  editor: Editor;
  path: string;
  text: string;
  date: string;
  /** Where the link goes: the end of the selection, or of the paragraph. */
  insertAt: number;
}

let source: LogSource | null = null;
let draft = $state<Draft | null>(null);

/** Make `editor` (editing `path`) the one "Log to project…" works on. */
export function setLogEditor(editor: Editor, path: string): void {
  source = { editor, path };
}

/** Forget `editor` (it is being destroyed). */
export function clearLogEditor(editor: Editor): void {
  if (source?.editor === editor) source = null;
}

/** The note editor focused last, and its note (§81 plugin palette commands
 *  insert there). Null when none, or it was destroyed. */
export function getLastFocusedEditor(): { editor: Editor; path: string } | null {
  return source && !source.editor.isDestroyed ? { editor: source.editor, path: source.path } : null;
}

/** Whether there is an editor to log from. */
export function canLogToProject(): boolean {
  return !!source && !source.editor.isDestroyed;
}

export function isLogToProjectOpen(): boolean {
  return draft !== null;
}

/** The text and day the dialog starts with. */
export function getLogDraft(): { text: string; date: string; path: string } | null {
  return draft ? { text: draft.text, date: draft.date, path: draft.path } : null;
}

export function closeLogToProject(): void {
  draft = null;
}

/** The selection as markdown, or the cursor's paragraph; and where the
 *  link goes after it. */
export function textToLog(editor: Editor): { text: string; insertAt: number } {
  const { state } = editor;
  const { empty } = state.selection;
  const start = state.selection.$from;
  const end = state.selection.$to;
  const insertAt = empty ? start.end() : end.pos;
  // Inside one paragraph (or no selection: the whole paragraph the cursor is
  // in), serialize just that text as a fresh paragraph: the markdown
  // serializer drops bold and italics on a slice cut mid-paragraph.
  let content;
  let plain;
  if (empty || (start.sameParent(end) && start.parent.isTextblock)) {
    const [a, b] = empty ? [0, start.parent.content.size] : [start.parentOffset, end.parentOffset];
    const inline = start.parent.content.cut(a, b);
    const para = state.schema.nodes.paragraph.create(null, inline);
    content = state.schema.topNodeType.create(null, para).content;
    plain = para.textContent;
  } else {
    content = state.doc.slice(start.pos, end.pos).content;
    plain = state.doc.textBetween(start.pos, end.pos, '\n\n');
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const md = (editor.storage as any).markdown?.serializer?.serialize(content);
    if (typeof md === 'string' && md.trim()) return { text: md, insertAt };
  } catch {
    // keep the plain text
  }
  return { text: plain, insertAt };
}

/** Open the dialog for the focused editor's selection or paragraph. */
export function openLogToProject(): void {
  if (!source || source.editor.isDestroyed) {
    showToast('Click into a note first, then choose Log to project.');
    return;
  }
  const { text: raw, insertAt } = textToLog(source.editor);
  const text = withoutLogLinks(raw);
  if (!text.trim()) {
    showToast('Select some text, or put the cursor in a paragraph, to log it.');
    return;
  }
  draft = { editor: source.editor, path: source.path, text: text.trim(), date: logDateFor(source.path), insertAt };
}

/** Log the draft to `project`. Returns an error message for the dialog, or
 *  null when done (the dialog closes). */
export async function submitLogToProject(project: string, text: string, date: string): Promise<string | null> {
  const d = draft;
  if (!d) return null;
  if (!text.trim()) return 'Nothing to log';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Pick a date';
  let result;
  try {
    result = await logToProject({ project, text, date, source: d.path }, getActiveWorkspace()?.root_path);
  } catch (e) {
    if (e instanceof ApiRequestError) return e.body?.error ?? e.message;
    return e instanceof Error ? e.message : 'Could not log the entry';
  }
  draft = null;
  let linked = false;
  const ed = d.editor;
  if (!ed.isDestroyed) {
    const at = Math.min(d.insertAt, ed.state.doc.content.size);
    linked = ed
      .chain()
      .insertContentAt(at, [
        { type: 'text', text: ' → ' },
        { type: 'text', text: result.project_name, marks: [{ type: 'wikilink', attrs: { target: result.link } }] },
      ])
      .run();
  }
  if (result.created) void refreshTree();
  showToast(
    linked
      ? `Logged to ${result.project_name} (${result.date})`
      : `Logged to ${result.project_name} (${result.date}); the note closed, so no link was added`,
  );
  return null;
}

export function resetStore(): void {
  source = null;
  draft = null;
}

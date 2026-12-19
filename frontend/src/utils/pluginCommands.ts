/**
 * §81 plugin commands (client model A).
 *
 * A plugin's slash commands and palette commands are declared in its
 * manifest and run by its own server code: hnotes POSTs the open note and the
 * selection to the declared endpoint and acts on the reply. The plugin never
 * touches the editor; the reply can only ask hnotes to
 *
 *   - `insert` Markdown at the cursor,
 *   - show a short `message`,
 *   - `open` a note (a workspace-relative path).
 *
 * A reply that isn't a JSON object is shown as the message.
 */

import type { Editor, Range } from '@tiptap/core';
import { callPluginEndpoint } from '@api/client';
import { getCurrentRootPath } from '@stores/fileTree.svelte';
import { showToast } from '@stores/toast.svelte';
import { openTab } from '@stores/tabs.svelte';

export const MAX_INSERT_CHARS = 100_000;
export const MAX_MESSAGE_CHARS = 500;

export interface PluginCommandReply {
  insert?: string;
  message?: string;
  open?: string;
}

/** What a plugin command is told (the request body). `kind` comes first so
 *  a plugin can tell its requests apart (one `handle_request` serves every
 *  endpoint). */
export interface PluginCommandRequest {
  kind: 'slash' | 'command';
  command: string;
  note_path: string | null;
  selection: string;
}

/** A workspace-relative note path: no leading `/`, no `..`, no backslashes,
 *  no scheme. */
export function isSafeNotePath(path: string): boolean {
  if (!path || path.length > 1024) return false;
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return false;
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Read a command reply. Unknown fields are ignored; an unsafe `open` path
 *  is dropped. */
export function parsePluginReply(text: string): PluginCommandReply {
  const trimmed = text.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { message: clip(trimmed, MAX_MESSAGE_CHARS) };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { message: clip(trimmed, MAX_MESSAGE_CHARS) };
  }
  const r = parsed as Record<string, unknown>;
  const out: PluginCommandReply = {};
  if (typeof r.insert === 'string' && r.insert !== '') {
    out.insert = r.insert.slice(0, MAX_INSERT_CHARS);
  }
  if (typeof r.message === 'string' && r.message.trim() !== '') {
    out.message = clip(r.message.trim(), MAX_MESSAGE_CHARS);
  }
  if (typeof r.open === 'string' && isSafeNotePath(r.open)) {
    out.open = r.open;
  }
  return out;
}

export interface CommandTarget {
  /** The editor to insert into, if a note is open. */
  editor?: Editor | null;
  /** The `/query` text to remove first (slash commands). */
  range?: Range;
  notePath?: string | null;
}

/** Run a plugin command: call its endpoint and apply the reply. */
export async function runPluginCommand(
  pluginId: string,
  def: { id: string; endpoint: string; label: string },
  kind: PluginCommandRequest['kind'],
  target: CommandTarget,
): Promise<void> {
  const editor = target.editor && !target.editor.isDestroyed ? target.editor : null;
  let selection = '';
  if (editor) {
    if (target.range) editor.chain().focus().deleteRange(target.range).run();
    const { from, to } = editor.state.selection;
    selection = editor.state.doc.textBetween(from, to, '\n');
  }
  const body: PluginCommandRequest = {
    kind,
    command: def.id,
    note_path: target.notePath ?? null,
    selection,
  };

  let reply: PluginCommandReply;
  try {
    const root = getCurrentRootPath() || undefined;
    reply = parsePluginReply(await callPluginEndpoint(pluginId, def.endpoint, body, root));
  } catch (err) {
    showToast(`${def.label}: ${err instanceof Error ? err.message : 'failed'}`);
    return;
  }

  if (reply.insert !== undefined) {
    if (editor && !editor.isDestroyed) {
      // Insert after the selection (never replaces it). tiptap-markdown
      // parses a string as Markdown.
      const at = editor.state.selection.to;
      editor.chain().focus().setTextSelection(at).insertContent(reply.insert).run();
    } else {
      showToast(`${def.label}: open a note to insert its text`);
    }
  }
  if (reply.message) showToast(reply.message);
  if (reply.open) openTab(reply.open, { preview: true });
}

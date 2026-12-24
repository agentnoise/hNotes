/**
 * Slash command item definitions for the hnotes TipTap editor.
 * Pure TypeScript — no Svelte dependencies.
 *
 * Each command has a label, description, icon (emoji), and an action
 * that receives the TipTap editor chain and range to execute.
 */

import type { Editor, Range } from '@tiptap/core';
import { openAttributesModal } from '@stores/attributesModal.svelte';
import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
import { openCreateItemModal } from '@stores/createItemModal.svelte';
import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
import { openTab } from '@stores/tabs.svelte';
import { getSelectedPath } from '@stores/selectedNote.svelte';
import { getTree, refreshTree } from '@stores/fileTree.svelte';
import { showToast } from '@stores/toast.svelte';
import { openImagePicker } from '@stores/imagePicker.svelte';
import { openPdfPicker } from '@stores/pdfPickerModal.svelte';
import { resolveDirectoryContext, buildDirectoryContent } from '@utils/directoryTree';
import { aiAskAction, aiWriteAction, aiSummarizeAction, aiImproveAction, aiTranslateAction } from '@utils/aiSlashCommands';
import { getCommands } from '@stores/commands.svelte';

/** A single slash command item */
export interface SlashCommandItem {
  /** Display label */
  label: string;
  /** Short description shown in the menu */
  description: string;
  /** Icon/emoji for visual identification */
  icon: string;
  /** Unique identifier used for filtering and testing */
  id: string;
  /** Execute the command on the editor */
  action: (props: { editor: Editor; range: Range }) => void;
}

/**
 * Insert today's date as plain text at the cursor.
 */
function insertDate(editor: Editor, range: Range): void {
  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  editor.chain().focus().deleteRange(range).insertContent(today).run();
}

/**
 * The complete list of slash command items.
 * Order matters — items appear in this order when the menu opens.
 */
export const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    label: 'Heading 1',
    description: 'Large heading',
    icon: 'H₁',
    id: 'heading1',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run();
    },
  },
  {
    label: 'Heading 2',
    description: 'Medium heading',
    icon: 'H₂',
    id: 'heading2',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run();
    },
  },
  {
    label: 'Heading 3',
    description: 'Small heading',
    icon: 'H₃',
    id: 'heading3',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run();
    },
  },
  {
    label: 'Bold',
    description: 'Bold text',
    icon: 'B',
    id: 'bold',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBold().run();
    },
  },
  {
    label: 'Italic',
    description: 'Italic text',
    icon: 'I',
    id: 'italic',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleItalic().run();
    },
  },
  {
    label: 'Bullet List',
    description: 'Unordered list',
    icon: '•',
    id: 'bulletList',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBulletList().run();
    },
  },
  {
    label: 'Numbered List',
    description: 'Ordered list',
    icon: '1.',
    id: 'numberedList',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleOrderedList().run();
    },
  },
  {
    label: 'Task List',
    description: 'Checkbox list',
    icon: '☐',
    id: 'taskList',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleTaskList().run();
    },
  },
  {
    label: 'Code Block',
    description: 'Code with syntax highlighting',
    icon: '</>',
    id: 'codeBlock',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
    },
  },
  {
    label: 'Blockquote',
    description: 'Quote block',
    icon: '❝',
    id: 'blockquote',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBlockquote().run();
    },
  },
  {
    label: 'Callout',
    description: 'Highlighted note box with a title',
    icon: 'ⓘ',
    id: 'callout',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setCallout('note').run();
    },
  },
  {
    label: 'Summary',
    description: 'Summary box for book and study notes',
    icon: '≡',
    id: 'summary',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setCallout('summary').run();
    },
  },
  {
    label: 'Horizontal Rule',
    description: 'Divider line',
    icon: '—',
    id: 'horizontalRule',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHorizontalRule().run();
    },
  },
  {
    label: 'Table',
    description: '3×3 table',
    icon: '⊞',
    id: 'table',
    action: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run();
    },
  },
  {
    label: 'Date',
    description: "Today's date",
    icon: '📅',
    id: 'date',
    action: ({ editor, range }) => {
      insertDate(editor, range);
    },
  },
  {
    label: 'Edit Attributes',
    description: 'Edit frontmatter attributes',
    icon: '📋',
    id: 'attributes',
    action: ({ editor, range }) => {
      // Delete the /attributes trigger text and open the attributes modal
      editor.chain().focus().deleteRange(range).run();
      openAttributesModal();
    },
  },
  {
    label: 'New Database',
    description: 'Create a database and insert a link',
    icon: '🗃️',
    id: 'database',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      const notePath = getSelectedPath();
      const folderPath = notePath?.includes('/')
        ? notePath.substring(0, notePath.lastIndexOf('/'))
        : undefined;
      openCreateDatabaseModal((response) => {
        editor.chain().focus().insertContent(`[[${response.path}]]`).run();
        // The path comes without the file's ending.
        void refreshTree().then(() => openTab(`${response.path}.hnotesdb`));
      }, folderPath);
    },
  },
  {
    label: 'New Whiteboard',
    description: 'Create a freeform whiteboard and insert a link',
    icon: '🎨',
    id: 'whiteboard',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      const notePath = getSelectedPath();
      const folderPath = notePath?.includes('/')
        ? notePath.substring(0, notePath.lastIndexOf('/'))
        : undefined;
      openCreateWhiteboardModal(folderPath, (whiteboardName: string) => {
        editor.chain().focus().insertContent(`[[${whiteboardName}]]`).run();
      });
    },
  },
  {
    label: 'Image',
    description: 'Insert an image (upload or browse)',
    icon: '🖼️',
    id: 'image',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      openImagePicker();
    },
  },
  {
    label: 'PDF',
    description: 'Insert a link to a PDF in the workspace',
    icon: '📕',
    id: 'pdf',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      openPdfPicker((path: string) => {
        editor.chain().focus().insertContent(`[[${path}]]`).run();
      });
    },
  },
  {
    label: 'New Note',
    description: 'Create a note in the same folder and insert a link',
    icon: '📄',
    id: 'new-note',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      const notePath = getSelectedPath();
      const folderPath = notePath?.includes('/')
        ? notePath.substring(0, notePath.lastIndexOf('/'))
        : null;
      openCreateItemModal('note', folderPath, (noteName: string) => {
        editor.chain().focus().insertContent(`[[${noteName}]]`).run();
      });
    },
  },
  {
    label: 'New Folder',
    description: 'Create a folder in the same folder',
    icon: '📁',
    id: 'new-folder',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      const notePath = getSelectedPath();
      const folderPath = notePath?.includes('/')
        ? notePath.substring(0, notePath.lastIndexOf('/'))
        : null;
      openCreateItemModal('folder', folderPath);
    },
  },
  {
    label: 'Directory',
    description: 'Insert a wikilink tree of this folder’s contents',
    icon: '🗂️',
    id: 'directory',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      // The folder is whatever contains the note being edited — a folder
      // overview note resolves to its own folder's contents.
      const ctx = resolveDirectoryContext(getSelectedPath(), getTree());
      const built = ctx
        ? buildDirectoryContent(ctx.children)
        : { content: null, count: 0 };
      if (!built.content) {
        // No children — don't fail silently; tell the user why nothing appeared.
        const where = ctx?.folderName ? `“${ctx.folderName}”` : 'This folder';
        showToast(`${where} has no sub-items to list`);
        return;
      }
      editor.chain().focus().insertContent(built.content).run();
    },
  },
  {
    label: 'Math Block',
    description: 'Insert a block math (KaTeX) formula',
    icon: '∑',
    id: 'math',
    action: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({ type: 'mathBlock', attrs: { latex: '' } })
        .run();
    },
  },
  {
    label: 'Mermaid Diagram',
    description: 'Insert a text-based diagram (flowchart, sequence, …)',
    icon: '🧜',
    id: 'mermaid',
    action: ({ editor, range }) => {
      const template = 'graph TD\n  A[Start] --> B{Decision}\n  B -->|Yes| C[Continue]\n  B -->|No| D[Stop]';
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'mermaid' },
          content: [{ type: 'text', text: template }],
        })
        .run();
    },
  },
  {
    label: 'Query',
    description: 'Embed a live query over notes or a database',
    icon: '🗂️',
    id: 'query',
    action: ({ editor, range }) => {
      const template = 'from: notes\nwhere: status = draft\nsort: created desc\nfields: name, status, created\nview: table';
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'query' },
          content: [{ type: 'text', text: template }],
        })
        .run();
    },
  },
  {
    label: 'Open Task',
    description: 'All open tasks from notes and task databases, soonest due first',
    icon: '☐',
    id: 'tasks-open',
    action: ({ editor, range }) => {
      const template =
        'from: $tasks\nsql: SELECT text, status, due, path, line_number FROM tasks WHERE done = 0 ORDER BY due IS NULL, due, note_modified DESC LIMIT 50\nview: table';
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'query' },
          content: [{ type: 'text', text: template }],
        })
        .run();
    },
  },
  {
    label: 'Tasks Done This Week',
    description: 'Tasks completed in the last 7 days (by note mtime)',
    icon: '☑',
    id: 'tasks-done-this-week',
    action: ({ editor, range }) => {
      // NOTE: note_modified is the source note's mtime — a proxy for when the
      // checkbox was toggled, not a true completion timestamp (Phase 3).
      const template =
        "from: $tasks\nsql: SELECT text, path FROM tasks WHERE done = 1 AND note_modified >= strftime('%s','now','-7 days') ORDER BY note_modified DESC\nview: table";
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'query' },
          content: [{ type: 'text', text: template }],
        })
        .run();
    },
  },
  {
    label: 'Tasks By Tag',
    description: 'Open tasks grouped by source-note tags',
    icon: '🏷️',
    id: 'tasks-by-tag',
    action: ({ editor, range }) => {
      // tags is a JSON-string column — filter with tags LIKE '%"tag"%'.
      const template =
        'from: $tasks\nsql: SELECT text, path, tags FROM tasks WHERE done = 0 ORDER BY tags\nview: table';
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'query' },
          content: [{ type: 'text', text: template }],
        })
        .run();
    },
  },
  {
    label: 'Tasks Chart',
    description: 'Open vs done task counts (pie chart)',
    icon: '📊',
    id: 'tasks-chart',
    action: ({ editor, range }) => {
      // The §67 chart builder targets `data` + bracket-quoted logical columns
      // by default, but the tasks sidecar's user-facing table is `tasks` and
      // its `_hnotesdb_columns` is empty (fixed-schema system table), so the
      // default builder's `[done]` can't resolve. The `sql:` escape hatch
      // (honored before the chart branch in buildQuerySQL) targets `tasks`
      // with bare columns; `view: chart` + `x:`/`y:` still drive the renderer.
      const template =
        'from: $tasks\nsql: SELECT done, COUNT(*) AS count FROM tasks GROUP BY done\nview: chart\nchart: pie\nx: done\ny: count';
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'query' },
          content: [{ type: 'text', text: template }],
        })
        .run();
    },
  },
  {
    label: 'Ask AI',
    description: 'Ask a question about selected text',
    icon: '❓',
    id: 'ai-ask',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      aiAskAction(editor);
    },
  },
  {
    label: 'Write with AI',
    description: 'Generate content from a prompt',
    icon: '✍️',
    id: 'ai-write',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      aiWriteAction(editor);
    },
  },
  {
    label: 'Summarize',
    description: 'Summarize selected text',
    icon: '📋',
    id: 'ai-summarize',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      aiSummarizeAction(editor);
    },
  },
  {
    label: 'Improve writing',
    description: 'Improve writing quality',
    icon: '✨',
    id: 'ai-improve',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      aiImproveAction(editor);
    },
  },
  {
    label: 'Translate',
    description: 'Translate to another language',
    icon: '🌐',
    id: 'ai-translate',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      aiTranslateAction(editor);
    },
  },
];

const pluginCommands = new Map<string, SlashCommandItem[]>();

export function registerPluginSlashCommands(
  pluginId: string,
  commands: SlashCommandItem[],
): void {
  pluginCommands.set(pluginId, commands);
}

export function unregisterPluginSlashCommands(pluginId: string): void {
  pluginCommands.delete(pluginId);
}

export function getPluginSlashCommands(): SlashCommandItem[] {
  const result: SlashCommandItem[] = [];
  for (const commands of pluginCommands.values()) {
    result.push(...commands);
  }
  return result;
}

/** Palette command ids already covered by a native slash command (skip to avoid dupes). */
const COMMAND_SLASH_SKIP = new Set(['file.newNote', 'file.newFolder']);

/** Fallback icon per command group for bridged slash items. */
const COMMAND_GROUP_ICON: Record<string, string> = {
  AI: '🤖',
  View: '👁️',
  Navigation: '🧭',
  Appearance: '🎨',
  Settings: '⚙️',
  File: '📄',
};

/**
 * Bridge the §65 command registry into slash commands, so anything runnable
 * from the command palette (Ctrl/⌘+/) is also reachable via `/`. Respects each
 * command's `when` predicate (getCommands already filters) and skips ids a
 * native slash command already covers. A bridged item deletes the `/query`
 * range, then runs the command.
 */
export function getCommandRegistrySlashCommands(): SlashCommandItem[] {
  return getCommands()
    .filter((c) => !COMMAND_SLASH_SKIP.has(c.id))
    .map((c) => ({
      id: `cmd:${c.id}`,
      label: c.title,
      description: c.group,
      icon: COMMAND_GROUP_ICON[c.group] ?? '▸',
      action: ({ editor, range }: { editor: Editor; range: Range }) => {
        editor.chain().focus().deleteRange(range).run();
        c.run();
      },
    }));
}

/**
 * Filter slash command items by query string.
 * Matches against both label and description, case-insensitive.
 * Includes built-in, plugin-registered, and command-palette commands.
 *
 * @param query - The text typed after the `/` trigger
 * @returns Filtered list of matching commands
 */
export function filterSlashCommands(query: string): SlashCommandItem[] {
  const allCommands = [
    ...SLASH_COMMANDS,
    ...getPluginSlashCommands(),
    ...getCommandRegistrySlashCommands(),
  ];
  const q = query.toLowerCase();
  if (!q) return allCommands;
  return allCommands.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q),
  );
}

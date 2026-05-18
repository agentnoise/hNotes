/**
 * Slash command item definitions for the hnotes TipTap editor.
 * Pure TypeScript — no Svelte dependencies.
 *
 * Each command has a label, description, icon (emoji), and an action
 * that receives the TipTap editor chain and range to execute.
 */

import type { Editor, Range } from '@tiptap/core';
import { openTagsEditor } from '@stores/tagsEditor.svelte';
import { openAttributesModal } from '@stores/attributesModal.svelte';
import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
import { openCreateItemModal } from '@stores/createItemModal.svelte';
import { navigateToDatabase, navigateToWhiteboard, navigateToDiagram } from '@stores/router.svelte';
import { getSelectedPath } from '@stores/selectedNote.svelte';
import { createWhiteboard } from '@stores/whiteboard.svelte';
import { createDiagram } from '@stores/diagram.svelte';
import { refreshTree } from '@stores/fileTree.svelte';
import { openImagePicker } from '@stores/imagePicker.svelte';
import { aiAskAction, aiWriteAction, aiSummarizeAction, aiImproveAction, aiTranslateAction } from '@utils/aiSlashCommands';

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
    label: 'Edit Tags',
    description: 'Edit note tags',
    icon: '🏷️',
    id: 'tags',
    action: ({ editor, range }) => {
      // Delete the /tags trigger text and open the tags editor
      editor.chain().focus().deleteRange(range).run();
      openTagsEditor();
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
        navigateToDatabase(response.path);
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
      // Name from the current note (e.g. "ideas.md" → "ideas-whiteboard").
      const noteBase = notePath
        ? (notePath.split('/').pop() ?? '').replace(/\.md$/, '')
        : '';
      const name = noteBase ? `${noteBase}-whiteboard` : 'Untitled Whiteboard';
      void (async () => {
        const res = await createWhiteboard(name, folderPath);
        if (!res) return;
        // Refresh the file tree so the new .whiteboard node is present —
        // this is what makes it visible in the tree AND lets the wikilink
        // resolver (which searches the in-memory tree) find it on click.
        await refreshTree();
        const linkName = (res.path.split('/').pop() ?? '').replace(
          /\.whiteboard$/,
          '',
        );
        editor.chain().focus().insertContent(`[[${linkName}]]`).run();
        navigateToWhiteboard(res.path);
      })();
    },
  },
  {
    label: 'New Diagram',
    description: 'Create a node/edge diagram and insert a link',
    icon: '🔀',
    id: 'diagram',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      const notePath = getSelectedPath();
      const folderPath = notePath?.includes('/')
        ? notePath.substring(0, notePath.lastIndexOf('/'))
        : undefined;
      const noteBase = notePath
        ? (notePath.split('/').pop() ?? '').replace(/\.md$/, '')
        : '';
      const name = noteBase ? `${noteBase}-diagram` : 'Untitled Diagram';
      void (async () => {
        const res = await createDiagram(name, folderPath);
        if (!res) return;
        // Refresh the file tree so the new .diagram node is present —
        // this makes it visible in the tree AND lets the wikilink
        // resolver (which searches the in-memory tree) find it on click.
        await refreshTree();
        const linkName = (res.path.split('/').pop() ?? '').replace(
          /\.diagram$/,
          '',
        );
        editor.chain().focus().insertContent(`[[${linkName}]]`).run();
        navigateToDiagram(res.path);
      })();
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
    label: 'New Note',
    description: 'Create a note in the same folder',
    icon: '📄',
    id: 'new-note',
    action: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      const notePath = getSelectedPath();
      const folderPath = notePath?.includes('/')
        ? notePath.substring(0, notePath.lastIndexOf('/'))
        : null;
      openCreateItemModal('note', folderPath);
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
    label: 'Database Query',
    description: 'Embed a SQL query against a database',
    icon: '🔎',
    id: 'dbquery',
    action: ({ editor, range }) => {
      const template = '-- @from path/to/database\nSELECT * FROM data';
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'dbquery' },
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

/**
 * Filter slash command items by query string.
 * Matches against both label and description, case-insensitive.
 *
 * @param query - The text typed after the `/` trigger
 * @returns Filtered list of matching commands
 */
export function filterSlashCommands(query: string): SlashCommandItem[] {
  const q = query.toLowerCase();
  if (!q) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q),
  );
}

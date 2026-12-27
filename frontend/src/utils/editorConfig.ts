/**
 * TipTap editor configuration utility.
 * Creates a configured TipTap editor with all extensions needed
 * for the hnotes WYSIWYG markdown editor, including tiptap-markdown
 * for markdown serialization/deserialization.
 *
 * Pure TypeScript — no Svelte dependencies.
 */

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Strike from '@tiptap/extension-strike';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { BulletToTask, TightTaskLists } from './taskLists';
import Highlight from '@tiptap/extension-highlight';
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table';
import { Markdown } from 'tiptap-markdown';
import { common, createLowlight } from 'lowlight';
import { WikilinkMark } from '@utils/wikilinkMark';
import { WikilinkExtension } from '@utils/wikilinkExtension';
import { SlashCommandExtension } from '@utils/slashCommandExtension';
import { DbqueryAwareCodeBlock } from '@utils/dbqueryNodeExtension';
import { ImageNode } from '@utils/imageNode';
import { TransclusionNode } from '@utils/transclusionNode';
import { MathInline, MathBlock } from '@utils/mathNodes';
import { CalloutNode } from '@utils/calloutNode';
import { ImagePaste } from '@utils/imagePaste';
import { ImageDrop } from '@utils/imageDrop';

/** Shared lowlight instance for syntax highlighting in code blocks */
const lowlight = withUnknown(createLowlight(common));

/** The code block extension also tries languages that only highlight.js has
 *  ("gcode"), and lowlight throws for those: guess, as for any other name. */
function withUnknown(base: ReturnType<typeof createLowlight>): ReturnType<typeof createLowlight> {
  return {
    ...base,
    highlight: (language, value, options) =>
      base.registered(language) ? base.highlight(language, value, options) : base.highlightAuto(value, options),
  };
}

/** Callback type for editor content changes */
export type ContentChangeCallback = (markdown: string) => void;

/**
 * Get the TipTap extensions array for the hnotes editor.
 * Disables StarterKit's built-in codeBlock, strike, and link
 * to use our custom versions instead.
 *
 * Includes: StarterKit, CodeBlockLowlight, Strike, Underline, Link,
 * Placeholder, Markdown, TaskList, TaskItem, Table suite,
 * SlashCommandExtension, WikilinkExtension, and WikilinkMark.
 */
/** Shown in an empty note. */
export const DEFAULT_PLACEHOLDER = 'Begin writing';

export function getHnotesExtensions(options: { placeholder?: string } = {}) {
  return [
    StarterKit.configure({
      codeBlock: false,
      strike: false,
      link: false,
    }),
    DbqueryAwareCodeBlock.configure({
      lowlight,
    }),
    Strike,
    Underline,
    Link.configure({
      // We do the navigation ourselves in handleDOMEvents.click (below) so
      // we can route wikilinks to openTab and external links to a new browser
      // tab from a single decision point. Letting the Link plugin also
      // navigate caused wikilinks to be opened with window.open (they're
      // <a> elements too, and the plugin's check is just target.closest('a')).
      openOnClick: false,
      autolink: true,
      HTMLAttributes: {
        rel: 'noopener noreferrer',
        target: '_blank',
      },
    }),
    Placeholder.configure({
      placeholder: options.placeholder ?? DEFAULT_PLACEHOLDER,
    }),
    Markdown.configure({
      html: true,
      transformPastedText: true,
      transformCopiedText: true,
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    BulletToTask,
    TightTaskLists,
    Highlight,
    Table.configure({
      resizable: false,
      cellMinWidth: 80,
    }),
    TableRow,
    TableCell,
    TableHeader,
    WikilinkMark,
    ImageNode,
    TransclusionNode,
    MathInline,
    MathBlock,
    CalloutNode,
    ImagePaste,
    ImageDrop,
    SlashCommandExtension,
    WikilinkExtension,
  ];
}
/**
 * Create a TipTap editor configured for hnotes markdown editing.
 * Uses the full extension suite with markdown serialization.
 *
 * @param initialContent - Markdown string to load into the editor
 * @param onChange - Callback fired when editor content changes (receives markdown)
 * @param options.placeholder - Empty-note prompt (default {@link DEFAULT_PLACEHOLDER})
 * @returns Configured Editor instance
 */
export function createHnotesEditor(
  initialContent: string = '',
  onChange?: ContentChangeCallback,
  onWikilinkClick?: (target: string) => void,
  onSelectionChange?: (text: string) => void,
  options: { placeholder?: string } = {},
): Editor {
  const editor = new Editor({
    extensions: getHnotesExtensions(options),
    content: initialContent,
    editorProps: {
      attributes: {
        class: 'hnotes-editor',
      },
      // One handler for every clickable <a> in the editor.
      //   - data-wikilink anchors → openTab in-app via onWikilinkClick.
      //   - regular [link](url) anchors → window.open in a new browser tab.
      //   - anything else → pass through (cursor positioning, etc.).
      //
      // We use handleDOMEvents.click rather than handleClickOn because the
      // @tiptap/extension-link plugin's handleClick also matches every <a>
      // (its check is just target.closest('a')); funneling both kinds through
      // here keeps the routing decision in one place and avoids races where
      // a wikilink would otherwise be window.open'd as if it were external.
      handleDOMEvents: {
        click: (_view, event) => {
          if (!(event.target instanceof HTMLElement)) return false;

          const wikilink = event.target.closest('[data-wikilink]');
          if (wikilink && onWikilinkClick) {
            const target = wikilink.getAttribute('data-wikilink');
            if (target) {
              event.preventDefault();
              onWikilinkClick(target);
              return true;
            }
          }

          const anchor = event.target.closest('a[href]');
          if (anchor instanceof HTMLAnchorElement && !anchor.hasAttribute('data-wikilink')) {
            const href = anchor.getAttribute('href');
            if (href) {
              event.preventDefault();
              window.open(href, '_blank', 'noopener,noreferrer');
              return true;
            }
          }

          return false;
        },
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      if (!onChange) return;
      // A root transaction with no steps changed the doc only through
      // plugin-appended transactions, e.g. the trailing-node plugin adding an
      // empty paragraph after a final table/list when the editor is first
      // focused. That is not an edit: reporting it would re-serialize the note
      // and save it (normalizing its markdown) just because it was opened.
      if (transaction.steps.length === 0) return;
      const md = getMarkdownFromEditor(ed);
      onChange(md);
    },
    onSelectionUpdate: ({ editor: ed }: { editor: Editor }) => {
      if (!onSelectionChange) return;
      const { from, to } = ed.state.selection;
      onSelectionChange(from === to ? '' : ed.state.doc.textBetween(from, to, '\n'));
    },
  });

  return editor;
}

/**
 * Get markdown string from a TipTap editor instance.
 * Uses tiptap-markdown's storage API.
 * Type assertion needed because tiptap-markdown doesn't ship .d.ts files
 * and module augmentation of @tiptap/core's Storage interface replaces
 * the module instead of augmenting it with bundler moduleResolution.
 */
export function getMarkdownFromEditor(editor: Editor): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (editor.storage as any).markdown.getMarkdown();
}

/**
 * Set editor content from a markdown string.
 * Uses tiptap-markdown's parser via setContent.
 */
export function setMarkdownContent(editor: Editor, markdown: string): void {
  editor.commands.setContent(markdown);
}

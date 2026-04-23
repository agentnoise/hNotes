/**
 * Probe test: Verify @tiptap/suggestion, TaskList, TaskItem, and Table extensions
 * work with our TipTap v3.22.3 setup before full implementation.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table';
import { Suggestion } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { Markdown } from 'tiptap-markdown';

describe('TipTap extension probes', () => {
  describe('TaskList + TaskItem extensions', () => {
    let editor: Editor;

    beforeEach(() => {
      editor = new Editor({
        extensions: [
          StarterKit,
          TaskList,
          TaskItem.configure({
            nested: true,
          }),
          Markdown,
        ],
        content: '<p>Hello</p>',
      });
    });

    afterEach(() => {
      editor?.destroy();
    });

    it('loads TaskList extension without errors', () => {
      expect(editor).toBeDefined();
      expect(editor.commands.toggleTaskList).toBeDefined();
    });

    it('toggles task list on a paragraph', () => {
      editor.chain().focus().toggleTaskList().run();
      const html = editor.getHTML();
      // TipTap uses camelCase data-type: data-type="taskList"
      expect(html).toContain('taskList');
    });

    it('creates task list items with data-type attribute', () => {
      editor.chain().focus().toggleTaskList().run();
      const html = editor.getHTML();
      // TipTap uses camelCase data-type: data-type="taskItem"
      expect(html).toContain('taskItem');
    });
  });

  describe('Table extensions', () => {
    let editor: Editor;

    beforeEach(() => {
      editor = new Editor({
        extensions: [
          StarterKit,
          Table.configure({ resizable: false }),
          TableRow,
          TableCell,
          TableHeader,
          Markdown,
        ],
        content: '<p>Hello</p>',
      });
    });

    afterEach(() => {
      editor?.destroy();
    });

    it('loads Table extensions without errors', () => {
      expect(editor).toBeDefined();
      expect(editor.commands.insertTable).toBeDefined();
    });

    it('inserts a 3x3 table', () => {
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      const html = editor.getHTML();
      expect(html).toContain('<table');
      expect(html).toContain('<th');
      expect(html).toContain('<td');
    });
  });

  describe('@tiptap/suggestion', () => {
    it('exports Suggestion as a function', () => {
      expect(Suggestion).toBeDefined();
      expect(typeof Suggestion).toBe('function');
    });

    it('can create an editor with a suggestion-based slash command extension', () => {
      const slashCommandKey = new PluginKey('slashCommand');

      const COMMANDS = [
        { label: 'Heading 1', description: 'Large heading', id: 'h1' },
        { label: 'Bold', description: 'Bold text', id: 'bold' },
      ];

      const SlashCommands = Extension.create({
        name: 'slashCommands',
        addOptions() {
          return {
            suggestion: {
              char: '/',
              pluginKey: slashCommandKey,
              items: ({ query }: { query: string }) => {
                return COMMANDS.filter((item) =>
                  item.label.toLowerCase().startsWith(query.toLowerCase()),
                );
              },
              command: ({
                editor: ed,
                range,
              }: {
                editor: Editor;
                range: { from: number; to: number };
              }) => {
                ed.chain().focus().deleteRange(range).run();
              },
            },
          };
        },
        addProseMirrorPlugins() {
          return [
            Suggestion({
              editor: this.editor,
              ...this.options.suggestion,
            }),
          ];
        },
      });

      const editor = new Editor({
        extensions: [StarterKit, SlashCommands, Markdown],
        content: '<p>Hello</p>',
      });

      expect(editor).toBeDefined();
      expect(
        editor.extensionManager.extensions.find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => e.name === 'slashCommands',
        ),
      ).toBeDefined();

      editor.destroy();
    });

    it('filters items based on query', () => {
      const COMMANDS = [
        { label: 'Heading 1', id: 'h1' },
        { label: 'Heading 2', id: 'h2' },
        { label: 'Bold', id: 'bold' },
        { label: 'Italic', id: 'italic' },
      ];

      const filterItems = (query: string) =>
        COMMANDS.filter((item) =>
          item.label.toLowerCase().includes(query.toLowerCase()),
        );

      expect(filterItems('hea')).toHaveLength(2);
      expect(filterItems('bold')).toHaveLength(1);
      expect(filterItems('')).toHaveLength(4);
      expect(filterItems('xyz')).toHaveLength(0);
    });
  });

  describe('tippy.js', () => {
    it('can be imported without errors', async () => {
      const tippy = (await import('tippy.js')).default;
      expect(typeof tippy).toBe('function');
    });
  });
});

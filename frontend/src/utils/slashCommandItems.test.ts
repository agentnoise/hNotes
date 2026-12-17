/**
 * Unit tests for slash command items and filtering logic.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  SLASH_COMMANDS,
  filterSlashCommands,
  getCommandRegistrySlashCommands,
} from '@utils/slashCommandItems';
import { registerCommand, resetStore as resetCommands } from '@stores/commands.svelte';

describe('slashCommandItems', () => {
  describe('SLASH_COMMANDS', () => {
    it('contains at least 5 commands', () => {
      expect(SLASH_COMMANDS.length).toBeGreaterThanOrEqual(5);
    });

    it('contains 35 commands total', () => {
      expect(SLASH_COMMANDS).toHaveLength(35);
    });

    it('includes the callout and summary commands', () => {
      const ids = SLASH_COMMANDS.map((c) => c.id);
      expect(ids).toContain('callout');
      expect(ids).toContain('summary');
    });

    it('includes required basic commands: Heading, Bold, Italic, Bullet List, Code Block', () => {
      const ids = SLASH_COMMANDS.map((c) => c.id);
      expect(ids).toContain('heading1');
      expect(ids).toContain('bold');
      expect(ids).toContain('italic');
      expect(ids).toContain('bulletList');
      expect(ids).toContain('codeBlock');
    });

    it('includes additional commands: Numbered List, Blockquote, Horizontal Rule, Task List, Table, Date, Attributes, Database, New Note, New Folder, Database Query, Data Viz', () => {
      const ids = SLASH_COMMANDS.map((c) => c.id);
      expect(ids).toContain('numberedList');
      expect(ids).toContain('blockquote');
      expect(ids).toContain('horizontalRule');
      expect(ids).toContain('taskList');
      expect(ids).toContain('table');
      expect(ids).toContain('date');
      expect(ids).toContain('attributes');
      expect(ids).toContain('database');
      expect(ids).toContain('whiteboard');
      expect(ids).toContain('image');
      expect(ids).toContain('new-note');
      expect(ids).toContain('new-folder');
      expect(ids).toContain('query');
      expect(ids).toContain('math');
      expect(ids).toContain('mermaid');
      expect(ids).toContain('tasks-open');
      expect(ids).toContain('tasks-done-this-week');
      expect(ids).toContain('tasks-by-tag');
      expect(ids).toContain('tasks-chart');
    });

    it('includes a Directory command with the 🗂️ icon', () => {
      const dir = SLASH_COMMANDS.find((c) => c.id === 'directory');
      expect(dir).toBeDefined();
      expect(dir?.label).toBe('Directory');
      expect(dir?.icon).toBe('🗂️');
      expect(typeof dir?.action).toBe('function');
    });

    it('includes a New Whiteboard command with the 🎨 icon', () => {
      const wb = SLASH_COMMANDS.find((c) => c.id === 'whiteboard');
      expect(wb).toBeDefined();
      expect(wb?.label).toBe('New Whiteboard');
      expect(wb?.icon).toBe('🎨');
      expect(typeof wb?.action).toBe('function');
    });

    it('includes an Image command with the 🖼️ icon', () => {
      const img = SLASH_COMMANDS.find((c) => c.id === 'image');
      expect(img).toBeDefined();
      expect(img?.label).toBe('Image');
      expect(img?.icon).toBe('🖼️');
      expect(typeof img?.action).toBe('function');
    });

    it('includes a PDF command (§55)', () => {
      const pdf = SLASH_COMMANDS.find((c) => c.id === 'pdf');
      expect(pdf).toBeDefined();
      expect(pdf?.label).toBe('PDF');
      expect(typeof pdf?.action).toBe('function');
    });

    it('includes the /tasks-* starter-query family', () => {
      const ids = SLASH_COMMANDS.map((c) => c.id);
      expect(ids).toContain('tasks-open');
      expect(ids).toContain('tasks-done-this-week');
      expect(ids).toContain('tasks-by-tag');
      expect(ids).toContain('tasks-chart');
      // Each is a function action that inserts a `query` codeBlock.
      for (const id of ['tasks-open', 'tasks-done-this-week', 'tasks-by-tag', 'tasks-chart']) {
        const cmd = SLASH_COMMANDS.find((c) => c.id === id);
        expect(cmd).toBeDefined();
        expect(typeof cmd?.action).toBe('function');
      }
    });

    it('includes AI slash commands: Ask AI, Write with AI, Summarize, Improve writing, Translate', () => {
      const ids = SLASH_COMMANDS.map((c) => c.id);
      expect(ids).toContain('ai-ask');
      expect(ids).toContain('ai-write');
      expect(ids).toContain('ai-summarize');
      expect(ids).toContain('ai-improve');
      expect(ids).toContain('ai-translate');
    });

    it('each command has required properties', () => {
      for (const cmd of SLASH_COMMANDS) {
        expect(cmd).toHaveProperty('label');
        expect(cmd).toHaveProperty('description');
        expect(cmd).toHaveProperty('icon');
        expect(cmd).toHaveProperty('id');
        expect(cmd).toHaveProperty('action');
        expect(typeof cmd.label).toBe('string');
        expect(typeof cmd.description).toBe('string');
        expect(typeof cmd.icon).toBe('string');
        expect(typeof cmd.id).toBe('string');
        expect(typeof cmd.action).toBe('function');
      }
    });

    it('each command has a unique id', () => {
      const ids = SLASH_COMMANDS.map((c) => c.id);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });

    it('includes multiple heading levels (1, 2, 3)', () => {
      const headingIds = SLASH_COMMANDS.filter((c) =>
        c.id.startsWith('heading'),
      ).map((c) => c.id);
      expect(headingIds).toContain('heading1');
      expect(headingIds).toContain('heading2');
      expect(headingIds).toContain('heading3');
    });
  });

  describe('filterSlashCommands', () => {
    it('returns all commands when query is empty', () => {
      const result = filterSlashCommands('');
      expect(result).toHaveLength(SLASH_COMMANDS.length);
    });

    it('filters by label (case-insensitive)', () => {
      const result = filterSlashCommands('hea');
      expect(result.length).toBeGreaterThanOrEqual(3);
      const labels = result.map((c) => c.label);
      expect(labels.some((l) => l.toLowerCase().includes('hea'))).toBe(true);
    });

    it('filters by description (case-insensitive)', () => {
      const result = filterSlashCommands('divider');
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('horizontalRule');
    });

    it('filters "bold" to single result', () => {
      const result = filterSlashCommands('bold');
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('bold');
    });

    it('filters "heading" to 3 results', () => {
      const result = filterSlashCommands('heading');
      expect(result).toHaveLength(3);
    });

    it('filters "list" matching label or description', () => {
      const result = filterSlashCommands('list');
      const ids = result.map((c) => c.id);
      // Should match: Bullet List (Unordered list), Numbered List (Ordered list), Task List (Checkbox list)
      expect(ids).toContain('bulletList');
      expect(ids).toContain('numberedList');
      expect(ids).toContain('taskList');
    });

    it('returns empty array for non-matching query', () => {
      const result = filterSlashCommands('xyznotfound');
      expect(result).toHaveLength(0);
    });

    it('is case-insensitive', () => {
      const lower = filterSlashCommands('bold');
      const upper = filterSlashCommands('BOLD');
      const mixed = filterSlashCommands('BoLd');
      expect(lower).toEqual(upper);
      expect(lower).toEqual(mixed);
    });

    it('partial match works: "code" matches Code Block', () => {
      const result = filterSlashCommands('code');
      const ids = result.map((c) => c.id);
      expect(ids).toContain('codeBlock');
    });

    it('partial match works: "date" matches Date', () => {
      const result = filterSlashCommands('date');
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('date');
    });

    it('partial match works: "query" matches Query', () => {
      const result = filterSlashCommands('query');
      expect(result.length).toBeGreaterThanOrEqual(1);
      const ids = result.map((c) => c.id);
      expect(ids).toContain('query');
    });
  });

  describe('command-registry bridge (palette → slash parity)', () => {
    beforeEach(() => resetCommands());
    afterEach(() => resetCommands());

    it('bridges a registered command into a slash item', () => {
      registerCommand({ id: 'ai-action.auto-tag', title: 'AI: Auto-tag note', group: 'AI', run: () => {} });
      const item = getCommandRegistrySlashCommands().find((i) => i.id === 'cmd:ai-action.auto-tag');
      expect(item).toBeDefined();
      expect(item?.label).toBe('AI: Auto-tag note');
      expect(item?.description).toBe('AI');
      expect(item?.icon).toBe('🤖');
    });

    it('bridged commands show up in filterSlashCommands', () => {
      registerCommand({ id: 'ai-action.auto-tag', title: 'AI: Auto-tag note', group: 'AI', run: () => {} });
      expect(filterSlashCommands('auto-tag').map((c) => c.id)).toContain('cmd:ai-action.auto-tag');
    });

    it('respects when() — hidden commands are excluded', () => {
      registerCommand({ id: 'x', title: 'X', group: 'View', when: () => false, run: () => {} });
      expect(getCommandRegistrySlashCommands().some((i) => i.id === 'cmd:x')).toBe(false);
    });

    it('skips ids already covered by a native slash command', () => {
      registerCommand({ id: 'file.newNote', title: 'New Note', group: 'File', run: () => {} });
      expect(getCommandRegistrySlashCommands().some((i) => i.id === 'cmd:file.newNote')).toBe(false);
    });

    it('a bridged action deletes the slash range, then runs the command', () => {
      let ran = false;
      registerCommand({ id: 'y', title: 'Y', group: 'View', run: () => { ran = true; } });
      const item = getCommandRegistrySlashCommands().find((i) => i.id === 'cmd:y')!;
      const deleteRange = vi.fn().mockReturnThis();
      const chainObj = { focus: vi.fn().mockReturnThis(), deleteRange, run: vi.fn() };
      const editor = { chain: () => chainObj } as never;
      item.action({ editor, range: { from: 0, to: 5 } as never });
      expect(deleteRange).toHaveBeenCalled();
      expect(ran).toBe(true);
    });
  });
});

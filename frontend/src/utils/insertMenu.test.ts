import { beforeEach, describe, it, expect, vi } from 'vitest';

const palette = vi.hoisted(() => ({ commands: [] as { id: string; title: string; group: string; run: () => void }[] }));
vi.mock('@stores/commands.svelte', () => ({ getCommands: () => palette.commands }));

import { SLASH_COMMANDS } from './slashCommandItems';
import { bestMatch, inGroups, insertButtonItems, insertItems, stepInGrid, type InsertItem } from './insertMenu';

const labels = (query: string): string[] => insertItems(query).map((i) => i.label);

beforeEach(() => {
  palette.commands = [{ id: 'view.graph', title: 'Open graph', group: 'View', run: () => {} }];
});

describe('insertItems', () => {
  it('has a place for every built-in command, so none lands among the plugins', () => {
    expect(insertItems('').filter((i) => i.group === 'From plugins')).toEqual([]);
    const shown = new Set([...insertItems(''), ...insertItems('bold'), ...insertItems('italic')].map((i) => i.id));
    for (const { id } of SLASH_COMMANDS) expect(shown, id).toContain(id);
  });
  it('keeps each group together', () => {
    const names = inGroups(insertItems('')).map((g) => g.name);
    expect(names).toEqual(['Text', 'Things', 'Queries', 'Chat']);
  });
  it('finds things by their name here and in Classic', () => {
    expect(labels('checkl')).toContain('Checklist');
    expect(labels('task list')).toContain('Checklist');
    expect(labels('mermaid')).toContain('Diagram');
  });
  it('lists palette commands only when typed for', () => {
    expect(labels('')).not.toContain('Open graph');
    expect(labels('graph')).toContain('Open graph');
  });
});

describe('insertButtonItems', () => {
  it('leaves out what is on the bar, and nothing else', () => {
    const listed = insertButtonItems().map((i) => i.label);
    const left = labels('').filter((label) => !listed.includes(label));
    expect(left).toEqual([
      'Heading 1', 'Heading 2', 'Heading 3', 'List', 'Numbered list', 'Checklist',
      'Quote', 'Callout', 'Line', 'Picture', 'Table', 'Code',
    ]);
  });
});

describe('bestMatch', () => {
  it('prefers a name that starts with what was typed', () => {
    const items = insertItems('tab');
    expect(items[bestMatch(items, 'tab')].label).toBe('Table');
    expect(bestMatch(items, '')).toBe(0);
    expect(bestMatch([], 'x')).toBe(0);
  });
});

describe('stepInGrid', () => {
  // a b c / d e  |  f
  const items = [...'abcdef'].map((label) => ({ label, group: label === 'f' ? '2' : '1' }) as InsertItem);
  const from = (index: number, key: string): string => items[stepInGrid(items, 3, index, key)].label;
  it('goes sideways through the list, stopping at its ends', () => {
    expect(from(2, 'ArrowRight')).toBe('d');
    expect(from(0, 'ArrowLeft')).toBe('a');
    expect(from(5, 'ArrowRight')).toBe('f');
  });
  it('goes up and down by rows, across groups, and around', () => {
    expect(from(1, 'ArrowDown')).toBe('e');
    expect(from(2, 'ArrowDown')).toBe('e');
    expect(from(4, 'ArrowDown')).toBe('f');
    expect(from(5, 'ArrowDown')).toBe('a');
    expect(from(1, 'ArrowUp')).toBe('f');
  });
  it('has nowhere to go in an empty list', () => {
    expect(stepInGrid([], 3, 0, 'ArrowDown')).toBe(0);
  });
});

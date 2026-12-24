/**
 * The Insert menu of the Notebook layout: the slash commands under a few
 * headings, with plain names. The same menu opens from "/" and from the
 * Insert button.
 */
import { filterSlashCommands, type SlashCommandItem } from '@utils/slashCommandItems';

export interface InsertItem extends SlashCommandItem {
  group: string;
}

/** In the tools already, so only listed when typed for. */
const BY_NAME_ONLY = ['bold', 'italic'];

/** These have a button of their own next to Insert. "/" lists them too. */
const ON_THE_BAR = [
  'heading1', 'heading2', 'heading3', 'bulletList', 'numberedList', 'taskList',
  'blockquote', 'callout', 'codeBlock', 'horizontalRule', 'image', 'table',
];

const COMMANDS = 'Commands';
const PLUGINS = 'From plugins';

/** Group by group, `id: name`. A command not listed here comes from a plugin
 *  or the command palette. */
const GROUPS: [string, Record<string, string>][] = [
  [
    'Text',
    {
      heading1: 'Heading 1',
      heading2: 'Heading 2',
      heading3: 'Heading 3',
      bulletList: 'List',
      numberedList: 'Numbered list',
      taskList: 'Checklist',
      blockquote: 'Quote',
      callout: 'Callout',
      summary: 'Summary box',
      date: 'Date',
      horizontalRule: 'Line',
      bold: 'Bold',
      italic: 'Italic',
    },
  ],
  [
    'Things',
    {
      image: 'Picture',
      table: 'Table',
      mermaid: 'Diagram',
      pdf: 'PDF',
      database: 'Database',
      whiteboard: 'Whiteboard',
      math: 'Math',
      codeBlock: 'Code',
      directory: 'Folder list',
      'new-note': 'New note',
      'new-folder': 'New folder',
      attributes: 'Attributes',
    },
  ],
  [
    'Queries',
    {
      query: 'Query',
      'tasks-open': 'Open tasks',
      'tasks-done-this-week': 'Done this week',
      'tasks-by-tag': 'Tasks by tag',
      'tasks-chart': 'Task chart',
    },
  ],
  [
    'Chat',
    {
      'ai-write': 'Write',
      'ai-improve': 'Improve',
      'ai-summarize': 'Summarize',
      'ai-translate': 'Translate',
      'ai-ask': 'Ask',
    },
  ],
];

const PLACES = new Map(
  GROUPS.flatMap(([group, names]) => Object.entries(names).map(([id, label]) => [id, { group, label }] as const)),
);
const ORDER = [...PLACES.keys()];

/** The commands that match what was typed, in the order they are shown.
 *  Commands from the palette only come up when typed for. */
export function insertItems(query: string): InsertItem[] {
  const q = query.trim().toLowerCase();
  const rank = (item: InsertItem): number => {
    const at = ORDER.indexOf(item.id);
    return at !== -1 ? at : ORDER.length + (item.group === PLUGINS ? 0 : 1);
  };
  return filterSlashCommands('')
    .map((item): InsertItem & { was: string } => {
      const place = PLACES.get(item.id);
      const group = place?.group ?? (item.id.startsWith('cmd:') ? COMMANDS : PLUGINS);
      return { ...item, group, label: place?.label ?? item.label, was: item.label };
    })
    .filter((item) =>
      q
        ? [item.label, item.was, item.description].some((text) => text.toLowerCase().includes(q))
        : item.group !== COMMANDS && !BY_NAME_ONLY.includes(item.id),
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** What the Insert button lists: everything that isn't on the bar beside it. */
export function insertButtonItems(): InsertItem[] {
  return insertItems('').filter((item) => !ON_THE_BAR.includes(item.id));
}

/** The item Enter should pick: the first one whose name starts with what was
 *  typed, or else the first. */
export function bestMatch(items: InsertItem[], query: string): number {
  const q = query.trim().toLowerCase();
  return q ? Math.max(0, items.findIndex((item) => item.label.toLowerCase().startsWith(q))) : 0;
}

/** Consecutive items of one group, with each item's place in the whole list. */
export function inGroups(items: InsertItem[]): { name: string; items: { item: InsertItem; index: number }[] }[] {
  const groups: { name: string; items: { item: InsertItem; index: number }[] }[] = [];
  items.forEach((item, index) => {
    if (groups.at(-1)?.name !== item.group) groups.push({ name: item.group, items: [] });
    groups.at(-1)!.items.push({ item, index });
  });
  return groups;
}

export const INSERT_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/** Where an arrow key goes from `index`, in a grid of `columns`. */
export function stepInGrid(items: InsertItem[], columns: number, index: number, key: string): number {
  if (!items.length) return 0;
  if (key === 'ArrowLeft') return Math.max(0, index - 1);
  if (key === 'ArrowRight') return Math.min(items.length - 1, index + 1);
  const rows: number[][] = [];
  for (const group of inGroups(items)) {
    for (let i = 0; i < group.items.length; i += columns) {
      rows.push(group.items.slice(i, i + columns).map((entry) => entry.index));
    }
  }
  const row = rows.findIndex((r) => r.includes(index));
  const next = rows[(row + (key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
  return next[Math.min(rows[Math.max(0, row)].indexOf(index), next.length - 1)];
}

/** Columns the menu has room for. */
export function insertColumns(): number {
  return window.innerWidth < 480 ? 2 : 3;
}

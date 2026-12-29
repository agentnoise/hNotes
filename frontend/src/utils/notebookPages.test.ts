import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FileNode } from '@app-types/index';
import { FOLDER_PICTURES, STEADY_PICTURES } from '@constants/folderPictures';
import { ICON_COLORS } from '@constants/iconGlyphs';
import {
  assignSlots,
  folderTrail,
  holdsAny,
  isWithin,
  leftFolder,
  folderPicture,
  otherPicture,
  ownPicture,
  pictureUrl,
  tabFolders,
  tabOf,
  folderColor,
  folderGlyph,
  folderContents,
  folderOfTab,
  kindLabel,
  kindNoun,
  opensAcross,
  pageName,
  pagePlace,
  recentPages,
} from './notebookPages';

const file = (path: string): FileNode => ({ path, name: path.split('/').pop()!, is_dir: false }) as FileNode;
const dir = (path: string, children: FileNode[], extra: Partial<FileNode> = {}): FileNode =>
  ({ path, name: path.split('/').pop()!, is_dir: true, children, ...extra }) as FileNode;

const tree: FileNode[] = [
  dir('Journal', []),
  dir(
    'Projects',
    [dir('Projects/Active', [file('Projects/Active/Lamp.md')]), file('Projects/A.md'), file('Projects/B.pdf')],
    { overview_path: 'Projects/.Projects.md' },
  ),
  dir('Reading', [], { icon: { color: 'amber' } as FileNode['icon'] }),
  file('loose.md'),
];

describe('folderOfTab', () => {
  it('is the folder around a page', () => {
    expect(folderOfTab('Projects/Active/Lamp.md')).toBe('Projects/Active');
    expect(folderOfTab('loose.md')).toBe('');
  });
  it("is the folder itself for a folder's own page", () => {
    expect(folderOfTab('Projects/.Projects.md')).toBe('Projects');
  });
  it('is the workspace for Today, Trash and nothing', () => {
    expect(folderOfTab(null)).toBe('');
    expect(folderOfTab('__today__')).toBe('');
  });
});

describe('folderContents', () => {
  it('lists nested folders, the top level, and nothing for a missing folder', () => {
    expect(folderContents(tree, 'Projects/Active').map((n) => n.name)).toEqual(['Lamp.md']);
    expect(folderContents(tree, '')).toBe(tree);
    expect(folderContents(tree, 'Projects/Gone')).toEqual([]);
  });
});

describe('folderColor', () => {
  it("is the folder's own, or that of the closest folder around it", () => {
    expect(folderColor(tree, 'Reading')).toBe('amber');
    expect(folderColor(tree, 'Projects/Active')).toBe(folderColor(tree, 'Projects'));
    const nested = [dir('A', [dir('A/B', [dir('A/B/C', [])], { icon: { color: 'teal' } as FileNode['icon'] })])];
    expect(folderColor(nested, 'A/B/C')).toBe('teal');
  });
  it('ignores a color this version does not know, and is neutral for the workspace', () => {
    const odd = [dir('A', [], { icon: { color: 'sparkle' } as unknown as FileNode['icon'] })];
    expect(ICON_COLORS).toContain(folderColor(odd, 'A'));
    expect(folderColor(tree, '')).toBe('neutral');
  });
  it('stays the same when folders are put in another order', () => {
    const turned = [...tree].reverse();
    for (const f of ['Journal', 'Projects']) expect(folderColor(turned, f)).toBe(folderColor(tree, f));
  });
});

describe('folderGlyph', () => {
  it("is the folder's own, or one that goes with its name", () => {
    const icons = [dir('Journal', [], { icon: { color: null, glyph: 'feather' } as FileNode['icon'] }), dir('Projects', [dir('Projects/Lamp', [])])];
    expect(folderGlyph(icons, 'Journal')).toBe('feather');
    expect(folderGlyph(icons, 'Projects')).toBe('wrench');
    expect(folderGlyph(icons, 'Projects/Lamp')).toBe('folder');
  });
  it('ignores an icon this version does not know', () => {
    expect(folderGlyph([dir('A', [], { icon: { color: null, glyph: 'sparkle' } as unknown as FileNode['icon'] })], 'A')).toBe('folder');
  });
});

describe('assignSlots', () => {
  it('gives every name its own place while there are enough', () => {
    const names = 'abcdefghij'.split('');
    expect(new Set(assignSlots(names, 10).values()).size).toBe(10);
  });
  it('starts over when there are more names than places', () => {
    const slots = assignSlots(['a', 'b', 'c', 'd', 'e'], 3);
    expect(slots.size).toBe(5);
    expect([...slots.values()].every((s) => s >= 0 && s < 3)).toBe(true);
  });
});

describe('folderPicture', () => {
  it('goes from the folder outwards, then to a shipped one', () => {
    expect(folderPicture(tree, { Projects: 'windmill' }, 'Projects/Active')).toBe('windmill');
    expect(folderPicture(tree, { Projects: 'windmill', 'Projects/Active': 'none' }, 'Projects/Active')).toBe('none');
    expect(FOLDER_PICTURES.map((p) => p.id)).toContain(folderPicture(tree, {}, ''));
  });
  it('stays the same for a folder without its own when pictures are added', () => {
    const steady = FOLDER_PICTURES.slice(0, STEADY_PICTURES).map((p) => p.id);
    expect([steady.length, steady[0], steady.at(-1)]).toEqual([22, 'awa-whirlpools', 'world-map']);
    for (const name of ['Inbox', 'Journal', 'Learning', 'Projects', 'Recipes', 'Reisen', 'x']) {
      expect(steady).toContain(folderPicture([{ name, path: name, is_dir: true } as FileNode], {}, name));
    }
  });
  it('is served from the app, from the workspace, or not at all', () => {
    expect(pictureUrl('windmill')).toBe('/art/windmill.webp');
    expect(pictureUrl(ownPicture('.assets/a b.png'))).toContain('/assets/.assets/a%20b.png');
    expect(pictureUrl('none')).toBeNull();
    expect(pictureUrl('no-longer-shipped')).toBeNull();
  });
  it('is another one after a shuffle', () => {
    for (let i = 0; i < 50; i++) expect(otherPicture('windmill')).not.toBe('windmill');
  });
  it('is shipped, and listed with its source', () => {
    const art = path.resolve(__dirname, '../../public/art');
    const listed = fs.readFileSync(path.join(art, 'SOURCES.md'), 'utf8');
    const files = fs.readdirSync(art).filter((f) => f.endsWith('.webp')).sort();
    expect(FOLDER_PICTURES.map((p) => `${p.id}.webp`).sort()).toEqual(files);
    for (const p of FOLDER_PICTURES) expect(listed).toContain(`| \`${p.id}.webp\` | ${p.title} | ${p.by} | <${p.source}>`);
  });
});

describe('tabs', () => {
  it('are for top-level folders, unless chosen otherwise', () => {
    const paths = (tabs: Record<string, boolean>): string[] => tabFolders(tree, tabs).map((n) => n.path);
    expect(paths({})).toEqual(['Journal', 'Projects', 'Reading']);
    expect(paths({ Journal: false, 'Projects/Active': true })).toEqual(['Projects', 'Projects/Active', 'Reading']);
  });
  it('mark the closest folder', () => {
    const folders = tabFolders(tree, { 'Projects/Active': true });
    expect(tabOf(folders, 'Projects/Active/Deep')).toBe('Projects/Active');
    expect(tabOf(folders, 'Projects/Activity')).toBe('Projects');
    expect(tabOf(folders, '')).toBeNull();
  });
});

describe('pagePlace', () => {
  it("goes back from the first page to the folder's own page", () => {
    expect(pagePlace(tree, 'Projects/A.md')).toEqual({
      previous: 'Projects/.Projects.md',
      next: 'Projects/B.pdf',
      number: 1,
      total: 2,
    });
  });
  it("starts at the folder's own page and ends at the last one", () => {
    expect(pagePlace(tree, 'Projects/.Projects.md')).toMatchObject({ previous: null, next: 'Projects/A.md', number: 0 });
    expect(pagePlace(tree, 'Projects/B.pdf')?.next).toBeNull();
  });
  it('has none for Today or a page that is gone', () => {
    expect(pagePlace(tree, '__today__')).toBeNull();
    expect(pagePlace(tree, 'Projects/Gone.md')).toBeNull();
  });
});

describe('names and kinds', () => {
  it('drops the extension and names a folder page after its folder', () => {
    expect(pageName('a/Parts.hnotesdb')).toBe('Parts');
    expect(pageName('a/v1.2 plan.md')).toBe('v1.2 plan');
    expect(pageName('Projects/.Projects.md')).toBe('Projects');
  });
  it('labels files that are not notes', () => {
    expect(kindLabel('a.md')).toBe('');
    expect(kindLabel('a.pdf')).toBe('PDF');
  });
  it('says what a file is in a sentence', () => {
    expect(['a.md', 'a.pdf', 'a.hnotesdb', 'a.wnote'].map(kindNoun)).toEqual(['note', 'PDF', 'database', 'handwritten note']);
  });
  it('gives both pages to databases, boards and PDFs', () => {
    expect(opensAcross('a.hnotesdb')).toBe(true);
    expect(opensAcross('a.md')).toBe(false);
    expect(opensAcross(null)).toBe(false);
  });
  it('lists the pages used last, newest first, without the open one', () => {
    const there = (path: string): boolean => path !== 'gone.md';
    expect(recentPages(['b.md', 'a.md'], ['a.md', 'b.md', 'c.md', 'd.md'], 'b.md', there)).toEqual(['a.md', 'd.md', 'c.md']);
    expect(recentPages(['gone.md', 'hnotes://today', 'a.md'], [], null, there)).not.toContain('gone.md');
  });
});

describe('leftFolder', () => {
  it('is the folder of the open page', () => {
    expect(leftFolder('Projects/Active', null, [])).toBe('Projects/Active');
    expect(leftFolder('Reading', 'Projects', ['Reading'])).toBe('Reading');
  });
  it('stays on the held folder while the page can be seen unfolded in it', () => {
    expect(leftFolder('Projects/Active/Lamp', 'Projects', ['Projects/Active', 'Projects/Active/Lamp'])).toBe('Projects');
    expect(leftFolder('Projects/Active/Lamp', 'Projects', ['Projects/Active/Lamp'])).toBe('Projects/Active/Lamp');
    expect(leftFolder('Projects/Active', '', ['Projects', 'Projects/Active'])).toBe('');
  });
  it('is not fooled by names that start the same', () => {
    expect(leftFolder('Projects 2', 'Projects', ['Projects 2'])).toBe('Projects 2');
    expect(isWithin('Projects 2', 'Projects')).toBe(false);
    expect(isWithin('Projects/Active', 'Projects')).toBe(true);
  });
});

describe('folderTrail', () => {
  it('goes from the top folder down, without folders that are gone', () => {
    expect(folderTrail(tree, 'Projects/Active').map((n) => n.path)).toEqual(['Projects', 'Projects/Active']);
    expect(folderTrail(tree, 'Projects/Gone').map((n) => n.path)).toEqual(['Projects']);
    expect(folderTrail(tree, '')).toEqual([]);
  });
});

describe('holdsAny', () => {
  it('looks through subfolders', () => {
    const projects = tree.find((n) => n.name === 'Projects')!;
    expect(holdsAny(projects, new Set(['Projects/Active/Lamp.md']))).toBe(true);
    expect(holdsAny(projects, new Set(['Reading/x.md']))).toBe(false);
  });
});

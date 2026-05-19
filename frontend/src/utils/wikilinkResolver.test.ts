/**
 * Unit tests for wikilinkResolver utility.
 * Tests wikilink resolution, note name extraction,
 * note name filtering, and wikilink extraction from content.
 */

import { describe, it, expect } from 'vitest';
import {
  noteNameFromPath,
  resolveWikilink,
  getAllNoteNames,
  filterNoteNames,
  extractWikilinks,
  getNoteNameFromPath,
  fileNodeKind,
} from '@utils/wikilinkResolver';
import type { FileNode } from '@app-types/index';

describe('wikilinkResolver', () => {
  describe('noteNameFromPath', () => {
    it('extracts name from simple path', () => {
      expect(noteNameFromPath('note.md')).toBe('note');
    });

    it('extracts name from nested path', () => {
      expect(noteNameFromPath('folder/note.md')).toBe('note');
    });

    it('extracts name from deeply nested path', () => {
      expect(noteNameFromPath('a/b/c/note.md')).toBe('note');
    });

    it('handles .md extension case-insensitively', () => {
      expect(noteNameFromPath('note.MD')).toBe('note');
    });

    it('returns name without extension if no .md', () => {
      expect(noteNameFromPath('note.txt')).toBe('note.txt');
    });

    it('strips .hnotesdb extension', () => {
      expect(noteNameFromPath('MyDB.hnotesdb')).toBe('MyDB');
    });

    it('strips .whiteboard extension', () => {
      expect(noteNameFromPath('Canvas.whiteboard')).toBe('Canvas');
    });

    it('strips .diagram extension', () => {
      expect(noteNameFromPath('Flow.diagram')).toBe('Flow');
    });

    it('handles path without extension', () => {
      expect(noteNameFromPath('folder/readme')).toBe('readme');
    });
  });

  describe('getNoteNameFromPath', () => {
    it('delegates to noteNameFromPath', () => {
      expect(getNoteNameFromPath('folder/My Note.md')).toBe('My Note');
    });
  });

  describe('fileNodeKind', () => {
    it('returns "database" for is_database node', () => {
      expect(fileNodeKind({ name: 'db.hnotesdb', path: 'db.hnotesdb', is_dir: false, children: null, is_database: true })).toBe('database');
    });

    it('returns "whiteboard" for is_whiteboard node', () => {
      expect(fileNodeKind({ name: 'wb.whiteboard', path: 'wb.whiteboard', is_dir: false, children: null, is_whiteboard: true })).toBe('whiteboard');
    });

    it('returns "diagram" for is_diagram node', () => {
      expect(fileNodeKind({ name: 'flow.diagram', path: 'flow.diagram', is_dir: false, children: null, is_diagram: true })).toBe('diagram');
    });

    it('returns "note" for regular file node', () => {
      expect(fileNodeKind({ name: 'note.md', path: 'note.md', is_dir: false, children: null })).toBe('note');
    });

    it('returns "note" when flags are false', () => {
      expect(fileNodeKind({ name: 'note.md', path: 'note.md', is_dir: false, children: null, is_database: false, is_whiteboard: false, is_diagram: false })).toBe('note');
    });

    it('prioritizes database over whiteboard (unlikely but tested)', () => {
      expect(fileNodeKind({ name: 'db.hnotesdb', path: 'db.hnotesdb', is_dir: false, children: null, is_database: true, is_whiteboard: true })).toBe('database');
    });
  });

  describe('resolveWikilink', () => {
    const tree: FileNode[] = [
      {
        name: 'notes',
        path: 'notes',
        is_dir: true,
        children: [
          { name: 'README.md', path: 'notes/README.md', is_dir: false, children: null },
          { name: 'Guide.md', path: 'notes/Guide.md', is_dir: false, children: null },
        ],
      },
      { name: 'Index.md', path: 'Index.md', is_dir: false, children: null },
      { name: 'My Note.md', path: 'My Note.md', is_dir: false, children: null },
    ];

    it('resolves exact name match', () => {
      const result = resolveWikilink('Index', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('Index.md');
      expect(result!.exists).toBe(true);
    });

    it('resolves name with spaces', () => {
      const result = resolveWikilink('My Note', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('My Note.md');
      expect(result!.exists).toBe(true);
    });

    it('resolves nested note by name', () => {
      const result = resolveWikilink('README', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('notes/README.md');
      expect(result!.exists).toBe(true);
    });

    it('resolves case-insensitively when no exact match', () => {
      const result = resolveWikilink('guide', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('notes/Guide.md');
      expect(result!.exists).toBe(true);
    });

    it('resolves path-prefixed target', () => {
      const result = resolveWikilink('notes/README', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('notes/README.md');
      expect(result!.exists).toBe(true);
    });

    it('returns non-existent resolution for unknown target', () => {
      const result = resolveWikilink('New Note', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('New Note.md');
      expect(result!.exists).toBe(false);
    });

    it('returns null-resolution with .md for target ending in .md', () => {
      const result = resolveWikilink('nonexistent.md', tree);
      expect(result).not.toBeNull();
      expect(result!.path).toBe('nonexistent.md');
      expect(result!.exists).toBe(false);
    });

    it('handles empty tree', () => {
      const result = resolveWikilink('anything', []);
      expect(result).not.toBeNull();
      expect(result!.exists).toBe(false);
    });
  });

  describe('getAllNoteNames', () => {
    it('collects all note names from flat tree', () => {
      const tree: FileNode[] = [
        { name: 'A.md', path: 'A.md', is_dir: false, children: null },
        { name: 'B.md', path: 'B.md', is_dir: false, children: null },
      ];
      const names = getAllNoteNames(tree);
      expect(names).toEqual([
        { name: 'A', path: 'A.md', kind: 'note' },
        { name: 'B', path: 'B.md', kind: 'note' },
      ]);
    });

    it('collects note names from nested tree', () => {
      const tree: FileNode[] = [
        {
          name: 'folder',
          path: 'folder',
          is_dir: true,
          children: [
            { name: 'note.md', path: 'folder/note.md', is_dir: false, children: null },
          ],
        },
      ];
      const names = getAllNoteNames(tree);
      expect(names).toEqual([{ name: 'note', path: 'folder/note.md', kind: 'note' }]);
    });

    it('skips folders', () => {
      const tree: FileNode[] = [
        { name: 'folder', path: 'folder', is_dir: true, children: null },
        { name: 'A.md', path: 'A.md', is_dir: false, children: null },
      ];
      const names = getAllNoteNames(tree);
      expect(names).toEqual([{ name: 'A', path: 'A.md', kind: 'note' }]);
    });

    it('returns empty for empty tree', () => {
      expect(getAllNoteNames([])).toEqual([]);
    });

    it('includes databases, whiteboards, and diagrams with correct kind', () => {
      const tree: FileNode[] = [
        { name: 'Note.md', path: 'Note.md', is_dir: false, children: null },
        { name: 'MyDB.hnotesdb', path: 'MyDB.hnotesdb', is_dir: false, children: null, is_database: true },
        { name: 'Canvas.whiteboard', path: 'Canvas.whiteboard', is_dir: false, children: null, is_whiteboard: true },
        { name: 'Flow.diagram', path: 'Flow.diagram', is_dir: false, children: null, is_diagram: true },
      ];
      const names = getAllNoteNames(tree);
      expect(names).toEqual([
        { name: 'Note', path: 'Note.md', kind: 'note' },
        { name: 'MyDB', path: 'MyDB.hnotesdb', kind: 'database' },
        { name: 'Canvas', path: 'Canvas.whiteboard', kind: 'whiteboard' },
        { name: 'Flow', path: 'Flow.diagram', kind: 'diagram' },
      ]);
    });
  });

  describe('filterNoteNames', () => {
    const notes = [
      { name: 'README', path: 'README.md', kind: 'note' as const },
      { name: 'Guide', path: 'docs/Guide.md', kind: 'note' as const },
      { name: 'API Reference', path: 'docs/API Reference.md', kind: 'note' as const },
    ];

    it('returns all notes for empty query', () => {
      expect(filterNoteNames(notes, '')).toHaveLength(3);
    });

    it('filters by name substring', () => {
      const filtered = filterNoteNames(notes, 'read');
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe('README');
    });

    it('filters case-insensitively', () => {
      const filtered = filterNoteNames(notes, 'guide');
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe('Guide');
    });

    it('filters by path', () => {
      const filtered = filterNoteNames(notes, 'docs');
      expect(filtered).toHaveLength(2);
    });

    it('returns empty for no matches', () => {
      expect(filterNoteNames(notes, 'xyz')).toHaveLength(0);
    });
  });

  describe('extractWikilinks', () => {
    it('extracts single wikilink', () => {
      expect(extractWikilinks('Hello [[World]]')).toEqual(['World']);
    });

    it('extracts multiple wikilinks', () => {
      expect(extractWikilinks('[[A]] and [[B]]')).toEqual(['A', 'B']);
    });

    it('extracts wikilinks with spaces', () => {
      expect(extractWikilinks('Link to [[My Note]] here')).toEqual(['My Note']);
    });

    it('extracts wikilinks with paths', () => {
      expect(extractWikilinks('[[folder/note]]')).toEqual(['folder/note']);
    });

    it('returns empty for no wikilinks', () => {
      expect(extractWikilinks('No links here')).toEqual([]);
    });

    it('handles empty string', () => {
      expect(extractWikilinks('')).toEqual([]);
    });

    it('ignores single brackets', () => {
      expect(extractWikilinks('[not a link]')).toEqual([]);
    });

    it('extracts adjacent wikilinks', () => {
      expect(extractWikilinks('[[A]][[B]]')).toEqual(['A', 'B']);
    });
  });
});

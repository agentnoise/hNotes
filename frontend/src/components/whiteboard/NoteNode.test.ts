import { describe, it, expect, beforeAll, vi } from 'vitest';

vi.mock('fabric', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fabric')>();
  return actual;
});

describe('NoteNode', () => {
  let NoteNode: typeof import('./NoteNode').NoteNode;
  let registerNoteNode: typeof import('./NoteNode').registerNoteNode;
  let registerNoteNodeProperty: typeof import('./NoteNode').registerNoteNodeProperty;
  let isNoteNodeObject: typeof import('./NoteNode').isNoteNodeObject;

  beforeAll(async () => {
    const mod = await import('./NoteNode');
    NoteNode = mod.NoteNode;
    registerNoteNode = mod.registerNoteNode;
    registerNoteNodeProperty = mod.registerNoteNodeProperty;
    isNoteNodeObject = mod.isNoteNodeObject;
  });

  describe('serialization round-trip', () => {
    it('toObject includes notePath, kind, and type', () => {
      const node = new NoteNode({
        left: 100, top: 100, notePath: 'Projects/Alpha.md',
      });
      const obj = node.toObject();
      expect(obj.notePath).toBe('Projects/Alpha.md');
      expect(obj.kind).toBe('note');
      expect(obj.type).toBe('NoteNode');
    });

    it('applies default geometry when unspecified', () => {
      const node = new NoteNode({ notePath: 'a.md' });
      const obj = node.toObject();
      expect(obj.width).toBe(240);
      expect(obj.height).toBe(180);
      expect(obj.rx).toBe(8);
    });

    it('fromObject restores notePath and kind', async () => {
      const node = new NoteNode({ left: 10, top: 20, notePath: 'x/y.md' });
      const restored = await NoteNode.fromObject(node.toObject());
      expect(restored.notePath).toBe('x/y.md');
      expect(restored.kind).toBe('note');
      expect(isNoteNodeObject(restored)).toBe(true);
    });

    it('fromObject with missing notePath defaults to empty string', async () => {
      const restored = await NoteNode.fromObject({ type: 'NoteNode', version: '1' });
      expect(restored.notePath).toBe('');
    });
  });

  describe('title', () => {
    it('is the basename without the .md extension', () => {
      expect(new NoteNode({ notePath: 'Projects/Alpha.md' }).title).toBe('Alpha');
      expect(new NoteNode({ notePath: 'note.MD' }).title).toBe('note');
    });

    it('falls back to "Untitled" for an empty path', () => {
      expect(new NoteNode({ notePath: '' }).title).toBe('Untitled');
    });
  });

  describe('registration', () => {
    it('registers the class for both NoteNode and note keys', async () => {
      const { classRegistry } = await import('fabric');
      registerNoteNode();
      expect(classRegistry.getClass('NoteNode')).toBeTruthy();
      expect(classRegistry.getClass('note')).toBeTruthy();
    });

    it('registers notePath as a global custom property', async () => {
      const { FabricObject } = await import('fabric');
      registerNoteNodeProperty();
      expect((FabricObject.customProperties as string[]).includes('notePath')).toBe(true);
    });
  });

  describe('isNoteNodeObject', () => {
    it('returns true for instances and deserialized plain objects', () => {
      expect(isNoteNodeObject(new NoteNode({ notePath: 'a.md' }))).toBe(true);
      expect(isNoteNodeObject({ kind: 'note', notePath: 'a.md' })).toBe(true);
    });

    it('returns false for other objects and nullish', async () => {
      const { Rect } = await import('fabric');
      expect(isNoteNodeObject(new Rect({ width: 10, height: 10 }))).toBe(false);
      expect(isNoteNodeObject({ kind: 'note' })).toBe(false);
      expect(isNoteNodeObject(null)).toBe(false);
      expect(isNoteNodeObject(undefined)).toBe(false);
    });
  });
});

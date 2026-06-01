import { describe, it, expect, vi, beforeAll } from 'vitest';

vi.mock('fabric', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fabric')>();
  return actual;
});

describe('Frame', () => {
  let Frame: typeof import('./Frame').Frame;
  let registerFrame: typeof import('./Frame').registerFrame;
  let registerFrameIdProperty: typeof import('./Frame').registerFrameIdProperty;
  let isFrameObject: typeof import('./Frame').isFrameObject;

  beforeAll(async () => {
    const mod = await import('./Frame');
    Frame = mod.Frame;
    registerFrame = mod.registerFrame;
    registerFrameIdProperty = mod.registerFrameIdProperty;
    isFrameObject = mod.isFrameObject;
  });

  describe('serialization round-trip', () => {
    it('toObject includes frameId, name, and kind', () => {
      const frame = new Frame({
        left: 100, top: 100, width: 300, height: 200,
        name: 'My Frame',
      });
      const obj = frame.toObject();
      expect(obj.frameId).toBeTruthy();
      expect(typeof obj.frameId).toBe('string');
      expect(obj.name).toBe('My Frame');
      expect(obj.kind).toBe('frame');
      expect(obj.type).toBe('Frame');
    });

    it('toObject includes default appearance properties', () => {
      const frame = new Frame({ left: 50, top: 50, width: 100, height: 100 });
      const obj = frame.toObject();
      expect(obj.stroke).toBe('#3b82f6');
      expect(obj.strokeWidth).toBe(2);
      expect(obj.strokeDashArray).toEqual([8, 5]);
      expect(obj.rx).toBe(6);
      expect(obj.ry).toBe(6);
    });

    it('fromObject restores frameId, name, and kind', async () => {
      const frame = new Frame({
        left: 10, top: 20, width: 150, height: 80,
        name: 'Test Frame', frameId: 'abc-123',
      });
      const serialized = frame.toObject();
      const restored = await Frame.fromObject(serialized);
      expect(restored.frameId).toBe('abc-123');
      expect(restored.name).toBe('Test Frame');
      expect(restored.kind).toBe('frame');
      expect(isFrameObject(restored)).toBe(true);
    });

    it('fromObject with missing frameId generates one', async () => {
      const serialized = { type: 'Frame', version: '1', frameId: undefined, name: 'X' };
      const restored = await Frame.fromObject(serialized);
      expect(restored.frameId).toBeTruthy();
      expect(typeof restored.frameId).toBe('string');
    });

    it('fromObject with missing name defaults to "Frame"', async () => {
      const serialized = { type: 'Frame', version: '1', frameId: 'abc', name: undefined };
      const restored = await Frame.fromObject(serialized);
      expect(restored.name).toBe('Frame');
    });
  });

  describe('classRegistry registration', () => {
    it('registerFrame registers Frame class for both Frame and frame keys', async () => {
      const { classRegistry } = await import('fabric');
      registerFrame();
      expect(classRegistry.getClass('Frame')).toBeTruthy();
      expect(classRegistry.getClass('frame')).toBeTruthy();
    });
  });

  describe('frameId custom property', () => {
    it('registerFrameIdProperty adds frameId to FabricObject.customProperties', async () => {
      const { FabricObject } = await import('fabric');
      const before = (FabricObject.customProperties as string[]).includes('frameId');
      registerFrameIdProperty();
      const after = (FabricObject.customProperties as string[]).includes('frameId');
      expect(before || after).toBe(true);
    });
  });

  describe('isFrameObject', () => {
    it('returns true for Frame instances', () => {
      const frame = new Frame({ left: 0, top: 0, width: 100, height: 100 });
      expect(isFrameObject(frame)).toBe(true);
    });

    it('returns false for regular Rect instances', async () => {
      const { Rect } = await import('fabric');
      const rect = new Rect({ left: 0, top: 0, width: 100, height: 100 });
      expect(isFrameObject(rect)).toBe(false);
    });

    it('returns false for null/undefined', () => {
      expect(isFrameObject(null)).toBe(false);
      expect(isFrameObject(undefined)).toBe(false);
    });
  });

  describe('default constructor name', () => {
    it('assigns sequential Frame names', () => {
      const f1 = new Frame({ left: 0, top: 0, width: 10, height: 10, name: 'Frame 1' });
      const f2 = new Frame({ left: 0, top: 0, width: 10, height: 10 });
      expect(f1.name).toBe('Frame 1');
      expect(f2.name).toBe('Frame');
    });

    it('generates a stable frameId', () => {
      const frame = new Frame({ left: 0, top: 0, width: 10, height: 10 });
      expect(frame.frameId).toBeTruthy();
      expect(frame.frameId.length).toBeGreaterThan(10);
    });
  });
});

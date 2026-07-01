import { describe, it, expect, beforeAll, vi } from 'vitest';

vi.mock('fabric', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fabric')>();
  return actual;
});

describe('Connector', () => {
  let Connector: typeof import('./Connector').Connector;
  let registerConnector: typeof import('./Connector').registerConnector;
  let registerConnectorIdProperty: typeof import('./Connector').registerConnectorIdProperty;
  let ensureObjectId: typeof import('./Connector').ensureObjectId;
  let findObjectById: typeof import('./Connector').findObjectById;
  let isConnectorObject: typeof import('./Connector').isConnectorObject;

  beforeAll(async () => {
    const mod = await import('./Connector');
    Connector = mod.Connector;
    registerConnector = mod.registerConnector;
    registerConnectorIdProperty = mod.registerConnectorIdProperty;
    ensureObjectId = mod.ensureObjectId;
    findObjectById = mod.findObjectById;
    isConnectorObject = mod.isConnectorObject;
  });

  /** A fake endpoint object with an id + a fixed bounding rect. */
  function endpoint(id: string, rect: { left: number; top: number; width: number; height: number }) {
    return { hnId: id, getBoundingRect: () => rect };
  }
  function fakeCanvas(objs: unknown[]) {
    return { getObjects: () => objs };
  }

  describe('serialization round-trip', () => {
    it('toObject includes fromId, toId, kind, and type', () => {
      const c = new Connector({ fromId: 'a', toId: 'b' });
      const obj = c.toObject();
      expect(obj.fromId).toBe('a');
      expect(obj.toId).toBe('b');
      expect(obj.kind).toBe('connector');
      expect(obj.type).toBe('Connector');
    });

    it('fromObject restores fromId/toId/kind', async () => {
      const restored = await Connector.fromObject({ type: 'Connector', fromId: 'x', toId: 'y' });
      expect(restored.fromId).toBe('x');
      expect(restored.toId).toBe('y');
      expect(restored.kind).toBe('connector');
      expect(isConnectorObject(restored)).toBe(true);
    });

    it('round-trips the inline label', async () => {
      const c = new Connector({ fromId: 'a', toId: 'b', label: 'depends on' });
      expect(c.toObject().label).toBe('depends on');
      const restored = await Connector.fromObject(c.toObject());
      expect(restored.label).toBe('depends on');
    });

    it('defaults the label to an empty string', () => {
      expect(new Connector({ fromId: 'a', toId: 'b' }).label).toBe('');
    });
  });

  describe('updateGeometry', () => {
    it('resolves + sizes the bounding box from both endpoints', () => {
      const from = endpoint('a', { left: 0, top: 0, width: 100, height: 100 });
      const to = endpoint('b', { left: 200, top: 0, width: 100, height: 100 });
      const c = new Connector({ fromId: 'a', toId: 'b' });
      const ok = c.updateGeometry(fakeCanvas([from, to]));
      expect(ok).toBe(true);
      expect(c._resolved).toBe(true);
      expect(c.visible).toBe(true);
      // Endpoints (100,50)-(200,50); bbox padded by ARROW_SIZE+strokeWidth (13).
      expect(c.left).toBeCloseTo(100 - 13, 6);
      expect(c.width).toBeCloseTo(100 + 26, 6);
      // Local render endpoints are symmetric about the (horizontal) center.
      expect(c._p1.x).toBeCloseTo(-50, 6);
      expect(c._p2.x).toBeCloseTo(50, 6);
      expect(c._p1.y).toBeCloseTo(0, 6);
    });

    it('hides + reports unresolved when an endpoint is missing', () => {
      const from = endpoint('a', { left: 0, top: 0, width: 100, height: 100 });
      const c = new Connector({ fromId: 'a', toId: 'missing' });
      const ok = c.updateGeometry(fakeCanvas([from]));
      expect(ok).toBe(false);
      expect(c._resolved).toBe(false);
      expect(c.visible).toBe(false);
    });
  });

  describe('object id helpers', () => {
    it('ensureObjectId assigns once and is stable', () => {
      const o: any = {};
      const id = ensureObjectId(o);
      expect(typeof id).toBe('string');
      expect(id.length).toBeGreaterThan(0);
      expect(ensureObjectId(o)).toBe(id);
    });

    it('findObjectById matches on hnId, or returns null', () => {
      const a = { hnId: 'a' };
      const canvas = fakeCanvas([a, { hnId: 'b' }]);
      expect(findObjectById(canvas, 'a')).toBe(a);
      expect(findObjectById(canvas, 'zzz')).toBeNull();
      expect(findObjectById(canvas, '')).toBeNull();
    });
  });

  describe('registration', () => {
    it('registers the class for both Connector and connector keys', async () => {
      const { classRegistry } = await import('fabric');
      registerConnector();
      expect(classRegistry.getClass('Connector')).toBeTruthy();
      expect(classRegistry.getClass('connector')).toBeTruthy();
    });

    it('registers hnId as a global custom property', async () => {
      const { FabricObject } = await import('fabric');
      registerConnectorIdProperty();
      expect((FabricObject.customProperties as string[]).includes('hnId')).toBe(true);
    });
  });
});

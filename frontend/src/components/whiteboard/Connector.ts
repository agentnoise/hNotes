import { FabricObject, classRegistry } from 'fabric';
import {
  connectorEndpoints,
  arrowHead,
  arrowBase,
  type Point,
  type Rect,
} from './connectorMath';

/** Arrowhead barb length in scene units. */
const ARROW_SIZE = 11;

/**
 * Ensure an object has a stable `hnId` (used by connectors to reference their
 * endpoints across save/reload). Assigns one lazily.
 */
export function ensureObjectId(obj: any): string {
  if (!obj.hnId) obj.hnId = crypto.randomUUID();
  return obj.hnId as string;
}

/** Find a canvas object by its `hnId`, or null. */
export function findObjectById(canvas: any, id: string): any {
  if (!id) return null;
  return canvas.getObjects().find((o: any) => o.hnId === id) ?? null;
}

/** Whitelist `hnId` globally so object ids round-trip through fabric's serializer. */
export function registerConnectorIdProperty(): void {
  const props = FabricObject.customProperties as string[];
  if (!props.includes('hnId')) props.push('hnId');
}

/**
 * §64 Whiteboard Connector.
 *
 * A custom Fabric object linking two objects by `hnId`. Its geometry is
 * *derived* from the endpoints' current bounding rects (never stored as
 * absolute coords) — `updateGeometry` recomputes a straight, nearest-edge
 * anchored line with an arrowhead at the `to` end, and the editor calls it on
 * every endpoint move/scale + on load. The connector itself is not draggable.
 */
export class Connector extends FabricObject {
  fromId: string;
  toId: string;
  /** Optional inline label drawn at the connector's midpoint. */
  label: string;
  kind: 'connector';

  /** Render endpoints relative to the object's center (set by updateGeometry). */
  _p1: Point = { x: 0, y: 0 };
  _p2: Point = { x: 0, y: 0 };
  _resolved = false;

  static override type = 'Connector';

  constructor(options: Record<string, unknown> = {}) {
    const merged = {
      originX: 'left',
      originY: 'top',
      stroke: '#8a8a8a',
      strokeWidth: 2,
      fill: '',
      hasControls: false,
      hasBorders: true,
      // Geometry is derived from the endpoints, so the connector can't be
      // freely moved or resized.
      lockMovementX: true,
      lockMovementY: true,
      objectCaching: false,
      // Select only when clicking near the drawn line, not its bounding box.
      perPixelTargetFind: true,
      ...options,
    };
    super(merged as any);
    this.fromId = (options.fromId as string) ?? '';
    this.toId = (options.toId as string) ?? '';
    this.label = (options.label as string) ?? '';
    this.kind = 'connector';
  }

  /**
   * Recompute the connector's geometry from its endpoints' current rects.
   * Returns false (and hides the connector) if either endpoint is missing.
   */
  updateGeometry(canvas: any): boolean {
    const from = findObjectById(canvas, this.fromId);
    const to = findObjectById(canvas, this.toId);
    if (!from || !to) {
      this._resolved = false;
      this.visible = false;
      return false;
    }
    const ra = from.getBoundingRect() as Rect;
    const rb = to.getBoundingRect() as Rect;
    const { p1, p2 } = connectorEndpoints(ra, rb);

    const pad = ARROW_SIZE + (this.strokeWidth ?? 2);
    const minX = Math.min(p1.x, p2.x) - pad;
    const minY = Math.min(p1.y, p2.y) - pad;
    const maxX = Math.max(p1.x, p2.x) + pad;
    const maxY = Math.max(p1.y, p2.y) + pad;
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    this.set({ left: minX, top: minY, width, height });
    const cx = minX + width / 2;
    const cy = minY + height / 2;
    this._p1 = { x: p1.x - cx, y: p1.y - cy };
    this._p2 = { x: p2.x - cx, y: p2.y - cy };
    this._resolved = true;
    this.visible = true;
    this.setCoords();
    return true;
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    if (!this._resolved) return;
    const color = (this.stroke as string) || '#8a8a8a';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = this.strokeWidth ?? 2;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';

    // Shaft — stop at the arrowhead base so the line doesn't poke through it.
    const base = arrowBase(this._p2, this._p1, ARROW_SIZE);
    ctx.beginPath();
    ctx.moveTo(this._p1.x, this._p1.y);
    ctx.lineTo(base.x, base.y);
    ctx.stroke();

    // Filled arrowhead at the `to` end.
    const [b1, b2] = arrowHead(this._p2, this._p1, ARROW_SIZE);
    ctx.beginPath();
    ctx.moveTo(this._p2.x, this._p2.y);
    ctx.lineTo(b1.x, b1.y);
    ctx.lineTo(b2.x, b2.y);
    ctx.closePath();
    ctx.fill();

    // Midpoint label with a background halo for legibility over the shaft.
    if (this.label) {
      const mx = (this._p1.x + this._p2.x) / 2;
      const my = (this._p1.y + this._p2.y) / 2;
      const el = ctx.canvas as HTMLCanvasElement;
      const dpr = el?.width ? el.width / el.getBoundingClientRect().width : 1;
      const cssVar = (name: string, fallback: string): string =>
        typeof document === 'undefined'
          ? fallback
          : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
      ctx.font = `${12 * dpr}px ${cssVar('--font-sans', 'sans-serif')}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = cssVar('--color-surface-primary', '#ffffff');
      ctx.strokeText(this.label, mx, my);
      ctx.fillStyle = cssVar('--color-text-primary', '#1a1a1a');
      ctx.fillText(this.label, mx, my);
    }
    ctx.restore();
  }

  override toObject(): any {
    const obj = super.toObject() as Record<string, unknown>;
    obj.fromId = this.fromId;
    obj.toId = this.toId;
    obj.label = this.label;
    obj.kind = this.kind;
    return obj;
  }

  static override fromObject(options: Record<string, unknown>): Promise<Connector> {
    return (super.fromObject(options as any) as Promise<Connector>).then(
      (obj: Connector) => {
        Object.setPrototypeOf(obj, Connector.prototype);
        (obj as any).fromId = (options.fromId as string) ?? '';
        (obj as any).toId = (options.toId as string) ?? '';
        (obj as any).label = (options.label as string) ?? '';
        (obj as any).kind = 'connector';
        (obj as any)._resolved = false;
        (obj as any).objectCaching = false;
        return obj;
      },
    );
  }
}

/** Register the Connector class so persisted objects deserialize to it. */
export function registerConnector(): void {
  classRegistry.setClass(Connector, 'Connector');
  classRegistry.setClass(Connector, 'connector');
}

/** Type guard for connector objects (instance or deserialized plain object). */
export function isConnectorObject(obj: unknown): obj is Connector {
  return (
    obj instanceof Connector ||
    ((obj as any)?.kind === 'connector' &&
      typeof (obj as any)?.fromId === 'string')
  );
}

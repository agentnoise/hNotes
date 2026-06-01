import { Rect, classRegistry, FabricObject } from 'fabric';

export class Frame extends Rect {
  frameId: string;
  name: string;
  kind: 'frame';

  static override type = 'Frame';

  constructor(options: Record<string, unknown> = {}) {
    const frameId = (options.frameId as string) ?? crypto.randomUUID();
    const name = (options.name as string) ?? 'Frame';
    const merged = {
      // Fabric v7 deprecated the 'left'/'top' origin defaults in favor
      // of 'center'. Without pinning these explicitly, `new Frame({
      // left: x, top: y, ... })` treats (x, y) as the frame's CENTER
      // and the lasso-drawn frame ends up shifted by half its size.
      // Persisted frames round-trip their own originX/originY through
      // fabric's serializer, so this default only affects fresh
      // constructions where the caller didn't specify.
      originX: 'left',
      originY: 'top',
      fill: 'transparent',
      stroke: '#3b82f6',
      strokeWidth: 2,
      strokeDashArray: [8, 5],
      rx: 6,
      ry: 6,
      // Fabric caches each object to an offscreen canvas sized to its
      // bounding box. The Frame's name label is drawn at y =
      // -height/2 - 4 (above the top edge) — which falls OUTSIDE the
      // cache canvas and gets clipped during the blit, so the label
      // never appears. Disabling object caching forces fabric to draw
      // the Frame directly to the main canvas where the label is
      // visible.
      objectCaching: false,
      ...options,
      frameId,
      name,
    };
    super(merged as any);
    this.frameId = frameId;
    this.name = name;
    this.kind = 'frame';
  }

  override toObject(): any {
    const obj = super.toObject() as Record<string, unknown>;
    obj.frameId = this.frameId;
    obj.name = this.name;
    obj.kind = this.kind;
    return obj;
  }

  static override fromObject(
    options: Record<string, unknown>,
  ): Promise<Frame> {
    return (super.fromObject(options as any) as Promise<Frame>).then(
      (obj: Frame) => {
        Object.setPrototypeOf(obj, Frame.prototype);
        (obj as any).frameId =
          (options.frameId as string) ?? crypto.randomUUID();
        (obj as any).name = (options.name as string) ?? 'Frame';
        (obj as any).kind = 'frame';
        // Override the persisted objectCaching:true for frames saved
        // before this fix — without it, the cached cache canvas keeps
        // clipping the label even after the constructor's default
        // changed.
        (obj as any).objectCaching = false;
        return obj;
      },
    );
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    super._render(ctx);
    if (!this.name || (this.width ?? 0) < 20) return;
    ctx.save();
    const el = ctx.canvas as HTMLCanvasElement;
    const dpr = el?.width ? el.width / el.getBoundingClientRect().width : 1;
    const fontFamily =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--font-sans')
        .trim() || 'sans-serif';
    ctx.font = `${12 * dpr}px ${fontFamily}`;
    ctx.fillStyle =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--color-text-secondary')
        .trim() || '#6b7280';
    ctx.textBaseline = 'bottom';
    let text = this.name;
    const maxW = (this.width ?? 100) - 12;
    if (ctx.measureText(text).width > maxW) {
      while (
        text.length > 0 &&
        ctx.measureText(text + '\u2026').width > maxW
      ) {
        text = text.slice(0, -1);
      }
      text += '\u2026';
    }
    ctx.fillText(
      text,
      -(this.width ?? 0) / 2 + 6,
      -(this.height ?? 0) / 2 - 4,
    );
    ctx.restore();
  }
}

export function registerFrame(): void {
  classRegistry.setClass(Frame, 'Frame');
  classRegistry.setClass(Frame, 'frame');
}

export function registerFrameIdProperty(): void {
  const props = FabricObject.customProperties as string[];
  if (!props.includes('frameId')) {
    props.push('frameId');
  }
}

export function isFrameObject(obj: unknown): obj is Frame {
  return (
    obj instanceof Frame ||
    ((obj as any)?.kind === 'frame' && (obj as any)?.frameId != null)
  );
}

/**
 * FreehandBrush — drop-in replacement for Fabric's PencilBrush that
 * routes pointer samples through perfect-freehand to produce ink-quality
 * variable-width strokes. Phase 1: no real pressure (Fabric still feeds
 * us mouse events), but perfect-freehand's `simulatePressure` infers
 * width variation from velocity, so strokes already feel more natural
 * than PencilBrush. Phase 2 will switch the capture layer to
 * PointerEvents and feed real stylus pressure / tilt.
 *
 * Output is a single filled `Path` (closed polygon outline of the
 * stroke), not a stroked one — perfect-freehand returns a shape, not a
 * centerline. Side effects: dash/strokeDashArray no longer apply to pen
 * output (gone with §44's pen-style buttons in this phase).
 */
import { BaseBrush, Path, Point, type Canvas } from 'fabric';
import { getStroke } from 'perfect-freehand';
import {
  DEFAULT_PEN_TYPE,
  PEN_PRESETS,
  type PenPreset,
  type PenType,
} from '../penPresets';

type PFPoint = [number, number, number]; // [x, y, pressure]

export class FreehandBrush extends BaseBrush {
  private _points: PFPoint[] = [];
  private _penType: PenType = DEFAULT_PEN_TYPE;

  constructor(canvas: Canvas) {
    super(canvas);
  }

  setPenType(type: PenType): void {
    this._penType = type;
  }

  getPenType(): PenType {
    return this._penType;
  }

  private get preset(): PenPreset {
    return PEN_PRESETS[this._penType];
  }

  onMouseDown(pointer: Point, ev: { e: Event }): void {
    if (!(this.canvas as unknown as { _isMainEvent(e: Event): boolean })._isMainEvent(ev.e)) {
      return;
    }
    this._points = [[pointer.x, pointer.y, 0.5]];
    this._renderPreview();
  }

  onMouseMove(pointer: Point, ev: { e: Event }): void {
    if (!(this.canvas as unknown as { _isMainEvent(e: Event): boolean })._isMainEvent(ev.e)) {
      return;
    }
    if (this.limitedToCanvasSize && this._isOutSideCanvas(pointer)) return;
    const last = this._points[this._points.length - 1];
    if (last && last[0] === pointer.x && last[1] === pointer.y) return;
    this._points.push([pointer.x, pointer.y, 0.5]);
    this._renderPreview();
  }

  onMouseUp(ev: { e: Event }): boolean {
    if (!(this.canvas as unknown as { _isMainEvent(e: Event): boolean })._isMainEvent(ev.e)) {
      return true;
    }
    this._finalize();
    this._points = [];
    return false;
  }

  /** Required by BaseBrush. Fabric calls this when the in-progress
   *  stroke needs a full repaint (e.g. after a viewport shift mid-
   *  stroke). We just delegate to our preview routine. */
  _render(): void {
    this._renderPreview();
  }

  /** Draws the in-progress stroke onto contextTop. Cleared and redrawn
   *  every move event — the polygon outline cost is small (a few
   *  hundred points at most for a long stroke). */
  private _renderPreview(): void {
    const ctx = this.canvas.contextTop;
    this.canvas.clearContext(ctx);
    if (this._points.length === 0) return;

    const stroke = this._strokePolygon();
    if (stroke.length === 0) return;

    this._saveAndTransform(ctx);
    ctx.fillStyle = this.color;
    ctx.globalAlpha = this.preset.opacity;
    ctx.globalCompositeOperation = this.preset.blendMode;
    ctx.beginPath();
    ctx.moveTo(stroke[0][0], stroke[0][1]);
    for (let i = 1; i < stroke.length; i++) {
      ctx.lineTo(stroke[i][0], stroke[i][1]);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Commits the captured stroke as a Fabric Path object. Fires the
   *  same `before:path:created` / `path:created` events PencilBrush
   *  does, so existing listeners (persist, etc) still run. */
  private _finalize(): void {
    if (this._points.length === 0) {
      this.canvas.clearContext(this.canvas.contextTop);
      this.canvas.requestRenderAll();
      return;
    }

    const stroke = this._strokePolygon();
    if (stroke.length < 3) {
      this.canvas.clearContext(this.canvas.contextTop);
      this.canvas.requestRenderAll();
      return;
    }

    const d = svgPathFromStroke(stroke);
    const path = new Path(d, {
      fill: this.color,
      stroke: undefined,
      strokeWidth: 0,
      opacity: this.preset.opacity,
      globalCompositeOperation: this.preset.blendMode,
    });
    // Stash the pen type on the object so downstream consumers
    // (export, future editors) can tell what produced the path.
    (path as unknown as { penType?: PenType }).penType = this._penType;

    this.canvas.clearContext(this.canvas.contextTop);
    this.canvas.fire('before:path:created', { path });
    this.canvas.add(path);
    this.canvas.requestRenderAll();
    path.setCoords();
    this.canvas.fire('path:created', { path });
  }

  private _strokePolygon(): number[][] {
    return getStroke(this._points, {
      ...this.preset.strokeOptions,
      size: this.width,
    });
  }
}

/** Convert perfect-freehand's polygon outline to an SVG path string.
 *  Uses quadratic curves between consecutive midpoints for a smooth
 *  closed shape. Lifted directly from perfect-freehand's docs — the
 *  canonical converter. */
function svgPathFromStroke(stroke: number[][]): string {
  if (stroke.length === 0) return '';
  const d: (string | number)[] = ['M', stroke[0][0], stroke[0][1], 'Q'];
  for (let i = 0; i < stroke.length; i++) {
    const [x0, y0] = stroke[i];
    const [x1, y1] = stroke[(i + 1) % stroke.length];
    d.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  d.push('Z');
  return d.join(' ');
}

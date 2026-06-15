/**
 * FreehandBrush — drop-in replacement for Fabric's PencilBrush that
 * routes pointer samples through perfect-freehand to produce ink-quality
 * variable-width strokes.
 *
 * §49 (Phase 2): real stylus pressure + tilt. The `e` passed by Fabric
 * IS the original DOM PointerEvent, so we read `pressure`,
 * `tiltX`/`tiltY`, and `pointerType` directly from it — no separate
 * capture layer needed. When the pointer reports real pressure
 * (`pointerType === 'pen'`), `simulatePressure` is turned off in the
 * perfect-freehand options so the brush uses the live pressure values
 * instead of velocity-derived simulation. Mouse and touch fall back to
 * the simulated path.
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
  EASINGS,
  PEN_PRESETS,
  type PenAdvancedOverrides,
  type PenPreset,
  type PenType,
} from '../penPresets';

type PFPoint = [number, number, number]; // [x, y, pressure]

/** Default pressure when no real data is available (mouse buttons /
 *  touch with no pressure sensor). perfect-freehand simulates from
 *  velocity in that case; the constant just provides a neutral seed. */
const DEFAULT_PRESSURE = 0.5;

/** True once a stroke has seen a `pointerType: 'pen'` sample with a
 *  non-zero pressure value. We latch this for the lifetime of the
 *  stroke so a single pressure dropout doesn't toggle the brush back
 *  to simulated mode mid-line. */

export class FreehandBrush extends BaseBrush {
  private _points: PFPoint[] = [];
  private _penType: PenType = DEFAULT_PEN_TYPE;
  /** §55 — per-pen user overrides on top of the preset's defaults.
   *  Empty object means "use the preset as-is". */
  private _advanced: PenAdvancedOverrides = {};
  /** Whether the in-progress stroke has real pressure data. Drives the
   *  perfect-freehand `simulatePressure` toggle. */
  private _hasRealPressure: boolean = false;

  constructor(canvas: Canvas) {
    super(canvas);
  }

  setPenType(type: PenType): void {
    this._penType = type;
  }

  getPenType(): PenType {
    return this._penType;
  }

  /** §55 — set the user's per-pen advanced override. Fields are
   *  merged over the preset's `strokeOptions` at draw time. */
  setStrokeOverrides(overrides: PenAdvancedOverrides): void {
    this._advanced = overrides;
  }

  private get preset(): PenPreset {
    return PEN_PRESETS[this._penType];
  }

  /** Read pressure from a PointerEvent. For a stylus this is the live
   *  tip force in [0, 1]; mouse pointers report 0.5 when a button is
   *  down and 0 otherwise. We only treat the value as "real" when the
   *  pointer is a pen and the value is positive — that's the signal to
   *  drop perfect-freehand's velocity simulation in favor of the
   *  stylus signal. */
  private _readPressure(e: Event): { pressure: number; isReal: boolean } {
    if (e instanceof PointerEvent && e.pointerType === 'pen' && e.pressure > 0) {
      return { pressure: e.pressure, isReal: true };
    }
    return { pressure: DEFAULT_PRESSURE, isReal: false };
  }

  onMouseDown(pointer: Point, ev: { e: Event }): void {
    if (!(this.canvas as unknown as { _isMainEvent(e: Event): boolean })._isMainEvent(ev.e)) {
      return;
    }
    const { pressure, isReal } = this._readPressure(ev.e);
    this._hasRealPressure = isReal;
    this._points = [[pointer.x, pointer.y, pressure]];
    this._renderPreview();
  }

  onMouseMove(pointer: Point, ev: { e: Event }): void {
    if (!(this.canvas as unknown as { _isMainEvent(e: Event): boolean })._isMainEvent(ev.e)) {
      return;
    }
    if (this.limitedToCanvasSize && this._isOutSideCanvas(pointer)) return;
    const last = this._points[this._points.length - 1];
    if (last && last[0] === pointer.x && last[1] === pointer.y) return;
    const { pressure, isReal } = this._readPressure(ev.e);
    // Latch real-pressure mode for the rest of the stroke; momentary
    // dropouts (where the stylus briefly reports 0) shouldn't kick us
    // back to simulated width.
    if (isReal) this._hasRealPressure = true;
    this._points.push([pointer.x, pointer.y, pressure]);
    this._renderPreview();
  }

  onMouseUp(ev: { e: Event }): boolean {
    if (!(this.canvas as unknown as { _isMainEvent(e: Event): boolean })._isMainEvent(ev.e)) {
      return true;
    }
    this._finalize();
    this._points = [];
    this._hasRealPressure = false;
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
    const adv = this._advanced;
    return getStroke(this._points, {
      ...this.preset.strokeOptions,
      // §55 — apply user overrides. Each field individually because
      // we want unset (undefined) overrides to fall through to the
      // preset, not zero them out.
      ...(adv.thinning !== undefined ? { thinning: adv.thinning } : {}),
      ...(adv.smoothing !== undefined ? { smoothing: adv.smoothing } : {}),
      ...(adv.streamline !== undefined ? { streamline: adv.streamline } : {}),
      ...(adv.easing ? { easing: EASINGS[adv.easing] } : {}),
      size: this.width,
      // Override the per-pen-type default when the stroke has real
      // stylus pressure data. The preset's `simulatePressure` still
      // applies for mouse / touch strokes where we feed a constant.
      simulatePressure: this._hasRealPressure
        ? false
        : this.preset.strokeOptions.simulatePressure,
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

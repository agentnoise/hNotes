import { Rect, classRegistry, FabricObject } from 'fabric';

/**
 * §59 Whiteboard Note Node.
 *
 * A Fabric object that *references* a workspace markdown note by `notePath`.
 * The object owns the geometry + interaction (selection, drag, resize) and
 * renders the node **chrome** (card background, title bar, title) on the
 * canvas. The live markdown **body preview** is a separate HTML overlay
 * (phase 2) positioned over this object's screen rect — real HTML can't live
 * inside a `<canvas>`. No note content is persisted here: the whiteboard JSON
 * stores only the path, and content is fetched/rendered from the note.
 *
 * Mirrors the custom-object pattern established by `./Frame`.
 */
export class NoteNode extends Rect {
  /** Workspace-relative path to the referenced `.md` note. */
  notePath: string;
  kind: 'note';

  static override type = 'NoteNode';

  /** Height of the title bar strip, in object-local units. */
  static readonly TITLE_BAR_HEIGHT = 28;

  constructor(options: Record<string, unknown> = {}) {
    const notePath = (options.notePath as string) ?? '';
    const merged = {
      // Match Frame: pin the origin to top-left so `new NoteNode({ left, top })`
      // places the corner (not the center) at (left, top). Persisted nodes
      // round-trip their own originX/originY.
      originX: 'left',
      originY: 'top',
      width: 240,
      height: 180,
      rx: 8,
      ry: 8,
      strokeWidth: 1.5,
      // The HTML body overlay (§59 P2) is positioned with axis-aligned
      // transform math, so rotation isn't supported — lock it and hide the
      // rotate handle.
      lockRotation: true,
      // The chrome (title bar separator + title text) is drawn in _render,
      // which is skipped when the object is cached to an offscreen canvas —
      // so cache off, like Frame's label.
      objectCaching: false,
      ...options,
      notePath,
    };
    super(merged as any);
    this.notePath = notePath;
    this.kind = 'note';
    this.setControlsVisibility?.({ mtr: false });
  }

  /** Basename of the note without its `.md` extension — the node title. */
  get title(): string {
    const base = this.notePath.split('/').pop() ?? this.notePath;
    return base.replace(/\.md$/i, '') || 'Untitled';
  }

  /** Resolve a CSS custom property off the document root (theme-reactive). */
  private cssVar(name: string, fallback: string): string {
    if (typeof document === 'undefined') return fallback;
    return (
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
      fallback
    );
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    // Re-resolve themed fill/stroke each render so the card follows the
    // active theme without persisting a fixed color into the JSON.
    this.fill = this.cssVar('--color-surface-primary', '#ffffff');
    this.stroke = this.cssVar('--color-border-strong', '#c9c9c9');
    super._render(ctx);

    const w = this.width ?? 0;
    const h = this.height ?? 0;
    if (w < 24 || h < 24) return;

    const left = -w / 2;
    const top = -h / 2;
    const barH = Math.min(NoteNode.TITLE_BAR_HEIGHT, h);

    ctx.save();

    // Title-bar separator line.
    ctx.strokeStyle = this.cssVar('--color-border-primary', '#e5e5e5');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, top + barH);
    ctx.lineTo(left + w, top + barH);
    ctx.stroke();

    // Title text — Frame-style DPR handling so text stays crisp.
    const el = ctx.canvas as HTMLCanvasElement;
    const dpr = el?.width ? el.width / el.getBoundingClientRect().width : 1;
    const fontFamily = this.cssVar('--font-sans', 'sans-serif');
    ctx.font = `600 ${13 * dpr}px ${fontFamily}`;
    ctx.fillStyle = this.cssVar('--color-text-primary', '#1a1a1a');
    ctx.textBaseline = 'middle';

    let text = this.title;
    const maxW = w - 20;
    if (ctx.measureText(text).width > maxW) {
      while (text.length > 0 && ctx.measureText(text + '…').width > maxW) {
        text = text.slice(0, -1);
      }
      text += '…';
    }
    ctx.fillText(text, left + 10, top + barH / 2 + 1);

    ctx.restore();
  }

  override toObject(): any {
    const obj = super.toObject() as Record<string, unknown>;
    obj.notePath = this.notePath;
    obj.kind = this.kind;
    return obj;
  }

  static override fromObject(options: Record<string, unknown>): Promise<NoteNode> {
    return (super.fromObject(options as any) as Promise<NoteNode>).then(
      (obj: NoteNode) => {
        Object.setPrototypeOf(obj, NoteNode.prototype);
        (obj as any).notePath = (options.notePath as string) ?? '';
        (obj as any).kind = 'note';
        (obj as any).objectCaching = false;
        (obj as any).lockRotation = true;
        obj.setControlsVisibility?.({ mtr: false });
        return obj;
      },
    );
  }
}

/** Register the NoteNode class so persisted objects deserialize to it. */
export function registerNoteNode(): void {
  classRegistry.setClass(NoteNode, 'NoteNode');
  classRegistry.setClass(NoteNode, 'note');
}

/** Whitelist `notePath` globally so it round-trips through fabric's serializer. */
export function registerNoteNodeProperty(): void {
  const props = FabricObject.customProperties as string[];
  if (!props.includes('notePath')) {
    props.push('notePath');
  }
}

/** Type guard for note-node objects (instance or deserialized plain object). */
export function isNoteNodeObject(obj: unknown): obj is NoteNode {
  return (
    obj instanceof NoteNode ||
    ((obj as any)?.kind === 'note' && typeof (obj as any)?.notePath === 'string')
  );
}

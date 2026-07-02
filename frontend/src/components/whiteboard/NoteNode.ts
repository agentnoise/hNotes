import { Rect, classRegistry, FabricObject } from 'fabric';

/**
 * §59 Whiteboard Note Node.
 *
 * A Fabric object that *references* a workspace markdown note by `notePath`.
 * The object owns geometry + interaction (selection, drag, resize) but is
 * **visually transparent** — the entire card (border, title bar, live markdown
 * body) is painted by an HTML overlay positioned over the object's screen rect
 * (see `@hooks/useNoteNodeOverlay`). Real HTML can't live inside a `<canvas>`,
 * and keeping the whole card in one DOM layer (rather than splitting chrome
 * onto the canvas and body into the overlay) avoids z-order mismatches between
 * the two. No note content is persisted here: the whiteboard JSON stores only
 * the path.
 *
 * Mirrors the custom-object pattern established by `./Frame`.
 */
export class NoteNode extends Rect {
  /** Workspace-relative path to the referenced `.md` note. */
  notePath: string;
  kind: 'note';

  static override type = 'NoteNode';

  /** Height of the title bar strip, in object-local units (used by the overlay). */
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
      // Transparent proxy — the overlay draws the visible card. A transparent
      // fill is still selectable (fabric hit-tests by bounding box, not pixel).
      fill: 'transparent',
      stroke: 'transparent',
      strokeWidth: 0,
      // The HTML overlay is positioned with axis-aligned transform math, so
      // rotation isn't supported — lock it and hide the rotate handle.
      lockRotation: true,
      ...options,
      notePath,
    };
    super(merged as any);
    this.notePath = notePath;
    this.kind = 'note';
    // Hide the rotate handle (overlay math is axis-aligned) and the three top
    // handles — they sit under the card's header link (the overlay is above the
    // interactive canvas), so resize from the bottom/side handles instead.
    this.setControlsVisibility?.({ mtr: false, tl: false, mt: false, tr: false });
  }

  /** Basename of the note without its `.md` extension — the node title. */
  get title(): string {
    const base = this.notePath.split('/').pop() ?? this.notePath;
    return base.replace(/\.md$/i, '') || 'Untitled';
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
        (obj as any).lockRotation = true;
        obj.setControlsVisibility?.({ mtr: false, tl: false, mt: false, tr: false });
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

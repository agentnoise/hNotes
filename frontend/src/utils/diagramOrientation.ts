/**
 * Diagram-node orientation helper.
 *
 * Each diagram node has a single source and a single target handle. Their
 * positions on the node box are driven by `data.orientation`:
 *   - `'vertical'` (default)  — target on Top,  source on Bottom.
 *     Edges naturally route top-to-bottom (the original behavior).
 *   - `'horizontal'`          — target on Left, source on Right.
 *     Edges naturally route left-to-right.
 *
 * Centralising the lookup so every node component reads the same source of
 * truth keeps the toolbar toggle one place to update.
 */
import { Position } from '@xyflow/svelte';
import type { DiagramNodeData } from '@app-types/index';

/** Possible orientations. `'vertical'` is the default for legacy nodes. */
export type NodeOrientation = 'vertical' | 'horizontal';

/** Default applied when a node was created before this field existed
 *  (or when the toggle hasn't been set yet on a new node). */
export const DEFAULT_ORIENTATION: NodeOrientation = 'vertical';

/** Read the orientation off node data, normalizing unknown / missing
 *  values back to the default. Cheap enough to call inline. */
export function nodeOrientation(data: DiagramNodeData): NodeOrientation {
  return data.orientation === 'horizontal' ? 'horizontal' : 'vertical';
}

/** All four handle positions a diagram node needs to render.
 *
 *  Each node has a *primary* target/source pair on the orientation axis and
 *  an *alt* pair on the perpendicular axis. The primaries are the
 *  emphasized visible handles. The alts stay subtle (CSS), but they exist
 *  in the DOM so the user can connect across orientations — e.g. drag from
 *  a horizontal node's right side to a vertical node's top — without
 *  having to drop precisely on the small primary dot at the far edge. */
export interface NodeHandlePositions {
  /** Where the orientation-primary target handle sits. */
  primaryTarget: Position;
  /** Where the orientation-primary source handle sits. */
  primarySource: Position;
  /** Off-axis target handle position — invisible at rest, lights up while
   *  hovering the node or during a connection drag. */
  altTarget: Position;
  /** Off-axis source handle position. */
  altSource: Position;
}

/** Map an orientation to the `{primaryTarget, primarySource, altTarget,
 *  altSource}` handle positions a node component should render. */
export function handlePositions(orientation: NodeOrientation): NodeHandlePositions {
  if (orientation === 'horizontal') {
    return {
      primaryTarget: Position.Left,
      primarySource: Position.Right,
      altTarget: Position.Top,
      altSource: Position.Bottom,
    };
  }
  return {
    primaryTarget: Position.Top,
    primarySource: Position.Bottom,
    altTarget: Position.Left,
    altSource: Position.Right,
  };
}

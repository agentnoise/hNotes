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

/** Map an orientation to the `{target, source}` handle positions a node
 *  component should render. Cross-orientation connections still work
 *  because the diagram runs in `ConnectionMode.Loose`, where any handle
 *  can connect to any — there's no need for extra off-axis handles, which
 *  only made hit testing ambiguous in practice. */
export function handlePositions(orientation: NodeOrientation): {
  target: Position;
  source: Position;
} {
  return orientation === 'horizontal'
    ? { target: Position.Left, source: Position.Right }
    : { target: Position.Top, source: Position.Bottom };
}

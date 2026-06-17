/**
 * Mindmap layout utilities (§34 Workspace Mindmap).
 *
 * Pure, framework-free helpers that turn the file tree + backlink index into a
 * radial graph. Kept free of Svelte/runes so they can be unit-tested directly
 * (jsdom can't render Svelte 5 components, so the logic lives here).
 *
 * Pipeline:
 *   buildMindmapGraph(tree, rootName, collapsed) → { nodes, treeEdges }
 *   buildBacklinkEdges(noteContents, tree)       → backlink (cross-link) edges
 *   computeRadialLayout(nodes, treeEdges)        → { id → {x, y} } positions
 */

import type { FileNode } from '@app-types/index';
import { extractWikilinks, resolveWikilink } from './wikilinkResolver';

/** Synthetic id of the center node (the workspace root). */
export const MINDMAP_ROOT_ID = '__mindmap_root__';

/** Radius added per tree depth level, in Svelte Flow coordinate units. */
export const MINDMAP_RING_GAP = 260;

/** A node in the mindmap graph. `id` is the file path (or MINDMAP_ROOT_ID). */
export interface MindmapGraphNode {
  id: string;
  /** Display label (file/folder name with known extensions stripped). */
  name: string;
  /** Emoji icon to show in the node. */
  icon: string;
  isDir: boolean;
  /** Depth from the root (root = 0). */
  depth: number;
  /** True for a folder that has children (so a collapse affordance applies). */
  hasChildren: boolean;
  /** True when this folder's children are hidden. */
  collapsed: boolean;
}

/** An edge in the mindmap graph. `kind` distinguishes tree from backlink. */
export interface MindmapGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'tree' | 'backlink';
}

/** A computed 2D position for a node. */
export interface MindmapPosition {
  id: string;
  x: number;
  y: number;
}

const STRIPPABLE_EXTENSIONS = ['.md', '.hnotesdb', '.whiteboard', '.diagram'];

/** Strip a known file extension for display (e.g. "Tasks.hnotesdb" → "Tasks"). */
export function mindmapLabel(name: string): string {
  for (const ext of STRIPPABLE_EXTENSIONS) {
    if (name.endsWith(ext)) return name.slice(0, -ext.length);
  }
  return name;
}

/**
 * Resolve the emoji icon for a mindmap node based on file type.
 *
 * Note: `FileNode.icon` is no longer an emoji string post-§11 — it's an
 * IconMeta {color, glyph}. The mindmap continues to use emoji for now;
 * Phase 5 will swap mindmap nodes to use Tile + IconMeta like the tree.
 */
export function nodeIconFor(node: FileNode): string {
  if (node.is_dir) return node.overview_path ? '📂' : '📁';
  if (node.is_database) return '🗃️';
  if (node.is_whiteboard) return '🎨';
  if (node.is_diagram) return '🔀';
  return '📄';
}

/**
 * Flatten the file tree into mindmap nodes + tree edges, honoring the
 * `collapsed` set: a collapsed folder is included but its descendants are not.
 *
 * @param tree     - File tree nodes (top level).
 * @param rootName - Label for the center node (workspace name).
 * @param collapsed - Set of folder paths whose children are hidden.
 */
export function buildMindmapGraph(
  tree: FileNode[],
  rootName: string,
  collapsed: Set<string>,
): { nodes: MindmapGraphNode[]; treeEdges: MindmapGraphEdge[] } {
  const nodes: MindmapGraphNode[] = [
    {
      id: MINDMAP_ROOT_ID,
      name: rootName || 'Workspace',
      icon: '🏠',
      isDir: true,
      depth: 0,
      hasChildren: tree.length > 0,
      collapsed: false,
    },
  ];
  const treeEdges: MindmapGraphEdge[] = [];

  function walk(list: FileNode[], parentId: string, depth: number): void {
    for (const node of list) {
      const hasChildren = node.is_dir && !!node.children && node.children.length > 0;
      const isCollapsed = collapsed.has(node.path);
      nodes.push({
        id: node.path,
        name: mindmapLabel(node.name),
        icon: nodeIconFor(node),
        isDir: node.is_dir,
        depth,
        hasChildren,
        collapsed: isCollapsed,
      });
      treeEdges.push({
        id: `tree:${parentId}->${node.path}`,
        source: parentId,
        target: node.path,
        kind: 'tree',
      });
      if (hasChildren && !isCollapsed) {
        walk(node.children!, node.path, depth + 1);
      }
    }
  }

  walk(tree, MINDMAP_ROOT_ID, 1);
  return { nodes, treeEdges };
}

/**
 * Build dashed cross-link edges from note contents. For each note, every
 * resolvable `[[wikilink]]` to a different existing note becomes an edge.
 * Direction is source → target; duplicate (source, target) pairs are merged.
 *
 * @param noteContents - Loaded note bodies keyed by path.
 * @param tree         - File tree, used to resolve wikilink targets to paths.
 * @param presentIds   - Optional set of node ids currently in the graph;
 *                       edges touching a missing id are dropped (e.g. when the
 *                       target lives under a collapsed folder).
 */
export function buildBacklinkEdges(
  noteContents: { path: string; content: string }[],
  tree: FileNode[],
  presentIds?: Set<string>,
): MindmapGraphEdge[] {
  const edges: MindmapGraphEdge[] = [];
  const seen = new Set<string>();

  for (const { path, content } of noteContents) {
    if (presentIds && !presentIds.has(path)) continue;
    for (const link of extractWikilinks(content)) {
      const res = resolveWikilink(link, tree);
      if (!res || !res.exists || res.path === path) continue;
      if (presentIds && !presentIds.has(res.path)) continue;
      const key = `${path}=>${res.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({
        id: `backlink:${key}`,
        source: path,
        target: res.path,
        kind: 'backlink',
      });
    }
  }
  return edges;
}

/**
 * Radial tree layout. The root sits at the origin; each subtree is allotted an
 * angular wedge proportional to the number of leaves beneath it, and every node
 * is placed at `depth * MINDMAP_RING_GAP` along the midpoint angle of its wedge.
 *
 * Only tree edges define the hierarchy — backlink edges are ignored here.
 */
export function computeRadialLayout(
  nodes: MindmapGraphNode[],
  treeEdges: MindmapGraphEdge[],
): MindmapPosition[] {
  const childrenOf = new Map<string, string[]>();
  for (const edge of treeEdges) {
    const list = childrenOf.get(edge.source);
    if (list) list.push(edge.target);
    else childrenOf.set(edge.source, [edge.target]);
  }

  // Leaf count per node (a node with no visible children counts as one leaf).
  const leafCount = new Map<string, number>();
  function countLeaves(id: string): number {
    const children = childrenOf.get(id);
    if (!children || children.length === 0) {
      leafCount.set(id, 1);
      return 1;
    }
    let sum = 0;
    for (const child of children) sum += countLeaves(child);
    const total = Math.max(sum, 1);
    leafCount.set(id, total);
    return total;
  }

  const hasRoot = nodes.some((n) => n.id === MINDMAP_ROOT_ID);
  if (hasRoot) countLeaves(MINDMAP_ROOT_ID);

  const positions = new Map<string, { x: number; y: number }>();
  positions.set(MINDMAP_ROOT_ID, { x: 0, y: 0 });

  function assign(id: string, depth: number, a0: number, a1: number): void {
    const children = childrenOf.get(id);
    if (!children || children.length === 0) return;
    const total = leafCount.get(id) ?? 1;
    let cursor = a0;
    for (const child of children) {
      const frac = (leafCount.get(child) ?? 1) / total;
      const span = (a1 - a0) * frac;
      const mid = cursor + span / 2;
      const radius = depth * MINDMAP_RING_GAP;
      positions.set(child, {
        x: radius * Math.cos(mid),
        y: radius * Math.sin(mid),
      });
      assign(child, depth + 1, cursor, cursor + span);
      cursor += span;
    }
  }

  if (hasRoot) assign(MINDMAP_ROOT_ID, 1, 0, Math.PI * 2);

  // Emit positions in node order; fall back to origin for any unplaced node.
  return nodes.map((n) => {
    const p = positions.get(n.id) ?? { x: 0, y: 0 };
    return { id: n.id, x: p.x, y: p.y };
  });
}

/**
 * Collect all markdown note paths from the tree (for backlink scanning).
 * Mirrors backlinks.svelte.ts — only `.md` files contain wikilink syntax.
 */
export function collectNotePaths(tree: FileNode[]): string[] {
  const paths: string[] = [];
  function collect(list: FileNode[]): void {
    for (const node of list) {
      if (!node.is_dir && node.path.endsWith('.md')) paths.push(node.path);
      if (node.is_dir && node.children) collect(node.children);
    }
  }
  collect(tree);
  return paths;
}

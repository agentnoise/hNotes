/**
 * Global graph utilities (§66 Global Graph View).
 *
 * Pure, framework-free helpers that turn the file tree + note contents into a
 * vault-wide directed graph (nodes = notes, edges = [[wikilinks]]) and run a
 * force-directed layout over it. Kept free of Svelte/runes so the logic can be
 * unit-tested directly (jsdom can't render Svelte 5 components).
 *
 * Pipeline:
 *   buildGraphData(tree, noteContents) → { nodes, edges }
 *   seedLayout(nodes)                  → deterministic initial positions
 *   stepForces(nodes, edges, params)   → advance the simulation one tick
 *   localSubgraph(nodes, edges, id, n) → N-hop neighborhood around a node
 */

import type { FileNode } from '@app-types/index';
import { extractWikilinks, resolveWikilink, noteNameFromPath } from './wikilinkResolver';
import { extractTags } from './frontmatter';

/** A node in the global graph. `id` is the note's file path. */
export interface GraphNode {
  /** File path (unique id). */
  id: string;
  /** Display name (file name without .md). */
  name: string;
  /** Parent folder path ('' for root-level notes). */
  folder: string;
  /** Tags declared in the note's frontmatter (lower-cased). */
  tags: string[];
  /** Total link degree (in + out), used for node sizing. */
  degree: number;
  /** Current simulation position + velocity. */
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** A directed wikilink edge between two notes (by path). */
export interface GraphEdge {
  source: string;
  target: string;
}

/** The assembled graph. */
export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** Tunable force-simulation parameters. */
export interface ForceParams {
  /** Repulsion strength between every node pair (Coulomb-like). */
  repulsion: number;
  /** Spring stiffness pulling linked nodes together. */
  linkStrength: number;
  /** Natural rest length of an edge spring. */
  linkDistance: number;
  /** Pull toward the origin so disconnected clusters don't drift away. */
  gravity: number;
  /** Velocity damping per tick (0–1); lower = settles faster. */
  damping: number;
}

/** Sensible defaults for a mid-sized vault. */
export const DEFAULT_FORCE_PARAMS: ForceParams = {
  repulsion: 2000,
  linkStrength: 0.02,
  linkDistance: 90,
  gravity: 0.015,
  damping: 0.82,
};

const NOTE_EXT = '.md';

/** Parent folder of a path ('' when the note sits at the root). */
export function folderOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx <= 0 ? '' : path.slice(0, idx);
}

/**
 * Build the vault-wide graph from the tree and each note's content.
 *
 * Nodes are every `.md` note in the tree. Edges are the resolved
 * `[[wikilinks]]` found in each note's content (directional, deduped, and only
 * to notes that also exist as nodes). Node degree counts both directions.
 */
export function buildGraphData(
  tree: FileNode[],
  noteContents: { path: string; content: string }[],
): GraphData {
  const notePaths = collectNotePaths(tree);
  const present = new Set(notePaths);

  const contentByPath = new Map<string, string>();
  for (const { path, content } of noteContents) contentByPath.set(path, content);

  const nodes: GraphNode[] = notePaths.map((path) => ({
    id: path,
    name: noteNameFromPath(path),
    folder: folderOf(path),
    tags: extractTags(contentByPath.get(path) ?? '').map((t) => t.toLowerCase()),
    degree: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  }));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const { path, content } of noteContents) {
    if (!present.has(path)) continue;
    for (const link of extractWikilinks(content)) {
      const res = resolveWikilink(link, tree);
      if (!res || !res.exists || res.path === path) continue;
      if (!present.has(res.path)) continue;
      const key = `${path}=>${res.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: path, target: res.path });
      const s = nodeById.get(path);
      const t = nodeById.get(res.path);
      if (s) s.degree++;
      if (t) t.degree++;
    }
  }

  return { nodes, edges };
}

/** What to show of a graph. */
export interface GraphView {
  /** Only the notes within `depth` links of this one. */
  focus: string | null;
  depth: number;
  /** '' = all folders. */
  folder: string;
  /** '' = all tags. */
  tag?: string;
  hideOrphans: boolean;
}

/** The part of the graph a view shows. */
export function visibleGraph(data: GraphData, view: GraphView): GraphData {
  const { focus, folder, tag } = view;
  const near = focus && data.nodes.some((n) => n.id === focus) ? localSubgraph(data, focus, view.depth) : data;
  const nodes = near.nodes.filter(
    (n) =>
      (!folder || n.folder === folder) && (!tag || n.tags.includes(tag)) && !(view.hideOrphans && isOrphan(n)),
  );
  const keep = new Set(nodes.map((n) => n.id));
  return { nodes, edges: near.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
}

/** A tag and the notes that have it. */
export interface IndexEntry {
  tag: string;
  notes: GraphNode[];
}

/** Every tag from A to Z, each with its notes: by folder, then by name. */
export function indexEntries(nodes: GraphNode[]): IndexEntry[] {
  const byTag = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    for (const tag of new Set(node.tags)) {
      const notes = byTag.get(tag);
      if (notes) notes.push(node);
      else byTag.set(tag, [node]);
    }
  }
  return [...byTag]
    .map(([tag, notes]) => ({
      tag,
      notes: notes.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

/** True when a node has no links (an orphan). */
export function isOrphan(node: GraphNode): boolean {
  return node.degree === 0;
}

/**
 * Give each node a deterministic starting position on a phyllotaxis spiral,
 * so the layout is reproducible (important for tests) and starts spread out
 * rather than all stacked at the origin.
 */
export function seedLayout(nodes: GraphNode[]): void {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < nodes.length; i++) {
    const radius = 24 * Math.sqrt(i + 1);
    const angle = i * golden;
    nodes[i].x = radius * Math.cos(angle);
    nodes[i].y = radius * Math.sin(angle);
    nodes[i].vx = 0;
    nodes[i].vy = 0;
  }
}

/**
 * Advance the simulation by one tick, mutating node positions in place.
 * O(n²) pairwise repulsion + O(e) spring attraction — fine for the capped node
 * counts we render; a web worker / Barnes-Hut is a phase-2 concern.
 */
export function stepForces(
  nodes: GraphNode[],
  edges: GraphEdge[],
  params: ForceParams = DEFAULT_FORCE_PARAMS,
): void {
  const n = nodes.length;
  if (n === 0) return;

  // Pairwise repulsion.
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < n; j++) {
      const b = nodes[j];
      let dx = a.x - b.x;
      let dy = a.y - b.y;
      let distSq = dx * dx + dy * dy;
      if (distSq < 0.01) {
        // Coincident nodes: nudge apart deterministically.
        dx = (i - j) * 0.1 + 0.01;
        dy = (j - i) * 0.1 + 0.01;
        distSq = dx * dx + dy * dy;
      }
      const dist = Math.sqrt(distSq);
      const force = params.repulsion / distSq;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));

  // Spring attraction along edges.
  for (const edge of edges) {
    const s = byId.get(edge.source);
    const t = byId.get(edge.target);
    if (!s || !t) continue;
    const dx = t.x - s.x;
    const dy = t.y - s.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
    const displacement = dist - params.linkDistance;
    const force = displacement * params.linkStrength;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    s.vx += fx;
    s.vy += fy;
    t.vx -= fx;
    t.vy -= fy;
  }

  // Gravity toward the origin + integrate with damping.
  for (const node of nodes) {
    node.vx -= node.x * params.gravity;
    node.vy -= node.y * params.gravity;
    node.vx *= params.damping;
    node.vy *= params.damping;
    node.x += node.vx;
    node.y += node.vy;
  }
}

/** Map of node id → set of directly-connected node ids (both directions). */
export function buildAdjacency(edges: GraphEdge[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    let set = adj.get(a);
    if (!set) {
      set = new Set();
      adj.set(a, set);
    }
    set.add(b);
  };
  for (const e of edges) {
    add(e.source, e.target);
    add(e.target, e.source);
  }
  return adj;
}

/**
 * Return the set of node ids within `depth` hops of `rootId` (inclusive).
 * Used for "local graph" mode. Depth 0 = just the root.
 */
export function nHopNeighborhood(
  edges: GraphEdge[],
  rootId: string,
  depth: number,
): Set<string> {
  const adj = buildAdjacency(edges);
  const visited = new Set<string>([rootId]);
  let frontier: string[] = [rootId];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return visited;
}

/**
 * Restrict a graph to the N-hop neighborhood of a focus node.
 * Edges are kept only when both endpoints survive.
 */
export function localSubgraph(
  data: GraphData,
  focusId: string,
  depth: number,
): GraphData {
  const keep = nHopNeighborhood(data.edges, focusId, depth);
  return {
    nodes: data.nodes.filter((n) => keep.has(n.id)),
    edges: data.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}

/**
 * Collect every `.md` note path from the tree (depth-first).
 * Mirrors the backlinks collector — only markdown notes carry
 * wikilink syntax, so databases/whiteboards are excluded.
 */
export function collectNotePaths(tree: FileNode[]): string[] {
  const paths: string[] = [];
  const walk = (nodes: FileNode[]) => {
    for (const node of nodes) {
      if (!node.is_dir && node.path.endsWith(NOTE_EXT)) paths.push(node.path);
      if (node.is_dir && node.children) walk(node.children);
    }
  };
  walk(tree);
  return paths;
}

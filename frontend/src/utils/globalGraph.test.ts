/**
 * Tests for §66 Global Graph View pure helpers.
 */
import { describe, it, expect } from 'vitest';
import {
  buildGraphData,
  folderOf,
  isOrphan,
  seedLayout,
  stepForces,
  buildAdjacency,
  nHopNeighborhood,
  localSubgraph,
  collectNotePaths,
  visibleGraph,
  indexEntries,
  DEFAULT_FORCE_PARAMS,
  type GraphNode,
} from './globalGraph';
import type { FileNode } from '@app-types/index';

function file(path: string): FileNode {
  return { name: path.split('/').pop() ?? path, path, is_dir: false } as FileNode;
}
function dir(path: string, children: FileNode[]): FileNode {
  return { name: path.split('/').pop() ?? path, path, is_dir: true, children } as FileNode;
}

const tree: FileNode[] = [
  file('A.md'),
  file('B.md'),
  dir('sub', [file('sub/C.md'), file('sub/D.md')]),
  file('data.hnotesdb'), // non-note, must be ignored
];

const contents = [
  { path: 'A.md', content: 'Links to [[B]] and [[sub/C]].' },
  { path: 'B.md', content: 'Back to [[A]].' },
  { path: 'sub/C.md', content: 'No links here.' },
  { path: 'sub/D.md', content: 'Orphan-ish [[Nonexistent]] link.' },
];

describe('folderOf', () => {
  it('returns the parent folder or empty for root notes', () => {
    expect(folderOf('A.md')).toBe('');
    expect(folderOf('sub/C.md')).toBe('sub');
    expect(folderOf('a/b/c.md')).toBe('a/b');
  });
});

describe('collectNotePaths', () => {
  it('collects only .md notes, recursively, skipping databases', () => {
    expect(collectNotePaths(tree).sort()).toEqual(['A.md', 'B.md', 'sub/C.md', 'sub/D.md']);
  });
});

describe('buildGraphData', () => {
  it('creates a node per note and directed edges for resolved wikilinks', () => {
    const { nodes, edges } = buildGraphData(tree, contents);
    expect(nodes.map((n) => n.id).sort()).toEqual(['A.md', 'B.md', 'sub/C.md', 'sub/D.md']);
    // A→B, A→sub/C, B→A. D's [[Nonexistent]] resolves to nothing → no edge.
    const pairs = edges.map((e) => `${e.source}->${e.target}`).sort();
    expect(pairs).toEqual(['A.md->B.md', 'A.md->sub/C.md', 'B.md->A.md']);
  });

  it('counts degree in both directions', () => {
    const { nodes } = buildGraphData(tree, contents);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(byId.get('A.md')!.degree).toBe(3); // out: B, C ; in: B
    expect(byId.get('B.md')!.degree).toBe(2); // out: A ; in: A
    expect(byId.get('sub/C.md')!.degree).toBe(1); // in: A
    expect(byId.get('sub/D.md')!.degree).toBe(0); // orphan
  });

  it('dedupes repeated links between the same pair', () => {
    const { edges } = buildGraphData(
      [file('A.md'), file('B.md')],
      [{ path: 'A.md', content: '[[B]] [[B]] [[B]]' }],
    );
    expect(edges).toHaveLength(1);
  });

  it('marks unlinked notes as orphans', () => {
    const { nodes } = buildGraphData(tree, contents);
    const d = nodes.find((n) => n.id === 'sub/D.md')!;
    expect(isOrphan(d)).toBe(true);
    const a = nodes.find((n) => n.id === 'A.md')!;
    expect(isOrphan(a)).toBe(false);
  });

  it('extracts frontmatter tags onto nodes (lower-cased)', () => {
    const { nodes } = buildGraphData(
      [file('A.md')],
      [{ path: 'A.md', content: '---\ntags: [Work, Idea]\n---\nbody' }],
    );
    expect(nodes[0].tags.sort()).toEqual(['idea', 'work']);
  });
});

describe('adjacency + neighborhoods', () => {
  const { edges } = buildGraphData(tree, contents);

  it('builds an undirected adjacency map', () => {
    const adj = buildAdjacency(edges);
    expect([...(adj.get('A.md') ?? [])].sort()).toEqual(['B.md', 'sub/C.md']);
    expect([...(adj.get('B.md') ?? [])].sort()).toEqual(['A.md']);
  });

  it('nHopNeighborhood grows with depth', () => {
    expect([...nHopNeighborhood(edges, 'sub/C.md', 0)]).toEqual(['sub/C.md']);
    expect([...nHopNeighborhood(edges, 'sub/C.md', 1)].sort()).toEqual(['A.md', 'sub/C.md']);
    expect([...nHopNeighborhood(edges, 'sub/C.md', 2).values()].sort()).toEqual([
      'A.md',
      'B.md',
      'sub/C.md',
    ]);
  });

  it('localSubgraph keeps only in-neighborhood nodes and internal edges', () => {
    const data = buildGraphData(tree, contents);
    const local = localSubgraph(data, 'sub/C.md', 1);
    expect(local.nodes.map((n) => n.id).sort()).toEqual(['A.md', 'sub/C.md']);
    // Edge A→sub/C survives; A→B and B→A are dropped (B excluded).
    expect(local.edges.map((e) => `${e.source}->${e.target}`)).toEqual(['A.md->sub/C.md']);
  });
});

describe('force simulation', () => {
  it('seedLayout spreads nodes deterministically off the origin', () => {
    const nodes: GraphNode[] = buildGraphData(tree, contents).nodes;
    seedLayout(nodes);
    // No two seeded nodes share a position.
    const keys = new Set(nodes.map((n) => `${n.x.toFixed(3)},${n.y.toFixed(3)}`));
    expect(keys.size).toBe(nodes.length);
    // Deterministic: re-seeding yields identical coordinates.
    const x0 = nodes[1].x;
    seedLayout(nodes);
    expect(nodes[1].x).toBe(x0);
  });

  it('stepForces pushes two unconnected nodes apart', () => {
    const nodes: GraphNode[] = [
      { id: 'a', name: 'a', folder: '', tags: [], degree: 0, x: 1, y: 0, vx: 0, vy: 0 },
      { id: 'b', name: 'b', folder: '', tags: [], degree: 0, x: -1, y: 0, vx: 0, vy: 0 },
    ];
    const before = Math.abs(nodes[0].x - nodes[1].x);
    stepForces(nodes, [], DEFAULT_FORCE_PARAMS);
    const after = Math.abs(nodes[0].x - nodes[1].x);
    expect(after).toBeGreaterThan(before);
  });

  it('stepForces settles a linked pair toward the rest length', () => {
    const params = { ...DEFAULT_FORCE_PARAMS };
    const nodes: GraphNode[] = [
      { id: 'a', name: 'a', folder: '', tags: [], degree: 1, x: -400, y: 0, vx: 0, vy: 0 },
      { id: 'b', name: 'b', folder: '', tags: [], degree: 1, x: 400, y: 0, vx: 0, vy: 0 },
    ];
    const edges = [{ source: 'a', target: 'b' }];
    const start = Math.abs(nodes[0].x - nodes[1].x);
    for (let i = 0; i < 400; i++) stepForces(nodes, edges, params);
    const end = Math.abs(nodes[0].x - nodes[1].x);
    // Far-apart linked nodes are pulled much closer together.
    expect(end).toBeLessThan(start);
    expect(Number.isFinite(end)).toBe(true);
  });

  it('handles an empty node set without throwing', () => {
    expect(() => stepForces([], [], DEFAULT_FORCE_PARAMS)).not.toThrow();
  });
});

describe('visibleGraph', () => {
  const data = buildGraphData(tree, [
    ...contents.slice(0, 3),
    { path: 'sub/D.md', content: '---\ntags: [Wood, tools]\n---\nAlone.' },
  ]);
  const all = { focus: null, depth: 1, folder: '', hideOrphans: false };
  const ids = (view: Parameters<typeof visibleGraph>[1]) => visibleGraph(data, view).nodes.map((n) => n.id);

  it('shows everything without choices', () => {
    expect(visibleGraph(data, all)).toEqual(data);
  });
  it('filters by folder, tag and links, and drops links to hidden notes', () => {
    expect(ids({ ...all, folder: 'sub' })).toEqual(['sub/C.md', 'sub/D.md']);
    expect(visibleGraph(data, { ...all, folder: 'sub' }).edges).toEqual([]);
    expect(ids({ ...all, tag: 'wood' })).toEqual(['sub/D.md']);
    expect(ids({ ...all, hideOrphans: true })).not.toContain('sub/D.md');
  });
  it('keeps to what is near the focus, and ignores a focus that is gone', () => {
    expect(ids({ ...all, focus: 'B.md' })).toEqual(['A.md', 'B.md']);
    expect(ids({ ...all, focus: 'B.md', depth: 2 })).toEqual(['A.md', 'B.md', 'sub/C.md']);
    expect(ids({ ...all, focus: 'gone.md' })).toHaveLength(4);
  });
});

describe('indexEntries', () => {
  it('lists tags from A to Z with their notes by folder and name', () => {
    const { nodes } = buildGraphData(tree, [
      { path: 'B.md', content: '---\ntags: [wood, Wood]\n---\n' },
      { path: 'A.md', content: '---\ntags: [wood]\n---\n' },
      { path: 'sub/C.md', content: '---\ntags: [bread, wood]\n---\n' },
    ]);
    expect(indexEntries(nodes).map((e) => [e.tag, e.notes.map((n) => n.id)])).toEqual([
      ['bread', ['sub/C.md']],
      ['wood', ['A.md', 'B.md', 'sub/C.md']],
    ]);
  });
});

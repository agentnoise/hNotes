import { describe, it, expect } from 'vitest';
import {
  MINDMAP_ROOT_ID,
  MINDMAP_RING_GAP,
  mindmapLabel,
  nodeIconFor,
  buildMindmapGraph,
  buildBacklinkEdges,
  computeRadialLayout,
  collectNotePaths,
} from './mindmapLayout';
import type { FileNode } from '@app-types/index';

function file(path: string, extra: Partial<FileNode> = {}): FileNode {
  const name = path.split('/').pop() ?? path;
  return { name, path, is_dir: false, children: null, ...extra };
}
function dir(path: string, children: FileNode[], extra: Partial<FileNode> = {}): FileNode {
  const name = path.split('/').pop() ?? path;
  return { name, path, is_dir: true, children, ...extra };
}

describe('mindmapLabel', () => {
  it('strips known extensions', () => {
    expect(mindmapLabel('Tasks.md')).toBe('Tasks');
    expect(mindmapLabel('Tracker.hnotesdb')).toBe('Tracker');
    expect(mindmapLabel('Board.whiteboard')).toBe('Board');
    expect(mindmapLabel('Flow.diagram')).toBe('Flow');
  });
  it('leaves folder names and unknown extensions intact', () => {
    expect(mindmapLabel('projects')).toBe('projects');
    expect(mindmapLabel('image.png')).toBe('image.png');
  });
});

describe('nodeIconFor', () => {
  it('prefers a custom icon', () => {
    expect(nodeIconFor(file('a.md', { icon: '🎯' }))).toBe('🎯');
    expect(nodeIconFor(dir('d', [], { icon: '⭐' }))).toBe('⭐');
  });
  it('falls back by kind', () => {
    expect(nodeIconFor(file('a.md'))).toBe('📄');
    expect(nodeIconFor(file('a.hnotesdb', { is_database: true }))).toBe('🗃️');
    expect(nodeIconFor(file('a.whiteboard', { is_whiteboard: true }))).toBe('🎨');
    expect(nodeIconFor(file('a.diagram', { is_diagram: true }))).toBe('🔀');
    expect(nodeIconFor(dir('d', []))).toBe('📁');
    expect(nodeIconFor(dir('d', [], { overview_path: 'd/.d.md' }))).toBe('📂');
  });
});

describe('buildMindmapGraph', () => {
  const tree: FileNode[] = [
    dir('projects', [file('projects/a.md'), file('projects/b.md')]),
    file('readme.md'),
  ];

  it('always includes a root node at depth 0', () => {
    const { nodes } = buildMindmapGraph(tree, 'MyNotes', new Set());
    const root = nodes.find((n) => n.id === MINDMAP_ROOT_ID)!;
    expect(root).toBeDefined();
    expect(root.name).toBe('MyNotes');
    expect(root.depth).toBe(0);
    expect(root.isDir).toBe(true);
  });

  it('uses a default root name when blank', () => {
    const { nodes } = buildMindmapGraph([], '', new Set());
    expect(nodes[0].name).toBe('Workspace');
  });

  it('emits a tree edge from root to each top-level node', () => {
    const { treeEdges } = buildMindmapGraph(tree, 'MyNotes', new Set());
    const fromRoot = treeEdges.filter((e) => e.source === MINDMAP_ROOT_ID);
    expect(fromRoot.map((e) => e.target).sort()).toEqual(['projects', 'readme.md']);
    expect(fromRoot.every((e) => e.kind === 'tree')).toBe(true);
  });

  it('recurses into expanded folders', () => {
    const { nodes } = buildMindmapGraph(tree, 'MyNotes', new Set());
    expect(nodes.map((n) => n.id)).toContain('projects/a.md');
    expect(nodes.map((n) => n.id)).toContain('projects/b.md');
  });

  it('hides children of a collapsed folder but keeps the folder', () => {
    const { nodes, treeEdges } = buildMindmapGraph(tree, 'MyNotes', new Set(['projects']));
    const ids = nodes.map((n) => n.id);
    expect(ids).toContain('projects');
    expect(ids).not.toContain('projects/a.md');
    expect(ids).not.toContain('projects/b.md');
    const projectsNode = nodes.find((n) => n.id === 'projects')!;
    expect(projectsNode.collapsed).toBe(true);
    expect(projectsNode.hasChildren).toBe(true);
    expect(treeEdges.some((e) => e.source === 'projects')).toBe(false);
  });
});

describe('buildBacklinkEdges', () => {
  const tree: FileNode[] = [file('a.md'), file('b.md'), file('c.md')];

  it('creates a directed edge for a resolvable wikilink', () => {
    const edges = buildBacklinkEdges([{ path: 'a.md', content: 'see [[b]]' }], tree);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: 'a.md', target: 'b.md', kind: 'backlink' });
  });

  it('ignores self-links and unresolved links', () => {
    const edges = buildBacklinkEdges(
      [{ path: 'a.md', content: '[[a]] and [[does-not-exist]]' }],
      tree,
    );
    expect(edges).toHaveLength(0);
  });

  it('dedupes repeated (source,target) pairs', () => {
    const edges = buildBacklinkEdges([{ path: 'a.md', content: '[[b]] [[b]] [[b]]' }], tree);
    expect(edges).toHaveLength(1);
  });

  it('drops edges whose endpoints are not present (collapsed)', () => {
    const present = new Set(['a.md', 'c.md']); // b.md hidden
    const edges = buildBacklinkEdges([{ path: 'a.md', content: '[[b]] [[c]]' }], tree, present);
    expect(edges.map((e) => e.target)).toEqual(['c.md']);
  });
});

describe('computeRadialLayout', () => {
  it('places the root at the origin', () => {
    const { nodes, treeEdges } = buildMindmapGraph([file('a.md')], 'W', new Set());
    const pos = computeRadialLayout(nodes, treeEdges);
    const root = pos.find((p) => p.id === MINDMAP_ROOT_ID)!;
    expect(root.x).toBeCloseTo(0);
    expect(root.y).toBeCloseTo(0);
  });

  it('places depth-1 nodes one ring out from the origin', () => {
    const tree: FileNode[] = [file('a.md'), file('b.md')];
    const { nodes, treeEdges } = buildMindmapGraph(tree, 'W', new Set());
    const pos = computeRadialLayout(nodes, treeEdges);
    for (const id of ['a.md', 'b.md']) {
      const p = pos.find((q) => q.id === id)!;
      const r = Math.hypot(p.x, p.y);
      expect(r).toBeCloseTo(MINDMAP_RING_GAP, 5);
    }
  });

  it('places deeper nodes on further rings', () => {
    const tree: FileNode[] = [dir('d', [file('d/x.md')])];
    const { nodes, treeEdges } = buildMindmapGraph(tree, 'W', new Set());
    const pos = computeRadialLayout(nodes, treeEdges);
    const child = pos.find((p) => p.id === 'd/x.md')!;
    expect(Math.hypot(child.x, child.y)).toBeCloseTo(2 * MINDMAP_RING_GAP, 5);
  });

  it('returns a position for every node', () => {
    const tree: FileNode[] = [dir('d', [file('d/x.md')]), file('y.md')];
    const { nodes, treeEdges } = buildMindmapGraph(tree, 'W', new Set());
    const pos = computeRadialLayout(nodes, treeEdges);
    expect(pos.map((p) => p.id).sort()).toEqual(nodes.map((n) => n.id).sort());
  });
});

describe('collectNotePaths', () => {
  it('collects only .md files, recursively', () => {
    const tree: FileNode[] = [
      dir('p', [file('p/a.md'), file('p/data.hnotesdb', { is_database: true })]),
      file('b.md'),
      file('board.whiteboard', { is_whiteboard: true }),
    ];
    expect(collectNotePaths(tree).sort()).toEqual(['b.md', 'p/a.md']);
  });
});

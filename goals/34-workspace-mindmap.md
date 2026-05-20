# Goal 34: Workspace Mindmap

**Section:** §34
**Depends on:** File tree, backlink index, diagram editor (Svelte Flow)
**Blocks:** None

## Objective

Add a radial mindmap view of the workspace file tree enriched with backlink cross-links. Available via a toolbar button, not a separate file type. Ephemeral — no `.mindmap` file saved.

## Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Canvas rendering | `@xyflow/svelte` (existing) | Node/edge canvas |
| Layout algorithm | Pure TypeScript | Radial position computation |
| Data source | File tree store + backlink index (existing) | Tree structure + cross-links |
| UI | Svelte 5 component | Modal overlay |

## No Backend Changes

Mindmap data is derived entirely from existing frontend stores (file tree + backlinks). No new API endpoints.

## Sub-Goals

### 34A: Layout algorithm
- [ ] Create `frontend/src/utils/mindmapLayout.ts`
  - `computeRadialLayout(nodes, edges): MindmapLayoutResult`
  - Root node at center, top-level children at fixed angular intervals
  - Recursive: each subtree gets an angular sector proportional to its leaf count
  - Return: node positions `{ x, y }`, edge list with types (`tree` | `backlink`)
  - Support collapse/expand: collapsed nodes hide children, recompute layout
- [ ] Create `frontend/src/utils/mindmapLayout.test.ts`
  - Single root + children, multi-level tree, collapsed subtrees, backlink edges

### 34B: Mindmap store
- [ ] Create `frontend/src/stores/mindmap.svelte.ts`
  - `isOpen` — whether the overlay is visible
  - `openMindmap()` / `closeMindmap()`
  - `getTreeData()` — derive from `getFileTree()` (file tree store)
  - `getBacklinkEdges()` — derive from backlink index
  - `collapsedNodes: Set<string>` — which folder nodes are collapsed
  - `toggleCollapse(nodeId)` — expand/collapse a subtree
  - `layout` — derived from tree data + collapsed nodes + backlinks via `computeRadialLayout`

### 34C: MindmapNode component
- [ ] Create `frontend/src/components/mindmap/MindmapNode.svelte`
  - Custom Svelte Flow node type
  - Shows: file's custom icon (emoji) + truncated name (max ~20 chars)
  - Folders: expand/collapse indicator (+ / −)
  - Styling: compact (smaller than diagram nodes), rounded rect
  - Double-click: open file in editor (calls `openTab`)
  - Click folder: toggle collapse
  - CSS custom properties for theming

### 34D: MindmapEdge component
- [ ] Create `frontend/src/components/mindmap/MindmapEdge.svelte`
  - Custom Svelte Flow edge type
  - Tree edges: solid line, `var(--color-border-primary)`
  - Backlink edges: dashed line, lighter color (`var(--color-text-tertiary)`)
  - Animated: `animated: true` for backlink edges (subtle flow animation)

### 34E: MindmapOverlay component
- [ ] Create `frontend/src/components/mindmap/MindmapOverlay.svelte`
  - Full-screen modal overlay (like settings modal pattern)
  - Svelte Flow canvas centered on root node
  - Toolbar: close button, legend (tree vs backlink edge styles), zoom-to-fit
  - Registers `MindmapNode` and `MindmapEdge` as custom node/edge types
  - Passes layout data from mindmap store
  - Click-outside or Escape to close
  - Auto-recompute layout when file tree changes (reactive `$effect`)

### 34F: Toolbar button
- [ ] Add mindmap icon button to main toolbar
  - Icon: 🧠 or similar
  - Calls `openMindmap()` from mindmap store
  - Active state when overlay is open
  - Follows existing toolbar button styling

### 34G: Tests
- [ ] Create `frontend/src/utils/mindmapLayout.test.ts` (covered in 34A)
- [ ] Create `frontend/src/stores/mindmap.test.ts`
  - Open/close, collapse/expand, layout derivation
- [ ] Verify `npx svelte-check --threshold error` passes
- [ ] Verify `npx vitest run` passes

## Verification
- [ ] Click toolbar button → mindmap overlay opens
- [ ] Root node in center, tree structure radiates outward
- [ ] Click folder node → subtree collapses/expands
- [ ] Backlink edges appear as dashed lines between linked files
- [ ] Double-click file node → opens in editor tab
- [ ] Escape or close button → overlay closes
- [ ] Switch workspace → mindmap updates for new workspace

## Version Target
- Frontend: v0.23.0 (new feature)
- Backend: no change
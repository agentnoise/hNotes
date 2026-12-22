# Global Graph View (§66)

A full-screen, force-directed graph of the whole vault: every `.md` note is a node
(sized by link degree), every `[[wikilink]]` is a directional edge. A single surface
to see the shape of your knowledge and navigate by structure. It **superseded and
replaced the §34 workspace mindmap** (the old radial Svelte-Flow overlay), which was
removed.

Distinct from the per-note radial mindmap it replaced, and from the Fabric.js
whiteboard: the graph is a *generated, view-only* surface — you navigate and filter,
you don't edit notes or links from it.

## Opening it

- **Sidebar**: the **Graph** button in the `AppShell` bottom nav (Waypoints icon),
  disabled when no workspace is active.
- **Command palette**: `Open Global Graph` (⌘/) — id `view.graph`.
- **Slash command**: the same command is bridged into the editor `/` menu.

Rendered as a full-screen overlay (like the removed mindmap was), toggled via
`globalGraph.svelte:isOpen`; it has no URL route.

## Interaction

- **Click a node** → opens that note (and closes the graph).
- **Hover a node** → highlights its immediate neighborhood; the rest dims.
- **Drag a node** → repositions it (the sim relaxes neighbors around the drag).
- **Double-click a node** → enters **local graph** mode focused on that note.
- **Scroll** → zoom (anchored at the cursor); **drag the background** → pan.
- **Esc** → close.

Edges are drawn with a small arrowhead near the target to show link direction.
Labels show for matches/hovered/neighbor nodes always, and for all nodes once
zoomed in past a threshold.

## Controls (left rail)

- **Search** — highlights notes whose name contains the query (amber fill).
- **Folder** — restrict to notes in one folder.
- **Tag** — restrict to notes carrying a frontmatter tag.
- **Hide orphans** — drop notes with no links.
- **Local graph** — when focused (via double-click), shows only the N-hop
  neighborhood around the focus note; a **depth** slider sets N (1–5), and a link
  returns to the whole vault.
- **Repulsion** / **Link distance** sliders — tune the force layout live.
- A count of visible notes · links.

## Architecture

- **Data** — `@utils/globalGraph.ts` is a pure, framework-free, unit-tested engine:
  - `buildGraphData(tree, noteContents)` → `{ nodes, edges }`. Nodes are every `.md`
    note (id = path, name, folder, frontmatter tags, degree). Edges are the resolved,
    deduped `[[wikilinks]]` (via `resolveWikilink`), directional, only between notes
    that both exist. Degree counts both directions.
  - `seedLayout` (deterministic phyllotaxis-spiral seed), `stepForces` (velocity-Verlet
    sim: pairwise repulsion + edge springs + origin gravity + damping),
    `buildAdjacency`, `nHopNeighborhood`, `localSubgraph`, `folderOf`, `isOrphan`,
    `collectNotePaths`, `DEFAULT_FORCE_PARAMS`.
- **Store** — `@stores/globalGraph.svelte.ts` holds open state, an async `rebuild()`
  (loads every note once — the same per-note scan the backlinks panel uses — then calls
  `buildGraphData`), and all view-control state. Nothing is persisted; the graph
  rebuilds on open or on the explicit **rebuild** button.
- **Render** — `components/graph/GlobalGraphOverlay.svelte` draws to a plain `<canvas>`
  with a `requestAnimationFrame` force loop (cools via a decaying `alpha`), device-pixel-ratio
  scaled for crispness. It keeps a live copy of the sim nodes separate from the store's
  originals so filtering never disturbs positions. Deliberately **not** built on Fabric
  or Svelte Flow. Lazy-loaded in `App.svelte` behind `isGraphOpen()`.

There is **no backend** for this feature — it is built entirely from the file tree and
per-note content the frontend already loads.

## Acceptance

- Open the graph → notes and their wikilinks render; clicking a node opens it.
- A new `[[link]]` appears as an edge after save + rebuild.
- Filter by tag/folder narrows the graph; the orphan toggle hides unlinked notes.
- Local graph around a note shows only its N-hop neighborhood.

## Deferred (phase 2)

- Web-worker layout + Barnes-Hut for very large vaults.
- Node clustering / folder aggregation at scale.
- Additional edge types (tags, §64 connectors).

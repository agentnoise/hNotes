# Mermaid Diagrams

Author diagrams as plain text in a ```` ```mermaid ```` fenced code block; the
diagram renders live below the source (§52, Phase 2). Mermaid covers flowcharts,
sequence, class, ER, state, Gantt, mindmaps, pie, and more — all as text inside
the `.md` file.

## Syntax

A fenced code block with the `mermaid` info string:

````
```mermaid
graph TD
  A[Start] --> B{Decision}
  B -->|Yes| C[Continue]
  B -->|No| D[Stop]
```
````

See [mermaid.js.org](https://mermaid.js.org) for the full diagram-type syntax.

## How to insert

Use the **`/Mermaid Diagram`** slash command (seeds a 3-node flowchart), or type
a ```` ```mermaid ```` fence. Edit the source in the code block; the rendered
diagram below updates (debounced ~250ms).

## Behaviour

- **Lazy-loaded**: the Mermaid library (~126KB gz) loads only the first time a
  diagram renders, in its own bundle chunk.
- **Theme-aware**: diagrams render with Mermaid's `dark` theme on dark themes and
  `default` on light, and re-render when you switch themes.
- **Safe**: rendered with `securityLevel: 'strict'`, so Mermaid sanitizes the
  SVG it produces.
- **Errors**: a syntax error shows an inline red message instead of breaking the
  note; fix the source and it re-renders.
- Plain markdown — no separate file kind, no API changes.

## v1 limits

- No Mermaid Live Editor integration and no click-interaction bindings (strict
  mode).
- No PNG/SVG export from the embed (browser "save image" still works).
- Diagrams inside a transclusion-embedded note (the synchronous `renderMarkdown`
  path) aren't rendered yet — same limitation as math.

## Implementation

- Loader: `frontend/src/utils/mermaidLoader.ts` (`renderMermaid`, lazy import).
- Renderer: `frontend/src/components/MermaidEmbed.svelte` (debounced,
  theme-reactive), dispatched by
  `frontend/src/components/database/CodeBlockNodeView.svelte` for
  `language === 'mermaid'`.

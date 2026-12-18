# Enhanced Diagram Editor

> **⚠️ REMOVED (§52).** The Svelte Flow `.diagram` editor described below was removed
> wholesale — the frontend `components/diagram/` surface, the `@xyflow/svelte`
> dependency, the `/api/v1/diagrams` endpoints, and the `.diagram` file kind are all
> gone. Text-based **Mermaid** fences (see "Mermaid diagrams" in hnotes Docs) replaced it.
> This document is retained for historical reference only.

## Overview

The hnotes diagram editor uses Svelte Flow (`@xyflow/svelte`) for node/edge diagrams stored as `.diagram` files. The editor supports 5 custom node types, inline text editing, a node toolbar with shape selection and color pickers, and image nodes uploaded via the asset picker.

## File Format

Diagram files are JSON with the structure:

```json
{
  "kind": "diagram",
  "version": 1,
  "nodes": [
    {
      "id": "n1",
      "type": "rect",
      "position": { "x": 40, "y": 40 },
      "data": {
        "label": "My Node",
        "kind": "rect",
        "fill": "#e5e7eb",
        "borderColor": "#374151"
      }
    }
  ],
  "edges": [],
  "viewport": { "x": 0, "y": 0, "zoom": 1 }
}
```

## Node Types

| `type`     | `kind`       | Component             | Description                                               |
| ---------- | ------------ | --------------------- | --------------------------------------------------------- |
| `rect`     | `"rect"`     | `RectNode.svelte`     | Rectangle with rounded corners, handles on top/bottom     |
| `circle`   | `"circle"`   | `CircleNode.svelte`   | Circle (80×80px), handles on top/bottom                   |
| `triangle` | `"triangle"` | `TriangleNode.svelte` | Triangle via `clip-path`, simulated border via `::before` |
| `sticky`   | `"sticky"`   | `StickyNode.svelte`   | Sticky note card, no handles (no edge connections)        |
| `image`    | `"image"`    | `ImageNode.svelte`    | Image node (200px wide), content from workspace asset     |

## Node Data Schema (`DiagramNodeData`)

```typescript
interface DiagramNodeData extends Record<string, unknown> {
  label: string;
  kind?: "rect" | "circle" | "triangle" | "sticky" | "image";
  fill?: string; // Hex color for background
  borderColor?: string; // Hex color for border
  src?: string; // Workspace-relative asset path (image nodes only)
}
```

- `kind` defaults to `"rect"` on load if absent (backward compatibility).
- `node.type` is set from `data.kind` on load: `type = data.kind || 'rect'`.
- When the toolbar changes shape, both `data.kind` AND `node.type` are updated via `updateNodeData()` + `updateNode()`.

## Theme-Aware Default Colors

All node components use CSS custom properties as fallbacks when `fill` or `borderColor` are not set:

| Property         | Light fallback | Dark fallback | CSS variable                   |
| ---------------- | -------------- | ------------- | ------------------------------ |
| Fill (default)   | `#ffffff`      | `#1E1E1E`     | `var(--color-surface-primary)` |
| Border (default) | `#e5e7eb`      | `#2F2F2F`     | `var(--color-border-primary)`  |
| Sticky fill      | `#fef9c3`      | `#4a4200`     | `var(--color-sticky-bg)`       |
| Text             | `#374151`      | `#DCDDDE`     | `var(--color-text-primary)`    |

`--color-sticky-bg` is defined per-theme in `theme.css`:

- Light: `#fef9c3`
- Dark: `#4a4200`
- Peaches: `#fef9c3`
- Midnight Mint: `#2a3d1a`
- Ancient Bronze: `#4a3510`

## Node Toolbar (`DiagramNodeToolbar.svelte`)

Appears above selected nodes via `<NodeToolbar>` from `@xyflow/svelte`:

- **Shape selector**: Rect, Circle, Triangle, Sticky, Image buttons
- **Fill color**: Swatch with 12-color palette popup + "None" option
- **Border color**: Swatch with 12-color palette popup + "None" option
- **Delete**: Removes the selected node

## Image Nodes

Image nodes use `AssetPickerModal` for image selection:

1. User clicks "🖼 Image" button in the diagram toolbar
2. `AssetPickerModal` opens with `defaultTab="upload"`
3. On submit, `addImageNode(path)` creates a node with `kind: "image"`, `src: path`, `type: "image"`
4. The `ImageNode` component renders the image via `getAssetUrl(data.src, getWorkspaceRoot())`
5. If the image fails to load, a placeholder is shown ("Image not found" / "No image")

## Inline Text Editing

Managed through `diagramEdit.svelte.ts` store:

- Double-click on a node or select + Enter triggers `startEditing(nodeId)`
- An `<input>` overlays the node label
- Blur or Escape commits/cancels edits via `updateNodeData(id, { label })`
- Image nodes do not support inline text editing (they dismiss editing immediately)

## Auto-Save

The diagram store (`diagram.svelte.ts`) mirrors the whiteboard store pattern:

- `scheduleSave(serialized)` debounces saves (1s)
- `flushSave()` on unmount forces immediate save
- `isDirty()` / `isSaving()` track status for the toolbar

## Key Files

| File                                               | Purpose                                           |
| -------------------------------------------------- | ------------------------------------------------- |
| `src/components/diagram/DiagramEditor.svelte`      | Main editor component, toolbar, SvelteFlow canvas |
| `src/components/diagram/RectNode.svelte`           | Rectangle node                                    |
| `src/components/diagram/CircleNode.svelte`         | Circle node                                       |
| `src/components/diagram/TriangleNode.svelte`       | Triangle node                                     |
| `src/components/diagram/StickyNode.svelte`         | Sticky note node                                  |
| `src/components/diagram/ImageNode.svelte`          | Image node                                        |
| `src/components/diagram/DiagramNodeToolbar.svelte` | Shared toolbar (shape, colors, delete)            |
| `src/stores/diagram.svelte.ts`                     | Diagram store (load, save, dirty state)           |
| `src/stores/diagramEdit.svelte.ts`                 | Inline edit coordination store                    |
| `src/types/index.ts`                               | `DiagramNodeData` interface                       |

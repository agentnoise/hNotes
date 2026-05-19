# hnotes — Requirements (Phase 5)

> Previous phases (1–3) are archived in `requirements-archive/requirements-phase1-2-3.md`.

## Phase 5: Diagrams, Themes, Icons, Tabs, Sidebar

### 28. Enhanced Diagram Editor

The diagram editor uses Svelte Flow (`@xyflow/svelte`) for node/edge diagrams stored as `.diagram` files. This goal adds shape variety, inline editing, image nodes, and node color options.

- **Shape types**: Four node shapes — Rectangle (default), Circle/Ellipse, Triangle, and Sticky Note (text-only, flat card). Shape is selectable from a node toolbar that appears on node selection.
- **Inline node text editing**: Double-click a node or select it and press Enter to edit the label text directly on the canvas. Click away or press Escape to confirm. The editing experience mirrors a lightweight text input superimposed on the node — no modal, no sidebar.
- **Image nodes**: A node type whose content is a workspace image. Users upload an image directly from the diagram via the asset picker (`POST /api/v1/assets/upload`). The image renders as the node body with an optional small text label below. Image nodes store the asset path in node data as `{ kind: "image", src: ".assets/images/photo.jpg", label?: string }`.
- **Node color options**: Each node supports a fill color and a border color, stored in node data as `{ fill?: string, borderColor?: string }`. A 12-color preset palette is provided (matching the theme's color tokens where possible), plus a custom color picker input for hex values. Color controls appear in the node toolbar on selection.
- **Node toolbar**: A small floating toolbar appears above a selected node with: shape selector (rect/circle/triangle/sticky), fill color swatch, border color swatch, delete button. The toolbar uses the existing `--z-index-dropdown` token.
- **Edge improvements**: No changes to edge type or styling in this phase — edges remain Svelte Flow defaults. Future: edge type selector (bezier, step, straight) and edge labels.
- **Serialization**: All new node data (shape, colors, image src) must round-trip through the `scheduleSave`/`loadDiagram` cycle. The `kind` discriminator on node data continues to enable future node types. Default rectangle nodes have `kind: "rect"` (loaded with `kind || 'rect'` for backward compatibility with older diagrams that stored no `kind`); new types use `kind: "circle" | "triangle" | "sticky" | "image"`.

**Backend**: No new endpoints. Image upload uses the existing `POST /api/v1/assets/upload` endpoint. Diagram content remains opaque JSON to the backend — validation only checks `kind: "diagram"` and parseability.

### 29. Theme Scope: Global vs. Per-Workspace

- **Two modes**: Global (default, current behavior) and Per-workspace.
  - **Global**: Theme changes apply to all workspaces. This is the current behavior — one theme everywhere.
  - **Per-workspace**: Each workspace stores its own theme preference. Switching workspaces switches the theme to that workspace's last-used theme. Changing the theme only affects the active workspace.
- **Settings UI**: A "Theme scope" toggle in the Settings → Appearance section with two options: "Global" and "Per-workspace". Selecting "Per-workspace" immediately saves the current theme as the active workspace's preference.
- **Backend**: `PUT /api/v1/workspaces/:id` accepts a `theme_mode` field (one of the 5 theme modes). `GET /api/v1/workspaces/:id` returns it. Default is `null` (inherits global theme).
- **Switching logic**: When theme scope is "Per-workspace":
  - Changing theme: `setMode(mode)` saves to the active workspace's `theme_mode` AND applies locally.
  - Switching workspace: `initWorkspaces` / `setActiveWorkspace` reads the new workspace's `theme_mode` and applies it via `setMode()` before the file tree loads.
  - If a workspace has no `theme_mode` set (`null`), the global default is used.
- **Migration**: All existing workspaces have `theme_mode: null` (inherit global). No data migration needed. The global/per-workspace toggle defaults to "Global" so existing behavior is unchanged until the user explicitly switches.

### 30. Custom Icon Pack Import

The backend already supports full CRUD for emoji sets (§20). This goal adds frontend import UI and makes custom packs first-class in the picker.

- **Import from file**: A "Import Pack" button in the EmojiPicker opens a file picker (`.json` filter). The selected JSON file is uploaded to `POST /api/v1/emoji-sets` with the file contents as the request body. On success, the pack appears as a new tab.
- **Import from URL**: An "Import from URL" button in the EmojiPicker shows a text input for the URL. The frontend fetches the JSON, validates the shape, and posts it to `POST /api/v1/emoji-sets`. On success, the pack appears as a new tab.
- **Custom packs in the picker**: Imported packs appear under a "Custom" section in the EmojiPicker tab row, after the default set. Each custom tab shows the pack name.
- **Pack management in Settings**: The Settings modal includes an "Icon Packs" section under Appearance that lists all custom packs with rename and delete actions. Deleting a pack removes it from the picker and from any nodes using its emojis (those nodes revert to their default icon).
- **JSON format**: The import JSON must conform to the existing `EmojiSet` schema: `{ id: string, name: string, groups: EmojiGroup[] }` where `EmojiGroup = { name: string, emojis: string[] }`. The frontend validates that the JSON parses and has the required top-level keys before sending to the backend.
- **Default pack is immutable**: The built-in default emoji set cannot be renamed or deleted. Only custom packs support rename/delete.

### 30E. Expand Default Emoji Set

The built-in default emoji set is too sparse for practical file tree icon selection. This goal expands it significantly.

- **Group expansion**: Objects 38→58, People 20→40, Nature 20→35, Travel 20→30, Food 20→40, Symbols 20→50, Activities 20→40, Animals 20→30, plus 3 new groups (Tech 30, Hands 20, Arrows 20) = ~425 total emojis across 11 groups.
- **Format version bump**: `DEFAULT_EMOJI_SET_FORMAT_VERSION` bumped from 2 to 3, triggering auto-upgrade of `data/.emoji-sets/default.json` on next backend startup.
- **Frontend emojiNameMap**: Search names added for all ~425 emojis so the EmojiPicker search works with the expanded set.
- **EmojiPicker overlay fix**: Added `box-sizing: border-box` to the search input and viewport clamping to the picker position so it doesn't overflow the screen.

### 31. Editor Tabs

A tab bar above the editor area showing all open items (notes, databases, whiteboards, diagrams). This replaces the single-view model with persistent multi-tab navigation.

- **Tab bar position**: Immediately above the editor content area, spanning the full width. The tab bar contains a scrollable row of tabs left-to-right in the order they were opened (no MRU reordering on switch).
- **Opening behavior**:
  - Clicking any item in the file tree opens it in a new tab at the right end.
  - If the item is already open in a tab, clicking it switches to that tab (no duplicate tabs).
  - Keyboard shortcut: `Cmd/Ctrl+click` on a tree item also opens it in a new tab (same as click, since single-click already opens a tab).
- **Maximum 10 tabs**: When an 11th item would be opened, the leftmost (oldest/least-recently-used) tab is closed first. Tabs stack left-to-right with the leftmost being the "oldest."
- **Tab content**: Each tab shows: an icon (📄/🗃️/🎨/🔀 by file type) + a truncated display name (max ~24 chars, ellipsis truncated). The active tab is visually highlighted with `--color-surface-active` background.
- **Close behavior**:
  - Each tab has a close (×) button. Middle-click on a tab also closes it.
  - Closing the active tab switches to the next tab to the right, or the tab to the left if there is no right tab.
  - Closing a background tab does not change the active view.
  - If all tabs are closed, the empty state is shown (matching current behavior).
- **Tab persistence (server-side)**:
  - Open tabs and the active tab ID are stored per-workspace. The backend workspace record includes a `open_tabs: string[]` (ordered list of paths) and `active_tab: string | null` field.
  - `PUT /api/v1/workspaces/:id` accepts `open_tabs` and `active_tab` updates. The frontend saves tab state on every tab open/close/switch.
  - On app load, the workspace's `open_tabs` and `active_tab` are fetched and tabs are restored (lazy-loaded — tab content loads when the tab becomes active).
  - Tabs for items that no longer exist (file deleted or moved) are silently removed on load.
- **Tab state model**: A new `tabs.svelte.ts` store manages:
  - `openTabs: string[]` — ordered list of file paths (notes, databases, whiteboards, diagrams)
  - `activeTab: string | null` — the currently active tab's path
  - Actions: `openTab(path)`, `closeTab(path)`, `switchTab(path)`, `getOpenTabs()`, `getActiveTab()`
  - The store enforces the 10-tab limit by evicting the leftmost tab.
- **Router integration**: Switching tabs updates the browser URL and router state (e.g., switching to a database tab navigates to `/databases/:id`). Back/forward browser navigation switches tabs.
- **Auto-save**: Switching away from a note tab triggers `flushAutoSave()` before loading the new tab's content. Switching back to a note tab calls `loadNote()`. Databases, whiteboards, and diagrams load/save via their respective stores.
- **Not in scope for v1**: Drag-to-reorder tabs, split-pane/tile views, pinned tabs, tab groups. Content headers (note path, whiteboard/diagram/database titles) are removed — save status and controls are shown inline in toolbars instead.

### 32. Collapsible File Tree Sidebar

- **Collapse/expand button**: An icon button (chevron or sidebar icon) on the file tree header that toggles the sidebar between expanded (full tree) and collapsed (hidden) states. The same button is visible in both states — in expanded mode it shows a collapse icon (◀ or ≪), in collapsed mode it shows an expand icon (▶ or ≫) at the left edge of the content area.
- **Collapsed state**: The file tree sidebar is completely hidden. The editor/content area expands to fill the full width. A narrow toggle strip (4px) on the left edge with a hover-reveal expand button allows reopening. `Cmd/Ctrl+B` keyboard shortcut also toggles the sidebar.
- **Expanded state**: The current sidebar behavior — full file tree with workspace switcher, search, and tags panel. The toggle button collapses the sidebar to hidden.
- **Persistence**: The sidebar expanded/collapsed state is saved per-workspace via `PUT /api/v1/workspaces/:id` with a `sidebar_collapsed: boolean` field. On workspace load, the sidebar restores to its last state.
- **Animation**: Sidebar collapse/expand animates with a 200ms ease-out transition on `width`. The content area adjusts via CSS flexbox.
- **Resize handle**: The existing sidebar width resize behavior (dragging the border) continues to work when expanded. When collapsed, the resize handle is hidden.

---

## Status Summary

| Phase            | Status                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| Phase 1 (MVP)    | ✅ Shipped                                                                                                          |
| Phase 2 (Middle) | ✅ Complete                                                                                                         |
| Phase 3 (Full)   | ✅ Complete                                                                                                         |
| Phase 5 (This)   | ✅ Complete (§28 Diagram, §29 Theme Scope, §30 Custom Icon Pack Import, §30E Expanded Emoji, §31 Tabs, §32 Sidebar) |

# hnotes Frontend Context

**Current Version**: v0.27.14
| Package | Version |
|---------|---------|
| Svelte | 5.x |
| Vite | 6.x |
| Vitest | 3.x |
| TypeScript | 5.x (strict mode) |
| ESLint | 9.x (flat config) |
| Prettier | 3.x |

## Path Aliases

All aliases are configured in **both** `vite.config.ts` and `tsconfig.json` (paths match).

| Alias | Target |
|-------|--------|
| `@api` | `frontend/src/api` |
| `@components` | `frontend/src/components` |
| `@stores` | `frontend/src/stores` |
| `@app-types` | `frontend/src/types` |
| `@utils` | `frontend/src/utils` |

## Directory Purposes

| Directory | Purpose |
|-----------|---------|
| `src/components/` | Svelte UI components (PascalCase files) — modals, editor, tree, panels, toast, CTA, database viewer, cell editors, DatabasesList, CreateDatabaseModal, CreateWhiteboardModal, CreateDiagramModal, CodeBlockNodeView, DbQueryEmbed, AiSection, AiChatPanel, AiMessage, AiConversationList, AssetBrowser, AssetPickerModal, TabBar, IconPacksSection, ApiKeysSection, `dataviz/DatavizEmbed`, `dataviz/ChartRenderer`, `whiteboard/WhiteboardEditor` (Fabric.js, lazy-loaded, supports 8 shape types + Excalidraw-style Frame containers + property editor), `whiteboard/Frame` (Fabric Rect subclass with label rendering + serialization round-trip + membership tracking via `customProperties`), `diagram/DiagramEditor` (Svelte Flow, lazy-loaded), `diagram/RectNode`, `diagram/CircleNode`, `diagram/TriangleNode`, `diagram/StickyNode`, `diagram/ImageNode` |
| `src/stores/` | Svelte 5 runes-based reactive stores (`.svelte.ts`) — fileTree, noteEditor, noteViewer, router, theme, tags, trash, toast, backlinks, slashMenu, wikilinkMenu, selectedNote, attributesModal, import, database, createDatabaseModal, createWhiteboardModal, createDiagramModal, databasesList, icons, emojiSets, apiKeys, plugins, aiConfig, aiChat, aiChatPanel, chatPanelWidth, aiPromptModal, whiteboard, diagram, diagramEdit, tabs, sidebar |
| `src/api/` | Backend API client functions (`client.ts`, `ai.ts`) |
| `src/types/` | TypeScript type definitions + ambient module declarations (`tiptap-markdown.d.ts`, `tippy.js.d.ts`, `sql-js.d.ts`) |
| `src/utils/` | Pure utility/helper functions (no Svelte deps) — markdown rendering, editor config, wikilink resolver/extension/mark, slash command extension/items, aiSlashCommands, frontmatter parser, filePicker, zipExtractor, siyuanTree, siyuanAssets, siyuanDb (uses `randomHexId(24)` via `crypto.getRandomValues` — `crypto.randomUUID` is gated to secure contexts and fails on plain-HTTP LAN deploys), siyuanConverter, pluginLoader (dynamic-import + hook registry for plugin client JS) |
| `src/styles/` | CSS custom properties theme file (`theme.css`) + theme tests |
| `src/routes/` | URL-based route components (not used — custom router in `@stores/router.svelte.ts`) |
| `data/` | Test fixture data (currently empty) |
| `public/` | Static assets served as-is |

**What does NOT belong where:**
- No business logic in `components/` — delegate to stores/utils.
- No API calls in `stores/` directly — call `@api/client` functions from stores.
- No Svelte-specific code in `utils/` — keep it pure TS.
- `types/` is for shared interfaces/types only, no runtime logic.

## State Management

- **Pattern**: Svelte 5 runes (`$state`, `$derived`, `SvelteSet`).
- **Store files**: `*.svelte.ts` suffix.
- **Exports**: getter functions + sync/async action functions. `$state` is never exported directly.
- **Auto-save**: `noteEditor.svelte.ts` implements debounced auto-save (1s) with OCC via `expected_modified` timestamp. Save status tracked via `SaveStatus` type (`'idle' | 'unsaved' | 'saving' | 'saved' | 'conflict'`). `flushAutoSave()` for immediate save on note switch.
- **Wikilinks**: `@utils/wikilinkExtension.ts` provides TipTap `[[` autocomplete. `@utils/wikilinkResolver.ts` resolves targets to file paths (supports notes, databases, whiteboards, diagrams). `WikilinkItem` includes a `kind` field (`'note' | 'database' | 'whiteboard' | 'diagram'`) for per-type icon display. `wikilinkMenu.svelte.ts` manages menu state. `WikilinkMenu.svelte` renders floating autocomplete with type-specific icons.
- **Backlinks**: `backlinks.svelte.ts` scans markdown notes (`.md` only) for incoming `[[wikilink]]` references. Non-markdown files (databases, whiteboards, diagrams) are skipped. `BacklinksPanel.svelte` displays backlinks.
- **Tags**: `tags.svelte.ts` manages tag state (list, selected tag, tag notes) with `?root=` workspace scoping. Tags are frontmatter-only (extracted from YAML `tags:` field, not inline `#tag`). `TagsPanel.svelte` displays tag badges with counts. Tag panel is collapsible and collapsed by default.
- **Trash**: `trash.svelte.ts` manages trash list, restore, empty operations. `TrashView.svelte` displays trash items with undo toast.
- **Toast**: `toast.svelte.ts` manages ephemeral toast notifications (auto-dismiss, undo callback support). `Toast.svelte` renders toast stack.
- **Theme**: `theme.svelte.ts` manages the active mode across 5 built-in themes (`light`, `dark`, `peaches`, `midnight-mint`, `ancient-bronze`) + custom themes, persists to `localStorage`, reads `prefers-color-scheme`. `ThemeToggle.svelte` / `AppearanceSection.svelte` switch themes. The FOUC script in `index.html` validates the persisted mode against the known set.
- **Slash Menu**: `slashMenu.svelte.ts` manages slash command menu state (including `updateCommand` for range updates). `SlashMenu.svelte` renders command palette with its own scoped CSS for item layout. `@utils/slashCommandExtension.ts` provides TipTap `/` trigger with lazy renderer resolution (reads `renderer` at call time, not at initialization).
- **Router**: `router.svelte.ts` implements custom History API-based SPA router (replaces `svelte-routing`). URL pattern `/notes/:path*`. Supports deep links, browser back/forward, cursor/scroll position preservation. `AppView` = `notes | trash | database | whiteboard | diagram`. Path-based views: `/databases/<path>` (`navigateToDatabase`, strips `.hnotesdb`), `/whiteboards/<path>` (`navigateToWhiteboard`, keeps `.whiteboard`), `/diagrams/<path>` (`navigateToDiagram`, keeps `.diagram`).
- **Whiteboard / Diagram**: `whiteboard.svelte.ts` and `diagram.svelte.ts` mirror each other — `loadX`/`createX`, debounced 1s auto-save via `scheduleSave(serialized)` + `flushSave()` on unmount, `isDirty`/`isSaving`/`error`, `?root=` scoping. Editors are lazy-loaded in `App.svelte` via `{#await import(...)}` so Fabric.js / @xyflow/svelte stay out of the initial bundle. `WhiteboardEditor.svelte` mounts Fabric imperatively in `onMount`/`onDestroy` (no React). `DiagramEditor.svelte` uses `<SvelteFlow bind:nodes bind:edges>` (native Svelte 5; `$state.raw` arrays) with `Background`/`Controls`/`MiniMap` and theme-reactive `colorMode`. Custom node components: `RectNode` (default), `CircleNode`, `TriangleNode`, `StickyNode`, `ImageNode` — registered via `nodeTypes` prop. Inline text editing via double-click or Enter key, managed through `diagramEdit.svelte.ts` store. `onMount` load maps `data.kind` to `node.type` for backward compatibility.
- **Database**: `database.svelte.ts` manages database schema, data, view state, and CRUD operations (load, addRow, deleteRowById, addColumn, deleteColumn, updateColumn, updateCell, updateDatabaseName). Workspace-scoped via `?root=`. `DatabaseViewer.svelte` renders table view with inline cell editing, column context menus, add column/row. Cell editor components in `src/components/database/CellEditor*.svelte` for each ColumnType. `loadDatabase` uses a generation counter to guard against stale responses. `clearDatabase()` is called when `DatabaseViewer` unmounts. `updateColumn` only supports rename; passing `type` or `options` throws an error. Context menu clamped to viewport bounds. `getCellValue` returns `defaultCellValue(column.type)` for null/undefined cells. **Per-path revision counter** (`getDbRevision(path)` / `bumpDbRevision(path)`) bumps on every successful `updateCell`/`addRow`/`deleteRowById`/`reorderRowsByIds`; `DbQueryEmbed` subscribes via `$effect` so concurrent edits to the same `.hnotesdb` invalidate cached query results across all mounted embeds.
- **Database query embeds**: ` ```dbquery ` fenced code blocks render as live SQL results via a TipTap node view. `DbqueryAwareCodeBlock` (in `@utils/dbqueryNodeExtension.ts`) extends `CodeBlockLowlight` with a Svelte node view (`DbQueryNodeView.svelte`) that always shows the SQL source as an editable `<pre><code>` plus `DbQueryEmbed.svelte` directly below. The embed parses a `-- @from <path>` SQL-comment directive (`parseDbqueryFence` in `@utils/markdown.ts`), calls `queryDatabase(path, sql, root?)` (`@api/client`), and renders results in a small table. When the backend marks the result `editable` and a column resolves to a real `col_id`, the matching `CellEditor*` is mounted inline; saves go through `updateCell` (which bumps the per-path revision). Underscore-prefixed columns (`_row_id`, `_created_at`, `_updated_at`, `_position`) are hidden by default; alias them to surface (`SELECT _created_at AS Created`).
- **Cross-store calls**: stores import from other stores (e.g., `fileTree.svelte.ts` calls `setSelectedPath()`, `tags.svelte.ts` calls `refreshFileTree()`).
- **Testing**: all stores export `resetStore()` to reset state between tests.
- **Auth overlay components**: `LockScreen.svelte` and `PincodeSetup.svelte` are full-page overlays mounted by `App.svelte` based on the auth store's `pincodeSet` and `authenticated` state. Both share a `PinInput.svelte` digit-entry component and parse 429 responses via `@utils/authErrors.ts:parseLoginError`, which reads the backend's `retry_after_seconds` JSON field (Goal 47 wire contract). On 429, both components call `auth.svelte.ts:setRateLimitedUntil(lockoutUntilMs)`; the auth store's `isRateLimited()` derived from `rateLimitedUntil > Date.now()` then gates a `$derived` `locked` flag that disables the input and renders a live countdown via `rateLimitSecondsRemaining`. A `$effect` runs a 250ms interval to drive the countdown re-render only while locked, and clears the lockout timestamp when the countdown reaches 0. `setupPincode` / `login` / `changePincode` all reset `rateLimitedUntil = null` on success so a single mistake doesn't lock out the user for the rest of the session. `getAuthStatus` reports both `pincode_set` and `authenticated` (validates session cookie server-side) so the frontend can decide on mount whether to skip the lock screen (valid remember-me cookie) without a probing authenticated request.
## API Client

- **Location**: `src/api/client.ts`
- **Base URL**: `/api/v1` (proxied to `localhost:9080` in dev via Vite proxy).
- **Pattern**: Typed `request<T>()` wrapper over `fetch` with timeout (10s default).
- **All types imported from** `@app-types/index`.
- **Markdown rendering**: `@utils/markdown.ts` renders markdown to sanitized HTML using `marked` + `highlight.js` + `dompurify` (used by `NoteViewer.svelte`).
- **TipTap editor**: `@utils/editorConfig.ts` creates configured TipTap editor with extensions (StarterKit, **DbqueryAwareCodeBlock** [extends CodeBlockLowlight with the dbquery node view], Link, Strike, Underline, Placeholder, tiptap-markdown). Uses `lowlight` for syntax highlighting. `svelte-tiptap` provides the `EditorContent` Svelte wrapper as well as `SvelteNodeViewRenderer` / `NodeViewWrapper` / `NodeViewContent` used by `DbQueryNodeView.svelte`.

## Workspace Architecture (v0.10.19)

Workspaces scope all note operations to an arbitrary filesystem directory via `?root=` query parameters. The old path-prefixing model (`joinWorkspacePath`) has been fully removed.

### Key Patterns

- **All note API calls send `?root=<absolute_path>`** — `getNote`, `createNote`, `updateNote`, `deleteNote`, `moveNote` append `?root=${encodeURIComponent(root)}` when a workspace root is available. Paths in request bodies and URL segments are always relative (e.g., `notes/my-note.md`).
- **No `joinWorkspacePath()`** — removed entirely. Workspace roots are absolute paths (e.g., `/home/user/MyNotes`), never stripped or modified before sending.
- **File tree and tags also use `?root=`** — `getFileTree`, `getTags`, `getTagNotes`, `batchTrash`, `batchMove`, `uploadAsset`, `listAssets` all support `?root=` the same way.
- **`pickDirectory()`** in `@api/client` calls `POST /api/v1/system/pick-directory` which opens the OS native folder picker (via `rfd` on the backend). Returns the selected absolute path or `null` if cancelled.
- **Zero-workspace state** — server starts with no workspaces (no auto-provisioning). The frontend gracefully handles this:
  - `EmptyWorkspaceCTA.svelte` renders a full-page "Welcome to hnotes — create a workspace" prompt with a "Choose Folder..." button when `getWorkspaces().length === 0`
  - `WorkspaceSwitcher.svelte` shows "No workspace — create one" label when the list is empty, clicking it opens Settings → Workspaces
  - `workspaceStore.applyWorkspaceChange(null)` clears all scope roots but does NOT attempt tree/tag loads
- **`WorkspaceSection.svelte`** — create/edit forms have a "Choose Folder..." button that calls `pickDirectory()`. After selection, the root path field becomes `readonly` with the selected absolute path. The old `nameToRootPath()` auto-derivation has been removed. Validation enforces absolute paths (must start with `/`).
- **Workspace root paths are never stripped** — `applyWorkspaceChange()` passes `workspace.root_path` verbatim (the old `replace(/^\/+/, '')` was removed in 2C). Leading `/` is preserved for `?root=` encoding.

### Component Overview

| Component | Purpose |
|-----------|---------|
| `EmptyWorkspaceCTA.svelte` | Full-page CTA shown when zero workspaces exist. "Choose Folder..." → `pickDirectory()` → inline name input → `createWorkspace(name, path)`. Handles cancel, loading, and error states. |
| `WorkspaceSwitcher.svelte` | Dropdown in FileTree header. Zero-workspace: shows "No workspace — create one" (click opens Settings → Workspaces). Normal: shows active workspace name with dropdown. |
| `WorkspaceSection.svelte` | Settings modal section. Create/edit/delete workspaces with directory picker for root paths. |

## Component Conventions

- **Props**: typed via `interface Props { ... }` with `let { prop }: Props = $props()` (Svelte 5 runes API).
- **Reactivity**: `$derived()` for computed values from stores, `$effect()` for side effects. Use `untrack()` inside `$effect` to prevent reactive reads.
- **No SvelteKit** — plain Svelte SPA with Vite. Custom router in `@stores/router.svelte.ts`.
- **Routing**: Custom History API-based router since `svelte-routing` v2.13.0 is incompatible with Svelte 5. URL pattern `/notes/:path*`.
- **{@html}**: Used in `NoteViewer.svelte` for rendered markdown; sanitized via DOMPurify.
- **TipTap editor**: `NoteEditor.svelte` uses `svelte-tiptap` `EditorContent` component + `@stores/noteEditor.svelte` for auto-save. `EditorToolbar.svelte` receives editor instance as prop.
- **Modals**: `Modal.svelte` base with `AlertModal.svelte`, `ConfirmModal.svelte`, `PromptModal.svelte`, `CreateItemModal.svelte`. All use `interface Props { onConfirm, onCancel }` callbacks. `PromptModal` supports optional `onRemove` callback for destructive actions. `AttributesModal.svelte` does NOT wrap `Modal.svelte` — it renders its own overlay/dialog directly with `{#if isOpen}` to ensure store reactivity works correctly (avoids prop-indirection reactivity issues with Svelte 5 `$derived` values passed through component props).
- **Banner**: `NoteBanner.svelte` conditionally renders a banner image above the editor (no render when banner is null — no default gradient). Clicking a displayed banner opens the `BannerImagePicker` modal to change or remove it. `EditorToolbar.svelte` shows an "Add banner" button (only visible when no banner is set) that opens the same picker. Uses `@utils/frontmatter.ts` `setBannerPath` for frontmatter manipulation.
- **Asset Picker**: `ImagePicker.svelte` and `BannerImagePicker.svelte` are thin wrappers around `AssetPickerModal.svelte`, a shared modal with Upload/Browse tabs, path input, preview, caption, and paste/drop support. `AssetBrowser.svelte` is a reusable thumbnail grid for browsing existing workspace images. `AssetPickerModal` uses behavioral props (`showPathInput`, `showCaption`, `autoUploadSubmit`, `showPreviewStatus`, `previewObjectFit`) to control differences between banner and in-note pickers. Banner picker auto-submits on upload and shows "Image found/not found" status. In-note picker requires manual Insert click and has a caption field.
- **Database Viewer**: `DatabaseViewer.svelte` renders database table view with inline cell editing, column header right-click context menus (viewport-clamped), add column dropdown, add row button, inline name editing (with Enter+blur double-save guard), row deletion with confirmation. Cell editors: `CellEditorText`, `CellEditorNumber`, `CellEditorSelect`, `CellEditorMultiSelect`, `CellEditorDate`, `CellEditorCheckbox` (keyboard accessible: Enter/Space toggle), `CellEditorUrl`, `CellEditorNoteLink` (path validation and encoding for navigation). Kanban view tab exists but is disabled ("Coming soon"). Load effect uses generation counter to discard stale responses. Store state cleared on unmount via `clearDatabase()`.
- **Attributes**: `AttributesModal.svelte` edits frontmatter key-value pairs. Self-contained component that reads open/close state directly from `@stores/attributesModal.svelte` store via `$derived(getIsOpen())`. Renders overlay+dialog inline with `{#if isOpen}` (no `Modal.svelte` wrapper). Handles own focus trapping, Escape key, and overlay click dismissal. Filters out `banner` key (managed by BannerImagePicker). Displays `tags` as comma-separated text (no brackets). "Add Attribute" button appends an empty editable entry row. Entries have stable unique IDs for `{#each}` keying. Duplicate key names prevented. `canSave` derived from validation (no empty keys, no duplicates).
- **Theme**: `ThemeToggle.svelte` placed in `FileTree.svelte` tree-actions div. Toggles `data-theme` attribute on `<html>`; persists to `localStorage`.
- **Toast**: `Toast.svelte` renders ephemeral notifications with auto-dismiss and undo callback support.
- **Trash**: `TrashView.svelte` displays trashed items with restore/empty actions; shows undo toast on delete.
- **Import/Export**: `ImportModal.svelte` displays progress and results for import operations. `import.svelte.ts` store manages state (progress, imported/failed lists, error). `startImport(files, targetPath, root?, allowAllFiles?)` sends files to the backend import endpoint; when `allowAllFiles` is true (SiYuan import), skips the `.md` filter to include `.hnotesdb` and image assets. `filePicker.ts` provides `openFilePicker` (file/directory picker via `<input>`), `isExternalFileDrag` (detect external vs internal drag), `readFilesFromDataTransfer` (recursive directory traversal via `webkitGetAsEntry`), and `filterMarkdownFiles` (.md filter). `zipExtractor.ts` provides `extractMarkdownFiles` (extract .md files from ZIP), `extractAllFiles` (all non-hidden files), `listZipEntries` (entry names only). `siyuanConverter.ts` orchestrates SiYuan export ZIP conversion: `detectSiyuanExport()` identifies SiYuan exports, `convertSiyuanZip()` converts `.sy` notes → markdown, `storage/av/*.json` → `.hnotesdb` SQLite, `assets/` images → `.assets/images/`. `siyuanTree.ts` renders `.sy` JSON content trees to Markdown. `siyuanDb.ts` converts SiYuan Attribute View JSON to `.hnotesdb` SQLite (uses `sql.js`). `siyuanAssets.ts` rewrites asset paths and filters image files. FileTree "+" menu and folder context menus offer "Import Files" / "Import Folder" / "Import from ZIP" / "Export as ZIP". Note context menu offers "Export Note" (raw .md download). Folder ➕ menu also offers "Export as ZIP". `exportWorkspace(root?, path?)` exports a workspace or folder as a ZIP blob. `exportNote(path, root?)` exports a single note as raw markdown text.
- **Custom Icons**: `EmojiPicker.svelte` renders a fixed-position emoji picker popover with search, group tabs, and a "Remove icon" footer. Receives `x`/`y` coordinates for positioning (from `getBoundingClientRect()`), then clamps to viewport bounds so the picker never overflows the screen. `currentIcon`, `onSelect`, `onClose` props. Search input uses `box-sizing: border-box` to prevent padding overflow. Click-outside handled via `<svelte:window onclick={onClose}>` with `stopPropagation` on the picker. Default emoji set expanded to ~425 emojis in 11 groups (Objects, People, Nature, Travel, Food, Symbols, Activities, Animals, Tech, Hands, Arrows). `emojiNameMap` provides English name mappings for search across all emojis. `icons.svelte.ts` store provides `setIconForPath` and `removeIconForPath` actions that call the backend API and refresh the tree — no local `iconsMap` state. `FileNode.icon` from the tree API is the canonical source. `emojiSets.svelte.ts` store loads emoji sets on demand and provides `getEmojiSetSummaries`/`getFullEmojiSet`/`refreshEmojiSets` getters. Emoji pack import: `@utils/emojiPackImport.ts` validates JSON shape (`id`, `name`, `groups`) and imports from file or URL, with `checkIdConflict` for pre-flight ID collision checks. EmojiPicker footer has ⊕ button that opens import panel with "Import from File" and "Import from URL" options. **Tile+glyph picker** (`IconPicker.svelte`): popover for the §11 tile+glyph icon system. Two axes — Color (6 accents + reset) and Glyph (curated Lucide allow-list in `@constants/iconGlyphs.ts`). Glyph grid is **paginated 50 per page** (`ICON_GLYPH_PAGE_SIZE`) via `glyphPage(page)` / `glyphPageOf(glyph)` helpers; the picker opens on the page containing the currently-selected glyph (page 0 if none/unknown) and provides prev/next buttons + a `page / total` indicator. Allow-list grew from 22 → **100 glyphs** in v0.27.14; component bindings live in `@constants/iconGlyphComponents.ts` (one `lucide-svelte/icons/<name>` import per glyph for tree-shaking). The allow-list is append-only — renames break persisted `.icons.json` data. Backend (`src/icons/mod.rs`) is a dumb store and does not validate glyph names.
- **Dataviz charts**: `dataviz` fenced code blocks embed chart visualizations in notes. `DatavizEmbed.svelte` renders a chart from a database query, following the `DbQueryEmbed` pattern. `ChartRenderer.svelte` uses Chart.js for 8 chart types (bar, line, pie, scatter, area, table, heatmap, treemap). `@utils/datavizConfig.ts` parses the fence body (`-- @from <path>` + YAML-like key-value config) and generates SQL via `generateDatavizSQL()`. Config types: `DatavizConfig`, `DatavizChartType` in `@app-types/index`. `CodeBlockNodeView.svelte` (replaces `DbQueryNodeView`) handles both `dbquery` and `dataviz` code blocks. NoteViewer hydrates `dataviz` placeholders via `hydrateEmbeds()`. `/Data Viz` slash command inserts a template. No backend changes — reuses `POST /databases/:path/query`.
- **Drag-and-drop import**: External file drops use `webkitGetAsEntry()` API to recursively read directories. The `DataTransfer.files` list alone does NOT enumerate folder contents — only the folder entry itself. `FileWithPath` interface annotates files with `_relativePath` to preserve directory structure. Internal drags use `text/plain` data to distinguish from external drags (`Files` type without `text/plain`). External drops show green indicator (`.drag-over-external` CSS class) and a "Drop files to import" overlay.

## Test Setup

- **Framework**: Vitest 3 with `@testing-library/svelte` + `@testing-library/user-event`.
- **Environment**: jsdom.
- **Globals**: `true` (describe/it/expect available without imports).
- **File pattern**: `src/**/*.test.ts` — test files co-located with source.
- **Browser resolve conditions**: `vitest.config.ts` sets `resolve.conditions: ['browser']` so `svelte` resolves to its client build under jsdom. Without this, svelte-tiptap's `mount(...)` (used to instantiate node views like `DbQueryNodeView`) hits svelte's server entry and throws `lifecycle_function_unavailable` whenever a code block is present in editor tests.
| Test file | Tests |
|-----------|-------|
| `src/types/index.test.ts` | Type validation tests |
| `src/api/client.test.ts` | API client unit tests |
| `src/api/workspace.test.ts` | Workspace API client tests |
| `src/stores/selectedNote.test.ts` | Selected note store tests |
| `src/stores/fileTree.test.ts` | File tree store tests |
| `src/stores/noteViewer.test.ts` | Note viewer store tests |
| `src/stores/noteEditor.test.ts` | Note editor store tests (auto-save, OCC) |
| `src/stores/tiptap_probe.test.ts` | TipTap editor smoke tests |
| `src/stores/router.test.ts` | URL router store tests |
| `src/stores/backlinks.test.ts` | Backlinks store tests |
| `src/stores/tags.test.ts` | Tags store tests (18 tests) |
| `src/stores/theme.test.ts` | Theme store tests |
| `src/stores/toast.test.ts` | Toast store tests |
| `src/stores/trash.test.ts` | Trash store tests |
| `src/stores/slashMenu.test.ts` | Slash menu store tests |
| `src/stores/wikilinkMenu.test.ts` | Wikilink menu store tests |
| `src/stores/workspaceStore.test.ts` | Workspace store tests (CRUD, init, active switching) |
| `src/utils/format.test.ts` | Format utility tests |
| `src/utils/markdown.test.ts` | Markdown rendering tests |
| `src/utils/editorConfig.test.ts` | TipTap editor config tests |
| `src/utils/slashCommandExtension.test.ts` | Slash command extension tests |
| `src/utils/slashCommandItems.test.ts` | Slash command items tests |
| `src/utils/slashCommand.probe.test.ts` | Slash command probe tests |
| `src/utils/wikilinkResolver.test.ts` | Wikilink resolver tests |
| `src/utils/wikilinkExtension.test.ts` | Wikilink extension tests |
| `src/utils/wikilink.probe.test.ts` | Wikilink probe tests |
| `src/utils/wikilinkMark.test.ts` | Wikilink mark tests |
| `src/utils/frontmatter.test.ts` | Frontmatter parser + setBannerPath + stripFrontmatter tests (46 tests) |
| `src/components/Modal.test.ts` | Modal integration tests |
| `src/components/SlashMenu.test.ts` | Slash menu integration tests |
| `src/components/ThemeToggle.test.ts` | Theme toggle integration tests |
| `src/components/Toast.test.ts` | Toast component integration tests |
| `src/components/SettingsModal.test.ts` | Settings modal integration tests |
| `src/components/AppearanceSection.test.ts` | Appearance section integration tests |
| `src/components/WorkspaceSection.test.ts` | Workspace section integration tests |
| `src/components/WorkspaceSwitcher.test.ts` | Workspace switcher component tests |
| `src/components/EmptyWorkspaceCTA.test.ts` | Empty workspace CTA component tests |
| `src/api/themes.test.ts` | Theme API client tests |
| `src/stores/icons.test.ts` | Icons store tests (setIcon, removeIcon, null icon) |
| `src/constants/iconGlyphs.test.ts` | Glyph allow-list + pagination helper tests (10 tests) |
| `src/components/IconPicker.test.ts` | IconPicker pagination state-machine logic tests (12 tests) |
| `src/stores/emojiSets.test.ts` | Emoji sets store tests (load, summaries, full set) |
| `src/utils/emojiPackImport.test.ts` | Emoji pack import validation tests (30 tests) |
| `src/api/batch.test.ts` | Batch API client tests |
| `src/stores/multiSelect.test.ts` | Multi-select store tests |
| `src/stores/settings.test.ts` | Settings store tests |
| `src/stores/attributesModal.test.ts` | Attributes modal store tests (6 tests) |
| `src/stores/import.test.ts` | Import store tests (28 tests) |
| `src/stores/database.test.ts` | Database store tests (CRUD, loading, error handling) |
| `src/components/database/DatabaseViewer.test.ts` | DatabaseViewer component logic tests (38 tests) |
| `src/utils/filePicker.test.ts` | File picker utility tests (25 tests) |
| `src/utils/zipExtractor.test.ts` | ZIP extractor tests (17 tests) |
| `src/utils/siyuanTree.test.ts` | SiYuan content tree → Markdown conversion tests (41 tests) |
| `src/utils/siyuanAssets.test.ts` | SiYuan asset path rewriting tests (31 tests) |
| `src/utils/siyuanDb.test.ts` | SiYuan AV → .hnotesdb database conversion tests (21 tests) |
| `src/utils/siyuanConverter.test.ts` | SiYuan ZIP detection tests (7 tests) |
| `src/styles/theme.test.ts` | CSS custom properties theme tests |
| `src/stores/aiConfig.test.ts` | AI config store tests (load, save, fetch models, test connection) |
| `src/stores/aiChat.test.ts` | AI chat store tests (conversations, messages, context notes, streaming) |
| `src/stores/aiChatPanel.test.ts` | AI chat panel visibility toggle tests |
| `src/stores/chatPanelWidth.test.ts` | Chat panel width persistence tests (5 tests) |
| `src/components/AiSection.test.ts` | AI settings section tests |
| `src/components/AiMessage.test.ts` | AI message component tests |
| `src/stores/whiteboard.test.ts` | Whiteboard store tests (load, create, debounced save, dirty) |
| `src/stores/diagram.test.ts` | Diagram store tests (load, create, debounced save, dirty) |
| `src/components/AssetBrowser.test.ts` | Asset browser component logic tests (9 tests) |
| `src/components/AssetPickerModal.test.ts` | Asset picker modal component logic tests (34 tests) |
| `src/components/diagram/ImageNode.test.ts` | Image node data schema and serialization tests (12 tests) |
| `src/components/diagram/diagram-color-serialization.test.ts` | Diagram color serialization round-trip and backward compat tests (16 tests) |
- **Run all tests**: `npm test` (=`vitest run`)
- **Run single file**: `npx vitest run src/stores/fileTree.test.ts`
- **Watch mode**: `npm run test:watch` (=`vitest`)

## Store & Module Import Map

**Never guess import paths.** Verify the exact module path before writing an import. The most common mistakes are listed in the project rules (AGENTS.md). Below is a comprehensive reference.

### Stores (`@stores/*`)

| Module | Key Exports |
|--------|------------|
| `@stores/selectedNote.svelte` | `getSelectedPath`, `setSelectedPath`, `isSelected`, `clearSelection` |
| `@stores/fileTree.svelte` | `getTree`, `loadTree`, `refreshTree`, `createNewNote`, `createNewFolder`, `deleteNode`, `moveNode`, `findNodeByPath`, `pathExists`, `isExpanded`, `toggleExpanded` |
| `@stores/noteEditor.svelte` | `getEditorContent`, `getBodyContent`, `getEditingPath`, `getModified`, `isEditing`, `getSaveStatus`, `hasUnsavedChanges`, `switchNote`, `startEditing`, `stopEditing`, `setEditorContent`, `flushAutoSave`, `saveNote`, `forceOverwrite`, `reloadNote`, `getCurrentBanner` |
| `@stores/noteViewer.svelte` | `getCurrentPath`, `getContent`, `getModified`, `getBanner`, `getDatabaseId`, `isLoading`, `getError` |
| `@stores/theme.svelte.ts` | `getCurrentMode`, `getCurrentThemeId`, `getCustomThemes`, `isLoadingThemes`, `loadThemes`, `selectTheme`, `saveCustomTheme`, `updateCustomTheme`, `deleteCustomTheme`, `initTheme`, `toggleMode`, `setMode` |
| `@stores/toast.svelte.ts` | `showToast`, `dismissToast`, `handleUndo` |
| `@stores/router.svelte` | `navigateToPath`, `navigateToRoot`, `navigateToTrash`, `navigateToDatabase`, `navigateToWhiteboard`, `navigateToDiagram`, `getCurrentPath`, `getCurrentView`, `getCurrentDatabasePath`, `getCurrentWhiteboardPath`, `getCurrentDiagramPath`, `saveScrollPosition`, `getScrollPosition`, `saveCursorPosition`, `getCursorPosition`, `onPopstate`, `initRouter`, `destroyRouter`, `pathToUrl`, `urlToPath` |
| `@stores/tags.svelte.ts` | `getTagsList`, `getSelectedTag`, `getTagNotesList`, `fetchTags`, `selectTag`, `clearTagSelection`, `refreshTags` |
| `@stores/trash.svelte.ts` | `getItems`, `fetchTrash`, `restoreItem`, `emptyAllTrash` |
| `@stores/backlinks.svelte.ts` | `getBacklinks`, `scanBacklinks`, `clearBacklinks` |
| `@stores/slashMenu.svelte.ts` | `openMenu`, `updateItems`, `updateCommand`, `closeMenu`, `selectUp`, `selectDown`, `executeSelected`, `getIsOpen` |
| `@stores/wikilinkMenu.svelte.ts` | `openMenu`, `updateItems`, `updateCommand`, `closeMenu`, `selectUp`, `selectDown`, `executeSelected`, `getIsOpen` |
| `@stores/multiSelect.svelte.ts` | `getLastClickedPath`, `isMultiSelected`, `addToSelection`, `removeFromSelection`, `toggleInSelection`, `clearMultiSelection`, `getMultiSelectedPaths`, `getMultiSelectionCount`, `flattenTree`, `selectRange` |
| `@stores/settings.svelte.ts` | `getRegistry`, `getActiveSection`, `requestOpenSettings`, `registerSection`, `setActiveSection` |
| `@stores/workspaceStore.svelte.ts` | `getWorkspaces`, `getActiveWorkspaceId`, `getActiveWorkspace`, `initWorkspaces`, `setActiveWorkspace`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace` |
| `@stores/createItemModal.svelte.ts` | `getIsOpen`, `getType`, `getParentPath`, `openCreateItemModal` (accepts optional callback), `closeCreateItemModal`, `confirmCreateItem`, `setSelectedTemplate`, `resetStore` |
| `@stores/createWhiteboardModal.svelte.ts` | `getIsOpen`, `getParentPath`, `openCreateWhiteboardModal` (accepts optional callback), `closeCreateWhiteboardModal`, `confirmCreateWhiteboard`, `resetStore` |
| `@stores/createDiagramModal.svelte.ts` | `getIsOpen`, `getParentPath`, `openCreateDiagramModal` (accepts optional callback), `closeCreateDiagramModal`, `confirmCreateDiagram`, `resetStore` |
| `@stores/wikilinkCreate.svelte.ts` | `getIsOpen`, `getTargetName`, `openWikilinkCreate`, `resolveWikilinkClick`, `handleConfirmCreate`, `handleCancelCreate` |
| `@stores/tagsEditor.svelte.ts` | `getIsOpen`, `openTagsEditor`, `closeTagsEditor`, `toggleTagsEditor`, `resetStore` |
| `@stores/floatingMenu.svelte.ts` | `createFloatingMenuStore<T>()` factory, `FloatingMenuApi<T>` interface (includes `updateCommand`) |
| `@stores/import.svelte.ts` | `startImport`, `dismissResults`, `resetStore`, `getIsImporting`, `getImportProgress`, `getImported`, `getFailed`, `getImportError`, `getShowResults` |
| `@stores/database.svelte.ts` | `getCurrentSchema`, `getCurrentData`, `getCurrentView`, `isLoading`, `getError`, `getIsDirty`, `getWorkspaceRoot`, `setWorkspaceRoot`, `loadDatabase`, `createDatabase`, `addRow`, `deleteRowById`, `reorderRowsByIds`, `addColumn`, `updateColumn`, `deleteColumn`, `updateCell`, `updateDatabaseName`, `setCurrentView`, `clearDatabase`, `resetStore`, `getDbRevision`, `bumpDbRevision` |
| `@stores/icons.svelte.ts` | `setIconForPath`, `removeIconForPath`, `resetIconsStore` — actions only; `FileNode.icon` from tree API is canonical source |
| `@stores/emojiSets.svelte.ts` | `loadEmojiSets`, `getEmojiSetSummaries`, `getFullEmojiSet`, `isEmojiSetsLoaded`, `refreshEmojiSets`, `resetEmojiSetsStore` |
| `@stores/aiConfig.svelte.ts` | `getConfig`, `getAvailableModels`, `getIsLoading`, `getError`, `getIsConfigured`, `loadConfig`, `saveConfig`, `fetchModels`, `saveAndFetchModels`, `testConnection`, `clearError`, `resetStore` |
| `@stores/aiChat.svelte.ts` | `getConversations`, `getActiveConversationId`, `getMessages`, `getIsStreaming`, `getStreamingContent`, `getContextNotes`, `getError`, `loadConversations`, `createNewConversation`, `selectConversation`, `deleteConversationById`, `sendMessage`, `cancelStreaming`, `addContextNote`, `removeContextNote`, `clearContextNotes`, `clearError`, `resetStore` |
| `@stores/aiChatPanel.svelte.ts` | `getIsOpen`, `toggleChatPanel`, `openChatPanel`, `closeChatPanel`, `resetStore` |
| `@stores/chatPanelWidth.svelte.ts` | `getChatPanelWidth`, `setChatPanelWidth`, `getChatPanelMinWidth`, `getChatPanelMaxWidth` |
| `@stores/whiteboard.svelte.ts` | `loadWhiteboard`, `createWhiteboard`, `scheduleSave`, `flushSave`, `clearWhiteboard`, `getCurrentData`, `getCurrentPath`, `isLoading`, `isSaving`, `isDirty`, `getError`, `getWorkspaceRoot`, `setWorkspaceRoot`, `resetStore` (debounced 1s auto-save) |
| `@stores/diagram.svelte.ts` | Same surface as `whiteboard.svelte.ts` (`loadDiagram`, `createDiagram`, `scheduleSave`, `flushSave`, `clearDiagram`, …) — Svelte Flow `{nodes,edges,viewport}` |
| `@stores/diagramEdit.svelte.ts` | `startEditing(nodeId)`, `stopEditing()`, `getEditingNodeId()` — tracks which diagram node is in inline-edit mode for Enter key and double-click editing |
| `@stores/tabs.svelte.ts` | `getOpenTabs`, `getActiveTab`, `isOpen`, `openTab`, `closeTab`, `switchTab`, `tabName`, `tabKind`, `persistTabs`, `restoreTabs`, `MAX_TABS`, `TAB_TRASH`, `resetStore` |
| `@stores/sidebar.svelte.ts` | `isSidebarCollapsed`, `toggleSidebar`, `collapseSidebar`, `expandSidebar`, `restoreSidebarState`, `resetStore` |

### Slash/Wikilink Menu Keyboard Navigation

Arrow keys navigate the slash/wikilink menus. **v0.10.13 regression fix:** The `FloatingMenu.svelte` wrapper component introduced in commit `5fceff9` broke ProseMirror's Suggestion plugin `handleKeyDown` callback. Reverting `SlashMenu.svelte` and `WikilinkMenu.svelte` to self-contained components (each owning its own positioning, scrollIntoView, and click-outside logic) restored the keyboard nav. `FloatingMenu.svelte` and `floatingMenu.svelte.ts` are retained but unused by menus.

Extension priority (`priority: 200`) on `SlashCommandExtension` and `WikilinkExtension` ensures their Suggestion plugins sort before StarterKit in ProseMirror's plugin chain, so `handleKeyDown` fires first when suggestions are active.

### Table Styling

Table styles live in `theme.css` as standard CSS rules. `:global()` pseudo-class was incorrectly used in the plain CSS file (it's Svelte-component-only syntax) — browsers silently dropped those rules, causing invisible tables. Fixed in v0.10.13 by removing `:global()` wrappers.

| `@stores/attributesModal.svelte.ts` | `getIsOpen`, `openAttributesModal`, `closeAttributesModal`, `resetStore` |

### API Client (`@api/*`)

| Module | Key Exports |
|--------|------------|
| `@api/client.ts` | `request<T>`, `healthCheck`, `pickDirectory`, `getFileTree`, `getNote`, `createNote`, `updateNote`, `deleteNote`, `moveNote`, `listTrash`, `restoreFromTrash`, `emptyTrash`, `getTags`, `getTagNotes`, `batchTrash`, `batchMove`, `uploadAsset`, `listAssets`, `importNotes`, `exportWorkspace`, `exportNote`, `listDatabases`, `createDatabase`, `getDatabase`, `updateDatabase`, `deleteDatabase`, `createRow`, `updateRow`, `deleteRow`, `reorderRows`, `queryDatabase`, `createWhiteboard`, `getWhiteboard`, `updateWhiteboard`, `createDiagram`, `getDiagram`, `updateDiagram`, `getIcons`, `setIcon`, `removeIcon`, `listEmojiSets`, `getEmojiSet`, `createEmojiSet`, `updateEmojiSet`, `deleteEmojiSet`, `ApiRequestError` |
| `@api/themes.ts` | `fetchThemes`, `fetchActiveTheme`, `setActiveTheme`, `createTheme`, `updateTheme`, `deleteTheme` |
| `@api/ai.ts` | `getAiConfig`, `updateAiConfig`, `listModels`, `listConversations`, `createConversation`, `getConversation`, `deleteConversation`, `streamChat` (SSE async generator), `complete` |

### Utilities (`@utils/*`)

| Module | Key Exports |
|--------|------------|
| `@utils/frontmatter.ts` | `findFrontmatterBounds`, `parseFrontmatter`, `extractBannerPath`, `setBannerPath`, `stripFrontmatter`, `prependFrontmatter`, `setFrontmatterKey`, `removeFrontmatterKey`, `setTagsInFrontmatter`, `extractTags` |
| `@utils/markdown.ts` | `renderMarkdown`, `getMarkedInstance`, `parseDbqueryFence` |
| `@utils/format.ts` | `formatFileSize`, `formatRelativeTime`, `formatRelativeTimeISO` |
| `@utils/assetUrls.ts` | `getAssetUrl` |
| `@utils/storage.ts` | `safeSetItem`, `safeGetItem` |
| `@utils/filePicker.ts` | `openFilePicker`, `isExternalFileDrag`, `readFilesFromDataTransfer`, `filterMarkdownFiles`, `triggerBlobDownload`, `FileWithPath` |
| `@utils/imageFiles.ts` | `extractImageFiles`, `SUPPORTED_IMAGE_MIME` |
| `@utils/zipExtractor.ts` | `extractMarkdownFiles`, `extractAllFiles`, `listZipEntries` |
| `@utils/wikilinkResolver.ts` | `resolveWikilink`, `getAllNoteNames`, `filterNoteNames`, `extractWikilinks`, `noteNameFromPath`, `getNoteNameFromPath`, `fileNodeKind` |
| `@utils/wikilinkExtension.ts` | `Wikilink` extension, `WikilinkItem` type, `WikilinkItemKind` type |
| `@utils/wikilinkMark.ts` | wikilink mark spec |
| `@utils/slashCommandExtension.ts` | `SlashCommand` extension |
| `@utils/slashCommandItems.ts` | `SLASH_COMMANDS` (27 entries; includes `database`, `new-note`, `new-folder`, `dbquery`, `whiteboard`, `diagram`, and the 5 AI commands), `filterSlashCommands` |
| `@utils/editorConfig.ts` | `createHnotesEditor`, `setMarkdownContent`, `getMarkdownFromEditor`, `getHnotesExtensions` |
| `@utils/dbqueryNodeExtension.ts` | `DbqueryAwareCodeBlock` — extends `CodeBlockLowlight` with a Svelte node view (`DbQueryNodeView.svelte`) for `dbquery` fenced code blocks. Same node type as code blocks, so markdown round-trips unchanged via `tiptap-markdown`. |
| `@utils/emojiPackImport.ts` | `validateEmojiSetJson`, `importFromFile`, `importFromUrl`, `checkIdConflict` — validates and imports emoji pack JSON from file or URL |

### Tab System & Sidebar

- **Tab model**: `openTab(path)` adds a new tab at the right end if not already open; switches to it if already open. No MRU reordering — tabs stay in the order they were opened.
- **`TabBar.svelte`**: Horizontal scrollable tab bar between sidebar and content. Type icons from `fileNodeKind()`. Close via × button or middle-click. Active tab styled with `--color-surface-active`.
- **Content switching**: `App.svelte` renders content based on `activeTab`/`tabKind()` from tabs store, not router state. `$effect` watches `activeTab`, flushes auto-save on leave, loads content, updates router URL.
- **Persistence**: `open_tabs`/`active_tab` saved to workspace via `PUT /workspaces/:id` with 500ms debounce. `restoreTabs()` filters stale paths. `TAB_TRASH = '__trash__'` sentinel for trash tab.
- **Collapsible sidebar**: `sidebar.svelte.ts` store manages collapsed state. `Cmd/Ctrl+B` toggles. Persisted as `sidebar_collapsed` workspace setting. Transition: 200ms ease-out on width.
- **Headers removed**: NoteEditor, NoteViewer, WhiteboardEditor, DiagramEditor, and DatabaseViewer no longer render title/path headers. Save status moved to toolbars; database name/edit controls moved to `db-toolbar` row.
- **Diagram custom nodes**: 5 node types (rect, circle, triangle, sticky, image) rendered via custom Svelte components. `DiagramNodeData` interface defines `label`, `kind?`, `fill?`, `borderColor?`, `src?`. Node `type` maps from `data.kind` on load (backward compatible — `undefined` = rect). Toolbar provides shape buttons (Rect, Circle, Triangle, Sticky, Image). Double-click or Enter on selected node triggers inline text editing via `diagramEdit.svelte.ts` store. Image nodes display uploaded images via `getAssetUrl(data.src, workspaceRoot)`, with placeholder for missing/broken images. Image nodes created through AssetPickerModal integration in the toolbar. Theme-aware default colors: all nodes use `var(--color-surface-primary)` for fill and `var(--color-border-primary)` for border; sticky notes use `var(--color-sticky-bg, #fef9c3)` which darkens per theme. Backward compatible: old diagrams with only `data: { label }` render as rectangles with theme defaults.

## Dev Server

- **Port**: 5173
- **Proxy**: `/api/v1` → `http://localhost:9080` (changeOrigin: true)
- **Entry**: `index.html` → `src/main.ts` → `App.svelte` → `NoteEditor.svelte` (when note selected)
- **Mount target**: `<div id="app">` in `index.html`

---
*Last updated: 2026-05-31. If you find this file stale, flag it to the user — do not silently work around it.*

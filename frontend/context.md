# hnotes Frontend Context

**Current Version**: v0.28.8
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

Each row describes *what kind of code* lives in the directory. The actual file listings and export surfaces live in the Store & Module Import Map further down — this avoids two places to keep in sync.

| Directory | Purpose |
|-----------|---------|
| `src/components/` | Svelte UI components (PascalCase files). Top-level holds the shell, editors, modals, panels, pickers, settings sections, and auth overlays. Feature subdirectories: `database/` (DatabaseViewer + CellEditor* + Kanban + Stamp + DbQuery embed), `dataviz/` (chart embed + renderer), `diagram/` (Svelte Flow editor + node types), `whiteboard/` (Fabric.js editor + toolbar + property bars + Frame), `mindmap/` (radial overlay + node). |
| `src/stores/` | Svelte 5 runes-based reactive state (`.svelte.ts`). Export getter functions and action functions; never export `$state` directly. Most are singletons; `canvasStore`, `canvasModalStore`, `modalStore`, and `floatingMenu` are factories used to build other stores (e.g. `whiteboard`/`diagram`/`writtenNote` share `canvasStore`'s surface; `slashMenu`/`wikilinkMenu` share `floatingMenu`'s). See the Store & Module Import Map below for the full list. |
| `src/api/` | Backend API client. `client.ts` is a barrel that re-exports from 18 per-resource modules (notes, assets, search, databases, themes, workspace, system, …); call from stores either via `@api/client` or directly from `@api/<resource>`. `http.ts` owns the typed `request<T>()` wrapper + timeout + auth-redirect handling. `url.ts` provides `?root=` query + path-segment encoders. |
| `src/utils/` | Pure utility/helper functions with no Svelte runtime deps — TipTap extensions (slash command, wikilink, image, dbquery node, placeholder config), SiYuan import (tree/assets/db/converter), rough.js helpers + render patch, image handling (files/paste/drop/node), markdown render, frontmatter, format, asset URL building, plugin loader, etc. See the Utilities import map below. Note: `siyuanDb` uses `randomHexId(24)` via `crypto.getRandomValues` because `crypto.randomUUID` is gated to secure contexts and fails on plain-HTTP LAN deploys. |
| `src/hooks/` | Plain-TS hook-style modules — co-located `.ts` + `.test.ts` pairs. Whiteboard internals (history, prefs, viewport, frame draw/membership, sketchy helpers), shared interaction primitives (keyboard shortcuts, resize), and feature-specific orchestration (note banner modals, database sort/filter). |
| `src/constants/` | App-wide constants. `iconGlyphs.ts` is the curated Lucide allow-list (135 glyphs after the Almanac Phase 0 extension — adds `table`, `share-2`, `pen-tool`, `pen-line`, `plus`, `calendar`, `chevrons-up-down`, `chevron-right`/`-down`, `bold`, `italic`, `square-check-big`, `quote`, `feather`, `scan`, `check`, `x`, `columns-3`, `mouse-pointer-2`, `lasso`, `pencil`, `eraser`, `diamond`, `minus`, `move-up-right`, `type`, `frame`, `group`, `undo-2`, `redo-2`, `zoom-in`/`-out`, `arrow-up-right`, `settings-2`, `ruler`) + pagination helpers for `IconPicker`; `iconGlyphComponents.ts` maps each glyph name to its `lucide-svelte/icons/<name>` import (one per glyph for tree-shaking). Append-only — renames break persisted `.icons.json` data. |
| `src/types/` | TypeScript type definitions + ambient module declarations (`tiptap-markdown.d.ts`, `tippy.js.d.ts`, `sql-js.d.ts`). |
| `src/styles/` | `theme.css` (CSS custom properties for the 7 built-in themes + custom themes; Almanac Day/Night blocks appended in Phase 1 of the redesign) + self-hosted `@font-face` blocks for Source Serif 4, Schibsted Grotesk, Newsreader, Archivo Narrow, JetBrains Mono, Caveat + theme-validation tests in `theme.test.ts`. |
| `data/` | Test fixture data (currently empty). |
| `public/` | Static assets served as-is. |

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
- **Theme**: `theme.svelte.ts` manages the active mode across 8 built-in themes (`light`, `dark`, `peaches`, `midnight-mint`, `ancient-bronze`, `concrete-mahogany`, `almanac-day`, `almanac-night`) + custom themes, persists to `localStorage`, reads `prefers-color-scheme`. `ThemeToggle.svelte` / `AppearanceSection.svelte` switch themes. The FOUC script in `index.html` validates the persisted mode against the known set. **Almanac redesign**: `almanac-day` (cream newsprint, brick-red `#B23A2B` accent) and `almanac-night` (warm near-black, terracotta `#DB5C45` accent — never gold) are the two Almanac editions, shipped Phase 1 of a 10-phase visual redesign. They introduce `--font-disp` (Newsreader), `--font-hand` (Caveat), `--color-border-strong` (3px rules), `--color-border-faint` (ruled-paper lines) tokens. **All eight themes now share the Almanac structural language** — Archivo Narrow `--font-ui`, JetBrains Mono `--font-mono`, zero `--border-radius-*`, soft shadows off with hard-offset shadows on modal/popover/sticky, and visible `--color-border-strong`/`-faint` rules — and differ only by colour palette; the six legacy themes stay selectable in Settings as colour alternates (dark editions carry light-on-dark border rules + true-black hard offsets, light editions an ink offset). `toggleMode()` (the sidebar moon/sun button) is a quick day/night flip between the two Almanac editions — any dark theme → `almanac-day`, any light theme → `almanac-night`; the full palette picker lives in `AppearanceSection.svelte` (Settings). `isDarkMode`/`DARK_MODES` classify a mode's canvas brightness, and a custom theme's light/dark variant overlays onto `light`/`dark`/`almanac-day`/`almanac-night` by that brightness so it survives the toggle. **Phase 2 (sidebar shell)** shipped: `FileTree.svelte` workspace row uses hexagon-seal + Newsreader name + chevrons-up-down + 28px action rail (`plus`/`calendar`/theme-toggle); search bar on `--color-surface-secondary` with mono `⌘K` chip; tree rows 30px / 9px gap / `--font-read` 14 (folders 600, files 400) / mono size-age chip / kid-kid2-kid3 indent (18/32/46px) / active = red wash + 3px red left seam + red label+glyph. `AppShell.svelte` masthead = Newsreader italic 27 wordmark + "A Field Notebook" tag line + 3px strong rule; footer nav (Mindmap/Settings/Trash) uses `git-fork`/`settings`/`trash-2` glyphs + ui small-caps labels + top 1px strong rule. `ThemeToggle.svelte` is a 28px square icon button (moon in light editions, sun in dark editions — including `almanac-night`).
- **Slash Menu**: `slashMenu.svelte.ts` manages slash command menu state (including `updateCommand` for range updates). `SlashMenu.svelte` renders command palette with its own scoped CSS for item layout. `@utils/slashCommandExtension.ts` provides TipTap `/` trigger with lazy renderer resolution (reads `renderer` at call time, not at initialization).
- **Router**: `router.svelte.ts` implements custom History API-based SPA router (replaces `svelte-routing`). URL pattern `/notes/:path*`. Supports deep links, browser back/forward, cursor/scroll position preservation. `AppView` = `notes | trash | database | whiteboard | diagram | writtenNote`. Path-based views: `/databases/<path>` (`navigateToDatabase`, strips `.hnotesdb`), `/whiteboards/<path>` (`navigateToWhiteboard`, keeps `.whiteboard`), `/diagrams/<path>` (`navigateToDiagram`, keeps `.diagram`), `/written-notes/<path>` (`navigateToWrittenNote`, keeps `.wnote`). The mindmap is an overlay, not a view — toggled via `mindmap.svelte:isOpen`, no URL route.
- **Whiteboard / Diagram**: `whiteboard.svelte.ts` and `diagram.svelte.ts` mirror each other — `loadX`/`createX`, debounced 1s auto-save via `scheduleSave(serialized)` + `flushSave()` on unmount, `isDirty`/`isSaving`/`error`, `?root=` scoping. Editors are lazy-loaded in `App.svelte` via `{#await import(...)}` so Fabric.js / @xyflow/svelte stay out of the initial bundle. `WhiteboardEditor.svelte` mounts Fabric imperatively in `onMount`/`onDestroy` (no React). `DiagramEditor.svelte` uses `<SvelteFlow bind:nodes bind:edges>` (native Svelte 5; `$state.raw` arrays) with `Background`/`Controls`/`MiniMap` and theme-reactive `colorMode`. Custom node components: `RectNode` (default), `CircleNode`, `TriangleNode`, `StickyNode`, `ImageNode` — registered via `nodeTypes` prop. Inline text editing via double-click or Enter key, managed through `diagramEdit.svelte.ts` store. `onMount` load maps `data.kind` to `node.type` for backward compatibility. **Almanac Phase 7** (canvas editors): `WhiteboardToolbar` = `.ctools` (46px, `--color-border-strong` bottom rule, 18px/1.9 icons, mono save status). `WhiteboardPropertyBar` = `.csub` (42px, `--color-surface-secondary` bg, hair bottom rule, ui 10/`.18em`/uppercase labels). Pen-type tab group: ui 11/`.1em`/uppercase, active = red underline (no fill). Size chips: mono 11, active = ink fill + paper text (bordered segmented control). Swatches: 18px square, 1px `--color-border-strong` border, active = red outline. All popups/swatches/selects: zero radius. `WhiteboardFloatingPropertyBar`: zero radius, strong border, `--shadow-dropdown`. `WhiteboardEditor` canvas: dot-grid at 22px spacing (was 20px). Written-note mode: ruled paper at 38px gap (was 32px) + red margin line at 62px (was 60px, now `--color-interactive` not `--color-danger`). Diagram editor deliberately not restyled (pending §52 Mermaid replacement per plan).
- **Database**: `database.svelte.ts` manages database schema, data, view state, and CRUD operations (load, addRow, deleteRowById, addColumn, deleteColumn, updateColumn, updateCell, updateDatabaseName). Workspace-scoped via `?root=`. `DatabaseViewer.svelte` renders table view with inline cell editing, column context menus, add column/row. Cell editor components in `src/components/database/CellEditor*.svelte` for each ColumnType. `loadDatabase` uses a generation counter to guard against stale responses. `clearDatabase()` is called when `DatabaseViewer` unmounts. `updateColumn` accepts a `{ name?, options? }` patch — rename and select-option mutation; column `type` is immutable post-create. Context menu clamped to viewport bounds. `getCellValue` returns `defaultCellValue(column.type)` for null/undefined cells. **Per-path revision counter** (`getDbRevision(path)` / `bumpDbRevision(path)`) bumps on every successful `updateCell`/`addRow`/`deleteRowById`/`reorderRowsByIds`; `DbQueryEmbed` subscribes via `$effect` so concurrent edits to the same `.hnotesdb` invalidate cached query results across all mounted embeds.
- **Database query embeds**: ` ```dbquery ` fenced code blocks render as live SQL results via a TipTap node view. `DbqueryAwareCodeBlock` (in `@utils/dbqueryNodeExtension.ts`) extends `CodeBlockLowlight` with a Svelte node view (`DbQueryNodeView.svelte`) that always shows the SQL source as an editable `<pre><code>` plus `DbQueryEmbed.svelte` directly below. The embed parses a `-- @from <path>` SQL-comment directive (`parseDbqueryFence` in `@utils/markdown.ts`), calls `queryDatabase(path, sql, root?)` (`@api/client`), and renders results in a small table. When the backend marks the result `editable` and a column resolves to a real `col_id`, the matching `CellEditor*` is mounted inline; saves go through `updateCell` (which bumps the per-path revision). Underscore-prefixed columns (`_row_id`, `_created_at`, `_updated_at`, `_position`) are hidden by default; alias them to surface (`SELECT _created_at AS Created`).
- **Cross-store calls**: stores import from other stores freely (e.g., `dailyNote.svelte.ts` calls `getActiveWorkspace`/`syncActiveWorkspaceSettings` on `workspaceStore` plus `refreshTree`/`expandPath`/`pathExists` on `fileTree`; `wikilinkCreate.svelte.ts` calls `getTree`/`createNewNote` on `fileTree` plus `openTab` on `tabs`; `search.svelte.ts` calls `getActiveWorkspace` plus `openTab`). Most chains funnel through `workspaceStore` (for `?root=` scoping) and `fileTree` (for tree state).
- **Testing**: most stores expose a reset function for test isolation — usually `resetStore()`, sometimes a store-specific name (`resetIconsStore`, `resetDailyNoteStore`, `resetApiKeysStore`, `resetPluginsStore`, etc.). Roughly 33 of 52 stores export one today; the rest either don't need teardown (pure getters over external state) or rely on the harness re-mounting.
- **Auth overlay components**: `LockScreen.svelte` and `PincodeSetup.svelte` are full-page overlays mounted by `App.svelte` based on the auth store's `pincodeSet` and `authenticated` state. Both share a `PinInput.svelte` digit-entry component and parse 429 responses via `@utils/authErrors.ts:parseLoginError`, which reads the backend's `retry_after_seconds` JSON field (Goal 47 wire contract). On 429, both components call `auth.svelte.ts:setRateLimitedUntil(lockoutUntilMs)`; the auth store's `isRateLimited()` derived from `rateLimitedUntil > Date.now()` then gates a `$derived` `locked` flag that disables the input and renders a live countdown via `rateLimitSecondsRemaining`. A `$effect` runs a 250ms interval to drive the countdown re-render only while locked, and clears the lockout timestamp when the countdown reaches 0. `setupPincode` / `login` / `changePincode` all reset `rateLimitedUntil = null` on success so a single mistake doesn't lock out the user for the rest of the session. `getAuthStatus` reports both `pincode_set` and `authenticated` (validates session cookie server-side) so the frontend can decide on mount whether to skip the lock screen (valid remember-me cookie) without a probing authenticated request.
## API Client

- **Location**: `src/api/client.ts`
- **Base URL**: `/api/v1` (proxied to `localhost:9080` in dev via Vite proxy).
- **Pattern**: Typed `request<T>()` wrapper over `fetch` with timeout (10s default).
- **All types imported from** `@app-types/index`.
- **Markdown rendering**: `@utils/markdown.ts` renders markdown to sanitized HTML using `marked` + `highlight.js` + `dompurify` (used by `NoteViewer.svelte`).
- **TipTap editor**: `@utils/editorConfig.ts` builds the configured TipTap editor — `createHnotesEditor(initial, onChange?, onWikilinkClick?)` and the underlying `getHnotesExtensions()`. The full extension set is listed in the Utilities import map further down (`@utils/editorConfig.ts` row); summary: StarterKit + `DbqueryAwareCodeBlock` (extends `CodeBlockLowlight` with the dbquery/dataviz node view) + Strike + Underline + Link + Placeholder + `tiptap-markdown` (Markdown) + TaskList/TaskItem + Highlight + Table suite + WikilinkMark + ImageNode/Paste/Drop + SlashCommandExtension + WikilinkExtension. Uses `lowlight` for syntax highlighting. `svelte-tiptap` provides `EditorContent` (Svelte wrapper) plus `SvelteNodeViewRenderer` / `NodeViewWrapper` / `NodeViewContent` used by `CodeBlockNodeView.svelte` (which superseded `DbQueryNodeView.svelte` — the latter still exists on disk as an unused remnant).

## Workspace Architecture (v0.10.19)

Workspaces scope all note operations to an arbitrary filesystem directory via `?root=` query parameters. The old path-prefixing model (`joinWorkspacePath`) has been fully removed.

### Key Patterns

- **All note API calls send `?root=<absolute_path>`** — `getNote`, `createNote`, `updateNote`, `deleteNote`, `moveNote` append `?root=${encodeURIComponent(root)}` when a workspace root is available. Paths in request bodies and URL segments are always relative (e.g., `notes/my-note.md`).
- **No `joinWorkspacePath()`** — removed entirely. Workspace roots are absolute paths (e.g., `/home/user/MyNotes`), never stripped or modified before sending.
- **File tree and tags also use `?root=`** — `getFileTree`, `getTags`, `getTagNotes`, `batchTrash`, `batchMove`, `uploadAsset`, `listAssets` all support `?root=` the same way.
- **`DirectoryBrowserModal.svelte`** is the in-app folder picker. It walks the backend host's filesystem over `GET /api/v1/system/list-directory` and creates new folders via `POST /api/v1/system/create-directory`. Replaced the earlier `pickDirectory()` / `POST /api/v1/system/pick-directory` flow, which only worked when the backend and browser ran on the same machine (it relied on the `rfd` crate to open an OS-native dialog on the backend host).
- **Zero-workspace state** — server starts with no workspaces (no auto-provisioning). The frontend gracefully handles this:
  - `EmptyWorkspaceCTA.svelte` renders a full-page "Welcome to hnotes — create a workspace" prompt with a "Choose Folder..." button when `getWorkspaces().length === 0`
  - `WorkspaceSwitcher.svelte` shows "No workspace — create one" label when the list is empty, clicking it opens Settings → Workspaces
  - `workspaceStore.applyWorkspaceChange(null)` clears all scope roots but does NOT attempt tree/tag loads
- **`WorkspaceSection.svelte`** — create/edit forms have a "Choose Folder..." button that opens `DirectoryBrowserModal`. After selection, the root path field becomes `readonly` with the selected absolute path. The old `nameToRootPath()` auto-derivation has been removed. Validation enforces absolute paths (must start with `/`).
- **Workspace root paths are never stripped** — `applyWorkspaceChange()` passes `workspace.root_path` verbatim (the old `replace(/^\/+/, '')` was removed in 2C). Leading `/` is preserved for `?root=` encoding.

### Component Overview

| Component | Purpose |
|-----------|---------|
| `EmptyWorkspaceCTA.svelte` | Full-page CTA shown when zero workspaces exist. "Choose Folder..." opens `DirectoryBrowserModal` → inline name input → `createWorkspace(name, path)`. Handles cancel, loading, and error states. |
| `WorkspaceSwitcher.svelte` | Dropdown in FileTree header. Zero-workspace: shows "No workspace — create one" (click opens Settings → Workspaces). Normal: shows active workspace name with dropdown. **Almanac Phase 9**: dropdown now has a "Workspaces" ui small-caps header (§10 `.pop .ph`), each option has a 20px square Hexagon seal (§10 `.pop .pi .seal`), active option shows a red Check, options in `--font-read` 14, "+ New workspace" / "Manage workspaces" in ui small-caps accent red. |
| `WorkspaceSection.svelte` | Settings modal section. Create/edit/delete workspaces with directory picker for root paths. |

## Component Conventions

- **Props**: typed via `interface Props { ... }` with `let { prop }: Props = $props()` (Svelte 5 runes API).
- **Reactivity**: `$derived()` for computed values from stores, `$effect()` for side effects. Use `untrack()` inside `$effect` to prevent reactive reads.
- **No SvelteKit** — plain Svelte SPA with Vite. Custom router in `@stores/router.svelte.ts`.
- **Routing**: Custom History API-based router since `svelte-routing` v2.13.0 is incompatible with Svelte 5. URL pattern `/notes/:path*`.
- **{@html}**: Used in `NoteViewer.svelte` for rendered markdown; sanitized via DOMPurify.
- **TipTap editor**: `NoteEditor.svelte` uses `svelte-tiptap` `EditorContent` component + `@stores/noteEditor.svelte` for auto-save. `EditorToolbar.svelte` receives editor instance as prop. **Almanac Phase 4**: `ToolButton` is the shared `.eb` (32px, ui 12/`.1em`/uppercase/700, `--color-text-primary` ink, hover = surface-hover + red, zero radius; icon-only 34px square with 18px/1.9 glyphs; `active` = red text + 2px underbar; `accent` = red text in all states — the lone red action; `serif` variant uses `--font-read` 14/no-uppercase for the Paragraph ▾ trigger). `ToolbarDivider` = 1px×18px with 9px margins. `EditorToolbar` layout = `[Paragraph ▾] │ B I link highlighter │ list checklist quote image │ spacer │ Chat(red) Focus • Saved` (mono `• Saved` red-dot status far right; conflict keeps pill + Overwrite/Reload buttons). `ParagraphMenu` trigger = serif variant; dropdown items in `--font-read` 14. `OverflowMenu` = 34px icon-only trigger + serif dropdown items. **Almanac Phase 5** (note editor surfaces): `.measure` 720px (was 700), padding 54px 40px 80px (was 72/40/120); body serif 17/1.66 (was 1.72). `NoteMasthead` now renders a red ui small-caps **kicker** (parent folder path) above the title — Newsreader 48/1.03/600 (was Source Serif 4 46/500), byline in mono 11/`.04em` with a `--color-border-strong` bottom rule, tag pills as ui 10.5/`.12em`/uppercase with 1px hair border + no fill/no color (was 999px-radius surface-hover chips). Drop cap on `p.lead:first-letter` (Newsreader 62, accent red, float:left). `h2` = ui small-caps 13/`.2em`/uppercase/700 + 1px bottom hair rule (was serif 25/600). `strong` = heading ink, weight 700. Links = accent red + 45%-opacity red `border-bottom` via `color-mix`. Blockquote = top 2px red + bottom 1px strong rule, Newsreader italic 20 (was left-border + serif 16.5). Checklist = 18px square box, 1.5px secondary-ink border, zero radius; done → filled red + check glyph in paper color + strike-through label. Images = zero radius (was 8px). Wikilinks = accent red + dashed bottom. Empty note = serif italic hint + red caret, no chips. All prose rules mirrored in `NoteViewer.svelte` (`.prose` class) for read/write parity.
- **Modals**: `Modal.svelte` base with `AlertModal.svelte`, `ConfirmModal.svelte`, `PromptModal.svelte`, `CreateItemModal.svelte`. All use `interface Props { onConfirm, onCancel }` callbacks. `PromptModal` supports optional `onRemove` callback for destructive actions. `AttributesModal.svelte` does NOT wrap `Modal.svelte` — it renders its own overlay/dialog directly with `{#if isOpen}` to ensure store reactivity works correctly (avoids prop-indirection reactivity issues with Svelte 5 `$derived` values passed through component props). **Almanac Phase 8** (modal restyling): `Modal.svelte` — 1px `--color-border-strong` border, zero radius, `--shadow-modal` (hard-offset in Almanac themes), plain fade-in animation (removed scale/slide). `SettingsModal.svelte` — 1px strong border on the layout card, zero radius, sidebar items ui 11/`.1em`/uppercase/700 with active = accent red (was surface-active bg + 500 weight). Shared `.btn-confirm`/`.btn-cancel`/`.btn-danger` already consume `--border-radius-md` which is 0 in Almanac themes. Settings is already a modal (not a page) — the plan's structural conversion to numbered sections was not needed; only the styling was restyled.
- **Banner**: `NoteBanner.svelte` conditionally renders a banner image above the editor (no render when banner is null — no default gradient). Clicking a displayed banner opens the `BannerImagePicker` modal to change or remove it. `EditorToolbar.svelte` shows an "Add banner" button (only visible when no banner is set) that opens the same picker. Uses `@utils/frontmatter.ts` `setBannerPath` for frontmatter manipulation.
- **Asset Picker**: `ImagePicker.svelte` and `BannerImagePicker.svelte` are thin wrappers around `AssetPickerModal.svelte`, a shared modal with Upload/Browse tabs, path input, preview, caption, and paste/drop support. `AssetBrowser.svelte` is a reusable thumbnail grid for browsing existing workspace images. `AssetPickerModal` uses behavioral props (`showPathInput`, `showCaption`, `autoUploadSubmit`, `showPreviewStatus`, `previewObjectFit`) to control differences between banner and in-note pickers. Banner picker auto-submits on upload and shows "Image found/not found" status. In-note picker requires manual Insert click and has a caption field.
- **Database Viewer**: `DatabaseViewer.svelte` switches between `DatabaseTableView` (inline cell editing, column header right-click context menus, add column dropdown, add row button, inline name editing with Enter+blur double-save guard, row deletion with confirmation) and `KanbanView` (`KanbanCard` per row, grouped by a Select column). Cell editors: `CellEditorText`, `CellEditorNumber`, `CellEditorSelect`, `CellEditorMultiSelect`, `CellEditorDate`, `CellEditorCheckbox` (keyboard accessible: Enter/Space toggle), `CellEditorUrl`, `CellEditorNoteLink` (path validation and encoding for navigation). Load effect uses generation counter to discard stale responses. Store state cleared on unmount via `clearDatabase()`. **Almanac Phase 6** (database): `DatabaseToolbar` = `.dbtop` header (Newsreader 30 title, segmented Table/Kanban toggle with ink-fill active, zero-radius ui buttons, red `+ New Row`). `DatabaseTableView` = ledger table — ui small-caps 11/`.18em` headers + 2px strong bottom rule + mono `(type)` suffix, serif 15 body cells, 1px hair row rules, row hover = hover wash, zero-radius buttons. `KanbanView` = newspaper columns 268px separated by 1px vertical hair rules (no card-on-board), column head = ui small-caps title + mono count + 2px strong bottom rule, dashed `+ Add card` (ui small-caps, hover = red). `KanbanCard` = bordered, no fill, no radius; serif 15.5 title + mono 10.5 meta + bordered stamp badges. New `Stamp.svelte` — the status "rubber stamp" (`.stamp`) with 4 variants: `.done` (secondary ink), `.prog` (red), `.todo` (tertiary), `.stall` (dashed tertiary).
- **Attributes**: `AttributesModal.svelte` edits frontmatter key-value pairs. Self-contained component that reads open/close state directly from `@stores/attributesModal.svelte` store via `$derived(getIsOpen())`. Renders overlay+dialog inline with `{#if isOpen}` (no `Modal.svelte` wrapper). Handles own focus trapping, Escape key, and overlay click dismissal. Filters out `banner` key (managed by BannerImagePicker). Displays `tags` as comma-separated text (no brackets). "Add Attribute" button appends an empty editable entry row. Entries have stable unique IDs for `{#each}` keying. Duplicate key names prevented. `canSave` derived from validation (no empty keys, no duplicates).
- **Theme**: `ThemeToggle.svelte` placed in `FileTree.svelte` tree-actions div. Toggles `data-theme` attribute on `<html>`; persists to `localStorage`.
- **Toast**: `Toast.svelte` renders ephemeral notifications with auto-dismiss and undo callback support.
- **Trash**: `TrashView.svelte` displays trashed items with restore/empty actions; shows undo toast on delete.
- **Import/Export**: `ImportModal.svelte` displays progress and results for import operations. `import.svelte.ts` store manages state (progress, imported/failed lists, error). `startImport(files, targetPath, root?, allowAllFiles?)` sends files to the backend import endpoint; when `allowAllFiles` is true (SiYuan import), skips the `.md` filter to include `.hnotesdb` and image assets. `filePicker.ts` provides `openFilePicker` (file/directory picker via `<input>`), `isExternalFileDrag` (detect external vs internal drag), `readFilesFromDataTransfer` (recursive directory traversal via `webkitGetAsEntry`), and `filterMarkdownFiles` (.md filter). `zipExtractor.ts` provides `extractMarkdownFiles` (extract .md files from ZIP), `extractAllFiles` (all non-hidden files), `listZipEntries` (entry names only). `siyuanConverter.ts` orchestrates SiYuan export ZIP conversion: `detectSiyuanExport()` identifies SiYuan exports, `convertSiyuanZip()` converts `.sy` notes → markdown, `storage/av/*.json` → `.hnotesdb` SQLite, `assets/` images → `.assets/images/`. `siyuanTree.ts` renders `.sy` JSON content trees to Markdown. `siyuanDb.ts` converts SiYuan Attribute View JSON to `.hnotesdb` SQLite (uses `sql.js`). `siyuanAssets.ts` rewrites asset paths and filters image files. FileTree "+" menu and folder context menus offer "Import Files" / "Import Folder" / "Import from ZIP" / "Export as ZIP". Note context menu offers "Export Note" (raw .md download). Folder ➕ menu also offers "Export as ZIP". `exportWorkspace(root?, path?)` exports a workspace or folder as a ZIP blob. `exportNote(path, root?)` exports a single note as raw markdown text.
- **Custom Icons**: `icons.svelte.ts` store provides `setIconForPath` and `removeIconForPath` actions that call the backend API and refresh the tree — no local `iconsMap` state. `FileNode.icon` from the tree API is the canonical source. **Tile+glyph picker** (`IconPicker.svelte`): popover for the tile+glyph icon system. Two axes — Color (6 accents + reset) and Glyph (curated Lucide allow-list in `@constants/iconGlyphs.ts`). Glyph grid is **paginated 50 per page** (`ICON_GLYPH_PAGE_SIZE`) via `glyphPage(page)` / `glyphPageOf(glyph)` helpers; the picker opens on the page containing the currently-selected glyph (page 0 if none/unknown) and provides prev/next buttons + a `page / total` indicator. Component bindings live in `@constants/iconGlyphComponents.ts` (one `lucide-svelte/icons/<name>` import per glyph for tree-shaking). The allow-list is append-only — renames break persisted `.icons.json` data. Backend (`src/icons/mod.rs`) is a dumb store and does not validate glyph names. *(The earlier `EmojiPicker.svelte` + `emojiSets.svelte.ts` store + `emojiPackImport.ts` util have all been removed; `IconPicker` is the only current icon picker.)*
- **Dataviz charts**: `dataviz` fenced code blocks embed chart visualizations in notes. `DatavizEmbed.svelte` renders a chart from a database query, following the `DbQueryEmbed` pattern. `ChartRenderer.svelte` uses Chart.js for 8 chart types (bar, line, pie, scatter, area, table, heatmap, treemap). `@utils/datavizConfig.ts` parses the fence body (`-- @from <path>` + YAML-like key-value config) and generates SQL via `generateDatavizSQL()`. Config types: `DatavizConfig`, `DatavizChartType` in `@app-types/index`. `CodeBlockNodeView.svelte` (replaces `DbQueryNodeView`) handles both `dbquery` and `dataviz` code blocks. NoteViewer hydrates `dataviz` placeholders via `hydrateEmbeds()`. `/Data Viz` slash command inserts a template. No backend changes — reuses `POST /databases/:path/query`.
- **Drag-and-drop import**: External file drops use `webkitGetAsEntry()` API to recursively read directories. The `DataTransfer.files` list alone does NOT enumerate folder contents — only the folder entry itself. `FileWithPath` interface annotates files with `_relativePath` to preserve directory structure. Internal drags use `text/plain` data to distinguish from external drags (`Files` type without `text/plain`). External drops show green indicator (`.drag-over-external` CSS class) and a "Drop files to import" overlay.

## Test Setup

- **Framework**: Vitest 3 with `@testing-library/svelte` + `@testing-library/user-event`.
- **Environment**: jsdom.
- **Globals**: `true` (describe/it/expect available without imports).
- **File pattern**: `src/**/*.test.ts` — test files co-located with source.
- **Browser resolve conditions**: `vitest.config.ts` sets `resolve.conditions: ['browser']` so `svelte` resolves to its client build under jsdom. Without this, svelte-tiptap's `mount(...)` (used to instantiate node views like `DbQueryNodeView`) hits svelte's server entry and throws `lifecycle_function_unavailable` whenever a code block is present in editor tests.
- **File listing**: roughly 122 test files. The previous hand-maintained per-file table rotted faster than it was refreshed and was dropped in favor of `find frontend/src -name '*.test.ts'`. Each test file sits next to the source it covers — `foo.svelte.ts` ↔ `foo.test.ts`, `Bar.svelte` ↔ `Bar.test.ts`. Probe tests use `.probe.test.ts`.
- **Run all tests**: `npm test` (=`vitest run`).
- **Run single file**: `npx vitest run src/stores/fileTree.test.ts`.
- **Watch mode**: `npm run test:watch` (=`vitest`).

## Store & Module Import Map

**Never guess import paths.** Verify the exact module path before writing an import. The most common mistakes are listed in the project rules (AGENTS.md). Below is a comprehensive reference.

### Stores (`@stores/*`)

Import path style: `from '@stores/<name>.svelte'` (Vite resolves `.svelte.ts`). All 52 stores listed alphabetically. Key exports are abbreviated — read the source for the full surface.

| Module | Key Exports |
|--------|-------------|
| `@stores/aiChat.svelte` | `getConversations`, `getMessages`, `getIsStreaming`, `getStreamingContent`, `getStreamingThinking`, `loadConversations`, `createNewConversation`, `sendMessage`, `cancelStreaming`, `addContextNote`, `clearError`, `resetStore` |
| `@stores/aiChatPanel.svelte` | `getIsOpen`, `toggleChatPanel`, `openChatPanel`, `closeChatPanel`, `resetStore`. `AiChatPanel.svelte` is the docked right 360px panel (Almanac Phase 9 §13): red square "h" seal header + ui small-caps kicker + Newsreader title, 2px strong bottom rule; message thread at 18px padding/gap; input area with 2px strong top rule, serif field + red Send button; context badges as ui small-caps bordered chips; `.app-chat-panel` in theme.css uses `--color-surface-primary` bg + `--color-border-strong` left border. |
| `@stores/aiConfig.svelte` | `getConfig`, `getAvailableModels`, `getIsConfigured`, `loadConfig`, `saveConfig`, `fetchModels`, `saveAndFetchModels`, `testConnection`, `clearError`, `resetStore` |
| `@stores/aiPromptModal.svelte` | `getIsOpen`, `getTitle`, `getMessage`, `getPlaceholder`, `getSubmitLabel`, `openPromptModal`, `submitPromptModal`, `cancelPromptModal`, `resetStore` |
| `@stores/aiSlashLoading.svelte` | `getAiSlashLoading`, `setAiSlashLoading`, `resetStore` |
| `@stores/apiKeys.svelte` | `getApiKeys`, `isApiKeysLoaded`, `loadApiKeys`, `createNewApiKey`, `revokeApiKey`, `resetApiKeysStore` |
| `@stores/attributesModal.svelte` | `getIsOpen`, `openAttributesModal`, `closeAttributesModal`, `resetStore` |
| `@stores/auth.svelte` | `getPincodeSet`, `getAuthenticated`, `isLoading`, `getRateLimitedUntil`, `isRateLimited`, `checkAuthStatus`, `setupPincode`, `login`, `logout`, `changePincode`, `setRateLimitedUntil` |
| `@stores/backlinks.svelte` | `getBacklinks`, `isScanning`, `getError`, `getScannedPath`, `scanBacklinks`, `clearBacklinks`, `resetStore` |
| `@stores/canvasModalStore.svelte` | `createCanvasModalStore` — factory used by the create-whiteboard/diagram/written-note modals |
| `@stores/canvasStore.svelte` | `createCanvasStore` — factory; produces the load/save/dirty/error surface shared by `whiteboard`, `diagram`, `writtenNote` |
| `@stores/chatPanelWidth.svelte` | `getChatPanelWidth`, `setChatPanelWidth`, `getChatPanelMinWidth`, `getChatPanelMaxWidth` |
| `@stores/createDatabaseModal.svelte` | `getIsOpen`, `openCreateDatabaseModal`, `closeCreateDatabaseModal`, `getSelectedTemplate`, `setSelectedTemplate`, `confirmCreateDatabase`, `resetStore` |
| `@stores/createDiagramModal.svelte` | `getIsOpen`, `getParentPath`, `openCreateDiagramModal`, `closeCreateDiagramModal`, `confirmCreateDiagram`, `resetStore` |
| `@stores/createItemModal.svelte` | `getIsOpen`, `getType`, `getNoteSubtype`, `setNoteSubtype`, `getParentPath`, `getSelectedTemplate`, `openCreateItemModal`, `closeCreateItemModal`, `setSelectedTemplate`, `confirmCreateItem`, `resetStore` |
| `@stores/createWhiteboardModal.svelte` | `getIsOpen`, `getParentPath`, `openCreateWhiteboardModal`, `closeCreateWhiteboardModal`, `confirmCreateWhiteboard`, `resetStore` |
| `@stores/dailyNote.svelte` | `getDailyNoteConfig`, `saveDailyNoteSetting`, `openOrCreateDailyNote`, `getError`, `resetDailyNoteStore` — per-workspace daily-note config (folder / format / template) lives in `Workspace.settings` |
| `@stores/database.svelte` | `getCurrentDatabase`, `getCurrentSchema`, `getCurrentData`, `getCurrentDatabasePath`, `getCurrentView`, `isLoading`, `getError`, `getIsDirty`, `getWorkspaceRoot`, `loadDatabase`, `addRow`, `deleteRowById`, `reorderRowsByIds`, `addColumn`, `updateColumn`, `deleteColumn`, `updateCell`, `updateDatabaseName`, `setCurrentView`, `clearDatabase`, `getDbRevision`, `bumpDbRevision` |
| `@stores/diagram.svelte` | Re-exports the `canvasStore` surface with diagram-specific names: `loadDiagram`, `createDiagram`, `scheduleSave`, `flushSave`, `clearDiagram`, `getCurrentData`, `getCurrentPath`, `isLoading`, `isSaving`, `isDirty`, `getError`, `getWorkspaceRoot`, `resetStore`. Same shape as `whiteboard` and `writtenNote`. |
| `@stores/diagramEdit.svelte` | `startEditing(nodeId)`, `stopEditing()`, `getEditingNodeId()` — tracks which diagram node is in inline-edit mode |
| `@stores/fileTree.svelte` | `getCurrentRootPath`, `setCurrentRootPath`, `getDragSourcePath`, `setDragSourcePath`, `getTree`, `isLoading`, `getError`, `isExpanded`, `toggleExpanded`, `expandPath`, `refreshTree`, `loadTree`, `findNodeByPath`, `pathExists`, `createNewNote`, `createNewFolder`, `deleteNode`, `moveNode` |
| `@stores/floatingMenu.svelte` | `createFloatingMenuStore<T>()` factory + `FloatingMenuApi<T>` interface (`updateCommand` included). Used by `slashMenu`, `wikilinkMenu`, `modalStore`. |
| `@stores/focusMode.svelte` | `isFocusMode`, `toggleFocusMode`, `exitFocusMode`, `resetStore` — drives the chrome-hiding focus mode wired into editor/whiteboard/diagram toolbars + AppShell. **Almanac Phase 9**: AppShell renders `.focusbar` (top-right "Focus" red + "Exit") + `.focusfoot` (bottom-center mono "⌘⏎ to exit · Esc to exit"). Exit via Esc or ⌘⏎. Note editor/viewer measure shrinks to 680px (was 720) with `padding:96px 24px 80px` while focused. |
| `@stores/icons.svelte` | `setIconForPath`, `removeIconForPath`, `resetIconsStore` — actions only; `FileNode.icon` from the tree API is the canonical source |
| `@stores/imagePicker.svelte` | `getIsOpen`, `openImagePicker`, `closeImagePicker`, `insertImage`, `resetStore` |
| `@stores/imageUpload.svelte` | `isUploading`, `getError`, `clearError`, `uploadAndInsertImage`, `resetStore` |
| `@stores/import.svelte` | `getIsImporting`, `getImportProgress`, `getImported`, `getFailed`, `getImportError`, `getShowResults`, `startImport`, `dismissResults`, `resetStore` |
| `@stores/mindmap.svelte` | `isOpen`, `openMindmap`, `getBacklinkEdges`, `isBacklinksLoading`, `getHoveredId`, `setHoveredId`, `isCollapsed`, `getCollapsed`, `toggleCollapse`, `getWorkspaceName` |
| `@stores/modalStore.svelte` | `createModalStore` — generic open/close factory used by alert/confirm/prompt and other modal stores |
| `@stores/multiSelect.svelte` | `getLastClickedPath`, `setLastClickedPath`, `isMultiSelected`, `addToSelection`, `removeFromSelection`, `toggleInSelection`, `clearMultiSelection`, `getMultiSelectedPaths`, `getMultiSelectionCount`, `flattenTree`, `selectRange` |
| `@stores/noteEditor.svelte` | `getEditorContent`, `getBodyContent`, `getEditingPath`, `getModified`, `isSaving`, `getSaveError`, `getSaveStatus`, `hasUnsavedChanges`, `isEditing`, `getCurrentBanner`, `startEditing`, `stopEditing`, `setEditorContent`, `flushAutoSave`, `saveNote`, `forceOverwrite`, `reloadNote`. `SaveStatus` type = `'idle' | 'unsaved' | 'saving' | 'saved' | 'conflict'`. |
| `@stores/noteViewer.svelte` | `getCurrentPath`, `getContent`, `getModified`, `getBanner`, `isLoading`, `getError`, `getWorkspaceRoot`, `setWorkspaceRoot`, `loadNote`, `clearViewer` |
| `@stores/persistedState.svelte` | `persistedNumber` — small `$state` factory that round-trips through `localStorage` via `safeGetItem`/`safeSetItem`. Used by `chatPanelWidth`, `sidebarWidth`. |
| `@stores/plugins.svelte` | `getPlugins`, `isPluginsLoaded`, `loadPlugins`, `installPlugin`, `togglePlugin`, `removePlugin`, `loadPluginSettings`, `savePluginSettings`, `resetPluginsStore` |
| `@stores/router.svelte` | `getCurrentPath`, `getCurrentView`, `getCurrentDatabasePath`, `getCurrentWhiteboardPath`, `getCurrentDiagramPath`, `getCurrentWrittenNotePath`, `isRouterInitialized`, `navigateToPath`, `navigateToRoot`, `navigateToTrash`, `navigateToDatabase`, `navigateToWhiteboard`, `navigateToDiagram`, `navigateToWrittenNote`, `initRouter`, `destroyRouter` |
| `@stores/search.svelte` | `getQuery`, `getResults`, `isLoading`, `getError`, `getIsOpen`, `getSelectedIndex`, `openSearch`, `closeSearch`, `selectResult`, `setQuery`, `selectUp`, `selectDown` |
| `@stores/selectedNote.svelte` | `getSelectedPath`, `setSelectedPath`, `isSelected`, `clearSelection`, `resetStore` |
| `@stores/settings.svelte` | `getRegistry`, `getActiveSection`, `getOpenSettingsRequest`, `consumeOpenSettingsRequest`, `isWorkspaceCreateRequested`, `consumeWorkspaceCreateRequest`, `requestOpenSettings`, `registerSection`, `setActiveSection`, `loadActiveSection` |
| `@stores/sidebar.svelte` | `isSidebarCollapsed`, `toggleSidebar`, `collapseSidebar`, `expandSidebar`, `restoreSidebarState`, `flushSidebarState`, `resetStore` |
| `@stores/sidebarWidth.svelte` | `getSidebarWidth`, `setSidebarWidth`, `getMinWidth`, `getMaxWidth` — persisted via `persistedState` |
| `@stores/slashMenu.svelte` | Re-exports `floatingMenu`'s `createFloatingMenuStore` surface: `getIsOpen`, `getItems`, `getSelectedIndex`, `getDecorationNode`, `openMenu`, `updateItems`, `updateCommand`, `closeMenu`, `selectUp`, `selectDown`, `executeSelected`, `executeByIndex` |
| `@stores/tabs.svelte` | `getOpenTabs`, `getActiveTab`, `isOpen`, `openTab`, `closeTab`, `switchTab`, `tabName`, `tabKind`, `persistTabs`, `restoreTabs`, `MAX_TABS`, `TAB_TRASH`, `resetStore` |
| `@stores/tags.svelte` | `setWorkspaceRoot`, `getWorkspaceRoot`, `getTagsList`, `getSelectedTag`, `getTagNotesList`, `isTagsLoading`, `getTagsError`, `fetchTags`, `selectTag`, `clearTagSelection`, `refreshTags` |
| `@stores/templates.svelte` | `getTemplates`, `getNoteTemplates`, `getDatabaseTemplates`, `getFolderTemplates`, `getWorkspaceRoot`, `setWorkspaceRoot`, `isLoading`, `getError`, `fetchTemplates`, `createTemplateFromItem`, `instantiateTemplate` |
| `@stores/theme.svelte` | `getCurrentMode`, `getScope`, `setScope`, `getCurrentThemeId`, `getCustomThemes`, `isLoadingThemes`, `loadThemes`, `restoreWorkspaceTheme`, `selectTheme`, `saveCustomTheme`, `updateCustomTheme`, `deleteCustomTheme`, `initTheme`, `toggleMode`, `setMode`, `isDarkMode`, `DARK_MODES` |
| `@stores/toast.svelte` | `getToast`, `showToast`, `dismissToast`, `handleUndo`, `resetStore` |
| `@stores/trash.svelte` | `getItems`, `isLoading`, `getError`, `isRestoring`, `isEmptying`, `setWorkspaceRoot`, `getWorkspaceRoot`, `fetchTrash`, `restoreItem`, `emptyAllTrash` |
| `@stores/whiteboard.svelte` | Re-exports the `canvasStore` surface with whiteboard-specific names: `loadWhiteboard`, `createWhiteboard`, `scheduleSave`, `flushSave`, `clearWhiteboard`, `getCurrentData`, `getCurrentPath`, `isLoading`, `isSaving`, `isDirty`, `getError`, `getWorkspaceRoot`, `resetStore`. 1s debounced auto-save. |
| `@stores/wikilinkCreate.svelte` | `getIsOpen`, `getTargetName`, `openWikilinkCreate`, `resolveWikilinkClick`, `handleConfirmCreate`, `handleCancelCreate` |
| `@stores/wikilinkMenu.svelte` | Re-exports `floatingMenu`'s `createFloatingMenuStore` surface (same shape as `slashMenu`). |
| `@stores/workspaceStore.svelte` | `getWorkspaces`, `getActiveWorkspaceId`, `getActiveWorkspace`, `isLoading`, `isInitialized`, `initWorkspaces`, `syncActiveWorkspaceSettings`, `setActiveWorkspace`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace`. Per-workspace settings written out-of-band must call `syncActiveWorkspaceSettings` to update the in-memory cache. |
| `@stores/writtenNote.svelte` | Re-exports the `canvasStore` surface with written-note-specific names: `loadWrittenNote`, `createWrittenNote`, `scheduleSave`, `flushSave`, …. Same shape as `whiteboard` and `diagram`. |

### Slash/Wikilink Extension Priority

Extension priority (`priority: 200`) on `SlashCommandExtension` and `WikilinkExtension` ensures their Suggestion plugins sort before StarterKit in ProseMirror's plugin chain, so `handleKeyDown` fires first when suggestions are active. `SlashMenu.svelte` and `WikilinkMenu.svelte` are self-contained components — each owns its own positioning, scrollIntoView, and click-outside logic.

### API Client (`@api/*`)

`@api/client` is a thin barrel — it re-exports every public function from the per-resource modules below, so most callers can just `import { foo } from '@api/client'`. The per-resource modules are also importable directly if you want a tighter dependency surface.

| Module | Key Exports |
|--------|-------------|
| `@api/client` | Barrel re-exporter for the 18 resource modules below. |
| `@api/http` | `request<T>`, `requestText`, `requestStream`, `fetchWithTimeout`, `handleErrorResponse`, `isAuthEndpoint`, `RequestOptions`, `ApiRequestError` — typed fetch wrapper with timeout + auth-redirect handling. |
| `@api/url` | `rootQuery`, `encodePathSegments` — `?root=` builder + path-segment encoders. |
| `@api/system` | `healthCheck`, `getBackendVersion`, `listDirectory`, `createDirectory`, `getFileTree` |
| `@api/notes` | `getNote`, `createNote`, `updateNote`, `deleteNote`, `moveNote`, `listTrash`, `restoreFromTrash`, `emptyTrash`, `batchTrash`, `batchMove` |
| `@api/assets` | `uploadAsset`, `listAssets` |
| `@api/search` | `searchNotes` |
| `@api/importExport` | `importNotes`, `exportWorkspace`, `exportNote` |
| `@api/databases` | `listDatabases`, `createDatabase`, `getDatabase`, `updateDatabase`, `deleteDatabase`, `createRow`, `updateRow`, `deleteRow`, `reorderRows`, `queryDatabase` |
| `@api/whiteboards` | `createWhiteboard`, `getWhiteboard`, `updateWhiteboard` |
| `@api/diagrams` | `createDiagram`, `getDiagram`, `updateDiagram` |
| `@api/writtenNotes` | `createWrittenNote`, `getWrittenNote`, `updateWrittenNote` |
| `@api/templates` | `listTemplates`, `createTemplate`, `deleteTemplate`, `instantiateTemplate` |
| `@api/icons` | `getIcons`, `setIcon`, `removeIcon` |
| `@api/apiKeys` | `listApiKeys`, `createApiKey`, `deleteApiKey` |
| `@api/authClient` | `getAuthStatus`, `setupPincode`, `login`, `logout`, `changePincode` |
| `@api/plugins` | `listPlugins`, `getPluginDetail`, `uploadPlugin`, `enablePlugin`, `disablePlugin`, `deletePlugin`, `getPluginSettings`, `updatePluginSettings` |
| `@api/themes` | `listThemes`, `getTheme`, `createTheme`, `updateTheme`, `deleteTheme`, `getActiveTheme`, `setActiveTheme`, `setActiveThemeScope` |
| `@api/workspace` | `getWorkspaces`, `getActiveWorkspace`, `setActiveWorkspace`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace` |
| `@api/ai` | `getAiConfig`, `updateAiConfig`, `listModels`, `listConversations`, `createConversation`, `getConversation`, `deleteConversation`, `updateConversation`, `streamChat` (SSE async generator), `complete` |

### Utilities (`@utils/*`)

| Module | Key Exports |
|--------|-------------|
| `@utils/aiSlashCommands.ts` | `SYSTEM_PROMPTS`, `aiAskAction`, `aiWriteAction`, `aiSummarizeAction`, `aiImproveAction`, `aiTranslateAction` — the 5 AI slash-command actions + their system prompts. |
| `@utils/apiErrors.ts` | `parseLoadError`, `LoadErrorOptions` — translate API failures into user-facing messages. |
| `@utils/assetUrls.ts` | `getAssetUrl` — build the workspace-scoped `/api/v1/assets/...?root=...` URL for a relative asset path. |
| `@utils/authErrors.ts` | `parseLoginError`, `rateLimitSecondsRemaining`, `ParsedAuthError` — parses the backend's 401/429 responses including `retry_after_seconds` for the auth lockout countdown. |
| `@utils/cssSafety.ts` | `isValidCssColor`, `sanitizeCssColor`. |
| `@utils/datavizConfig.ts` | `parseDatavizFence`, `generateDatavizSQL`, `getValidChartTypes`. |
| `@utils/dbqueryNodeExtension.ts` | `DbqueryAwareCodeBlock`, `CodeBlockWithEmbeds` — extends `CodeBlockLowlight` with a Svelte node view for `dbquery` + `dataviz` fenced code blocks. Same node type as plain code blocks, so markdown round-trips unchanged via `tiptap-markdown`. |
| `@utils/diagramOrientation.ts` | `NodeOrientation`, `DEFAULT_ORIENTATION`, `nodeOrientation`, `handlePositions` — handle positions for diagram nodes based on orientation. |
| `@utils/directoryTree.ts` | `resolveDirectoryContext`, `buildDirectoryContent`, `DirectoryContext`, `DirectoryBuild` — helpers for the directory overview that the FileTree renders for folder nodes. |
| `@utils/editorConfig.ts` | `createHnotesEditor`, `getHnotesExtensions`, `getMarkdownFromEditor`, `setMarkdownContent`, `ContentChangeCallback` — builds the TipTap editor with the full extension set (StarterKit, DbqueryAwareCodeBlock, Strike, Underline, Link, Placeholder, Markdown, TaskList/Item, Highlight, Table*, WikilinkMark, ImageNode/Paste/Drop, SlashCommandExtension, WikilinkExtension). |
| `@utils/filePicker.ts` | `openFilePicker`, `isExternalFileDrag`, `readFilesFromDataTransfer`, `filterMarkdownFiles`, `FileWithPath`, `FilePickerOptions`. |
| `@utils/format.ts` | `formatFileSize`, `formatRelativeTime`, `formatRelativeTimeISO`, `formatDailyNoteName` — `formatDailyNoteName(format, d?)` renders a `Date` into a daily-note name using token-based formats (`YYYY/MM/DD/HH/mm`). |
| `@utils/frontmatter.ts` | `findFrontmatterBounds`, `parseFrontmatter`, `extractBannerPath`, `getBannerFromFrontmatter`, `setBannerPath`, `stripFrontmatter`, `prependFrontmatter`, `setFrontmatterKey`, `removeFrontmatterKey`, `setTagsInFrontmatter`, `extractTags`, `Frontmatter`, `FrontmatterBounds`. |
| `@utils/imageDrop.ts` | `ImageDrop`, `IMAGE_DROP_PLUGIN_KEY` — TipTap plugin for image drag-and-drop into the editor. |
| `@utils/imageFiles.ts` | `extractImageFiles`, `SUPPORTED_IMAGE_MIME`. |
| `@utils/imageNode.ts` | `ImageNode`, `ImageNodeAttributes`, `ImageAlignment` — TipTap node for in-note images. |
| `@utils/imagePaste.ts` | `ImagePaste`, `IMAGE_PASTE_PLUGIN_KEY` — TipTap plugin for image paste. |
| `@utils/markdown.ts` | `renderMarkdown`, `getMarkedInstance`, `parseDbqueryFence`, `DbqueryFence` — `marked` + `highlight.js` + DOMPurify pipeline used by `NoteViewer`. |
| `@utils/mimeTypes.ts` | `guessMimeType`. |
| `@utils/mindmapLayout.ts` | `MINDMAP_ROOT_ID`, `MINDMAP_RING_GAP`, `mindmapLabel`, `MindmapGraphNode`, `MindmapGraphEdge`, `MindmapPosition` — radial-layout primitives for the workspace mindmap. |
| `@utils/nodeEditing.ts` | `shouldEnterEditing`, `commitNodeEdit`, `handleNodeKeydown` — shared inline-edit helpers for diagram node types. |
| `@utils/pincodeInput.ts` | `isPinComplete`. |
| `@utils/pluginLoader.ts` | `loadPluginClient`, `unloadPluginClient`, `syncPluginClients`, `getLoadedPlugins`, `getPluginHooks`, `PluginHooks` — dynamic-import + hook registry for plugin client JS. |
| `@utils/roughRender.ts` | `roughOptionsFor`, `shouldUseRough`, `migrateLegacyHatchObject`, `SKETCHY_FILL_STYLES`, `SketchyFillStyle`, `_resetDrawableCache` — rough.js helpers + pen styles + legacy hatch migration. |
| `@utils/roughRenderPatch.ts` | `installRoughPatch` — monkey-patches Fabric prototypes to render sketchy strokes. |
| `@utils/searchSnippet.ts` | `sanitizeSnippet`. |
| `@utils/siyuanAssets.ts` | `rewriteAssetPath`, `isImageAsset`, `getAssetTargetPath`, `extractTitleImagePath`, `sanitizeForFilename`, `sanitizeTitleForFilename`. |
| `@utils/siyuanConverter.ts` | `detectSiyuanExport`, `convertSiyuanZip`, `isSiyuanId`, `joinPath`, `debugConversionResult`, `SiyuanConversionResult` — orchestrates SiYuan ZIP → hnotes conversion. |
| `@utils/siyuanDb.ts` | `initSqlJsOnce`, `formatSelectOptionsForBackend`, `extractSiyuanDate`, `extractSiyuanNumber`, `getSqlJs`, `__initSqlJsForTesting` — converts SiYuan Attribute View JSON to `.hnotesdb` SQLite (uses `sql.js`). Uses `randomHexId(24)` via `crypto.getRandomValues` because `crypto.randomUUID` is gated to secure contexts and fails on plain-HTTP LAN deploys. |
| `@utils/siyuanTree.ts` | `convertSiyuanNote`, `SiyuanNode`, `SiyuanListData`, `BlockRefMap`, `AvRefMap`, `ConvertedNote` — renders `.sy` JSON content trees to Markdown. |
| `@utils/slashCommandExtension.ts` | `SlashCommandExtension`, `SLASH_COMMAND_PLUGIN_KEY`, `SlashCommandRenderer`, `setSlashCommandRenderer`, `getSlashCommandRenderer`, `resetSlashCommandRenderer`. |
| `@utils/slashCommandItems.ts` | `SLASH_COMMANDS` (28 entries — verified by `slashCommandItems.test.ts`), `filterSlashCommands`, `SlashCommandItem`, `registerPluginSlashCommands`, `unregisterPluginSlashCommands`, `getPluginSlashCommands`. |
| `@utils/storage.ts` | `safeSetItem`, `safeGetItem`, `safeRemoveItem`. |
| `@utils/themeProperties.ts` | `THEME_PROPERTIES`, `getThemePropertyNames`, `getThemePropertyDefaults`, `getThemeCategories`, `getThemePropertiesByCategory`, `ThemePropertyDef`. |
| `@utils/urlSafety.ts` | `isSafeLinkUrl`, `isSafeHrefUrl`. |
| `@utils/wikilinkExtension.ts` | `WIKILINK_PLUGIN_KEY`, `WikilinkItemKind`, `WikilinkItem`, `WikilinkRenderer`, `setWikilinkRenderer`, `getWikilinkRenderer`. |
| `@utils/wikilinkMark.ts` | `WikilinkMark`, `encodeWikilinkPath`. |
| `@utils/wikilinkResolver.ts` | `resolveWikilink`, `getAllNoteNames`, `filterNoteNames`, `noteNameFromPath`, `fileNodeKind`, `WikilinkResolution`. |
| `@utils/zipExtractor.ts` | `extractMarkdownFiles`, `extractAllFiles`, `listZipEntries`, `isUnsafeImportPath`. |

### Tab System & Sidebar

- **Tab model**: `openTab(path)` adds a new tab at the right end if not already open; switches to it if already open. No MRU reordering — tabs stay in the order they were opened.
- **`TabBar.svelte`**: Horizontal scrollable tab bar between sidebar and content. Almanac §4 styling (Phase 3): 42px transparent strip with `0 22px` padding + 1px strong bottom rule; ui 12/`.13em`/uppercase labels with 1px hair `border-right` separators; active = accent red text + 2px red bottom underline (flush to strip bottom, no bg fill, zero radius); first tab has no left padding. Close via × glyph (12px) or middle-click. Active tab no longer uses `--color-surface-active` bg fill — purely typographic + the underline.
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
*Last updated: 2026-06-20. If you find this file stale, flag it to the user — do not silently work around it.*

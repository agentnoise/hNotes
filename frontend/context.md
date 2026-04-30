# hnotes Frontend Context

**Current Version**: v0.10.13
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
| `src/components/` | Svelte UI components (PascalCase files) — modals, editor, tree, panels, toast |
| `src/stores/` | Svelte 5 runes-based reactive stores (`.svelte.ts`) — fileTree, noteEditor, noteViewer, router, theme, tags, trash, toast, backlinks, slashMenu, wikilinkMenu, selectedNote, attributesModal |
| `src/api/` | Backend API client functions (`client.ts`) |
| `src/types/` | TypeScript type definitions + ambient module declarations (`tiptap-markdown.d.ts`, `tippy.js.d.ts`) |
| `src/utils/` | Pure utility/helper functions (no Svelte deps) — markdown rendering, editor config, wikilink resolver/extension/mark, slash command extension/items, frontmatter parser |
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
- **Wikilinks**: `@utils/wikilinkExtension.ts` provides TipTap `[[` autocomplete. `@utils/wikilinkResolver.ts` resolves targets to file paths. `wikilinkMenu.svelte.ts` manages menu state. `WikilinkMenu.svelte` renders floating autocomplete.
- **Backlinks**: `backlinks.svelte.ts` scans notes for incoming `[[wikilink]]` references. `BacklinksPanel.svelte` displays backlinks.
- **Tags**: `tags.svelte.ts` manages tag state (list, selected tag, tag notes). `TagsPanel.svelte` displays tag badges with counts. `markdown.ts` renders `#tag` as clickable badges.
- **Trash**: `trash.svelte.ts` manages trash list, restore, empty operations. `TrashView.svelte` displays trash items with undo toast.
- **Toast**: `toast.svelte.ts` manages ephemeral toast notifications (auto-dismiss, undo callback support). `Toast.svelte` renders toast stack.
- **Theme**: `theme.svelte.ts` manages light/dark mode toggle, persists to `localStorage`, reads `prefers-color-scheme`. `ThemeToggle.svelte` renders sun/moon toggle.
- **Slash Menu**: `slashMenu.svelte.ts` manages slash command menu state (including `updateCommand` for range updates). `SlashMenu.svelte` renders command palette with its own scoped CSS for item layout. `@utils/slashCommandExtension.ts` provides TipTap `/` trigger with lazy renderer resolution (reads `renderer` at call time, not at initialization).
- **Router**: `router.svelte.ts` implements custom History API-based SPA router (replaces `svelte-routing`). URL pattern `/notes/:path*`. Supports deep links, browser back/forward, cursor/scroll position preservation.
- **Cross-store calls**: stores import from other stores (e.g., `fileTree.svelte.ts` calls `setSelectedPath()`, `tags.svelte.ts` calls `refreshFileTree()`).
- **Testing**: all stores export `resetStore()` to reset state between tests.
## API Client

- **Location**: `src/api/client.ts`
- **Base URL**: `/api/v1` (proxied to `localhost:9080` in dev via Vite proxy).
- **Pattern**: Typed `request<T>()` wrapper over `fetch` with timeout (10s default).
- **All types imported from** `@app-types/index`.
- **Markdown rendering**: `@utils/markdown.ts` renders markdown to sanitized HTML using `marked` + `highlight.js` + `dompurify` (used by `NoteViewer.svelte`).
- **TipTap editor**: `@utils/editorConfig.ts` creates configured TipTap editor with extensions (StarterKit, CodeBlockLowlight, Link, Strike, Underline, Placeholder, tiptap-markdown). Uses `lowlight` for syntax highlighting. `svelte-tiptap` provides the `EditorContent` Svelte wrapper.

## Component Conventions

- **Props**: typed via `interface Props { ... }` with `let { prop }: Props = $props()` (Svelte 5 runes API).
- **Reactivity**: `$derived()` for computed values from stores, `$effect()` for side effects. Use `untrack()` inside `$effect` to prevent reactive reads.
- **No SvelteKit** — plain Svelte SPA with Vite. Custom router in `@stores/router.svelte.ts`.
- **Routing**: Custom History API-based router since `svelte-routing` v2.13.0 is incompatible with Svelte 5. URL pattern `/notes/:path*`.
- **{@html}**: Used in `NoteViewer.svelte` for rendered markdown; sanitized via DOMPurify.
- **TipTap editor**: `NoteEditor.svelte` uses `svelte-tiptap` `EditorContent` component + `@stores/noteEditor.svelte` for auto-save. `EditorToolbar.svelte` receives editor instance as prop.
- **Modals**: `Modal.svelte` base with `AlertModal.svelte`, `ConfirmModal.svelte`, `PromptModal.svelte`, `CreateItemModal.svelte`. All use `interface Props { onConfirm, onCancel }` callbacks. `PromptModal` supports optional `onRemove` callback for destructive actions. `AttributesModal.svelte` does NOT wrap `Modal.svelte` — it renders its own overlay/dialog directly with `{#if isOpen}` to ensure store reactivity works correctly (avoids prop-indirection reactivity issues with Svelte 5 `$derived` values passed through component props).
- **Banner**: `NoteBanner.svelte` conditionally renders a banner image above the editor (no render when banner is null — no default gradient). Clicking a displayed banner opens the `BannerImagePicker` modal to change or remove it. `EditorToolbar.svelte` shows an "Add banner" button (only visible when no banner is set) that opens the same picker. Uses `@utils/frontmatter.ts` `setBannerPath` for frontmatter manipulation.
- **Attributes**: `AttributesModal.svelte` edits frontmatter key-value pairs. Self-contained component that reads open/close state directly from `@stores/attributesModal.svelte` store via `$derived(getIsOpen())`. Renders overlay+dialog inline with `{#if isOpen}` (no `Modal.svelte` wrapper). Handles own focus trapping, Escape key, and overlay click dismissal. Filters out `banner` key (managed by BannerImagePicker). Displays `tags` as comma-separated text (no brackets). "Add Attribute" button appends an empty editable entry row. Entries have stable unique IDs for `{#each}` keying. Duplicate key names prevented. `canSave` derived from validation (no empty keys, no duplicates).
- **Theme**: `ThemeToggle.svelte` placed in `FileTree.svelte` tree-actions div. Toggles `data-theme` attribute on `<html>`; persists to `localStorage`.
- **Toast**: `Toast.svelte` renders ephemeral notifications with auto-dismiss and undo callback support.
- **Trash**: `TrashView.svelte` displays trashed items with restore/empty actions; shows undo toast on delete.

## Test Setup

- **Framework**: Vitest 3 with `@testing-library/svelte` + `@testing-library/user-event`.
- **Environment**: jsdom.
- **Globals**: `true` (describe/it/expect available without imports).
- **File pattern**: `src/**/*.test.ts` — test files co-located with source.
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
| `src/api/themes.test.ts` | Theme API client tests |
| `src/api/batch.test.ts` | Batch API client tests |
| `src/stores/multiSelect.test.ts` | Multi-select store tests |
| `src/stores/settings.test.ts` | Settings store tests |
| `src/stores/attributesModal.test.ts` | Attributes modal store tests (6 tests) |
| `src/styles/theme.test.ts` | CSS custom properties theme tests |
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
| `@stores/noteViewer.svelte` | `getCurrentPath`, `getContent`, `getModified`, `getBanner`, `isLoading`, `getError` |
| `@stores/theme.svelte.ts` | `getCurrentMode`, `getCurrentThemeId`, `getCustomThemes`, `isLoadingThemes`, `loadThemes`, `selectTheme`, `saveCustomTheme`, `updateCustomTheme`, `deleteCustomTheme`, `initTheme`, `toggleMode`, `setMode` |
| `@stores/toast.svelte.ts` | `showToast`, `dismissToast`, `handleUndo` |
| `@stores/router.svelte` | `navigateToPath`, `navigateToRoot`, `getCurrentPath`, `getCurrentView`, `saveScrollPosition`, `getScrollPosition`, `saveCursorPosition`, `getCursorPosition`, `onPopstate`, `initRouter`, `pathToUrl`, `urlToPath` |
| `@stores/tags.svelte.ts` | `getTagsList`, `getSelectedTag`, `getTagNotesList`, `fetchTags`, `selectTag`, `clearTagSelection`, `refreshTags` |
| `@stores/trash.svelte.ts` | `getItems`, `fetchTrash`, `restoreItem`, `emptyAllTrash` |
| `@stores/backlinks.svelte.ts` | `getBacklinks`, `scanBacklinks`, `clearBacklinks` |
| `@stores/slashMenu.svelte.ts` | `openMenu`, `updateItems`, `updateCommand`, `closeMenu`, `selectUp`, `selectDown`, `executeSelected`, `getIsOpen` |
| `@stores/wikilinkMenu.svelte.ts` | `openMenu`, `updateItems`, `updateCommand`, `closeMenu`, `selectUp`, `selectDown`, `executeSelected`, `getIsOpen` |
| `@stores/multiSelect.svelte.ts` | `getLastClickedPath`, `isMultiSelected`, `addToSelection`, `removeFromSelection`, `toggleInSelection`, `clearMultiSelection`, `getMultiSelectedPaths`, `getMultiSelectionCount`, `flattenTree`, `selectRange` |
| `@stores/settings.svelte.ts` | `getRegistry`, `getActiveSection`, `requestOpenSettings`, `registerSection`, `setActiveSection` |
| `@stores/workspaceStore.svelte.ts` | `getWorkspaces`, `getActiveWorkspaceId`, `getActiveWorkspace`, `initWorkspaces`, `setActiveWorkspace`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace` |
| `@stores/createItemModal.svelte.ts` | `getIsOpen`, `getType`, `getParentPath`, `openCreateItemModal`, `closeCreateItemModal`, `confirmCreateItem` |
| `@stores/wikilinkCreate.svelte.ts` | `getIsOpen`, `getTargetName`, `openWikilinkCreate`, `resolveWikilinkClick`, `handleConfirmCreate`, `handleCancelCreate` |
| `@stores/tagsEditor.svelte.ts` | `getIsOpen`, `openTagsEditor`, `closeTagsEditor`, `toggleTagsEditor`, `resetStore` |
| `@stores/floatingMenu.svelte.ts` | `createFloatingMenuStore<T>()` factory, `FloatingMenuApi<T>` interface (includes `updateCommand`) |

### Slash/Wikilink Menu Keyboard Navigation — FIXED (v0.10.12)

Arrow keys and Enter now navigate the slash/wikilink menus.

**Root cause:** ProseMirror's `someProp('handleKeyDown')` iterates plugins in array order, returning on the first non-null result. TipTap's `ExtensionManager` reverses the extensions array, sorts by priority (higher first), and collects plugins. `StarterKit` (default priority 100) gets its plugins (keymap, gapcursor) added before our Suggestion plugins (also default 100, but after reversal). Gapcursor's ArrowUp/ArrowDown handler consumes the event first.

**Fix (v0.10.12):** Set `priority: 200` on both `SlashCommandExtension` and `WikilinkExtension`. Higher priority causes them to sort before StarterKit in the reversed+sorted array, so their Suggestion plugins appear first in the final plugin list.

**Previous attempts:**
1. Moving extension order in `editorConfig.ts` (v0.10.11) — doesn't work because TipTap reverses the array regardless
2. Capture-phase document listeners (v0.10.9–v0.10.10) — bypassed ProseMirror but Svelte reactivity wasn't syncing menu state
3. Lazy renderer (v0.10.9) — fixed null renderer but was never the actual issue

**Current architecture (v0.10.12):**
- `SlashCommandExtension` and `WikilinkExtension` have `priority: 200`
- Their Suggestion plugins fire first in ProseMirror's `someProp('handleKeyDown')` chain
- When suggestion is `active`, plugin handles ArrowUp/ArrowDown/Enter/Escape
- When inactive, returns `false`, event falls through to StarterKit as normal
- Array order in `editorConfig.ts` is cosmetic (reverted to original order)

| `@stores/attributesModal.svelte.ts` | `getIsOpen`, `openAttributesModal`, `closeAttributesModal`, `resetStore` |

### API Client (`@api/*`)

| Module | Key Exports |
|--------|------------|
| `@api/client.ts` | `request<T>`, `healthCheck`, `getFileTree`, `getNote`, `createNote`, `updateNote`, `deleteNote`, `moveNote`, `listTrash`, `restoreFromTrash`, `emptyTrash`, `getTags`, `getTagNotes`, `batchTrash`, `batchMove`, `uploadAsset`, `listAssets`, `ApiRequestError` |
| `@api/themes.ts` | `fetchThemes`, `fetchActiveTheme`, `setActiveTheme`, `createTheme`, `updateTheme`, `deleteTheme` |

### Utilities (`@utils/*`)

| Module | Key Exports |
|--------|------------|
| `@utils/frontmatter.ts` | `findFrontmatterBounds`, `parseFrontmatter`, `extractBannerPath`, `setBannerPath`, `stripFrontmatter`, `prependFrontmatter`, `setFrontmatterKey`, `removeFrontmatterKey`, `setTagsInFrontmatter`, `extractTags` |
| `@utils/markdown.ts` | `renderMarkdown`, `getMarkedInstance` |
| `@utils/format.ts` | `formatFileSize`, `formatRelativeTime`, `formatRelativeTimeISO` |
| `@utils/assetUrls.ts` | `getAssetUrl` |
| `@utils/storage.ts` | `safeSetItem`, `safeGetItem` |
| `@utils/filePicker.ts` | `openFilePicker` |
| `@utils/wikilinkResolver.ts` | `resolveWikilink`, `getAllNoteNames`, `filterNoteNames`, `extractWikilinks`, `noteNameFromPath`, `getNoteNameFromPath` |
| `@utils/wikilinkExtension.ts` | `Wikilink` extension, `WikilinkItem` type |
| `@utils/wikilinkMark.ts` | wikilink mark spec |
| `@utils/slashCommandExtension.ts` | `SlashCommand` extension |
| `@utils/slashCommandItems.ts` | `SLASH_COMMANDS`, `filterSlashCommands` |
| `@utils/editorConfig.ts` | `createHnotesEditor`, `setMarkdownContent` |

## Dev Server

- **Port**: 5173
- **Proxy**: `/api/v1` → `http://localhost:9080` (changeOrigin: true)
- **Entry**: `index.html` → `src/main.ts` → `App.svelte` → `NoteEditor.svelte` (when note selected)
- **Mount target**: `<div id="app">` in `index.html`

---
*Last updated: 2026-04-29. If you find this file stale, flag it to the user — do not silently work around it.*

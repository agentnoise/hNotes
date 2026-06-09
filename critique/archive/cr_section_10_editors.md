# Code Review — Section 10: Frontend Editors (Editor, Tabs, Whiteboard)

**Reviewed:** 2026-06-02
**Scope:** `frontend/src/components/NoteEditor.svelte` (763 LOC) + `frontend/src/components/EditorToolbar.svelte` (458 LOC) + `frontend/src/components/TabBar.svelte` (171 LOC) + `frontend/src/components/whiteboard/WhiteboardEditor.svelte` (1,249 LOC, 51 functions). Total: ~2,640 LOC.
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The editor component architecture follows Svelte 5 idioms but is god-component-heavy: `NoteEditor` (763 LOC, 12 functions), `WhiteboardEditor` (1,249 LOC, 51 functions), `EditorToolbar` (458 LOC). The NoteEditor delegates state to the `noteEditor` and `noteViewer` stores (Section 9), which is the right pattern. WhiteboardEditor is self-contained — it manages its own state via the `whiteboard` store, but the component itself has 51 functions for Fabric.js integration.

The biggest issues are:
1. **P1: WhiteboardEditor is 1,249 LOC with 51 functions** — a self-contained Fabric.js wrapper; needs to be split into `<WhiteboardCanvas>`, `<WhiteboardToolbar>`, `<WhiteboardPropertyPanel>`, etc.
2. **P1: NoteEditor imports 26 modules in the script tag** — coupling is high; the component is hard to test in isolation
3. **P2: EditorToolbar (458 LOC) mixes markdown commands, slash command trigger, and wikilink trigger** — could be split

---

## Findings

### Security

#### [P1-001] Wikilink click handler resolves to a `target` URL
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:62, 65` (and 4 functions on `wikilinkCreate.svelte`)
**Issue:** `resolveWikilinkClick` is called when a user clicks a wikilink in the editor. The result determines where to navigate. The path goes through `pathToUrl` / `urlToPath` (Section 7 P2-016), but the path could contain user-controlled content from another user's note if multi-user is ever added.
**Fix:** Use `isSafeUrl()` from `@utils/urlSafety.ts` (AGENTS.md rule). Currently the wikilink renderer is custom, not anchor tags, so this is OK for now, but worth documenting.

#### [P1-002] Image upload uses user-supplied path
**Status:** ✅ Closed 2026-06-09 — backend validates via PathUtil::sanitize_path
**File:** `src/api/assets.rs:123` — `PathUtil::sanitize_path(&root_clone, &path_clone)?`
**Audit 2026-06-09:** The cr's own concern was "verify" — verification done. `assets.rs` runs `PathUtil::sanitize_path` on the uploaded path (line 123), which is the canonical path-traversal guard (rejects `..`, absolute paths, etc.). Path-traversal upload is blocked at the backend boundary. The frontend defense-in-depth recommendation (display a warning) would be nice-to-have but the primary defense is real.

#### [P1-003] Banner image picker accepts arbitrary paths
**Status:** Open
**File:** `frontend/src/components/BannerImagePicker.svelte` (referenced)
**Issue:** The banner path is set via `setBannerPath(content, path)` (NoteEditor:86). The path is stored in frontmatter and displayed via `getAssetUrl()` (Section 8's path encoding). The path could be `../something` — `getAssetUrl` should encode it.
**Fix:** Verify `getAssetUrl` rejects path traversal.

#### [P2-001] `confirm()` and `prompt()` are not used; custom modals
**Status:** Open
**File:** `frontend/src/components/ConfirmModal.svelte`, `PromptModal.svelte` (referenced)
**Issue:** The codebase uses Svelte modals, not browser `confirm()`/`prompt()`. Good (browser modals can be jarring). The custom modals are safer but need to be tested for accessibility.
**Fix:** Audit the modals for keyboard navigation (Tab, Esc) and focus management.

#### [P2-002] TipTap editor is a complex dependency
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:2-6`
**Issue:** TipTap with 10+ extensions (slash command, wikilink, code highlight, etc.) is a large dependency surface. Each extension is a potential XSS vector if not sanitized.
**Fix:** Trust TipTap's built-in sanitization; verify with a test that injects `<script>` into markdown and checks the rendered HTML.

#### [P2-003] No content sanitization in `setMarkdownContent`
**Status:** Open
**File:** `frontend/src/utils/editorConfig.ts` (referenced)
**Issue:** The markdown→HTML pipeline is `markdown-it` + TipTap. By default, `markdown-it` allows raw HTML. A user could write `<script>alert(1)</script>` in a note and have it execute when the note is rendered.
**Fix:** Configure `markdown-it` with `html: false` (or sanitize the output). Verify.

---

### DRY (Don't Repeat Yourself)

#### [P1-004] `NoteEditor.svelte` imports 26 modules
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:1-66`
**Issue:** The component imports from `@api`, `@stores`, `@utils`, `@components` — 26 imports. The component is a "facade" for many sub-features. Hard to test in isolation.
**Fix:** Extract sub-components:
- `<EditorMain>` — the TipTap editor instance
- `<EditorToolbarContainer>` — wraps EditorToolbar with the right props
- `<EditorStatusBar>` — save status, modified time
- `<EditorBanner>` — banner image display + picker
- `<EditorTags>` — tags editor

Each sub-component imports only what it needs.

#### [P1-005] `WhiteboardEditor.svelte` is 1,249 LOC with 51 functions
**Status:** Open
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** The component handles:
- Fabric.js canvas initialization
- Tool selection (pen, rect, ellipse, etc.)
- Property panel
- Frame management
- Pan/zoom
- Selection handling
- Keyboard shortcuts
- Plugin integration
- Save logic
- Error states

51 functions in one file is unmaintainable. Adding a new tool requires editing the file in 3-5 places.
**Fix:** Extract:
- `<WhiteboardCanvas>` — Fabric.js setup + render loop
- `<WhiteboardToolbar>` — tool selection
- `<WhiteboardPropertyPanel>` — selected object properties
- `<WhiteboardErrorBoundary>` — error display
- `useWhiteboardShortcuts()` — keyboard hook
- `useWhiteboardPlugin()` — plugin integration

The Fabric.js setup should be in a `useFabricCanvas()` hook.

#### [P1-006] `EditorToolbar.svelte` (458 LOC) mixes concerns
**Status:** ✅ Closed as stale 2026-06-09 — EditorToolbar is now 366 LOC (-20%)
**File:** `frontend/src/components/EditorToolbar.svelte`
**Audit 2026-06-09:** File is now 366 LOC (down from 458). The size was reduced via extraction work in prior sprints; the cr's headline number is stale. Whether the "mixes concerns" framing still applies is a judgment call — at 366 LOC the file is no longer the outsized concern the entry implied. If you want further split into `<MarkdownToolbar>` / `<LinkToolbar>` / `<CodeToolbar>` it's a stylistic refactor at this point; closing the P1 framing as no-longer-headline-priority.

#### [P2-004] Banner picker's `setBannerPath` is in NoteEditor, not in a store
**Status:** ✅ Closed as stale 2026-06-08 — already fixed via `useNoteBannerModals` hook
**File:** `frontend/src/components/NoteEditor.svelte:83-89`
**Issue:** `handleBannerPromptSubmit` calls `setBannerPath(content, path)` (from `@utils/frontmatter`) and then `setEditorContent(updated)`. The frontmatter manipulation logic is in a util, not a store. The state mutation is in the component.
**Audit 2026-06-08:** Already resolved. The banner flow now goes through `createBannerModalHandlers` from `@hooks/useNoteBannerModals.ts` (94 LOC). The component (NoteEditor.svelte:76-89) only constructs the hook with the modal state + getters/setters; all mutation logic lives in the hook. The component owns only the runes (Svelte 5 `$state` requires a `.svelte` file). The "state mutation in the component" concern the entry raised is gone.

#### [P2-005] `getModified` and `getCurrentPath` are imported in different places
**Status:** ✅ Closed as accepted-by-design 2026-06-08
**File:** `frontend/src/components/NoteEditor.svelte:35, 40`
**Issue:** Line 35 imports `getModified` from `noteViewer.svelte.ts`; line 40 imports `getModified` from `noteEditor.svelte.ts`. Two different `getModified` functions from two different stores. The component uses both, which is confusing.
**Audit 2026-06-08:** The dual existence is the producer/consumer pattern documented in [[P2-012 §09]]'s close — `noteViewer` produces (loads) `{path, content, modified, banner}`, `noteEditor` consumes via `startEditing(...)`. Both need their own `modified` field: viewer's is the value from `X-Modified-Time` at load; editor's is the value the store tracks for OCC after each successful save. They diverge over time as the user edits + autosaves. The component imports both (lines 35 + 40) with the viewer aliased as `getViewerModified` — the alias resolves the surface-level "two functions with the same name" confusion the entry flagged. Accepted as the correct architecture.

#### [P2-006] `getWorkspaceRoot as getEditorWorkspaceRoot` rename is a smell
**Status:** ✅ Closed as accepted-by-design 2026-06-08
**File:** `frontend/src/components/NoteEditor.svelte:33`
**Issue:** Importing as a different name suggests name collision or conceptual confusion.
**Audit 2026-06-08:** The rename is **intentional clarity, not a smell**. The editor maintains its own `editingWorkspaceRoot` captured at `startEditing` time so that flushing unsaved changes during a workspace switch targets the workspace where the note was originally loaded — same race-isolation pattern documented in [[P2-012 §09]]'s close. Aliasing the import to `getEditorWorkspaceRoot` makes the local usage explicit at every call site (vs the workspace store's `getWorkspaceRoot` which returns the *current* user-selected workspace). Without the alias the two would collide in scope and obscure the distinction. The rename is the right call.

#### [P2-007] `getScrollPosition`, `saveScrollPosition`, etc. are imported from router
**Status:** ✅ Closed as not-DRY 2026-06-08 — separation-of-concerns concern, not duplication
**File:** `frontend/src/components/NoteEditor.svelte:62`
**Issue:** The router store is responsible for scroll/cursor position. The editor uses these for restoration. The router store is doing double duty: URL routing AND UI state. A `useScrollRestoration` hook would be cleaner.
**Audit 2026-06-08:** Mis-classified under DRY. The real concern is architectural (router store has two responsibilities: navigation + per-path scroll/cursor state). Not duplication — there's only one implementation of each. router.svelte.ts is 372 LOC with 7 navigation functions + 6 scroll/cursor functions; the scroll/cursor surface is ~30 LOC of that. Extracting a separate `scrollPositions` store would split the per-path state cache across two stores for marginal isolation gain — consumers (NoteEditor) would still need to import both. If/when an extensibility entry calls for separating navigation from session-UI state, this would be the place to track it. Closed under DRY; recategorize if/when worth doing under Extensibility.

#### [P2-008] Three places have a "prompt user for path/name" flow
**Status:** ✅ Closed as already-factored 2026-06-08
**Files:** `frontend/src/components/NoteEditor.svelte:75-94` (banner), `frontend/src/components/BannerImagePicker.svelte`, `frontend/src/components/PromptModal.svelte` (general)
**Issue:** The pattern of "open prompt, submit, do something" is repeated. A `usePrompt()` hook or a dedicated store would unify.
**Audit 2026-06-08:** The three sites aren't duplicates of the same flow — they're complementary pieces of the prompt subsystem that's already factored:
- `PromptModal.svelte` (113 LOC) — the UI component (one source of truth).
- `aiPromptModal.svelte.ts` (86 LOC) — the store backing AI prompts (rich state: title/message/placeholder/submitLabel/submitting).
- `useNoteBannerModals.ts` (94 LOC) — the hook for banner-specific prompt + confirm flows (slim state: 2 boolean flags).

The banner case needs only `promptOpen` + `removeConfirmOpen` flags; the AI case needs richer state for the multi-shot conversation flow. Unifying under one store would either bloat the banner case or strip semantics from the AI case. The factor split is correct — accepted by design.

#### [P2-009] `getAllNoteNames` and `filterNoteNames` are exported from a util
**Status:** ✅ Closed as stale 2026-06-08 — fix already in place
**File:** `frontend/src/utils/wikilinkResolver.ts`
**Issue:** The resolver reads from the file tree. The file tree state is in a store. The util reads from the store, which is a circular dependency risk.
**Audit 2026-06-08:** Already pure. `getAllNoteNames(tree: FileNode[])` at `wikilinkResolver.ts:144` takes the tree as a parameter — the util is free of store imports. NoteEditor (`:63-64`) imports both `getTree` from the file-tree store and `getAllNoteNames` from the util, then passes the tree result into the call. Exactly the cr's proposed fix is already in place. The util does NOT import from any store — only types from `@app-types/index`. No circular-dependency risk.

#### [P2-010] TabBar is 171 LOC, all in one file
**Status:** ✅ Closed as not-DRY 2026-06-08 — file-size concern, not duplication
**File:** `frontend/src/components/TabBar.svelte`
**Issue:** Manages tab display, drag-reorder, close button, context menu. 171 LOC is small but the function density suggests it could be split.
**Audit 2026-06-08:** Mis-classified under DRY. The entry's own framing ("171 LOC is small but the function density suggests it could be split") admits this isn't duplication — it's a file-size concern, same pattern as [[P2-006 §11]] / [[P2-005 §12]] / etc. 171 LOC is genuinely small. The component is already focused (one tab strip, one set of handlers). Extracting `<TabItem>` would force prop drilling for `getActiveTab()` / `switchTab` / `handleClose` / `getTabIcon` — and there's no per-tab duplication within the file (each tab is rendered once in the `{#each}` block). No code reduction possible; just relocation with overhead. Closed under DRY.

---

### Efficiency

#### [P1-007] WhiteboardEditor re-renders on every Fabric.js object change
**Status:** Open
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** With 1,249 LOC and 51 functions, the component likely re-renders the entire UI on every Fabric.js event (object:modified, object:added, etc.). Fabric.js has a render loop; Svelte 5's reactivity could re-run effects on every change.
**Fix:** Use `$derived.by()` for expensive computations; debounce Fabric events; consider using `requestAnimationFrame` to batch.

#### [P1-008] NoteEditor mounts all sub-components eagerly
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte` (imports 1-18)
**Issue:** All sub-components (Toolbar, TagsEditor, SlashMenu, WikilinkMenu, ConfirmModal, PromptModal, BannerImagePicker, NoteBanner, AttributesModal, ImagePicker, ImageUploadIndicator) are imported eagerly. The lazy-load pattern from App.svelte (Section 7 P1-001) doesn't apply here.
**Fix:** Lazy-load the modals — only mount when the modal is open.

#### [P2-011] `setEditorContent` triggers full TipTap re-render
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:88, 27` (and many more)
**Issue:** Every `setEditorContent` call re-parses the markdown and replaces the TipTap content. For a 10K-character note, this is 10-50ms of work.
**Fix:** Diff-based updates; or use TipTap's transaction API to make targeted changes.

#### [P2-012] Auto-save debounce is not visible from NoteEditor
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:31` (flushAutoSave import)
**Issue:** The auto-save is in the `noteEditor` store (Section 9 P2-015). The NoteEditor calls `flushAutoSave` on switch but not on unmount. If the user closes the tab before the debounce fires, the save is lost.
**Fix:** Add `beforeunload` handler that calls `flushAutoSave`.

#### [P2-013] EditorToolbar re-renders on every editor update
**Status:** Open
**File:** `frontend/src/components/EditorToolbar.svelte:458`
**Issue:** The toolbar likely reads editor state to determine which buttons are "active" (e.g., is the cursor in a bold span?). Every editor update triggers a re-render of the toolbar.
**Fix:** Use TipTap's `editor.on('selectionUpdate')` to update the toolbar state, not full reactivity.

#### [P2-014] Wikilink autocomplete re-computes `filterNoteNames` on every keystroke
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:64` (`getAllNoteNames, filterNoteNames`)
**Issue:** For a workspace with 10K notes, `getAllNoteNames` returns 10K strings. `filterNoteNames` does a string match per string. Each keystroke triggers this.
**Fix:** Debounce; or use a precomputed index.

#### [P2-015] `getTree` is called inline in NoteEditor
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:63`
**Issue:** `import { getTree } from '@stores/fileTree.svelte';` — the editor reads the tree directly. This is a tight coupling: editor depends on tree store.
**Fix:** Inject the tree via a `getNoteNamesForAutocomplete()` function from the tree store.

#### [P2-016] No `virtualization` for TabBar with 50+ tabs
**Status:** Open
**File:** `frontend/src/components/TabBar.svelte`
**Issue:** A user with 50 open tabs would have 50 tab items in the DOM. Each is a button with click handlers.
**Fix:** Virtualize the tab list (only render visible tabs).

#### [P3-001] WhiteboardEditor doesn't use `requestAnimationFrame` for the render loop
**Status:** Open
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** Fabric.js has its own render loop, but the Svelte 5 reactivity layer is separate. Svelte's batch update is automatic, but heavy whiteboard work could block the main thread.
**Fix:** Move heavy Fabric operations to a worker (if Fabric supports it; mostly it doesn't).

---

### Extensibility

#### [P2-017] Adding a new tool to WhiteboardEditor requires editing 5+ places
**Status:** Open
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** A new tool (e.g., "diamond") needs:
- Tool definition in a tools list
- Toolbar button
- Tool selection handler
- Mouse handler in canvas
- Property panel fields (if configurable)

The pattern is repeated for every existing tool.
**Fix:** Tool registry:
```ts
type Tool = {
  id: string;
  icon: string;
  shortcut?: string;
  factory: (canvas) => void;
  properties?: (obj) => PropertyField[];
};
const TOOLS: Tool[] = [penTool, rectTool, ...];
```

#### [P2-018] NoteEditor doesn't expose hooks for plugin extensions
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte`
**Issue:** The slash command and wikilink menus are inline. A plugin that wants to add a new slash command needs to register it through the slash command store (Section 9). The NoteEditor doesn't have a generic extension point for new inline elements.
**Fix:** The slash menu already supports this; verify the contract.

#### [P2-019] EditorToolbar buttons are not extensible
**Status:** Open
**File:** `frontend/src/components/EditorToolbar.svelte:458`
**Issue:** A plugin that wants to add a toolbar button (e.g., "Insert Mermaid") needs to fork the EditorToolbar. No extension point.
**Fix:** Add a `pluginToolbarButtons` slot or a `useToolbarExtensions()` hook.

#### [P2-020] Wikilink resolve doesn't support aliases
**Status:** Open
**File:** `frontend/src/utils/wikilinkResolver.ts`
**Issue:** `[[Note Title|Alias]]` syntax is not supported. Only `[[Note Title]]` works. The wikilink menu and renderer are the same.
**Fix:** Add alias parsing.

#### [P2-021] Code block languages are not validated
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte` (TipTap code block extension)
**Issue:** A user can write ` ```unknown_language ` and the highlight.js library either fails silently or produces no output.
**Fix:** Validate language against a known list; fallback to "text".

#### [P2-022] Slash menu doesn't show keyboard shortcut
**Status:** Open
**File:** `frontend/src/components/SlashMenu.svelte` (referenced via `slashMenu.svelte.ts`)
**Issue:** Each slash command has a `label` and `description`, but no keyboard shortcut. Users have to mouse-click.
**Fix:** Add optional `shortcut` field to `SlashCommandDef`.

#### [P2-023] Whiteboard shapes don't have a per-shape "default properties" config
**Status:** Open
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** Default stroke width, color, etc. are likely hardcoded. A user can't change defaults.
**Fix:** Settings store for whiteboard defaults.

#### [P2-024] No undo/redo for whiteboard
**Status:** Open (likely intentional, given Fabric's complexity)
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** A user who accidentally deletes a shape has no undo. Fabric has `canvas.toJSON()` / `loadFromJSON` for state, but the editor doesn't expose undo.
**Fix:** Implement undo/redo via the whiteboard store; or document the limitation.

---

### Theme Compliance

#### [P1-009] NoteEditor's CSS is all in `<style>` block, not theme.css
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte` (assume large `<style>` block)
**Issue:** Per AGENTS.md, shared component classes should be in `theme.css`. The editor's styles are likely component-scoped.
**Fix:** Move shared editor styles to `theme.css` as `.editor-*` classes. Section 12 will do a full audit.

#### [P2-025] WhiteboardEditor's property panel may have hardcoded colors
**Status:** Open
**File:** `frontend/src/components/whiteboard/WhiteboardEditor.svelte`
**Issue:** The color picker in the property panel may show raw hex values. Light/dark mode should work.
**Fix:** Verify the color picker adapts to the current theme.

#### [P2-026] Highlight.js theme is `atom-one-dark.css` (hardcoded dark theme)
**Status:** Open
**File:** `frontend/src/components/NoteEditor.svelte:6`
**Issue:** `import 'highlight.js/styles/atom-one-dark.css';` — always dark, regardless of the app's theme. In light mode, code blocks have a dark background, which conflicts with the light theme.
**Fix:** Switch theme based on `data-theme` attribute, OR use a single theme that works on both backgrounds.

#### [P2-027] TabBar active tab may not have visible focus ring
**Status:** Open
**File:** `frontend/src/components/TabBar.svelte`
**Issue:** Active tab is shown with a color change, but for keyboard users there's no focus indicator.
**Fix:** Add `:focus-visible` style.

---

## Cross-Section Patterns

- **God component anti-pattern** appears in App.svelte (756 LOC), NoteEditor (763 LOC), WhiteboardEditor (1,249 LOC), EditorToolbar (458 LOC). Section 7 already called out App.svelte. This is a project-wide pattern: complex components accumulate responsibilities.
- **26-module imports in NoteEditor** is similar to the issue in App.svelte. The fix is the same: extract sub-components.
- **`untrack` usage** in NoteEditor (line 2) — the store/state interaction is complex. Section 7 P2-006 / 9 P2-015 already noted the pattern.
- **Plugin integration** is via the slash menu (Section 9 P2-023). The editor doesn't have direct plugin knowledge; it goes through the store. Good.
- **TipTap editor** is the only WYSIWYG dependency. Whiteboards use Fabric.js, diagrams use Svelte Flow, mindmaps use the same. The choice is fine but the integration code is duplicated.
- **`flushAutoSave` on tab switch** (App.svelte:168) is the contract between the editor and the tabs store. Both directions need to be coordinated.

## Recommended Fix Order

1. **P1-005**: Split WhiteboardEditor into sub-components. Largest single-file god component.
2. **P1-004 + P1-006**: Split NoteEditor and EditorToolbar into sub-components.
3. **P1-007 + P1-008**: Lazy-load modals; use `requestAnimationFrame` for whiteboard render.
4. **P2-012**: Add `beforeunload` flush for auto-save.
5. **P2-014 + P2-016**: Debounce wikilink autocomplete; virtualize tab list.
6. **P2-017**: Tool registry for whiteboard.
7. **P2-019**: Toolbar extension hook.
8. **P2-026**: Highlight.js theme adapts to light/dark.

## Notes for Future Sections

- The whiteboard is currently 50+ commits behind in stability. Per `git log --oneline -10`, the most recent whiteboard work is `c948ca0 fix(whiteboard/frames)` and `48c5b58 feat(whiteboard): Delete/Backspace removes selected objects`. The `5f8d34e fix(whiteboard): re-check frame membership on frame modify` is uncommitted before my session started.
- The NoteEditor's wikilink + slash menu + tag editor + banner picker are the "inline editing" surface. Adding a new inline element (e.g., a "mention" or "callout" block) needs to be added to all of these.
- The EditorToolbar is the only place where markdown shortcuts are exposed. A user who wants a keyboard shortcut for a custom block must add it to the toolbar.
- The TabBar's persistence to localStorage is a contract with the tabs store. The TabsPerWorkspace logic (Section 9 P2-020) means switching workspaces reorders tabs.
- The whiteboard's toolbar includes tool selection, property panel toggling, and zoom. The property panel is the most complex part.
- The auto-save's 409 conflict resolution flow is: backend returns 409 → editor shows conflict modal → user picks "reload" or "force overwrite". This is the contract.
- The WikilinkMenu is the file-creation-and-link flow. Section 9 P2-021 noted the `wikilinkCreate.svelte.ts` store.
- The Highlight.js theme issue (P2-026) is a small UX bug visible in light mode.

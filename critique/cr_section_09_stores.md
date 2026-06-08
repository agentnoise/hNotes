# Code Review — Section 9: Frontend Stores

**Reviewed:** 2026-06-02
**Scope:** `frontend/src/stores/*.svelte.ts` (50+ files, ~10,000 LOC production code + ~8,500 LOC test code)
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The frontend store architecture follows the Svelte 5 pattern correctly: `.svelte.ts` suffix, exports are getter functions (not `$state` directly), per-domain state in separate files. The codebase has 50+ stores for 50+ concerns. Localstorage usage is properly wrapped in `safeSetItem`/`safeGetItem` (AGENTS.md rule is followed).

The biggest issues are:
1. **P1: `setRateLimitedUntil` exists but is unused** — the rate limiter is not wired in the backend (Section 3 P1-001). This store function is dead code with a comment confirming it.
2. **P2: `auth.svelte.ts:71` uses `=== true` strict comparison** — if the backend ever returns a different truthy value, the user is incorrectly sent to the lock screen
3. **P2: 50+ stores with similar shape** — modal stores, panel width stores, etc. could share a base pattern

---

## Findings

### Security

#### [P1-001] `setRateLimitedUntil` exists but is never called
**Status:** Open (confirms Section 3 P1-001)
**File:** `frontend/src/stores/auth.svelte.ts:131-133`
**Issue:** `setRateLimitedUntil(timestamp)` is exported but the call sites are nowhere in the codebase. The comment on lines 130-131 says "Used by login/setup error handlers... when backend rate limiting is wired in (37D follow-up)." This is a future-tense comment. The lock screen / pincode setup components don't read `isRateLimited()` to disable the submit button.
**Fix:** Wire the lock screen / pincode setup to call `setRateLimitedUntil` on a 429 response. Render the lockout countdown using `isRateLimited()`.

#### [P2-001] `authenticated = status.authenticated === true` — strict comparison
**Status:** Open
**File:** `frontend/src/stores/auth.svelte.ts:71`
**Issue:** `authenticated = status.authenticated === true;` — only the literal `true` (boolean) sets the state. If the backend ever returns `1` (number) or `"true"` (string) due to a serialization bug, the user is incorrectly sent to the lock screen.
**Fix:** `authenticated = Boolean(status.authenticated);` (or `!!` for the same effect).

#### [P2-002] `triggerLockScreen` is the only auth-state mutation that doesn't go through the API
**Status:** Open
**File:** `frontend/src/stores/auth.svelte.ts:117-119`
**Issue:** `triggerLockScreen()` is called by the API client's 401 handler. It just sets `authenticated = false` without server confirmation. If a backend bug causes a single spurious 401, the user is bounced to the lock screen. The 401 handler in client.ts has a comment "flip the auth store so the LockScreen overlay appears and the request's caller still sees the error" — implying this is intentional. But there's no debounce: a flaky network could trigger 5 lock-screen transitions in 10 seconds.
**Fix:** Add a debounce: ignore lock-screen triggers if one happened in the last 2 seconds. Or: log a warning and let the user manually refresh.

#### [P2-003] `logout` swallows server errors
**Status:** Open
**File:** `frontend/src/stores/auth.svelte.ts:97-107`
**Issue:** `try { await apiLogout(); } catch (err) { console.warn(...); }` — if logout fails (e.g., 503), the client still clears the session. A user with an outdated cookie can still be authenticated against the old session.
**Fix:** On logout failure, surface a toast: "Logout failed; you may need to clear cookies manually."

#### [P2-004] No CSRF protection on state-mutating API calls
**Status:** Open
**File:** (project-wide)
**Issue:** The `request<T>()` wrapper (Section 8) doesn't add a CSRF token. The auth cookie is HttpOnly (good), but state-mutating requests (POST/PUT/DELETE) should also carry a CSRF token. Without it, a malicious site could trigger state changes via the user's session cookie.
**Fix:** Add a `X-CSRF-Token` header (or SameSite=Strict cookies + Origin header check). The backend should reject state-mutating requests without a valid token.

#### [P2-005] `markSessionValid()` is called from App.svelte without confirmation
**Status:** Open
**File:** `frontend/src/stores/auth.svelte.ts:124-126`
**Issue:** `markSessionValid()` flips `authenticated = true` based on a successful first request. If the first authenticated request happens to be a non-state-mutating one (e.g., a stale-cache hit that returned 200 without actually verifying the session), the user is marked as authenticated when they shouldn't be.
**Fix:** Use the `checkAuthStatus` call (which explicitly verifies) as the source of truth. Don't have a separate `markSessionValid` path.

---

### DRY (Don't Repeat Yourself)

#### [P2-006] Many small stores follow the same `Arc<RwLock<T>>` + `safeSetItem` pattern
**Status:** ✅ Closed 2026-06-07 (sprint7-persisted-state-factory) — partial scope
**Files:** `chatPanelWidth.svelte.ts`, `sidebarWidth.svelte.ts`, `theme.svelte.ts` (localStorage part), `settings.svelte.ts`, `workspaceStore.svelte.ts` (localStorage part)
**Issue:** Each of these stores: declares a `$state` variable, reads from localStorage on init, writes on change, exports getter/setter functions. The pattern is identical for simple values.
**Fix:** Extracted `persistedNumber(key, { default, min, max })` factory in a new `stores/persistedState.svelte.ts`. `chatPanelWidth` and `sidebarWidth` migrated.

**Scope correction**: only 2 of the 5 cited stores actually fit the simple factory. Audit 2026-06-07 found the other 3 have load-bearing logic that doesn't fit a generic factory:
- `theme.svelte.ts` — multi-source priority (localStorage > prefers-color-scheme > default) + system listener + backend sync
- `workspaceStore.svelte.ts` — multi-source priority (backend > localStorage > first workspace) + cross-store workspace-list validation
- `settings.svelte.ts` — persists an id validated against a dynamic section registry, not a simple value

Documented in the factory's module comment. Future numeric-persisted preferences (zoom level, etc.) are now ~10 LOC of factory call; the next non-numeric simple-value preference can extend the factory with a `persistedJson<T>` companion.

#### [P2-007] `resetStore` is duplicated 30+ times
**Status:** ✅ Closed 2026-06-07 — accepted as contract, not duplication
**Files:** 35 `.svelte.ts` stores export `resetStore()` (verified 2026-06-07)
**Issue:** Every store has a `resetStore()` function for test isolation. The implementation is always the same: reset all `$state` variables to their initial values. Could be a `resetAllStores()` orchestrator.
**Fix:** **Audit 2026-06-07 found this is interface compliance, not DRY duplication.** Sampling 5 representative implementations (`toast`, `aiSlashLoading`, `sidebar`, `tabs`, `noteEditor`) shows each `resetStore` does store-specific work — clears the store's own `$state` vars to their initial values AND cleans up store-specific side effects (debounce timers, dismiss timers, auto-save flush, in-flight promises). The `$state` vars themselves are private to each store's module, so:
- A shared `resetAllStores()` orchestrator would just be a list of `resetX()` imports + calls — the same code, in one file instead of N, with no abstraction win.
- A "registry of state + initial-value tuples" approach would require more code per store (every state variable would need to register itself) and would lose the timer/promise cleanup the current implementations handle inline.
- The cr_section's proposed "per-domain test helpers that reset just the stores they touch" is what test files already do today via per-`describe` `beforeEach(resetStore)` calls.

Each store knowing its own initial state and cleanup is the *correct* model for test isolation. The 35 `resetStore` functions are not "the same logic in 35 places" (DRY's target) — they're "35 stores complying with the same interface" (which is fine and desirable). The visible duplication is the function name, not the function body.

**Outcome:** no code change. Documenting the audit so future contributors don't try to extract a shared helper that would lose information.

#### [P2-008] Modal stores (`createDatabaseModal`, `createDiagramModal`, `createWhiteboardModal`, `createItemModal`, `aiPromptModal`, `attributesModal`, `imagePicker`, `wikilinkCreate`) have nearly identical shape
**Status:** ✅ Closed 2026-06-07 (sprint7-modal-store-factory) — partial scope
**Files:** `frontend/src/stores/createDatabaseModal.svelte.ts`, `createDiagramModal.svelte.ts`, `createWhiteboardModal.svelte.ts`, `createItemModal.svelte.ts`, `aiPromptModal.svelte.ts`, `attributesModal.svelte.ts`, `imagePicker.svelte.ts`, `wikilinkCreate.svelte.ts`
**Issue:** Each modal store has: `isOpen()` getter, `open(...)` function, `close()` function, optional payload state.
**Fix:** Two new factories landed:
- `createModalStore<Payload>()` in `modalStore.svelte.ts` — generic isOpen + payload + open/close/reset.
- `createCanvasModalStore(spec)` in `canvasModalStore.svelte.ts` — pairs the whiteboard/diagram modals via a `CanvasModalSpec` (defaultName, ext, backend create fn, navigate fn). Mirrors the backend's CanvasSpec layout.

**Scope correction:** the cr_section recommended reusing `createFloatingMenuStore<T>`, but on audit that factory is shaped for keyboard-navigable list menus (items[], selectedIndex, commandCallback, decorationNode for positioning). Modals don't have any of those. New factories are the right abstraction.

**Migrated (6):** attributesModal, imagePicker, wikilinkCreate, aiPromptModal, createWhiteboardModal, createDiagramModal. Public API of each preserved → all 6 test suites pass without modification.

**NOT migrated (2 — documented in `modalStore.svelte.ts`):**
- `createItemModal` — template-vs-blank async branching with folder-vs-note recovery paths dominates the confirm path (~10 LOC of factory-able boilerplate against ~80 LOC of custom logic).
- `createDatabaseModal` — database-specific template instantiation has partial-success recovery (verify-after-create) that doesn't fit the generic confirm flow.

Forcing those two through the factory would hide the complexity rather than remove it.

#### [P2-009] `tags.svelte.ts` and `tagsEditor.svelte.ts` are split but related
**Status:** Open
**Files:** `frontend/src/stores/tags.svelte.ts` (116 LOC), `frontend/src/stores/tagsEditor.svelte.ts` (35 LOC)
**Issue:** The tag editor store is a thin wrapper. Could be a single file.
**Fix:** Consolidate.

#### [P2-010] `icons.svelte.ts` (42 LOC) and `emojiSets.svelte.ts` (65 LOC) are siblings
**Status:** Open
**Files:** `frontend/src/stores/icons.svelte.ts`, `frontend/src/stores/emojiSets.svelte.ts`
**Issue:** Both manage visual identifiers for files/folders. Could be a single "iconography" module.
**Fix:** Consolidate, or document the distinction.

#### [P2-011] `database.svelte.ts` and `diagram.svelte.ts` and `whiteboard.svelte.ts` all manage canvas-style state
**Status:** ✅ Closed partial (sprint8-canvas-store-factory, 2026-06-08) — whiteboard + diagram only
**Files:** `frontend/src/stores/database.svelte.ts` (327 LOC), `frontend/src/stores/diagram.svelte.ts` (193 LOC), `frontend/src/stores/whiteboard.svelte.ts` (200 LOC)
**Issue:** All three manage:
- Current entity (load/save)
- Selection
- Editing state
- UI state (pan, zoom, etc.)

The pattern is similar but the data is different. Could be a generic `editableEntityStore<T>(loadFn, saveFn)` factory.
**Resolution:** Audit corrected the framing: whiteboard.svelte.ts and diagram.svelte.ts were 95% line-for-line identical (same $state shape, same debounced-save loop, same 404-aware load error mapping, only the TData/TCreateResponse types, the three API functions, and the friendly label differed). `database.svelte.ts` is fundamentally different — per-row mutation, kanban/table view selector, `dbRevision` re-render counter, no debounced-whole-doc save. Including database in a factory would mean optional parameters + conditional logic that beats the win. So scope = whiteboard + diagram only; database stays as-is with a documented carve-out in the factory file.

Created `frontend/src/stores/canvasStore.svelte.ts` exposing `createCanvasStore<TData, TCreateResponse>({ label, apiGet, apiUpdate, apiCreate })` — generic getters/setters + load/create/scheduleSave/flushSave/clearCanvas/resetStore methods, with friendly error messages built from `label` (e.g. "Whiteboard not found"). Per-call $state inside the function gives each instance an isolated reactive scope — same pattern `createModalStore` already used. Rewrote whiteboard.svelte.ts (200 → 38 LOC) and diagram.svelte.ts (193 → 37 LOC) as thin wrappers: instantiate the factory + re-export each method with the consumer's existing domain-specific name (`loadWhiteboard` → `store.loadCanvas` etc.) so `WhiteboardEditor.svelte` and `DiagramEditor.svelte` need no edits.

**Subtle fix during integration:** the wrappers lazy-wrap the API function bindings (`apiGet: (path, root) => apiGetWhiteboard(path, root)`) rather than passing them by reference. Direct pass-by-reference dereferences the imported binding at module-init time, which broke `EmptyWorkspaceCTA.test.ts` because that test partially mocks `@api/client` without `getWhiteboard` (the old code only dereferenced lazily inside `loadWhiteboard`). Lazy closures preserve the original deferred-deref behavior.

Net **-318 LOC** across the two wrappers; +220 LOC factory (with extensive doc explaining why database is excluded). 2689/2689 frontend tests pass — the existing 8+8 whiteboard/diagram tests exercise the factory through both wrappers, matching the codebase convention that factories are tested via their consumers, not in isolation.

#### [P2-012] `noteViewer.svelte.ts` and `noteEditor.svelte.ts` could share a base
**Status:** ✅ Closed as accepted-by-design 2026-06-08
**Files:** `frontend/src/stores/noteViewer.svelte.ts` (137 LOC), `frontend/src/stores/noteEditor.svelte.ts` (450 LOC)
**Issue:** Viewer is the read-only state; editor is the read+write state. They both have:
- Current note path
- Content
- Modified timestamp
- Loading state
- Error state

The editor extends the viewer with auto-save, dirty tracking, etc. The relationship could be explicit: `noteEditor` imports `noteViewer` and adds methods.
**Resolution:** The cr's "viewer is the read-only state, editor adds read+write" framing is misleading. The actual relationship is **producer/consumer**, not inheritance: `noteViewer.loadNote` LOADS notes from `getNote` API; `noteEditor.startEditing(path, content, modifiedTime)` CONSUMES that loaded data. `NoteViewer.svelte:148` makes the handoff explicit — after the viewer's load resolves, the component calls `startEditing(currentPath, content, modified)` to install the data into the editor's state machine. The viewer never edits; the editor never loads (with one narrow exception: `reloadNote` uses `getNote` for discard-changes, but it's keyed by `editingPath`, not the viewer's `currentPath`).

The literal field overlap is just `modified` and `workspaceRoot` — and the editor maintains an `editingWorkspaceRoot` (captured at `startEditing` time) **on purpose**, because flushing unsaved changes during a workspace switch must target the workspace where the note was loaded, not the one the user just switched to. Sharing the field with the viewer would break that race-safety. The viewer also has its own race-safety check (`if (currentPath === path)` after every await in `loadNote`) which an editor-style state machine doesn't need because it never re-enters load.

Other "shared" fields are deceptively different:
- viewer's `banner` comes from the `X-Banner` HTTP header (server pre-parses frontmatter once).
- editor's `currentBanner` comes from `extractBannerPath(editorContent)` re-parsed on every edit.

Forcing both under a class hierarchy or shared base would obscure: (1) the producer/consumer flow, (2) the deliberate race-isolation between viewer state and editor state, (3) the dual-source banner pattern. Accepted by design.

**Real DRY win surfaced by the audit:** the 404 → "X not found" / `Error ${status}: ${message}` / `err.message` / "Failed to load X" cascade appears in 3 stores (noteViewer, database, canvasStore via the factory). canvasStore already centralized the pattern for whiteboard+diagram; extending the helper to cover noteViewer + database is a separate, smaller DRY entry — logged as [[P2-032]] below.

---

### Efficiency

#### [P2-013] `fileTree.svelte.ts:367` (the file is the largest at 367 LOC)
**Status:** Open
**File:** `frontend/src/stores/fileTree.svelte.ts`
**Issue:** The file tree store handles:
- Tree loading (initial + refresh)
- Tree state (which nodes are expanded)
- Create new note/folder
- Rename / move / delete
- Multi-select
- Drag-and-drop state
- Path existence checks
- Search within the tree

A user interacting with the tree triggers many `getFileTree` calls (Section 8 P2-012 noted no caching). The tree state is re-validated on every CRUD operation.
**Fix:** Add a `tree` cache with 5s TTL. Invalidate on CRUD via the existing `refreshTree` mechanism.

#### [P2-014] `workspaceStore.svelte.ts:325` is large
**Status:** Open
**File:** `frontend/src/stores/workspaceStore.svelte.ts`
**Issue:** The workspace store handles:
- Active workspace
- Workspace list
- Per-workspace settings (theme override, sidebar width override, etc.)
- localStorage persistence
- Backend sync

325 LOC for one concept is borderline. Adding a new per-workspace setting (e.g., font size override) requires editing 3+ places.
**Fix:** Extract a `perWorkspaceSetting<T>(key, defaultValue)` helper.

#### [P2-015] `noteEditor.svelte.ts:450` is the largest production store
**Status:** Open
**File:** `frontend/src/stores/noteEditor.svelte.ts`
**Issue:** 450 LOC. Manages:
- Current note state
- Auto-save with debounce
- Optimistic concurrency (409 conflict resolution)
- Plugin dispatch (slash commands, toolbar)
- Wikilink resolution
- Selection
- Cursor position restoration
- History (undo/redo, via TipTap)

This is a lot of concerns. The auto-save debounce and the 409 handling are particularly tricky.
**Fix:** Extract `useAutoSave()` and `useConflictResolution()` hooks.

#### [P2-016] `search.svelte.ts:205` re-fetches on every search
**Status:** Open
**File:** `frontend/src/stores/search.svelte.ts`
**Issue:** `search(query)` calls the API for every keystroke. No debounce. For a 10K-note workspace, the search takes 100ms+; rapid typing triggers 5+ searches per second.
**Fix:** Debounce by 200ms. Or: cancel previous in-flight request.

#### [P2-017] `theme.svelte.ts:476` is large but justified
**Status:** Open
**File:** `frontend/src/stores/theme.svelte.ts`
**Issue:** 476 LOC handles:
- Light/dark mode
- Theme selection (built-in + custom)
- Per-workspace override
- Global vs per-workspace scope
- CSS variable application
- localStorage persistence (mode only)
- Backend sync (theme + scope)
- System preference matching

The size is justified by the many responsibilities, but the file is hard to navigate.
**Fix:** Split into `themeMode.svelte.ts` (light/dark) and `themeSelection.svelte.ts` (which theme).

#### [P2-018] `aiChat.svelte.ts:304` is large
**Status:** Open
**File:** `frontend/src/stores/aiChat.svelte.ts`
**Issue:** 304 LOC for chat state. Includes message history, streaming chunks, tool call dispatch, conversation persistence.
**Fix:** Extract message-streaming logic into a `useStreamingChat()` hook.

#### [P2-019] `slashMenu.svelte.ts:25` is tiny but `slashMenu.test.ts:406` is huge
**Status:** Open
**Files:** `frontend/src/stores/slashMenu.svelte.ts` (25 LOC), `frontend/src/stores/slashMenu.test.ts` (406 LOC)
**Issue:** The store is tiny, the test is 16x larger. Indicates complex test setup. Not a code issue per se.
**Fix:** Accept; consider whether the test is testing the right thing.

#### [P2-020] `tabs.svelte.ts:212` handles tab persistence
**Status:** Open
**File:** `frontend/src/stores/tabs.svelte.ts`
**Issue:** Tab state includes:
- Open tabs
- Active tab
- Tab order
- Per-workspace tab restoration (on workspace switch)
- localStorage persistence
- Backend sync

212 LOC. The per-workspace restoration is the most complex part.
**Fix:** Document the per-workspace behavior; consider an explicit "tab history" object.

---

### Extensibility

#### [P2-021] No store for ephemeral UI state (toasts, modals, popovers) consolidation
**Status:** Open
**Issue:** Modal state is per-modal-store (7+ modal stores). The `createFloatingMenuStore<T>` factory exists for floating menus. Could be used for modals too.
**Fix:** Generalize the factory to cover modals.

#### [P2-022] `tabs.svelte.ts` doesn't expose events (no event bus)
**Status:** Open
**File:** `frontend/src/stores/tabs.svelte.ts`
**Issue:** Other components need to know when tabs change. Currently they read the active tab via getter. For multi-component reactions, an event bus would be cleaner.
**Fix:** Add a `subscribe(callback)` to the tabs store. Or rely on Svelte 5's reactivity (current approach is fine for Svelte 5).

#### [P2-023] `noteEditor.svelte.ts` plugin dispatch is tightly coupled
**Status:** Open
**File:** `frontend/src/stores/noteEditor.svelte.ts`
**Issue:** Slash commands and toolbar extensions are loaded from the plugin system (Section 4). The store imports the plugin store. The coupling is fine but undocumented.
**Fix:** Document the contract.

#### [P2-024] No undo/redo for most stores
**Status:** Open
**File:** (no undo/redo across stores, only TipTap's internal one in noteEditor)
**Issue:** A user who accidentally deletes a workspace via the workspace store has no undo. The trash is for notes only.
**Fix:** Add a "recently deleted workspaces" buffer, or document the limitation.

#### [P2-025] `trash.svelte.ts` doesn't auto-refresh
**Status:** Open
**File:** `frontend/src/stores/trash.svelte.ts`
**Issue:** The trash is loaded on demand. A user with two browser windows deleting notes in one will see stale trash in the other.
**Fix:** Optional BroadcastChannel sync.

#### [P2-026] `multiSelect.svelte.ts` and `tabs.svelte.ts` overlap
**Status:** Open
**Files:** `frontend/src/stores/multiSelect.svelte.ts` (102 LOC), `frontend/src/stores/tabs.svelte.ts` (212 LOC)
**Issue:** Multi-select in the file tree and tab management are related (Ctrl+click adds to selection, etc.). The two stores don't communicate.
**Fix:** Document the relationship.

#### [P2-027] No plugin hot-reload
**Status:** Open
**File:** `frontend/src/stores/plugins.svelte.ts` (85 LOC)
**Issue:** When a plugin is enabled/disabled, the app requires a refresh. The `syncPluginClients` function (called in App.svelte) only runs on initial load.
**Fix:** Call `syncPluginClients` from a `pluginEnabled` event in the plugins store.

#### [P2-028] `noteViewer.svelte.ts:32` — `selectedNote` store is split
**Status:** Open
**File:** `frontend/src/stores/selectedNote.svelte.ts` (32 LOC)
**Issue:** Three different stores: `selectedNote` (path), `noteViewer` (read-only content), `noteEditor` (read-write content). Adding a "preview" view would need a 4th.
**Fix:** Consider a unified `noteState` with modes.

---

### Theme Compliance

#### [P2-029] `theme.svelte.ts` reads localStorage for mode, backend for theme
**Status:** Open
**File:** `frontend/src/stores/theme.svelte.ts:349-391`
**Issue:** The mode (light/dark) is localStorage-only; the theme id is backend-only. The comment explains this (per-device flexibility), but the inconsistency is a UX surprise: a user who picks dark mode on machine A and switches to machine B sees light mode, even though the backend knows they prefer dark.
**Fix:** Document the trade-off, or add a "sync mode across devices" toggle.

#### [P2-030] Theme application uses `data-theme` on `<html>` — race with Svelte mount
**Status:** Open
**File:** `frontend/src/stores/theme.svelte.ts:436`
**Issue:** `initTheme` runs in `App.svelte`'s onMount, AFTER the first render. The first render uses the default theme, then flashes to the saved one (FOUC).
**Fix:** Move theme init to `main.ts` before `mount(App)`.

#### [P2-031] No theme for the "flash" before init
**Status:** Open
**File:** `frontend/index.html` (need to check) and `theme.svelte.ts`
**Issue:** The initial HTML is rendered with the default theme. The `initTheme` call updates it. The first paint uses the wrong theme.
**Fix:** Inline a `<script>` in `index.html` that reads the saved theme and sets `data-theme` before any rendering.

#### [P2-032] Load-error mapping cascade duplicated across 3 stores
**Status:** ✅ Closed (sprint8-load-error-helper, 2026-06-08)
**Files:** `frontend/src/stores/noteViewer.svelte.ts:94-110`, `frontend/src/stores/database.svelte.ts:118-122`, `frontend/src/stores/canvasStore.svelte.ts:163-178` (the last already encapsulates it for whiteboard + diagram)
**Issue:** The same `unknown` → user-facing error cascade appears in three places:
```ts
if (err instanceof Error && 'status' in err) {
  const apiErr = err as Error & { status: number };
  error = apiErr.status === 404 ? `${Label} not found` : `Error ${apiErr.status}: ${err.message}`;
} else if (err instanceof Error) {
  error = err.message;
} else {
  error = `Failed to load ${label}`;
}
```
canvasStore already extracted this into its `buildMessages(label)` + load body during the §09 P2-011 factory work. The same shape lives independently in noteViewer and database.
**Resolution:** Created `frontend/src/utils/apiErrors.ts` exposing `parseLoadError(err, { notFound, failedFallback })`. Follows the `authErrors.ts` precedent — uses `instanceof ApiRequestError` for the type check (tighter than the duck-typed `'status' in err` callers were using; safe because all three call sites wrap API functions whose only thrown error type is `ApiRequestError`). Migrated:
- `noteViewer.svelte.ts`: 17 lines → 4 (preserves the `if (currentPath === path)` race-safety guard around the assignment).
- `database.svelte.ts`: 8 lines → 4.
- `canvasStore.svelte.ts`: load cascade routes through `parseLoadError`; `buildMessages` keeps `notFound` + `failedToLoad` as labels + retains `failedToCreate` / `failedToSave` for the non-404-aware create/save paths. Removed the now-unused `errorPrefix` function.

+5 unit tests in `apiErrors.test.ts` (404 / non-404 status / plain Error / non-Error / per-call labels). 2694/2694 frontend tests pass.

**Three other store sites surfaced by the migration grep but explicitly NOT migrated** — they have superficially similar `'status' in err` checks but distinct cascades:
- `import.svelte.ts:110` — pulls `apiError.body?.error` (backend error string), no 404 special case.
- `search.svelte.ts:128` — handles 400 → "Please enter a search query" + body-based message.
- `noteEditor.svelte.ts:348` (saveNote) — handles 409 → "Conflict: Note was modified" + `Error ${status}: ${message}`.

Each handles an operation-specific status code (400 for search, 409 for save, body-error for import). Generalizing `parseLoadError` to cover all of them would mean a kitchen-sink helper with conditional status-specific messages. Left as-is. If a future refactor wants to unify save-cascades or generic API-error parsing, the precedent + structure are now established.

---

## Cross-Section Patterns

- **Store shape** is consistent: `$state` for reactive, getter functions for read, regular functions for write, `resetStore()` for tests. The pattern is right and the duplication is small.
- **`safeSetItem` / `safeGetItem`** usage is correct (Section 12 will audit other frontend code, but the stores are clean).
- **`untrack`** appears in some stores (e.g., `noteEditor.svelte.ts` for plugin dispatch). Section 7 noted the overuse in App.svelte; stores are more disciplined.
- **`$effect` blocks** in stores trigger API calls. This is a Svelte 5 idiom; pattern is consistent.
- **Modal stores** are an opportunity for the `createFloatingMenuStore<T>` factory.
- **Persisted state** is an opportunity for a `persistedState<T>()` factory.

## Recommended Fix Order

1. **P1-001**: Wire the rate limiter (use `setRateLimitedUntil` in LockScreen / PincodeSetup). Blocks Section 3 P1-001.
2. **P2-001**: Use `Boolean()` instead of `=== true` for `authenticated`.
3. **P2-006**: Extract `persistedState<T>()` factory. Saves ~100 lines.
4. **P2-008**: Generalize `createFloatingMenuStore<T>` for modals.
5. **P2-016**: Debounce search.
6. **P2-030 + P2-031**: Move theme init to `main.ts` and `index.html` to avoid FOUC.
7. **P2-012**: Document the viewer/editor relationship.
8. **P2-013**: Cache `getFileTree` in the tree store.

## Notes for Future Sections

- Section 10 (Editors) will reference `noteEditor.svelte.ts` heavily. The `flushAutoSave`, `switchNote`, `loadNote` functions are the public API.
- Section 11 (Diagram/Dataviz/Mindmap) will reference `database.svelte.ts`, `diagram.svelte.ts`, `whiteboard.svelte.ts`. The pattern is similar.
- Section 12 (Utils/Styling) will audit `theme.css` and the `theme.test.ts`. The store and the CSS must stay in sync.
- The `selectedNote.svelte.ts` and `noteViewer.svelte.ts` are the read-side contract for the editor (Section 10). Any change affects the editor's data flow.
- The `tabs.svelte.ts` is the central state for tab management; App.svelte (Section 7) uses it heavily.
- The `multiSelect.svelte.ts` and `tags.svelte.ts` are sidebar state; the FileTree component uses them.
- The `auth.svelte.ts` is referenced by App.svelte (Section 7) for the lock screen gating.
- The `aiChat.svelte.ts` and `aiConfig.svelte.ts` are the AI state; the chat panel uses them.
- The `pluginLoader` (Section 8) and `plugins.svelte.ts` are the plugin state; the editor's slash menu and toolbar extensions read from it.
- The `backlinks.svelte.ts` is the backlinks panel state.
- The `imageUpload.svelte.ts` and `imagePicker.svelte.ts` are the asset upload flow state.
- The `wikilinkCreate.svelte.ts` and `wikilinkMenu.svelte.ts` are the wikilink creation state.

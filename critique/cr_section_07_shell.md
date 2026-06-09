# Code Review — Section 7: Frontend Shell / Routing

**Reviewed:** 2026-06-02
**Scope:** `frontend/src/main.ts` (9 LOC) + `frontend/src/App.svelte` (756 LOC) + `frontend/src/stores/router.svelte.ts` (372 LOC)
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The frontend is a custom Svelte 5 SPA (not SvelteKit). The router is hand-rolled over the History API (SvelteKit and svelte-routing don't yet support Svelte 5 runes). The shell mounts the layout conditionally on `appInitialized` (which gates on auth + workspace load) and dispatches to one of five view components based on `activeTabKind`.

The biggest issues are:
1. **P1: `App.svelte` is a 756-line god component** — handles layout, routing, auth gating, keyboard shortcuts, resize logic, modal mounting, popstate, deep link validation, theme init, plugin sync, ALL in one file
2. **P1: `lastLoadedPath` is a manual workaround for a Svelte 5 effect ordering bug** — fragile, easy to regress
3. **P2: Popstate handler and deep link handler duplicate view-to-tab mapping logic** — same `if view === 'database' { ... + '.hnotesdb' }` pattern in 2 places

---

## Findings

### Security

#### [P1-001] No error boundary — lazy-loaded editor failure is fatal
**Status:** Open
**File:** `frontend/src/App.svelte:467-481`
**Issue:** The `{#await loadWhiteboardEditor()}` and `{#await loadDiagramEditor()}` have `{:catch}` blocks that show "Failed to load the editor" with no retry button, no error reporting, no way to recover. A user whose browser blocks the JS chunk (CSP, network failure, 404) is stuck on that message. The mindmap overlay has no `{:catch}` at all (line 506-508).
**Fix:** Add a "Retry" button in the catch block, and a global error reporting path (e.g., `reportError(err)` that POSTs to a backend endpoint or logs to console with a copy-pastable ID).

#### [P2-001] `pathExists` check in deep link validation uses the active workspace tree
**Status:** Open
**File:** `frontend/src/App.svelte:283-288`
**Issue:** `await refreshTree(); if (pathExists(target.tab)) { openTab(target.tab); ... }` — if the user has 5 workspaces, the URL `?root=` or `activeWorkspace` may not match the URL. The deep link is validated against the wrong tree, so a valid deep link for workspace B is rejected as "doesn't exist" when the active workspace is A.
**Fix:** Either encode the workspace in the URL (`/workspaces/<id>/notes/...`) or explicitly check the right workspace's tree.

#### [P2-002] `syncPluginClients` runs in the background with no status indicator
**Status:** Open
**File:** `frontend/src/App.svelte:326-328`
**Issue:** `void syncPluginClients().catch((err) => { console.warn(...) })` — if plugin sync fails, the user has no UI indication. Slash commands won't register, settings panels won't appear, and the user can't tell why.
**Fix:** Show a toast/banner on plugin sync failure with a "Retry" button.

#### [P2-003] `localStorage` writes are unguarded in store initializers
**Status:** Open (generalization; specific stores in Section 9)
**Files:** All stores in `frontend/src/stores/*.svelte.ts` that use `localStorage`
**Issue:** Safari private mode throws on `setItem` over the quota. The AGENTS.md mentions `safeSetItem` / `safeGetItem` helpers — but the rule is to use them. Need to verify all stores do.
**Fix:** Audit each store for `localStorage` usage; ensure `safeSetItem` is used.

#### [P3-001] `handleInitialDeepLink` is not retried on transient workspace load failure
**Status:** Open
**File:** `frontend/src/App.svelte:276-292`
**Issue:** If the workspace load fails (e.g., 503), `appInitialized` stays false, the user sees the lock screen, but the deep link is lost. After successful re-auth, the URL is still pointing at the old path but `handleInitialDeepLink` doesn't re-run.
**Fix:** Re-trigger on workspace load success.

---

### DRY (Don't Repeat Yourself)

#### [P1-002] `App.svelte` is a 756-line god component
**Status:** ✅ Closed as stale 2026-06-09 — App.svelte is now 233 LOC (-70%)
**File:** `frontend/src/App.svelte` (entire file)
**Audit 2026-06-09:** File is now 233 LOC, down from 756. The script/template/styles split implied by the cr's proposed fix landed across multiple sprints — AppShell layout, sub-component extraction (TabBar, EditorMount, ModalLayer), CSS moved to theme.css + scoped chunks. Closure missed when the final split landed.
**Issue (historical):** This single file contained:
- Script logic: 412 lines (imports, state, effects, event handlers)
- Template: 100 lines (conditional rendering of 5 views + 6 modals + 2 panels)
- Styles: 240 lines (sidebar, resize handle, nav button, chat panel, etc.)

It's hard to navigate, hard to test, hard to extend. Adding a new view type requires editing 5+ places.
**Fix:** Extract sub-components:
- `AppShell.svelte` — layout (sidebar + main + chat panel + modals)
- `AppRouter.svelte` — view dispatch based on activeTabKind
- `useResize.ts` — shared resize logic
- `useKeyboardShortcuts.ts` — Ctrl+K, Ctrl+B handlers
- The 240 lines of CSS should move to `theme.css` or a new `app.css` (see Section 12 theme compliance).

#### [P2-004] `startResize` and `startChatResize` are 90% identical
**Status:** ✅ Closed as stale 2026-06-08 — resolved by Goal 49 (`02fa496`)
**File:** `frontend/src/App.svelte:92-133`
**Issue:** Both functions:
- `event.preventDefault()`
- `isResizing = true`
- Capture start X and start width
- Add mousemove + mouseup listeners
- On move: `setXxxWidth(startWidth + delta)` (delta is just negated in one)
- On up: remove listeners, set `isXxxResizing = false`

**Audit 2026-06-08:** Already fixed in `02fa496` (Goal 49 App.svelte god-component split). Both handlers were extracted into `frontend/src/hooks/useResize.ts:54-77` whose own doc comment says "Replaces the two duplicated `startResize` / `startChatResize` handlers that previously lived in App.svelte." The hook takes a `direction: 1 | -1` plus `getWidth`/`setWidth`/`setResizing` and returns `{ startResize }`. `AppShell.svelte:63-78` now calls it twice — `sidebarResize = useResize({ direction: 1, ... })` and `chatResize = useResize({ direction: -1, ... })` — and the `onmousedown` bindings at lines 166 and 190 attach `sidebarResize.startResize` and `chatResize.startResize`. The hook has its own 13 tests in `useResize.test.ts` (drag-direction, resizing state, cleanup, edge cases). Closure was missed when Goal 49 shipped.

#### [P2-005] Popstate handler and `deepLinkTab` duplicate view-to-tab mapping
**Status:** ✅ Closed as stale 2026-06-07 — duplication no longer exists in App.svelte
**Files:** `frontend/src/App.svelte:244-261` (deepLinkTab) and `frontend/src/App.svelte:380-406` (onPopstate callback)
**Issue:** Both contain:
```ts
if (view === 'trash') return TAB_TRASH;
if (view === 'database') return dbPath + '.hnotesdb';
if (view === 'whiteboard') return wbPath;
if (view === 'diagram') return dgPath;
return path;
```
**Audit 2026-06-07:** Neither block exists in current App.svelte (233 LOC, post-§49 refactor). `deepLinkTab` was removed during the god-component split — see `App.svelte:116-125`, `handleInitialDeepLink` is now a stub that just calls `refreshTree()` with a comment that "full deep-link validation is left as future work." The `onPopstate` callback (lines 197-205) receives a `path` and `void`s it; the router store + AppRouter's `$derived` chain handles re-render without any per-view branching at the App layer. The only place the original view-to-tab mapping still lives is the test file `frontend/src/stores/appInitDeepLink.test.ts:79-86`, where it's an **inline copy** in `deepLinkTab()`. See P2-023 below for the larger concern this exposes.

#### [P2-006] Five `untrack` calls to break reactive dependency tracking
**Status:** ✅ Closed (Pattern 9 audit, 2026-06-05)
**File:** `frontend/src/App.svelte:155, 167, 177, 185, 191, 197, 203` (7 occurrences)
**Issue:** `untrack` is used to read reactive state without subscribing. Used heavily around `switchNote`, `flushAutoSave`, `navigateToPath`, etc. This is a code smell — usually means the reactive model is being fought.
**Resolution:** Pattern 9 audit confirmed each App.svelte `untrack` site is inside the activeTab→loadNote dispatch effect (the 7 sites are still there in current code, lines 140-185). They're used to insulate each tab-kind branch's navigation + clear calls from the dep graph — defensive but cheap insurance against a future call adding a transitive `getActiveTab()` read. The "growth" signal was misleading; each site is a deliberate tool, not paranoia. See [[pattern_9_untrack_audit]] in cr_summary.md for the verdict.

#### [P2-007] The 5 view dispatches in the template (lines 462-491) are parallel branches
**Status:** Open
**File:** `frontend/src/App.svelte:460-491`
**Issue:** `{:else if activeTabKind === 'trash'} {/if {:else if activeTabKind === 'database' ...}` etc. — 5 nearly identical branches. Adding a 6th view (mindmap editor?) means a 6th branch.
**Fix:** Convert to a switch in a derived value:
```ts
let ActiveView = $derived(() => {
  switch (activeTabKind) {
    case 'trash': return { component: TrashView };
    case 'database': return { component: DatabaseViewer, props: { databaseId: currentDatabasePath } };
    // ...
  }
});
```

#### [P2-008] `pathToUrl` / `urlToPath` could use a shared helper
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:68-75`
**Issue:** Both functions do the same `split('/').map(encodeURIComponent|decodeURIComponent).join('/')` pattern. Could be a generic `transformSegments(s, fn)`.
**Fix:** Generic helper.

#### [P2-009] `getCurrentDatabasePath`, `getCurrentWhiteboardPath`, `getCurrentDiagramPath` are siblings
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:28-39`
**Issue:** Three `$state` variables for three "view-specific path" values. A more generic `let currentViewPath = $state<{view: AppView, path: string} | null>(null)` would be cleaner.
**Fix:** Single typed state object.

#### [P2-010] `MAX_SAVED_POSITIONS` is hardcoded
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:45`
**Issue:** `const MAX_SAVED_POSITIONS = 100;` — for a user with 1000 notes, they only get scroll/cursor restoration for the most recent 100. There's no UI indication that older positions are dropped.
**Fix:** Document the trade-off; or persist scroll positions in a sidecar store.

---

### Efficiency

#### [P2-011] `getCurrentPath()`, `getCurrentView()`, `getCurrentXxxPath()` are called 6+ times in App.svelte
**Status:** Open
**File:** `frontend/src/App.svelte:245-260, 287, 382, 386, 391, 395, 401`
**Issue:** Each call reads a reactive `$state` variable. Svelte 5 caches these per-render, so multiple calls in the same component are cheap. But in different components, each call re-evaluates.
**Fix:** Most usages look correct (function-style getter). No fix needed; the cost is micro.

#### [P2-012] `loadWhiteboardEditor`/`loadDiagramEditor`/`loadMindmapOverlay` are called inline
**Status:** Open
**File:** `frontend/src/App.svelte:16-25, 467, 475, 506`
**Issue:** Each `{#await loadWhiteboardEditor()}` triggers a fresh `import()` call. Svelte's lazy loading caches the promise, so this is OK. But the `loadWhiteboardEditor` arrow function is recreated on every render.
**Fix:** Hoist the arrow functions out of the script body.

#### [P2-013] `lastLoadedPath = $state<string | null>(null)` and `previousActiveTab` are 2 separate guards
**Status:** Open
**File:** `frontend/src/App.svelte:81, 84`
**Issue:** Two guards for two different effects. Could be consolidated.
**Fix:** Single `lastSeenTab` state used by both effects.

#### [P2-014] `pathToUrl` is called on every `navigateToPath`, even for unchanged paths
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:68-70` (caller not visible in this file)
**Issue:** `navigateToPath(active)` is called when the user switches tabs. The URL updates only if the path changed. If the user re-selects the same tab, the URL is set to the same value (a no-op for the browser but still re-encodes the path).
**Fix:** Check `if (newUrl !== currentUrl) history.pushState(...)` before encoding.

#### [P2-015] `MAX_SAVED_POSITIONS` enforcement does a linear scan to find oldest
**Status:** Open (negligible)
**File:** `frontend/src/stores/router.svelte.ts:48-53`
**Issue:** `enforceMaxSize` calls `map.keys().next()` which gives insertion order. Map's iterator order is insertion order. So this is O(1). But the function name says "evict oldest" — for a 100-entry map, it's the entry inserted at position 0. OK.

#### [P2-016] `enforceMaxSize` runs only on insert, not on init
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:48-53`
**Issue:** If a user has 200 saved positions from a previous session (via the sidecar load), the 200→100 eviction doesn't happen until the 101st position is added.
**Fix:** Run on init.

#### [P3-002] `pathToUrl` and `urlToPath` are not inverses for malformed URLs
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:68-75`
**Issue:** If the browser URL contains a `+` character (which means space in `application/x-www-form-urlencoded` but is literal in `encodeURIComponent`), the round-trip won't preserve it. The path is supposed to be opaque, but the test for correctness is unclear.
**Fix:** Document the URL encoding scheme.

---

### Extensibility

#### [P2-017] Router doesn't support query strings
**Status:** Open
**File:** `frontend/src/stores/router.svelte.ts:78-120` (no query handling)
**Issue:** The router uses `window.location.pathname` only. Query parameters (`?root=...&q=...`) are not parsed. The `?root=` for workspaces is sent on API requests, not the URL.
**Fix:** Parse `window.location.search` if a feature needs URL-driven query state.

#### [P2-018] Adding a new view type requires changes in 5 places
**Status:** Open
**Files:** `frontend/src/stores/router.svelte.ts:16` (AppView enum), `frontend/src/stores/router.svelte.ts:24-39` (state vars), `frontend/src/App.svelte:184-208` (active tab effect), `frontend/src/App.svelte:380-406` (popstate), `frontend/src/App.svelte:460-491` (view dispatch)
**Issue:** A new view (e.g., "mindmap editor" as a tab, "calendar view") requires touching 5 files. No registry pattern.
**Fix:** View registry:
```ts
const VIEW_HANDLERS = {
  trash: { openTab: TAB_TRASH, component: TrashView },
  database: { openTab: (p) => p + '.hnotesdb', component: DatabaseViewer, getPath: getCurrentDatabasePath },
  // ...
};
```

#### [P2-019] `lastLoadedPath` workaround for `$effect` infinite loop
**Status:** Open
**File:** `frontend/src/App.svelte:81, 173-175`
**Issue:** The comment (lines 77-80) explains: `$effect` re-triggers when reactive deps change, and `loadNote` sets reactive state. So `lastLoadedPath` is a manual guard to break the loop. This is fragile — if `loadNote`'s implementation changes (e.g., it stops setting `loading=true`), the guard could mask an infinite loop, or stop preventing one.
**Fix:** Investigate whether `loadNote` can be made non-reactive (return a promise), or use `untrack` to wrap the body of the effect. The current workaround is a code smell.

#### [P2-020] `untrack` used 7× — likely a model problem
**Status:** Open (also P2-006)
**File:** `frontend/src/App.svelte:155, 167, 177, 185, 191, 197, 203`
**Issue:** 7 untrack calls suggest the reactive state model isn't quite right. Each untrack hides a "I don't want this to re-run" intent. A more disciplined model would have separate "command" functions (with side effects) and "query" functions (read-only).
**Fix:** Refactor to command/query separation.

#### [P2-021] Theme is initialized in App.svelte's onMount — could be earlier
**Status:** Open
**File:** `frontend/src/App.svelte:347-348`
**Issue:** `initTheme()` is called in onMount, which runs after the first render. This means the initial render uses the default theme (light), then flashes to the saved theme. FOUC (Flash of Unstyled Content) is a known issue.
**Fix:** Inline the theme initialization in `main.ts` before `mount(App)` so the theme is set before the first render.

#### [P2-022] No way to share app state across multiple tabs/windows
**Status:** Open
**File:** (no BroadcastChannel usage)
**Issue:** A user with two tabs open will have desynced state. The router doesn't broadcast.
**Fix:** Optional BroadcastChannel for state sync. Or document the limitation.

#### [P2-023] Deep-link reconciliation regressed during §49; test silently passes
**Status:** Open — surfaced 2026-06-07 (sprint7-view-to-tab-dry audit)
**Files:** `frontend/src/App.svelte:116-125` (stub), `frontend/src/stores/appInitDeepLink.test.ts:79-107` (inline copy of the production logic)
**Issue:** The §49 refactor removed `deepLinkTab` + the full `handleInitialDeepLink` reconciliation logic from `App.svelte`. The current `handleInitialDeepLink` is a no-op stub that calls `refreshTree()` and returns; the comment says full deep-link validation is "left as future work." So when a user reloads on a URL whose path belongs to a different workspace than the saved active workspace, the original bug §07 P3-001 was meant to prevent (loading the URL path against the wrong workspace root) can resurface — the activeTab→loadNote effect runs against the active workspace's root regardless of what the URL points at.

The regression test `appInitDeepLink.test.ts` does NOT catch this. It defines its own `deepLinkTab()` and `handleInitialDeepLink()` inline (lines 79-96) and calls them from `driveReload()`. The test never imports or invokes the production App.svelte handler — it asserts behavior of its own copy of the logic. As a result the test passes whether or not the production code is correct, which makes it a documentation artifact rather than a regression guard.

**Fix:** Either (a) restore the deep-link reconciliation in App.svelte by introducing a `currentRouteAsTabId()` helper in the router store, calling it from a real `handleInitialDeepLink`, and updating the test to drive the production helper instead of its inline copy; OR (b) explicitly document that deep-link reconciliation was dropped in §49 (no UX regression in practice for single-workspace users) and remove the now-meaningless inline-copy test. Pick one based on whether the multi-workspace reload-URL UX is a feature we want to keep.

---

### Theme Compliance

#### [P1-003] App.svelte's CSS has hardcoded color fallbacks
**Status:** Open
**File:** `frontend/src/App.svelte:525, 540, 558, 595, 631, 633, 669, 675, 680, 707, 713, 717, 738`
**Issue:** Multiple `var(--color-*, #fallback)` patterns. The `theme.css` defines these tokens, but the inline fallbacks in App.svelte are duplicates. If the theme test (`frontend/src/styles/theme.test.ts`) adds a new token, App.svelte's fallbacks will drift.
**Fix:** Remove the inline fallbacks (rely on `theme.css`) OR move App.svelte's CSS to `theme.css` as a `.app-layout` class.

#### [P2-023] 240 lines of component CSS in App.svelte
**Status:** Open
**File:** `frontend/src/App.svelte:521-756`
**Issue:** 240 lines of `<style>` block. The AGENTS.md rule is "Shared component classes: use `.modal-title`, `.btn-confirm`, `.btn-cancel`, `.btn-danger`, `.click-overlay`, etc. from `theme.css` instead of duplicating styles in components." The sidebar/resize-handle/nav-btn/chat-panel styles in App.svelte are all candidates for theme.css extraction.
**Fix:** Move to `theme.css` under `.app-layout`, `.app-sidebar`, `.app-resize-handle`, `.app-nav-btn`, `.app-chat-panel`. The classes become globally available.

#### [P2-024] `transition: all 0.15s ease;` is a CSS anti-pattern
**Status:** Open
**File:** `frontend/src/App.svelte:671`
**Issue:** `transition: all 0.15s ease;` on `.nav-btn` — `all` transitions every CSS property, which is slow and can cause unintended animations.
**Fix:** `transition: background-color 0.15s ease, color 0.15s ease;` (or whatever properties actually change).

#### [P2-025] `font-family: var(--font-sans);` is set on `:global(body)` — could be on `:root`
**Status:** Open
**File:** `frontend/src/App.svelte:524`
**Issue:** Body-level font-family works, but `:root` is the standard place for it. AGENTS.md rule: "Font stacks: use `var(--font-sans)` and `var(--font-mono)`, never inline font-family lists." App.svelte uses `var(--font-sans)` correctly; the placement is the issue.
**Fix:** Move to `theme.css` `:root`.

---

## Cross-Section Patterns

- **State management via `$state` runes** is the pattern across the frontend. Stores use `.svelte.ts` files with getter functions. App.svelte mixes `$state` (local) with store getters (global). This is the right pattern.
- **`untrack` overuse** appears in App.svelte (7×). The store pattern uses it more sparingly. The mismatch suggests App.svelte should be refactored to be a "thin shell" with all logic in stores.
- **Lazy loading** for heavy editors (whiteboard, diagram, mindmap) is consistent. App.svelte uses `import()` for these; stores that wrap `import()` for the plugin loader follow the same pattern.
- **Theme tokens** are used in App.svelte but with inline fallbacks (violates AGENTS.md). Section 12 will explore this more.

## Recommended Fix Order

1. **P1-002**: Split App.svelte into smaller components. The single biggest improvement.
2. **P1-001**: Add error boundary for lazy-loaded editors.
3. **P1-003**: Move App.svelte CSS to `theme.css` (also fixes the hardcoded fallbacks).
4. **P2-019**: Investigate `lastLoadedPath` workaround; try `untrack` or refactor `loadNote`.
5. **P2-004 + P2-005**: Extract `useResize` hook and `mapViewToTab` function.
6. **P2-018**: View registry to make adding a view a one-file change.
7. **P2-021**: Move `initTheme` to `main.ts` to avoid FOUC.
8. **P2-001**: Validate deep link against the correct workspace, not the active one.

## Notes for Future Sections

- The router store (Section 9) is the centralized state for URL→view mapping. Any changes to view types must be coordinated with the store.
- The view dispatch in App.svelte is the contract for view types; new view types (Section 11: diagram editor, mindmap editor) already follow this contract.
- The theme tokens used in App.svelte's CSS are the contract for the theme system (Section 12).
- The `untrack` pattern in App.svelte is a lesson for new components: prefer stores with command functions over inline `$effect` with side effects.
- The `safeSetItem` rule (AGENTS.md) applies to all stores — Section 9 will audit each one.
- App.svelte's keyboard shortcut registration (Ctrl+K, Ctrl+B) is global; adding new shortcuts should follow the same `onMount` + cleanup pattern.
- The `getCurrentDatabasePath` etc. getters are called as functions, not as reactive state. In Svelte 5, the rule is: stores export getter functions, not `$state` directly. The router follows this rule correctly.

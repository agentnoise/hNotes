# URL-Based Routing (Goal 10)

## Overview

hnotes implements client-side URL-based routing using a custom History API router. The `svelte-routing` npm package was evaluated but found incompatible with Svelte 5 (uses `$:`, `$$props`, `<slot>` — Svelte 4 syntax). A custom router was built instead.

**URL forms** (one per `AppView`):

| URL | View | Tab it maps to |
|-----|------|----------------|
| `/notes/<path>` | `notes` | `<path>` (e.g. `folder/note.md`) |
| `/databases/<path>` | `database` | `<path>.hnotesdb` (the URL drops the extension) |
| `/whiteboards/<path>` | `whiteboard` | `<path>` (keeps `.whiteboard`) |
| `/written-notes/<path>` | `writtenNote` | `<path>` (keeps `.wnote`) |
| `/pdfs/<path>` | `pdf` | `<path>` (keeps `.pdf`) |
| `/files/<path>` | `pluginFile` | `<path>` (keeps its extension): a file a plugin's viewer opens (`client.viewers`); see `PluginFileView.svelte` |
| `/trash` | `trash` | `TAB_TRASH` |
| `/` | `notes` | none (empty state) |

The mapping lives in `tabForRoute()` (`@stores/tabs.svelte`). The Global Graph is an overlay with no URL route.

## Architecture

### Router Store (`src/stores/router.svelte.ts`)

Custom History API-based router using Svelte 5 runes (`$state`) for reactive state.

**Exported Functions**:

| Function | Description |
|----------|-------------|
| `getCurrentPath()` | Returns the current note path derived from browser URL (null = root) |
| `isRouterInitialized()` | Whether `initRouter()` has been called |
| `navigateToPath(path)` | Push a new history entry for the given note path (null = root) |
| `replacePath(path)` | Replace current history entry (used for initial deep link load) |
| `navigateToRoot()` | Navigate to root URL (clears note selection) |
| `saveScrollPosition(path, pos)` | Save scroll position for a note path |
| `getScrollPosition(path)` | Get saved scroll position for a note path |
| `clearScrollPosition(path)` | Clear saved scroll position for a note path |
| `onPopstate(callback)` | Register callback for browser back/forward events |
| `initRouter()` | Parse current URL and register popstate listener (call once on mount) |
| `destroyRouter()` | Remove popstate listener (call on component unmount) |
| `resetStore()` | Reset all state (for testing) |

`getCurrentView()`, `getCurrent{Database,Whiteboard,WrittenNote,Pdf}Path()` and `navigateTo{Trash,Database,Whiteboard,WrittenNote,Pdf}()` cover the other views; each `navigateTo*` skips `pushState` when the URL already matches. `pathToUrl()` / `urlToPath()` are module-private helpers.

**Key Design Decisions**:

1. **Skip duplicate pushState**: `navigateToPath()` compares the current parsed path with the target and skips `pushState` if they match. This prevents duplicate history entries when popstate triggers `setSelectedPath()`.

2. **Replace for initial load**: `replacePath()` is used on initial deep link load to avoid creating a duplicate history entry.

3. **URL encoding**: `pathToUrl()` encodes each path segment individually with `encodeURIComponent()`, preserving `/` separators. `urlToPath()` reverses this.

4. **Scroll position preservation**: Uses a `Map<string, number>` to store scroll positions per note path. Positions are saved before navigating away and restored after creating the editor.

### App.svelte Integration

The tabs store, not the router, decides what is on screen: `AppRouter` renders the active tab. The URL and the active tab are kept in step by `App.svelte`:

1. **Mount**: `initRouter()` parses the URL the page was opened with and registers the popstate listener.
2. **Startup**: `loadAppData()` (single-flight) awaits `initWorkspaces()`, which applies the active workspace and restores its saved tabs. `initWorkspaces()` shares one in-flight run between concurrent callers, so nobody proceeds before the workspace is applied.
3. **Deep link**: `handleInitialDeepLink()` maps the URL with `tabForRoute()`. Trash opens directly. A file tab is opened only if `pathExists()` finds it in the active workspace's tree (after `refreshTree()`); a path from another workspace, or a renamed or deleted one, leaves the restored tab in place instead of 404ing.
4. **URL sync hold**: until step 3 finishes, the activeTab `$effect` does not write the URL (`urlSyncReady`), so restoring the saved tab cannot overwrite the deep link. Step 3 ends by syncing the URL to the active tab with `replacePath()` for notes, so startup leaves no extra history entry.
5. **Tab changes**: after that, the activeTab `$effect` pushes the matching URL (`syncUrlToTab()` → `navigateTo*`).
6. **Back/forward**: the `onPopstate()` callback maps the new URL with `tabForRoute()` and calls `openTab()`; the effect's URL sync is then a no-op because the URL already matches. Popping back to `/` closes the active tab.

### 404 Handling (Note Not Found)

When a note URL refers to a non-existent note:

1. `noteViewer.svelte.ts` `loadNote()` catches the 404 API response and sets `error = 'Note not found'`
2. `NoteEditor.svelte` renders a "Note not found" view with:
   - Message: "The note at `{path}` could not be found."
   - "Go back to notes" button that calls `setSelectedPath(null)` and `navigateToRoot()`

### Vite Configuration

`vite.config.ts` includes `historyApiFallback: true` in the dev server config, ensuring that deep links like `/notes/folder/note.md` serve `index.html` so the SPA can handle routing.

## Scroll Position Preservation

Scroll positions are saved/restored in two places:

1. **Before navigating away**: In App.svelte's `$effect`, `saveScrollPosition()` is called for the previous note when `lastLoadedPath` changes.
2. **After editor creation**: In NoteEditor.svelte's editor creation `$effect`, `getScrollPosition()` retrieves the saved position and `requestAnimationFrame` applies it to `.note-editor__content`.

## Testing

**File**: `src/stores/router.test.ts` (41 tests)

Test coverage includes:
- Initial state (null path, uninitialized)
- `pathToUrl()` / `urlToPath()` encoding/decoding (5 tests)
- `navigateToPath()` with URL updates and skip logic (6 tests)
- `replacePath()` for history replacement (2 tests)
- `navigateToRoot()` navigation (1 test)
- `initRouter()` URL parsing and popstate events (5 tests)
- `destroyRouter()` cleanup (2 tests)
- `resetStore()` state reset (2 tests)
- `scrollPositions` save/get/clear (3 tests)
- `parseUrlPath()` edge cases (7 tests)
- `onPopstate()` callback registration (8 tests)

All tests use `beforeEach`/`afterEach` to reset store state and clean up event listeners.

## Svelte 5 Effect Ordering

**Critical**: Svelte 5 `$effect` blocks may fire before App.svelte's `$effect` calls `loadNote()`. The editor creation `$effect` in NoteEditor.svelte guards against this by checking `viewerPath === selectedPath` and `!isLoading` and `!viewerError`. This prevents creating an editor with stale viewer data from a previous note.

See Bug 11/v0.5.3 for details on the effect ordering fix.

## Browser Support

Uses standard History API (`window.history.pushState`, `window.history.replaceState`, `popstate` event) — supported in all modern browsers.

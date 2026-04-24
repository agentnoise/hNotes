# Workspace Switcher Documentation

**Status**: Complete (Goal 16b, rendered in Goal 17)
**Backend Version**: 0.6.11 | **Frontend Version**: 0.7.44

## Overview

The workspace switcher allows users to select which workspace is active in the hnotes application. It appears as a dropdown in the FileTree header that displays the active workspace name and allows switching between available workspaces. The active workspace is persisted to both the backend and localStorage for cross-device and cross-session consistency.

---

## Types

### Workspace

```ts
interface Workspace {
  id: string;
  name: string;
  root_path: string;
  settings: Record<string, string>;
  created_at: number;
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique workspace identifier (UUID) |
| `name` | string | Human-readable workspace name (displayed in switcher) |
| `root_path` | string | Root directory path for the workspace's notes |
| `settings` | Record<string, string> | Workspace-specific settings (reserved for future use) |
| `created_at` | number | Unix timestamp of workspace creation |

### ActiveWorkspace

```ts
interface ActiveWorkspace {
  workspace_id: string | null;
}
```

| Field | Type | Description |
|-------|------|-------------|
| `workspace_id` | string \| null | ID of the active workspace, or `null` if none is set |

---

## API Client

**Location**: `src/api/workspace.ts`

| Function | Method | Endpoint | Description |
|----------|--------|----------|-------------|
| `getWorkspaces()` | GET | `/api/v1/workspaces` | Fetch all workspaces; returns `Workspace[]` |
| `getActiveWorkspace()` | GET | `/api/v1/workspaces/active` | Get active workspace preference; returns `ActiveWorkspace` |
| `setActiveWorkspace(id)` | PUT | `/api/v1/workspaces/active` | Set active workspace; body: `{workspace_id: string}` |

All functions use the shared `request<T>()` wrapper from `@api/client` with automatic 10s timeout and `ApiRequestError` for non-200 responses.

---

## Store

**Location**: `src/stores/workspaceStore.svelte.ts`

### Reactive State

| Getter | Type | Description |
|--------|------|-------------|
| `getWorkspaces()` | `Workspace[]` | List of all workspaces from backend |
| `getActiveWorkspaceId()` | `string \| null` | Currently active workspace ID |
| `getActiveWorkspace()` | `Workspace \| null` | Full workspace object for the active ID |
| `isLoading()` | `boolean` | Whether workspace data is being loaded |
| `isInitialized()` | `boolean` | Whether `initWorkspaces()` has been called |

### Actions

| Function | Signature | Description |
|----------|-----------|-------------|
| `initWorkspaces()` | `() => Promise<void>` | Load workspaces and determine active workspace on app mount |
| `setActiveWorkspace(id)` | `(id: string) => Promise<void>` | Change the active workspace (validates ID against workspace list; warns and returns if ID is unknown) |
| `resetStore()` | `() => void` | Reset all state (for test isolation) |

### Active Workspace Priority (initWorkspaces)

When `initWorkspaces()` runs, it determines the active workspace using this fallback chain:

1. **Backend preference**: `GET /api/v1/workspaces/active` — if it returns a `workspace_id`, use it
2. **localStorage fallback**: `localStorage.getItem('hnotes:active_workspace')` — if the backend returns 404, read from localStorage. The stored ID is validated against the fetched workspace list; if it doesn't match any workspace (e.g., workspace was deleted on another device), the fallback chain continues to the next option.
3. **First workspace**: If neither backend nor localStorage has a value, use the first workspace from the fetched list

After setting the active workspace, the store always persists to both localStorage (`hnotes:active_workspace`) and the backend (`PUT /api/v1/workspaces/active`) for consistency.

### Persistence

| Storage | Key | Read On | Write On |
|---------|-----|---------|----------|
| localStorage | `hnotes:active_workspace` | Backend 404 fallback | Every active workspace change |
| Backend | `PUT /workspaces/active` | `initWorkspaces()` reads from `GET /workspaces/active` | Every active workspace change |

localStorage writes use `safeSetItem()` to silently handle errors (Safari private mode, quota exceeded).

### Guard: Double-Init Prevention

`initWorkspaces()` checks an `initialized` flag and returns early if already called. The flag is only set after successful workspace fetch, so if the fetch fails (network error), `initWorkspaces()` can be called again to retry. This prevents duplicate API calls during React strict mode or HMR while allowing recovery from transient failures.

---

## Component

**Location**: `src/components/WorkspaceSwitcher.svelte`

### Props

None — the component reads directly from the workspace store.

### User-Facing Behavior

1. **Default state**: Shows the active workspace name in uppercase with a dropdown arrow
2. **Click**: Opens a dropdown listing all workspace names
3. **Active indicator**: The currently active workspace shows a checkmark (✓) and is highlighted in bold blue
4. **Select**: Clicking a different workspace closes the dropdown and switches the active workspace
5. **Re-click active**: Clicking the already-active workspace closes the dropdown without making an API call
6. **Click outside**: Clicking the overlay closes the dropdown without changing selection

### Keyboard Accessibility

| Key | Context | Action |
|-----|---------|--------|
| `ArrowDown` | Dropdown open | Move focus to next workspace (wraps to first) |
| `ArrowUp` | Dropdown open | Move focus to previous workspace (wraps to last) |
| `Home` | Dropdown open | Move focus to first workspace |
| `End` | Dropdown open | Move focus to last workspace |
| `Escape` | Dropdown open | Close dropdown |
| `Enter` | Workspace item focused | Select workspace |
| `Space` | Workspace item focused | Select workspace |

When the dropdown opens, the active workspace item receives focus automatically. If no workspace is active, the first item receives focus.

### ARIA Attributes

| Attribute | Element | Description |
|-----------|---------|-------------|
| `aria-label="Switch workspace"` | Trigger button | Screen reader label |
| `aria-expanded` | Trigger button | Reflects dropdown open/closed state |
| `aria-haspopup="listbox"` | Trigger button | Indicates popup behavior |
| `role="listbox"` | Dropdown `<ul>` | Lists workspace options |
| `role="option"` | Each workspace `<button>` | Individual workspace option |
| `aria-selected` | Active workspace item | Marks the currently selected workspace |
| `id="workspace-option-{index}"` | Each workspace `<button>` | Unique ID for DOM focus management |
| `tabindex="-1"` | Each workspace `<button>` | Allows programmatic focus via `focusOption()` |

When the dropdown opens, DOM focus moves to the active workspace item (or first item if none is active). Arrow keys move focus between option buttons; the trigger button's `onkeydown` bubbles from the focused option.

### Visual Design

- Uppercase, bold, letter-spaced workspace name in the FileTree header
- Dropdown with subtle shadow and rounded corners
- Active workspace highlighted in bold blue with ✓ checkmark
- Hover state with subtle background highlight
- Focus-visible outline for keyboard navigation
- Max-width 120px with text-overflow ellipsis for long workspace names

---

## Integration

### App.svelte

`initWorkspaces()` is called during `onMount`, after `initTheme()` and before `initRouter()`:

```ts
onMount(() => {
  async function init() {
    await initTheme();
    await initWorkspaces();
    initRouter();
    // ... deep link handling
  }
  init();
  return () => destroyRouter();
});
```

### FileTree.svelte

The `<WorkspaceSwitcher>` component is rendered in the FileTree header, replacing the static "Notes" title text. It appears on the left side of the header, with action buttons (ThemeToggle, Settings, Refresh, New) on the right:

```svelte
<div class="tree-header">
  <WorkspaceSwitcher />
  <div class="tree-actions">
    <ThemeToggle />
    <button ... title="Settings">⚙️</button>
    <button ... title="Refresh">🔄</button>
    <!-- new menu button -->
  </div>
</div>
```

The `WorkspaceSwitcher` is imported from `@components/WorkspaceSwitcher.svelte`. The previous `<span class="tree-title">Notes</span>` and its `.tree-title` CSS rule have been removed.

---

## Testing

| Test File | Tests | Coverage |
|-----------|-------|----------|
| `src/api/workspace.test.ts` | 10 | All 3 API functions: success, empty responses, error handling |
| `src/stores/workspaceStore.test.ts` | 22 | Initial state, initWorkspaces priority chain (backend → localStorage → first), localStorage validation (stale ID), initWorkspaces failure retry, double-init guard, setActiveWorkspace persistence, setActiveWorkspace ID validation, resetStore |
| `src/components/WorkspaceSwitcher.test.ts` | 22 | Rendering, dropdown toggle, workspace selection, keyboard navigation (ArrowUp/Down/Home/End/Escape/Enter/Space via `getKeyboardAction`), option ID derivation, active workspace highlighting, click-outside close |

**Total: 54 workspace-related tests**

Note: Workspace and ActiveWorkspace type validation is covered by the API client and store tests rather than a dedicated type test file.

---

## Out of Scope

- Workspace CRUD UI (create, rename, delete) — future goal
- File tree scoped to workspace root — Goal 16c
- Applying workspace-specific settings on switch — Goal 16c
- Drag-and-drop or reordering of workspaces

---

## Changelog

### v0.7.41 — Round 24 Critique Fixes

| Critique ID | Fix |
|-------------|-----|
| P1-031 | Added ArrowUp/ArrowDown/Home/End keyboard navigation to WorkspaceSwitcher dropdown, following the WAI-ARIA listbox pattern. DOM focus moves between option buttons on arrow key press. Added `focusedIndex` state and `focusOption()` method. Auto-focus active item when dropdown opens. Each option has `id="workspace-option-{index}"` and `tabindex="-1"` for programmatic focus management. |
| P1-032 | Added validation of localStorage workspace ID against fetched list in `initWorkspaces()`. If stored ID doesn't match any workspace (e.g., deleted on another device), falls through to first-workspace fallback instead of using the stale ID. |
| P2-033 | Replaced tautological test assertions (boolean literals, string equality checks) in `WorkspaceSwitcher.test.ts` with an extractable `getKeyboardAction()` pure function and substantive tests for all keyboard actions (ArrowUp/Down/Home/End/Escape/Enter/Space). |
| P2-034 | Updated documentation to accurately reflect that Workspace type validation is covered by API client and store tests, not by `index.test.ts`. |
| P2-035 | Added validation guard to `setActiveWorkspace()` that rejects unknown workspace IDs (console warning + early return). Prevents setting `activeWorkspaceId` to a value not in the workspace list. |
| P2-037 | Moved `initialized = true` to after successful workspace fetch in `initWorkspaces()`. If fetch fails, `initialized` remains `false` and `initWorkspaces()` can be retried. Added try/catch around the entire init flow with appropriate logging. |

### v0.7.44 — Goal 17: Render WorkspaceSwitcher in FileTree Header

| Change | Description |
|--------|-------------|
| Import | Added `WorkspaceSwitcher` import from `@components/WorkspaceSwitcher.svelte` in `FileTree.svelte` |
| Rendering | Replaced static `<span class="tree-title">Notes</span>` with `<WorkspaceSwitcher />` in the tree header. The switcher displays the active workspace name and provides a dropdown to switch workspaces. |
| CSS cleanup | Removed unused `.tree-title` CSS rule from `FileTree.svelte` |
| Layout | WorkspaceSwitcher appears on the left of the header, action buttons (ThemeToggle, Settings, Refresh, New) on the right — matching the existing `justify-content: space-between` flex layout |
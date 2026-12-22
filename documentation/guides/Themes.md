# Theme System Documentation

**Consolidated from**: theme_system.md, backend_theme_api.md, custom_theme_editor.md, css_custom_properties.md, theme_toggle.md
**Last Updated**: 2026-04-27
**Status**: Complete (Goals 11a–11e)
**Backend Version**: 0.6.11 (historical) | **Frontend Version**: 0.7.38 (historical)

## Overview

The hnotes theme system provides user-configurable visual theming with built-in light/dark modes and a custom theme editor. It spans five layers: CSS custom properties, a light/dark toggle, a settings modal, a backend theme API, and a custom theme editor UI.

All visual styling uses `var(--property, fallback)` references defined in `frontend/src/styles/theme.css`, imported at app startup via `main.ts`. Runtime theme switching is handled via a `data-theme` attribute on `<html>`. Custom themes are persisted globally (not per-workspace) through a backend REST API, and the theme toggle seamlessly switches between a custom theme's light/dark property maps when a custom theme is active.

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│  CSS Custom Properties (theme.css)                       │
│  74+ unique properties across 9 color groups + shadows  │
│  :root, :root[data-theme="light"], :root[data-theme="dark"]│
├──────────────────────────────────────────────────────────┤
│  Theme Toggle (ThemeToggle.svelte)                      │
│  Sun/moon button — flips data-theme between light/dark  │
│  Re-applies custom theme properties when custom is active│
├──────────────────────────────────────────────────────────┤
│  Settings Modal (SettingsModal.svelte)                  │
│  Section registry — gear icon in file tree header       │
│  Left sidebar + right content area                       │
├──────────────────────────────────────────────────────────┤
│  Backend Theme API (7 REST endpoints)                   │
│  CRUD for custom themes + active theme management       │
│  themes.json & active_theme.json in data_dir            │
├──────────────────────────────────────────────────────────┤
│  Custom Theme Editor (AppearanceSection.svelte)          │
│  Dropdown + color picker grid + save/delete actions      │
│  Applies properties via document.documentElement.style   │
└──────────────────────────────────────────────────────────┘
```

### Data Flow

```
User clicks toggle → theme.svelte.ts toggleMode()
  → flips data-theme on <html>
  → if custom theme active, re-applies custom properties for new mode
  → persists mode to localStorage['hnotes-theme-mode']

User selects custom theme → theme.svelte.ts selectTheme()
  → applies properties via document.documentElement.style.setProperty()
  → persists selection via PUT /api/v1/themes/active

User creates/edits theme → AppearanceSection.svelte
  → POST/PUT /api/v1/themes → backend stores in themes.json
  → applies properties to document root
```

### Persistence

| Storage | What | Where |
|---------|------|-------|
| `themes.json` | All custom themes (full property maps) | Backend `data_dir` |
| `active_theme.json` | Active theme ID + mode | Backend `data_dir` |
| `localStorage['hnotes-theme-mode']` | Light/dark mode preference | Browser |
| `localStorage['hnotes-settings-section']` | Active settings section | Browser |

---

## CSS Custom Properties

All visual styling uses `var(--property, fallback)` references defined in `frontend/src/styles/theme.css`.

### Selectors

| Selector | Purpose |
|----------|---------|
| `:root` | Fallback defaults (light values) when no data-theme attribute |
| `:root[data-theme="light"]` | Explicit light theme (identical to :root) |
| `:root[data-theme="dark"]` | Dark theme overrides |

### Initialization

`App.svelte` sets `data-theme="light"` on `<html>` during onMount:
```ts
document.documentElement.setAttribute('data-theme', 'light');
```

### Naming Convention

`--{category}-{role}[-variant]`

Categories: surface, text, border, primary (indigo), interactive (blue), danger (red), success (green), warning (amber), info (blue)

### Property Groups

**Surfaces (10)**
`--color-surface-primary` (#ffffff), `--color-surface-secondary` (#f9fafb),
`--color-surface-tertiary` (#f3f4f6), `--color-surface-sidebar` (#fafafa),
`--color-surface-hover` (rgba(0,0,0,0.05)), `--color-surface-hover-strong`,
`--color-surface-active` (#eff6ff), `--color-surface-inverse` (#1f2937),
`--color-surface-code` (#282c34), `--color-surface-toast` (#1f2937)

**Text (11)**
`--color-text-primary` (#374151), `--color-text-heading` (#111827),
`--color-text-secondary` (#6b7280), `--color-text-tertiary` (#9ca3af),
`--color-text-menu` (#333333), `--color-text-placeholder` (#adb5bd),
`--color-text-link` (#2563eb), `--color-text-wikilink` (#7c3aed),
`--color-text-backlink` (#4f46e5), `--color-text-danger-soft` (#fca5a5)

**Borders (8)**
`--color-border-primary` (#e5e7eb), `--color-border-secondary` (#d1d5db),
`--color-border-menu` (#ddd), `--color-border-focus` (#3b82f6),
`--color-border-active` (#bfdbfe), `--color-border-disabled` (#9ca3af),
`--color-border-danger` (#fca5a5), `--color-border-interactive` (#93c5fd)

**Primary/Indigo (10)**
`--color-primary` (#6366f1), `--color-primary-dark` (#4338ca),
`--color-primary-medium` (#4f46e5), `--color-primary-light` (#e0e7ff),
`--color-primary-ghost`, `--color-primary-ghost-hover`,
`--color-primary-accent` (#7c3aed), `--color-primary-accent-dark` (#5b21b6),
`--color-primary-subtle` (#eef2ff), `--color-primary-subtle-hover` (#f5f3ff)

**Interactive/Blue (8)**
`--color-interactive` (#3b82f6), `--color-interactive-hover` (#2563eb),
`--color-interactive-active` (#1d4ed8), `--color-interactive-light` (#dbeafe),
`--color-interactive-subtle` (#eff6ff), `--color-interactive-muted` (#e5e7eb),
`--color-interactive-muted-hover` (#d1d5db), `--color-interactive-muted-fg` (#374151)

**Danger/Red (6)**
`--color-danger` (#dc2626), `--color-danger-bright` (#ef4444),
`--color-danger-dark` (#991b1b), `--color-danger-light` (#fef2f2),
`--color-danger-ghost`, `--color-danger-ghost-subtle`

**Success/Green (4)**
`--color-success` (#16a34a), `--color-success-text` (#059669),
`--color-success-light` (#ecfdf5), `--color-success-light-alt` (#f0fdf4)

**Warning/Amber (2)**
`--color-warning` (#d97706), `--color-warning-light` (#fffbeb)

**Info/Blue (2)**
`--color-info` (#3b82f6), `--color-info-light` (#eff6ff)

**Shadows (7)**
`--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--shadow-dropdown`,
`--shadow-modal`, `--shadow-toast`, `--shadow-focus-ring`

**Special (6)**
`--color-overlay`, `--color-drag-over`, `--color-drag-active`,
`--color-spinner-border`, `--color-spinner-active`, `--color-code-background`

**Total: 74+ unique CSS custom properties**

> Note: The custom theme editor (v0.7.36) references 77 properties from `themeProperties.ts`. The count may grow as new properties are added.

### Legacy Property Migration

The following properties were renamed during the CSS custom properties audit (v0.7.16–v0.7.17):

| Legacy | New |
|--------|-----|
| `--color-surface` (TagsPanel) | `--color-surface-secondary` |
| `--color-border` (TagsPanel) | `--color-border-primary` |
| `--color-hover` (TagsPanel) | `--color-surface-hover` |
| `--color-error` (TagsPanel) | `--color-danger` |
| `--modal-fg` | `--color-text-primary` |
| `--modal-muted` | `--color-text-secondary` |
| `--modal-cancel-bg` | `--color-interactive-muted` |
| `--modal-cancel-fg` | `--color-interactive-muted-fg` |
| `--modal-cancel-hover-bg` | `--color-interactive-muted-hover` |
| `--modal-confirm-bg` | `--color-interactive` |
| `--modal-confirm-hover-bg` | `--color-interactive-hover` |
| `--modal-danger-bg` | `--color-danger-bright` |
| `--modal-danger-hover-bg` | `--color-danger` |
| `--modal-input-border` | `--color-border-secondary` |
| `--modal-input-focus-border` | `--color-border-focus` |

### Usage Pattern

Always use `var(--property, fallback)` with a literal fallback:
```css
color: var(--color-text-primary, #374151);
background: var(--color-surface-secondary, #f9fafb);
border: 1px solid var(--color-border-primary, #e5e7eb);
```

---

## Backend Theme API

Backend endpoints for creating, managing, and persisting user-created custom themes. Themes are stored globally (not per-workspace) in `themes.json` within the data directory. The active theme selection is in `active_theme.json`. Default built-in light/dark themes are managed by the frontend and are not stored or returned by this API.

### Data Model

**Theme**
```json
{
  "id": "uuid-v4-string",
  "name": "My Custom Theme",
  "light": { "--color-surface-primary": "#ffffff", "--color-text-primary": "#1a1a1a" },
  "dark": { "--color-surface-primary": "#1a1a1a", "--color-text-primary": "#ffffff" }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | UUID v4 assigned by backend on creation |
| `name` | string | Display name. Must be non-empty and unique (case-insensitive) |
| `light` | object | CSS custom property → value map for light mode |
| `dark` | object | CSS custom property → value map for dark mode |

**ActiveTheme**
```json
{ "theme_id": "uuid-v4-string-or-null", "mode": "light" }
```

| Field | Type | Description |
|-------|------|-------------|
| `theme_id` | string \| null | Active custom theme ID, or `null` for built-in default |
| `mode` | string | `"light"` or `"dark"` |

### Endpoints

#### List Custom Themes

**GET** `/api/v1/themes`

Returns all user-created custom themes as summaries (without full property maps).

**Response:** `200 OK`
```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "Ocean",
    "light_count": 12,
    "dark_count": 12
  }
]
```

#### Get Single Theme

**GET** `/api/v1/themes/{id}`

Returns a single custom theme with full light and dark property maps.

**Response:** `200 OK`
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "name": "Ocean",
  "light": {"--color-bg": "#e0f7fa", "--color-fg": "#006064"},
  "dark": {"--color-bg": "#006064", "--color-fg": "#e0f7fa"}
}
```

**Errors:**
- `404 Not Found` — Theme ID does not exist

#### Create Theme

**POST** `/api/v1/themes`

Creates a new custom theme.

**Request Body:**
```json
{
  "name": "Ocean",
  "light": {"--color-bg": "#e0f7fa"},
  "dark": {"--color-bg": "#006064"}
}
```

**Validation Rules:**
- `name` must be non-empty after trimming
- `name` must be unique across all custom themes (case-insensitive)
- All keys in `light` and `dark` must start with `--`

**Response:** `201 Created`
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "name": "Ocean",
  "light": {"--color-bg": "#e0f7fa"},
  "dark": {"--color-bg": "#006064"}
}
```

**Errors:**
- `400 Bad Request` — Empty name, duplicate name, or invalid CSS property key
- `409 Conflict` — Theme name already exists

#### Update Theme

**PUT** `/api/v1/themes/{id}`

Partially updates an existing custom theme. Any of `name`, `light`, or `dark` may be provided.

**Request Body:**
```json
{
  "name": "Deep Ocean",
  "light": {"--color-bg": "#b2ebf2"}
}
```

**Validation Rules:**
- Same as Create Theme for name uniqueness and CSS key format

**Response:** `200 OK`
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "name": "Deep Ocean",
  "light": {"--color-bg": "#b2ebf2"},
  "dark": {"--color-bg": "#006064"}
}
```

**Errors:**
- `400 Bad Request` — Invalid name or CSS property key
- `404 Not Found` — Theme ID does not exist
- `409 Conflict` — Updated name collides with another theme

#### Delete Theme

**DELETE** `/api/v1/themes/{id}`

Permanently deletes a custom theme.

**Response:** `204 No Content`

**Errors:**
- `404 Not Found` — Theme ID does not exist

#### Get Active Theme

**GET** `/api/v1/themes/active`

Returns the currently active theme and mode.

**Response:** `200 OK`
```json
{
  "theme_id": "550e8400-e29b-41d4-a716-446655440000",
  "mode": "dark"
}
```

When the built-in default theme is active:
```json
{
  "theme_id": null,
  "mode": "light"
}
```

#### Set Active Theme

**PUT** `/api/v1/themes/active`

Sets the active theme and mode.

**Request Body:**
```json
{
  "theme_id": "550e8400-e29b-41d4-a716-446655440000",
  "mode": "dark"
}
```

**Validation Rules:**
- `mode` must be `"light"` or `"dark"` (case-insensitive)
- `theme_id` must reference an existing theme (returns 404 for non-existent)

**Response:** `200 OK`
```json
{
  "theme_id": "550e8400-e29b-41d4-a716-446655440000",
  "mode": "dark"
}
```

**Errors:**
- `400 Bad Request` — Invalid mode value
- `404 Not Found` — Theme ID does not exist (added in v0.6.11, P2-002)

### Backend Module Structure

- `src/themes/mod.rs` — `ThemeManager` with async config loading/saving, `validate_css_properties()`. Write operations are atomic with read-modify-write under a write lock (fixed in v0.6.11, P2-001).
- `src/themes/handler.rs` — Axum handlers for all 7 endpoints
- `src/api/themes.rs` — Re-export module exposing handlers to the router
- `src/storage/types.rs` — `Theme`, `ThemesConfig`, `ActiveTheme` structs

### State Integration

`AppState` (in `src/api/state.rs`) includes a `theme_manager: ThemeManager` field, initialized in `main.rs` alongside `storage` and `tag_index`.

### Backend Changelog

**v0.6.11 — Review Round 2 Fixes:**
- P2-001: Fixed lost-update race condition in `ThemeManager`. Atomic `create_theme()`, `update_theme()`, `delete_theme()` methods hold write lock for entire read-modify-write operation.
- P2-002: `PUT /api/v1/themes/active` validates that `theme_id` exists before persisting. Returns 404 for non-existent themes.
- P2-003: `ActiveTheme` default mode changed from `""` to `"light"` via manual `Default` implementation.
- P2-004: Theme name uniqueness is case-insensitive ("My Theme" and "my theme" are duplicates).
- P3-002/003/004/005: Added missing tests for update duplicate-name conflict, update invalid CSS key, set-active with non-existent theme_id, and persistence across restart with actual `ThemeManager` re-instantiation.

**v0.6.10 — Initial Implementation:**
- Initial Theme API with 7 endpoints, `ThemeManager`, handlers, types, and 15 tests.

---

## Frontend Components

### Theme Toggle (Goal 11b)

A sun/moon toggle button (`ThemeToggle.svelte`) in the file tree header (top-left, next to the + create button) switches between light and dark modes.

**How it works:**

1. **`data-theme` Attribute**: Clicking the toggle flips `data-theme` on `<html>` between `"light"` and `"dark"`.
2. **CSS Overrides**: `[data-theme="dark"]` selector in `theme.css` overrides all `--color-*` variables with dark-appropriate values.
3. **Store**: `theme.svelte.ts` exports `currentMode` (`'light' | 'dark'`) and `toggleMode()`.
4. **Persistence**: `localStorage.hnotes-theme-mode` stores the user's choice.
5. **System Detection**: On first visit (no localStorage entry), `prefers-color-scheme` media query determines the initial mode.
6. **Custom Theme Support**: When a custom theme is active, `toggleMode()` re-applies the custom theme's property map for the new mode instead of built-in defaults.

### Settings Modal (Goal 11c)

An extensible settings modal opens via a gear icon in the file tree header.

| Component | Purpose |
|-----------|---------|
| `SettingsModal.svelte` | Modal container using `Modal.svelte` as base. Left sidebar + right content area. |
| `AppearanceSection.svelte` | Theme configuration section (selector dropdown + custom editor) |
| `FileTree.svelte` | Hosts the gear icon button, registers settings sections on mount |

**Section Registry Pattern:**

Settings sections are registered dynamically:

```ts
interface SettingsSection {
  id: string;
  label: string;
  icon: string;
  component: () => Promise<{ default: Component }>;
}
```

Adding a new section requires only appending to the registry. The first registered section is the default.

**Store**: `settings.svelte.ts` — Section registry, active section state, localStorage persistence (`hnotes-settings-section`).

**Accessibility:**
- `role="tablist"` on sidebar, `role="tab"` on buttons, `role="tabpanel"` on content area
- `aria-selected`, `aria-controls`, `aria-labelledby` linkage
- Inherits focus trap, Escape-to-close from `Modal.svelte`

### Custom Theme Editor (Goal 11e)

The custom theme editor UI lives in the Settings modal's Appearance section.

**Architecture:**

```
AppearanceSection.svelte (Settings > Appearance)
├─ Theme selector dropdown ("Default" + custom themes + "+ New Custom Theme")
├─ Custom theme editor panel (color pickers for each CSS property)
└─ Edit / Delete actions for active custom theme

theme.svelte.ts (store)
├─ currentThemeId, customThemes[]
├─ loadThemes(), selectTheme(), saveCustomTheme()
├─ deleteCustomTheme(), updateCustomTheme()
└─ applyCustomTheme() / revertToDefault()

themes.ts (API client)
├─ listThemes, getTheme, createTheme, updateTheme
├─ deleteTheme, getActiveTheme, setActiveTheme

themeProperties.ts (utility)
├─ THEME_PROPERTIES[] (extracted from theme.css)
└─ getThemePropertyDefaults()
```

**AppearanceSection.svelte Details:**
- **Props**: None (reads from theme store)
- **State**: `showEditor`, `editingTheme`, `themeName`, `lightValues`, `darkValues`, `saving`, `error`, `showDeleteConfirm`, `deleteTargetId`
- **Functions**:
  - `openNewThemeEditor()` — pre-fills with `THEME_PROPERTIES` defaults
  - `openEditThemeEditor(theme)` — loads existing theme values
  - `handleSave()` — calls `saveCustomTheme()` or `updateCustomTheme()`
  - `handleDropdownChange(event)` — selects theme or opens editor
  - `promptDelete(id)` / `handleDeleteConfirm()` — delete with confirmation

**User Flow:**

1. **Select Theme**: Open Settings → Appearance. Dropdown shows "Default (built-in)" plus all saved custom themes.
2. **Create Theme**: Select "+ New Custom Theme" → editor panel pre-filled with default light/dark values.
3. **Edit Colors**: Each CSS custom property shows a row: `Property Name: [Light color picker] : [Dark color picker]`. Each picker is `<input type="color">` paired with a hex text input.
4. **Save**: "Save Theme" button creates (POST) or updates (PUT) the theme. Appears in dropdown after save.
5. **Apply**: Selecting a custom theme applies CSS properties via `document.documentElement.style.setProperty()` and persists via `PUT /api/v1/themes/active`.
6. **Toggle**: The sun/moon toggle switches between the custom theme's light and dark property maps.
7. **Revert**: Selecting "Default" calls `document.documentElement.style.removeProperty()` for all custom properties.
8. **Delete**: "Delete Theme" button removes from backend and reverts to Default.

**Store Extensions (theme.svelte.ts):**

```typescript
export function getCurrentThemeId(): string | null;
export function getCustomThemes(): CustomTheme[];
export function isLoadingThemes(): boolean;
export async function loadThemes(): Promise<void>;
export async function selectTheme(id: string | null): Promise<void>;
export async function saveCustomTheme(name, light, dark): Promise<CustomTheme>;
export async function updateCustomTheme(id, light?, dark?, name?): Promise<CustomTheme>;
export async function deleteCustomTheme(id: string): Promise<void>;
```

`initTheme()` now returns `Promise<void>` and fetches the active theme from the backend on startup. If a custom theme is active, it loads all themes and applies the persisted one before rendering.

---

## Design Decisions

- **Themes are global, NOT per-workspace** — theme persists across workspace switches
- **Default built-in themes are NOT stored in `themes.json`** — they are implicit in the frontend CSS
- **`theme_id: null`** in active theme response means built-in default
- **Custom properties applied via** `document.documentElement.style.setProperty()`; removed via `removeProperty()`
- **Theme name uniqueness is case-insensitive** — "My Theme" and "my theme" are treated as duplicates
- **Atomic backend writes** — `ThemeManager` holds write lock for entire read-modify-write operation (fixed in v0.6.11)
- **CSS custom property fallback values** — All `var()` calls include literal fallback values matching theme.css definitions
- **System preference detection** — On first visit, `prefers-color-scheme` media query determines initial mode
- **No animated theme transitions** — Out of scope for current implementation
- **No theme import/export** — Out of scope for current implementation

---

## Tests

| Test File | Count | Coverage |
|-----------|-------|----------|
| `src/styles/theme.test.ts` | 7 | theme.css exists and non-empty; 7 required property groups defined; both `:root` and `:root[data-theme="light"]` present; every `var()` reference in components defined in theme.css; at least 40 unique CSS custom properties; no hardcoded hex colors in `.svelte` style sections; fallback values match theme.css definitions |
| `src/api/themes.test.ts` | 9 | All API client functions (list, get, create, update, delete, getActive, setActive) |
| `src/stores/theme.test.ts` | 40+ | Mode switching, custom theme load/select/save/delete, property application, toggle with custom theme |
| Backend integration tests | 15+ | CRUD happy paths, validation failures, active theme get/set, persistence across restart |

**Total: 70+ tests across frontend and backend**

### Acceptance Criteria (Custom Theme Editor, Goal 11e)

- [x] Theme selector dropdown shows "Default" plus all custom themes from backend
- [x] Selecting "Default" clears custom CSS overrides and reverts to built-in light/dark CSS
- [x] Custom theme editor displays a row for every CSS custom property with light/dark color pickers
- [x] Each color picker supports interactive selection and direct hex input
- [x] Saving a new custom theme (POST) or updating existing (PUT) persists to backend
- [x] Deleting a custom theme removes it from backend and dropdown; active reverts to Default
- [x] Theme toggle switches between custom theme's light and dark property maps
- [x] On page reload, `GET /api/v1/themes/active` applies the persisted theme before UI renders
- [x] All `var(--property)` references render correctly under custom themes
- [x] Vitest tests cover API client, store theme logic, property application/removal, save/edit/delete cycle, toggle with custom theme

### CSS Custom Properties Test Details (theme.test.ts)

1. theme.css exists and is non-empty
2. All 7 required property groups defined
3. Both `:root` and `:root[data-theme="light"]` selectors present
4. Every `var()` reference in components is defined in theme.css
5. At least 40 unique CSS custom properties
6. No hardcoded hex colors remain in `.svelte` style sections
7. Fallback values in `var()` calls match theme.css definitions

### Backend Test Details (v0.6.11)

118 backend tests pass, including:
- CRUD happy paths (create, list, get, update, delete)
- Validation failures (empty name, duplicate name, invalid CSS keys)
- Active theme get/set and invalid mode rejection
- Persistence verification across simulated restart
- Update duplicate-name conflict
- Update invalid CSS key
- Set-active with non-existent theme_id
- Persistence across restart with actual `ThemeManager` re-instantiation

---

## Changelog

### v0.7.17 — CSS Custom Properties Fallback Alignment Fix
- Fixed 21 mismatched CSS custom property fallback values across 8 component files
- All fallback values now exactly match their theme.css definitions
- Affected files: WikilinkMenu, SlashMenu, Toast, FileTree, FileTreeNode, NoteViewer, EditorToolbar, TagsPanel
- Added automated test verifying fallback integrity (test #7)

### v0.7.16 — Initial CSS Custom Properties Foundation
- Created theme.css with 74 CSS custom properties
- Replaced all hardcoded colors in component style sections with var() references
- Both `:root` and `:root[data-theme="light"]` selectors carry identical values

### v0.6.11 — Backend Theme API Review Round 2 Fixes
- P2-001: Fixed lost-update race condition in ThemeManager (atomic write operations)
- P2-002: `PUT /api/v1/themes/active` validates theme_id existence
- P2-003: `ActiveTheme` default mode is `"light"` (not empty string)
- P2-004: Case-insensitive theme name uniqueness

### v0.6.10 — Initial Backend Theme API
- 7 endpoints, ThemeManager, handlers, types, 15 tests

## Out of Scope

- Workspace-specific theme preferences
- Theme import/export
- Animated theme transitions

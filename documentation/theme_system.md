# Theme System Documentation

**Status**: Complete (Goals 11a–11e)
**Backend Version**: 0.6.11 | **Frontend Version**: 0.7.38

## Overview

The hnotes theme system provides user-configurable visual theming with built-in light/dark modes and a custom theme editor. It spans five layers: CSS custom properties, a light/dark toggle, a settings modal, a backend theme API, and a custom theme editor UI.

---

## Part 1: CSS Custom Properties Foundation (Goal 11a)

All visual styling uses `var(--property, fallback)` references defined in `frontend/src/styles/theme.css`, imported at app startup via `main.ts`.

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

### Usage Pattern

Always use `var(--property, fallback)` with a literal fallback:
```css
color: var(--color-text-primary, #374151);
background: var(--color-surface-secondary, #f9fafb);
border: 1px solid var(--color-border-primary, #e5e7eb);
```

### CSS Tests

`frontend/src/styles/theme.test.ts` (7 tests):
1. theme.css exists and is non-empty
2. All 7 required property groups defined
3. Both `:root` and `:root[data-theme="light"]` selectors present
4. Every `var()` reference in components is defined in theme.css
5. At least 40 unique CSS custom properties
6. No hardcoded hex colors remain in `.svelte` style sections
7. Fallback values in `var()` calls match theme.css definitions

---

## Part 2: Light/Dark Toggle (Goal 11b)

A sun/moon toggle button (`ThemeToggle.svelte`) in the file tree header (top-left, next to the + create button) switches between light and dark modes.

### How It Works

1. **`data-theme` Attribute**: Clicking the toggle flips `data-theme` on `<html>` between `"light"` and `"dark"`.
2. **CSS Overrides**: `[data-theme="dark"]` selector in `theme.css` overrides all `--color-*` variables with dark-appropriate values.
3. **Store**: `theme.svelte.ts` exports `currentMode` (`'light' | 'dark'`) and `toggleMode()`.
4. **Persistence**: `localStorage.hnotes-theme-mode` stores the user's choice.
5. **System Detection**: On first visit (no localStorage entry), `prefers-color-scheme` media query determines the initial mode.
6. **Custom Theme Support**: When a custom theme is active, `toggleMode()` re-applies the custom theme's property map for the new mode instead of built-in defaults.

---

## Part 3: Settings Modal (Goal 11c)

An extensible settings modal opens via a gear icon in the file tree header.

### Components

| Component | Purpose |
|-----------|---------|
| `SettingsModal.svelte` | Modal container using `Modal.svelte` as base. Left sidebar + right content area. |
| `AppearanceSection.svelte` | Theme configuration section (selector dropdown + custom editor) |
| `FileTree.svelte` | Hosts the gear icon button, registers settings sections on mount |

### Section Registry Pattern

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

### Store

`settings.svelte.ts` — Section registry, active section state, localStorage persistence (`hnotes-settings-section`).

### Accessibility

- `role="tablist"` on sidebar, `role="tab"` on buttons, `role="tabpanel"` on content area
- `aria-selected`, `aria-controls`, `aria-labelledby` linkage
- Inherits focus trap, Escape-to-close from `Modal.svelte`

---

## Part 4: Backend Theme API (Goal 11d)

Backend endpoints for creating, managing, and persisting user-created custom themes. Themes are stored globally (not per-workspace) in `themes.json` within the data directory. The active theme selection is in `active_theme.json`.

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

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/v1/themes` | List all custom themes as summaries (id, name, light_count, dark_count) |
| GET | `/api/v1/themes/{id}` | Get full theme with light and dark property maps |
| POST | `/api/v1/themes` | Create new theme. Body: `{name, light, dark}`. Returns 201 |
| PUT | `/api/v1/themes/{id}` | Partial update (name, light, or dark). Returns 200 |
| DELETE | `/api/v1/themes/{id}` | Delete theme. Returns 204 |
| GET | `/api/v1/themes/active` | Get active theme and mode |
| PUT | `/api/v1/themes/active` | Set active theme. Body: `{theme_id, mode}`. Returns 200 |

**Validation**:
- `name` must be non-empty and unique (case-insensitive)
- All CSS property keys must start with `--`
- `mode` must be `"light"` or `"dark"`

**Error Responses**: 400 (invalid input), 404 (not found), 409 (duplicate name)

### Backend Module Structure

- `src/themes/mod.rs` — `ThemeManager` with async config loading/saving, `validate_css_properties()`
- `src/themes/handler.rs` — Axum handlers for all 7 endpoints
- `src/api/themes.rs` — Re-export module exposing handlers to the router
- `src/storage/types.rs` — `Theme`, `ThemesConfig`, `ActiveTheme` structs

### Persistence

| File | Purpose |
|------|---------|
| `themes.json` | All custom themes |
| `active_theme.json` | Current active theme selection |

Both written to `data_dir` on every mutating operation. On startup, `ThemeManager` loads existing files or initializes with empty defaults. Write operations are atomic with read-modify-write under a write lock.

---

## Part 5: Custom Theme Editor (Goal 11e)

The custom theme editor UI lives in the Settings modal's Appearance section. It completes the user-configurable theme system.

### Architecture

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

### User Flow

1. **Select Theme**: Open Settings → Appearance. Dropdown shows "Default (built-in)" plus all saved custom themes.
2. **Create Theme**: Select "+ New Custom Theme" → editor panel pre-filled with default light/dark values.
3. **Edit Colors**: Each CSS custom property shows a row: `Property Name: [Light color picker] : [Dark color picker]`. Each picker is `<input type="color">` paired with a hex text input.
4. **Save**: "Save Theme" button creates (POST) or updates (PUT) the theme. Appears in dropdown after save.
5. **Apply**: Selecting a custom theme applies CSS properties via `document.documentElement.style.setProperty()` and persists via `PUT /api/v1/themes/active`.
6. **Toggle**: The sun/moon toggle switches between the custom theme's light and dark property maps.
7. **Revert**: Selecting "Default" calls `document.documentElement.style.removeProperty()` for all custom properties.
8. **Delete**: "Delete Theme" button removes from backend and reverts to Default.

### Persistence

- **Backend**: `themes.json` (all custom themes), `active_theme.json` (active selection) — in `data_dir`
- **Frontend**: `localStorage['hnotes-theme-mode']` (light/dark mode preference, independent of custom theme)

### Key Design Decisions

- Themes are global, NOT per-workspace — theme persists across workspace switches
- Default built-in themes are NOT stored in `themes.json` — they are implicit in the frontend CSS
- `theme_id: null` in active theme response means built-in default
- Custom properties applied via `document.documentElement.style.setProperty()`; removed via `removeProperty()`
- Theme name uniqueness is case-insensitive

### Testing

| Test File | Coverage |
|-----------|----------|
| `src/api/themes.test.ts` | 9 tests — all API client functions |
| `src/stores/theme.test.ts` | 40+ tests — mode switching, custom theme load/select/save/delete, property application, toggle with custom theme |
| `src/styles/theme.test.ts` | 7 tests — no hardcoded hex colors, fallback integrity |

### Out of Scope

- Workspace-specific theme preferences
- Theme import/export
- Animated theme transitions
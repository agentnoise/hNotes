# Custom Theme Editor (Goal 11e)

**Version:** 0.7.36  
**Branch:** `goal-11-theme-system`  
**Status:** Complete

## Overview

The Custom Theme Editor allows users to create, edit, and manage custom color themes for the hnotes frontend. Themes are persisted to the backend (`/api/v1/themes`) and applied via CSS custom properties on the document root. This completes the user-configurable theme system started in Goals 11a–11d.

## Architecture

```
┌─────────────────────────────────────────────────────┐
│  AppearanceSection.svelte (Settings > Appearance)   │
│  ├─ Theme selector dropdown                         │
│  ├─ "+ New Custom Theme" option                     │
│  ├─ Custom theme editor panel (color pickers)        │
│  └─ Edit / Delete actions for active custom theme   │
├─────────────────────────────────────────────────────┤
│  theme.svelte.ts (store)                            │
│  ├─ currentThemeId, customThemes[]                  │
│  ├─ loadThemes(), selectTheme(), saveCustomTheme()  │
│  ├─ deleteCustomTheme(), updateCustomTheme()         │
│  └─ applyCustomTheme() / revertToDefault()           │
├─────────────────────────────────────────────────────┤
│  themes.ts (API client)                             │
│  ├─ listThemes, getTheme, createTheme               │
│  ├─ updateTheme, deleteTheme                        │
│  └─ getActiveTheme, setActiveTheme                  │
├─────────────────────────────────────────────────────┤
│  themeProperties.ts (utility)                       │
│  ├─ THEME_PROPERTIES[] (extracted from theme.css)  │
│  └─ getThemePropertyDefaults()                       │
└─────────────────────────────────────────────────────┘
```

## User Flow

1. **Select Theme**: User opens Settings → Appearance. A dropdown shows "Default (built-in)" plus all saved custom themes.
2. **Create Theme**: Selecting "+ New Custom Theme" opens the editor panel pre-filled with default light/dark values.
3. **Edit Colors**: Each CSS custom property shows a row with the property name, a light-mode color picker, and a dark-mode color picker. Each picker is a native `<input type="color">` paired with a hex text input.
4. **Save**: The "Save Theme" button creates a new theme (POST) or updates an existing one (PUT). The backend validates name uniqueness and CSS key format (`--` prefix).
5. **Apply**: Selecting a custom theme from the dropdown immediately applies its CSS properties to `document.documentElement.style.setProperty()` and persists the active selection via `PUT /api/v1/themes/active`.
6. **Toggle**: The existing sun/moon toggle button (ThemeToggle.svelte) switches between a custom theme's light and dark property maps when a custom theme is active.
7. **Revert**: Selecting "Default" removes all custom CSS overrides with `document.documentElement.style.removeProperty()` and reverts to built-in light/dark CSS.
8. **Delete**: The "Delete Theme" button removes the theme from the backend and reverts to Default if it was active.

## API Integration

All theme operations use the backend Theme API (Goal 11d, v0.6.11):

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/v1/themes` | GET | List custom theme summaries |
| `/api/v1/themes/{id}` | GET | Fetch full theme with property maps |
| `/api/v1/themes` | POST | Create new theme |
| `/api/v1/themes/{id}` | PUT | Update existing theme |
| `/api/v1/themes/{id}` | DELETE | Delete theme |
| `/api/v1/themes/active` | GET | Get active theme + mode |
| `/api/v1/themes/active` | PUT | Set active theme + mode |

## Components

### AppearanceSection.svelte

- **Props**: None (reads from theme store)
- **State**: `showEditor`, `editingTheme`, `themeName`, `lightValues`, `darkValues`, `saving`, `error`, `showDeleteConfirm`, `deleteTargetId`
- **Functions**:
  - `openNewThemeEditor()` — pre-fills with `THEME_PROPERTIES` defaults
  - `openEditThemeEditor(theme)` — loads existing theme values
  - `handleSave()` — calls `saveCustomTheme()` or `updateCustomTheme()`
  - `handleDropdownChange(event)` — selects theme or opens editor
  - `promptDelete(id)` / `handleDeleteConfirm()` — delete with confirmation

### ThemeToggle.svelte

- No changes required. `toggleMode()` in the store now re-applies custom theme properties for the new mode when `currentThemeId` is set.

## Store Extensions

### theme.svelte.ts (new exports)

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

### initTheme() changes

Now returns `Promise<void>` and fetches the active theme from the backend on startup. If a custom theme is active, it loads all themes and applies the persisted one before rendering.

## CSS Custom Properties

The complete list of themeable properties is defined in `src/styles/theme.css` and mirrored in `src/utils/themeProperties.ts` (77 properties as of v0.7.36). The editor displays all properties with their default light and dark values.

## Persistence

- **Backend**: `themes.json` stores all custom themes; `active_theme.json` stores the active selection.
- **Frontend**: `localStorage['hnotes-theme-mode']` stores light/dark mode preference (independent of custom theme).
- Both backend files are written to the configured `data_dir` on every mutating operation.

## Testing

| Test File | Coverage |
|-----------|----------|
| `src/api/themes.test.ts` | 9 tests — all API client functions (list, get, create, update, delete, getActive, setActive) |
| `src/stores/theme.test.ts` | 40+ tests — mode switching, custom theme load/select/save/delete, property application, toggle with custom theme |
| `src/styles/theme.test.ts` | Existing — no hardcoded hex colors in component styles (AppearanceSection uses `var(--color-text-inverse)`) |

## Acceptance Criteria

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

## Out of Scope

- CSS custom property audit (completed in Goal 11a)
- Light/dark toggle placement (completed in Goal 11b)
- Settings modal framework (completed in Goal 11c)
- Backend theme API (completed in Goal 11d)
- Workspace-specific theme preferences
- Theme import/export
- Animated theme transitions

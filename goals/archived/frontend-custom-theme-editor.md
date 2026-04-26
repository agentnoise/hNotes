---
goal_id: frontend-custom-theme-editor
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [frontend-theme-css-foundation, frontend-theme-toggle, frontend-settings-modal, backend-theme-api]
requirements_refs:
  - requirements.md#3-theme-system
---

# Goal 11e: Custom Theme Editor

## Objective
Build the custom theme editor UI inside the Settings modal's Appearance section. Users can select from Default (built-in) or saved custom themes via a dropdown, edit custom themes with dual light/dark color pickers for each CSS property, save named themes to the backend, and switch between a custom theme's light and dark variants using the existing toggle. This goal completes the user-configurable theme system.

## Tasks
1. Add a theme API client module (`frontend/src/api/themes.ts`) with typed functions for all theme endpoints: `listThemes`, `getTheme`, `createTheme`, `updateTheme`, `deleteTheme`, `getActiveTheme`, `setActiveTheme`.
2. Define TypeScript interfaces: `ThemeProperty { name: string, light: string, dark: string }`, `CustomTheme { id: string, name: string, light: Record<string, string>, dark: Record<string, string> }`.
3. Extend `theme.svelte.ts` store: add `currentThemeId` (string | null, null = default), `customThemes` array, `loadThemes()`, `selectTheme(id)`, `applyCustomTheme(theme)` functions.
4. In `AppearanceSection.svelte`, add a theme selector dropdown listing "Default" (built-in) followed by all user-created custom themes (fetched from `GET /api/v1/themes`).
5. When "Default" is selected, clear any custom CSS property overrides from the document root and revert to the built-in light/dark CSS. Call `PUT /api/v1/themes/active` with `theme_id: null`.
6. When a custom theme is selected, apply its CSS properties to the document root: for the current mode (light or dark), iterate the theme's property map and set each as `document.documentElement.style.setProperty(key, value)`. Call `PUT /api/v1/themes/active`.
7. Add a "Custom" option in the dropdown (or a "+ New Theme" button) that opens the custom theme editor panel.
8. Build the custom theme editor panel: for each CSS custom property defined in `theme.css`, render a row with format: `Property Name: [Light color picker] : [Dark color picker]`. Each color picker is an interactive widget the user can click to select a color OR type a hex value directly.
9. Pre-fill the color pickers with the current default theme values when creating a new theme, or with the existing custom theme values when editing.
10. Add a "Save" button that prompts for a theme name (if new) and calls `POST /api/v1/themes` or `PUT /api/v1/themes/{id}`. After save, the new theme appears in the dropdown.
11. Add a "Delete" button for custom themes (not Default) that calls `DELETE /api/v1/themes/{id}` and reverts to Default.
12. When the theme toggle (Goal 11b) is clicked while a custom theme is active, switch between that theme's light and dark property maps instead of the built-in ones.
13. On app startup, call `GET /api/v1/themes/active` and apply the persisted active theme before rendering.
14. Add unit tests for: API client functions, store theme selection logic, custom property application, save/load cycle, toggle with custom theme.

## Acceptance Criteria
- [ ] The theme selector dropdown in Appearance shows "Default" plus all custom themes from the backend; selecting a theme applies it immediately.
- [ ] Selecting "Default" clears all custom CSS overrides and reverts to built-in light/dark CSS.
- [ ] The custom theme editor displays a row for every CSS custom property with the format: `Property Name: [Light color picker] : [Dark color picker]`.
- [ ] Each color picker allows the user to select a color interactively (click to open color widget) OR type a hex value directly into a text input.
- [ ] Saving a new custom theme (POST) or updating an existing one (PUT) persists it to the backend; the theme appears in the dropdown after save.
- [ ] Deleting a custom theme removes it from the backend and the dropdown; active theme reverts to Default.
- [ ] When a custom theme is active, the theme toggle button switches between that theme's light and dark property maps (not the built-in defaults).
- [ ] On page reload, `GET /api/v1/themes/active` is called and the persisted theme is applied before the UI renders.
- [ ] All `var(--property)` references in components render correctly under custom themes.
- [ ] Vitest tests cover: API client, store theme logic, custom property application/removal, save/edit/delete cycle, toggle with custom theme.

## Out of Scope
- CSS custom property audit and foundation (completed in Goal 11a)
- Light/dark toggle button placement (completed in Goal 11b)
- Settings modal framework (completed in Goal 11c)
- Backend theme API (completed in Goal 11d)
- Workspace-specific theme preferences (themes are global)
- Theme import/export
- Animated theme transitions

## Notes
- This goal is frontend-only (backend API already built in Goal 11d).
- The color picker widget can use the browser's native `<input type="color">` as a base, augmented with a hex text input.
- Each property row format: `--color-surface-primary: [light picker] : [dark picker]` — two color pickers per row.
- The custom theme editor should scroll independently if there are many properties.
- When applying a custom theme, set properties via `document.documentElement.style.setProperty()`; when reverting to Default, use `document.documentElement.style.removeProperty()`.
- The theme toggle (Goal 11b) must read from the `theme.svelte.ts` store's `currentThemeId` to determine whether to swap built-in or custom property maps.

---
goal_id: frontend-theme-toggle
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [frontend-theme-css-foundation]
requirements_refs:
  - requirements.md#3-theme-system
---

# Goal 11b: Theme Toggle + Default Light/Dark

## Objective
Add a light/dark toggle button in the top-left of the file tree (next to the + create button) that switches the active theme between default light and default dark modes. Persist the user's preference in localStorage and detect `prefers-color-scheme` on first visit. This goal makes the CSS custom properties from 11a actually switch between light and dark at runtime.

## Tasks
1. Define dark-theme CSS custom property overrides in `theme.css` under a `[data-theme="dark"]` selector, overriding all `--color-*` variables with dark-appropriate values.
2. Create a `ThemeToggle.svelte` component with a sun/moon icon button.
3. Place the ThemeToggle button in the top-left area of `FileTree.svelte`, immediately next to the + (create) button.
4. On toggle click, flip the `data-theme` attribute on `<html>` between `"light"` and `"dark"` and persist the choice in `localStorage` under key `hnotes-theme-mode`.
5. On app startup, read `localStorage.hnotes-theme-mode`; if absent, detect `window.matchMedia('(prefers-color-scheme: dark)')` and set `data-theme` accordingly.
6. Create a `theme.svelte.ts` store that exports reactive `currentMode` (`'light' | 'dark'`) and a `toggleMode()` function.
7. Add unit tests for: toggle flips data-theme attribute, localStorage key is set, prefers-color-scheme fallback works, store reactivity.

## Acceptance Criteria
- [ ] Clicking the toggle button switches `data-theme` on `<html>` between `"light"` and `"dark"`.
- [ ] The toggle button is located in the top-left of the file tree, next to the + (create) button.
- [ ] After toggling, refreshing the page restores the last-selected mode from `localStorage.hnotes-theme-mode`.
- [ ] On a browser with `prefers-color-scheme: dark` and no localStorage entry, the app starts in dark mode.
- [ ] On a browser with `prefers-color-scheme: light` and no localStorage entry, the app starts in light mode.
- [ ] All components (tree, editor, viewer, trash, modals, slash menu, toast) render correctly in both light and dark modes with no hardcoded-color artifacts.
- [ ] `theme.svelte.ts` exports a reactive `currentMode` and a `toggleMode()` function; toggling updates `currentMode` synchronously.
- [ ] Vitest tests cover: toggle logic, localStorage persistence, prefers-color-scheme detection, store reactivity.

## Out of Scope
- Custom themes beyond the built-in light/dark pair (covered by Goal 11e)
- Settings modal (covered by Goal 11c)
- Backend theme API (covered by Goal 11d)
- Theme selector dropdown (covered by Goal 11e)
- CSS custom property audit (completed in Goal 11a)

## Notes
- This goal is frontend-only. No backend changes.
- The toggle is NOT in the app header or sidebar bottom — it is specifically in the top-left of the file tree next to the + button.
- localStorage key is `hnotes-theme-mode` with values `'light'` or `'dark'`.
- The `theme.svelte.ts` store will be extended in Goal 11e to support custom theme selection.

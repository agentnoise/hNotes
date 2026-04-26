---
goal_id: frontend-theme-css-foundation
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: []
requirements_refs:
  - requirements.md#3-theme-system
---

# Goal 11a: CSS Custom Properties Foundation

## Objective
Audit all hardcoded color values across every frontend component and replace them with CSS custom properties defined in a centralized theme configuration file. This creates the variable layer that makes light/dark switching and custom themes possible — it is the prerequisite for all other theme sub-goals.

## Tasks
1. Audit every `.svelte`, `.css`, and `.ts` file in `frontend/src/` for hardcoded color values (hex, rgb, hsl, named colors used in style attributes).
2. Define the complete set of CSS custom properties in a new `frontend/src/styles/theme.css` file, grouped by role: surfaces, text, borders, accents, status colors, shadows, and spacing/typography tokens.
3. Assign sensible default values (light theme) to every custom property in `theme.css` using `:root` selectors.
4. Replace every hardcoded color in component styles with `var(--property, fallback)` references.
5. Add a `data-theme="light"` attribute on the `<html>` or `<body>` element at app startup (default state).
6. Verify that the UI renders identically after the replacement (no visual regressions).
7. Add unit tests confirming that every CSS custom property used in components is defined in `theme.css`.

## Acceptance Criteria
- [ ] A `grep -R` for hardcoded hex/rgb/hsl color values in `frontend/src/**/*.svelte` and `frontend/src/**/*.css` returns zero results (except `theme.css` defaults).
- [ ] `theme.css` defines at least the following property groups: `--color-surface-*`, `--color-text-*`, `--color-border-*`, `--color-primary-*`, `--color-danger-*`, `--color-success-*`, `--color-warning-*`.
- [ ] Every component file uses `var(--property, fallback)` instead of literal color values.
- [ ] `<html>` or `<body>` has `data-theme="light"` on first load.
- [ ] `npm run dev` shows no visual regressions compared to the pre-refactor UI.
- [ ] A Vitest test iterates all `var(--*)` references in `.svelte` files and asserts each variable exists in `theme.css`.

## Out of Scope
- Dark theme variant (covered by Goal 11b)
- Theme toggle button (covered by Goal 11b)
- Settings modal (covered by Goal 11c)
- Backend theme API (covered by Goal 11d)
- Custom theme editor (covered by Goal 11e)
- Spacing and typography custom properties (may be added later; this goal focuses on colors)

## Notes
- This goal is frontend-only. No backend changes.
- The `data-theme` attribute on the root element is the hook that Goal 11b will use to swap between light/dark variable sets.
- Prefer defining properties on `:root` for defaults and overriding with `[data-theme="dark"]` later.
- Use `var(--property, fallback)` with a literal fallback so that a missing variable does not break rendering.

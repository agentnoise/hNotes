---
goal_id: backend-theme-api
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-backend-dev
depends_on: []
requirements_refs:
  - requirements.md#3-theme-system
---

# Goal 11d: Backend Theme API

## Objective
Implement a backend theme API that stores and serves user-created custom themes. Themes are persisted to a configuration file on disk (not a database), with each custom theme containing a name, a set of CSS custom property values for light mode, and a set for dark mode. Default light/dark themes are built-in and not stored. This API enables the frontend (Goal 11e) to save, load, and manage custom themes independently of workspaces.

## Tasks
1. Define a `Theme` struct in `src/storage/types.rs` with fields: `id` (string/UUID), `name` (string), `light` (HashMap of CSS property → value), `dark` (HashMap of CSS property → value).
2. Define a `ThemesConfig` struct that holds a list of `Theme` objects, serialized to/from a `themes.json` file in the data directory.
3. Create `src/themes/mod.rs` and `src/themes/handler.rs` for the API route handlers.
4. Implement `GET /api/v1/themes` — returns a list of all custom themes (id, name, property counts). Default built-in themes are NOT returned from storage; the frontend knows about them natively.
5. Implement `GET /api/v1/themes/{id}` — returns a single custom theme including its full light and dark property maps.
6. Implement `POST /api/v1/themes` — creates a new custom theme. Request body: `{name, light: {property: value, ...}, dark: {property: value, ...}}`. Returns the created theme with assigned `id`. Validate that `name` is non-empty and unique. Validate that all property keys start with `--`.
7. Implement `PUT /api/v1/themes/{id}` — updates an existing custom theme. Supports partial update: any of `name`, `light`, or `dark` can be provided. Returns the updated theme. Validate same rules as POST.
8. Implement `DELETE /api/v1/themes/{id}` — deletes a custom theme. Returns 204 No Content. If the theme does not exist, returns 404.
9. Implement `GET /api/v1/themes/active` — returns `{theme_id: string | null, mode: "light" | "dark"}` representing the currently active theme and mode. Default theme is represented as `theme_id: null`.
10. Implement `PUT /api/v1/themes/active` — sets the active theme and mode. Body: `{theme_id: string | null, mode: "light" | "dark"}`. Persists to config.
11. Add unit tests for all endpoints: CRUD operations, validation errors, active theme get/set, duplicate name rejection.
12. Add API documentation in `documentation/`.

## Acceptance Criteria
- [ ] `GET /api/v1/themes` returns a JSON array of custom themes (id, name, property counts for light/dark).
- [ ] `GET /api/v1/themes/{id}` returns the full theme object with light and dark property maps.
- [ ] `POST /api/v1/themes` with `{name, light, dark}` creates and returns the theme with an assigned id; rejects empty names or duplicate names with 400.
- [ ] `PUT /api/v1/themes/{id}` partially updates a theme and returns the updated version; returns 404 for non-existent ids.
- [ ] `DELETE /api/v1/themes/{id}` removes the theme and returns 204; returns 404 if not found.
- [ ] `GET /api/v1/themes/active` returns `{theme_id, mode}` reflecting the current active selection.
- [ ] `PUT /api/v1/themes/active` persists the active theme and mode; subsequent `GET /api/v1/themes/active` returns the same values.
- [ ] All CSS property keys in request bodies must start with `--`; requests with invalid keys return 400.
- [ ] Themes are persisted to `themes.json` in the data directory and survive server restarts.
- [ ] Unit tests cover: CRUD happy paths, validation failures, active theme get/set, persistence across restart.

## Out of Scope
- Frontend theme UI (covered by Goal 11e)
- CSS custom property audit (covered by Goal 11a)
- Light/dark toggle (covered by Goal 11b)
- Settings modal (covered by Goal 11c)
- Workspace-specific theme preferences (themes are global, not per-workspace)
- Theme import/export (future enhancement)

## Notes
- This goal is backend-only. No frontend changes.
- Themes are stored globally, NOT per-workspace. The user's design decision is that changing workspaces should not require changing themes.
- Default built-in themes are NOT stored in `themes.json` — they are implicit in the frontend CSS. The API only manages user-created custom themes.
- `theme_id: null` in the active theme response means the user is using the built-in default theme.
- The `light` and `dark` property maps are simple key-value pairs where keys are CSS custom property names (e.g., `--color-surface-primary`) and values are CSS color values (e.g., `#ffffff`).

# Backend Theme API

**Version:** 0.6.11  
**Last Updated:** 2026-04-22  
**Goal:** 11d — Backend Theme API

## Changelog

### v0.6.11 — Review Round 2 Fixes
- **P2-001**: Fixed lost-update race condition in `ThemeManager`. Added atomic `create_theme()`, `update_theme()`, and `delete_theme()` methods that hold the write lock for the entire read-modify-write operation.
- **P2-002**: `PUT /api/v1/themes/active` now validates that `theme_id` exists in the themes config before persisting. Returns 404 for non-existent themes.
- **P2-003**: `ActiveTheme` default mode changed from `""` to `"light"` via manual `Default` implementation.
- **P2-004**: Theme name uniqueness is now case-insensitive ("My Theme" and "my theme" are treated as duplicates).
- **P3-002/003/004/005**: Added missing tests for update duplicate-name conflict, update invalid CSS key, set-active with non-existent theme_id, and persistence across restart with actual `ThemeManager` re-instantiation.

### v0.6.10 — Initial Implementation
- Initial Theme API with 7 endpoints, `ThemeManager`, handlers, types, and 15 tests.
## Overview

The Backend Theme API provides endpoints for creating, managing, and persisting user-created custom themes. Themes are stored globally (not per-workspace) in `themes.json` within the data directory. The active theme selection is stored separately in `active_theme.json`. Default built-in light/dark themes are managed by the frontend and are not stored or returned by this API.

## Data Model

### Theme

```json
{
  "id": "uuid-v4-string",
  "name": "My Custom Theme",
  "light": {
    "--color-surface-primary": "#ffffff",
    "--color-text-primary": "#1a1a1a"
  },
  "dark": {
    "--color-surface-primary": "#1a1a1a",
    "--color-text-primary": "#ffffff"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | UUID v4 assigned by the backend on creation |
| `name` | string | Display name. Must be non-empty and unique |
| `light` | object | CSS custom property → value map for light mode |
| `dark` | object | CSS custom property → value map for dark mode |

### ActiveTheme

```json
{
  "theme_id": "uuid-v4-string-or-null",
  "mode": "light"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `theme_id` | string \| null | ID of the active custom theme, or `null` for built-in default |
| `mode` | string | `"light"` or `"dark"` |

## Endpoints

### List Custom Themes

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

### Get Single Theme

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

### Create Theme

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
- `name` must be unique across all custom themes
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

### Update Theme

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

### Delete Theme

**DELETE** `/api/v1/themes/{id}`

Permanently deletes a custom theme.

**Response:** `204 No Content`

**Errors:**
- `404 Not Found` — Theme ID does not exist

### Get Active Theme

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

### Set Active Theme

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

**Response:** `200 OK`
```json
{
  "theme_id": "550e8400-e29b-41d4-a716-446655440000",
  "mode": "dark"
}
```

**Errors:**
- `400 Bad Request` — Invalid mode value

## Persistence

| File | Purpose |
|------|---------|
| `themes.json` | Stores the `ThemesConfig` object containing all custom themes |
| `active_theme.json` | Stores the current `ActiveTheme` selection |

Both files are written to the configured `data_dir` on every successful mutating operation. On startup, the `ThemeManager` loads existing files if present; otherwise, it initializes with empty defaults.

## Implementation Details

### Module Structure

- `src/themes/mod.rs` — `ThemeManager` with async config loading/saving, `validate_css_properties()`
- `src/themes/handler.rs` — Axum handlers for all 7 endpoints
- `src/api/themes.rs` — Re-export module exposing handlers to the router
- `src/storage/types.rs` — `Theme`, `ThemesConfig`, and `ActiveTheme` structs

### State Integration

`AppState` (in `src/api/state.rs`) now includes a `theme_manager: ThemeManager` field, initialized in `main.rs` alongside `storage` and `tag_index`.

### Test Coverage

118 backend tests pass, including:
- CRUD happy paths (create, list, get, update, delete)
- Validation failures (empty name, duplicate name, invalid CSS keys)
- Active theme get/set and invalid mode rejection
- Persistence verification across simulated restart

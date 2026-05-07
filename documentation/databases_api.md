# Databases API

## Overview

The hnotes backend provides REST API endpoints for managing in-note databases — Notion-style structured data tables stored as `.hnotesdb` files in the regular file tree, alongside notes. Databases are first-class tree citizens, visible in the file tree with the 🗃️ icon.

All endpoints support workspace scoping via the `?root=` query parameter.

## Storage Layout

```
<workspace_root>/
  projects/
    tracker.hnotesdb       # Database file — visible in file tree
    notes.md               # Note with wikilink [[tracker]]
  ideas/
    brainstorm.hnotesdb    # Another database in a different folder
```

- Database files use the `.hnotesdb` extension and live in whatever folder the user creates them in
- They are visible in the file tree (not hidden like the old `.databases/` directory)
- Column IDs use the `col_` prefix + UUID v4
- Row IDs use the `row_` prefix + UUID v4
- All file writes use the atomic write pattern (write-to-temp + rename) to prevent data corruption

## Data Model

### HnotesDatabase (`.hnotesdb` file)

A single JSON file containing both schema and data:

```json
{
  "db_type": "hnotesdb",
  "version": 1,
  "schema": {
    "name": "Project Tracker",
    "columns": [
      {
        "id": "col_a1b2c3d4",
        "name": "Task",
        "type": "text",
        "options": []
      },
      {
        "id": "col_e5f6g7h8",
        "name": "Status",
        "type": "select",
        "options": ["Todo", "In Progress", "Done"]
      }
    ],
    "default_view": "table",
    "sort": null,
    "filters": []
  },
  "rows": [
    {
      "id": "row_z9y8x7w6",
      "fields": {
        "col_a1b2c3d4": "Design homepage",
        "col_e5f6g7h8": "In Progress"
      },
      "created_at": "2025-01-15T10:30:00+00:00",
      "updated_at": "2025-01-15T10:30:00+00:00"
    }
  ],
  "created_at": "2025-01-15T10:30:00+00:00",
  "updated_at": "2025-01-15T10:30:00+00:00"
}
```

### Column Types

| Type         | Value Storage          | Serde Name       |
| ------------ | ---------------------- | ---------------- |
| Text         | String                 | `"text"`         |
| Number       | Number (f64)           | `"number"`       |
| Select       | String (from options)  | `"select"`       |
| Multi-select | Array of strings       | `"multi_select"` |
| Date         | ISO 8601 date string   | `"date"`         |
| Checkbox     | Boolean                | `"checkbox"`     |
| URL          | String (validated URL) | `"url"`          |
| Note Link    | String (note path)     | `"note_link"`    |

### Default Cell Values

When a new row is created, cells are initialized with type-appropriate defaults:

| Type         | Default Value       |
| ------------ | ------------------- |
| text         | `""` (empty string) |
| number       | `0`                 |
| select       | `""` (empty string) |
| multi_select | `[]` (empty array)  |
| date         | `""` (empty string) |
| checkbox     | `false`             |
| url          | `""` (empty string) |
| note_link    | `""` (empty string) |

### Slug Generation

Database filenames are generated from the display name:

- Lowercase
- Spaces → hyphens
- Strip non-alphanumeric/hyphen characters
- Collapse multiple hyphens
- Strip leading/trailing hyphens

Examples: `"Project Tracker"` → `"project-tracker"`, `"My DB!"` → `"my-db"`

Collision detection adds a numeric suffix: `tracker-2.hnotesdb`, `tracker-3.hnotesdb`, etc.

## Endpoints

All database endpoints use path-based routing. Database files are addressed by their relative file path (without the `.hnotesdb` extension, which is appended automatically).

Since Axum wildcards (`*path`) capture everything after the prefix, sub-actions (rows, reorder) are parsed from the wildcard path inside the handlers.

### Path Patterns

| Path Pattern                       | Action   | Description                 |
| ---------------------------------- | -------- | --------------------------- |
| `projects/tracker`                 | Database | Database-level CRUD         |
| `projects/tracker/rows`            | Rows     | Row collection (create)     |
| `projects/tracker/rows/row_abc123` | Row      | Single row (update, delete) |
| `projects/tracker/reorder`         | Reorder  | Row reordering              |

### Create Database

| Method | Path                            | Description                  |
| ------ | ------------------------------- | ---------------------------- |
| POST   | `/api/v1/databases`             | Create a new database        |
| POST   | `/api/v1/databases?root=<path>` | Create database in workspace |

**Request Body**:

```json
{
  "name": "Project Tracker",
  "path": "projects",
  "columns": [
    {
      "name": "Status",
      "type": "select",
      "options": ["Todo", "Done"]
    }
  ]
}
```

- `name` (required): Display name for the database
- `path` (optional): Target folder relative to workspace root. Defaults to root.
- `columns` (optional): Column definitions. If omitted, a default "Name" text column is created.

**Response**: `201 Created`

Returns the created `HnotesDatabase` object.

**Errors**:

- `400 Bad Request` — Empty name, null bytes, invalid column type, invalid folder path

### Get Database

| Method | Path                                  | Description               |
| ------ | ------------------------------------- | ------------------------- |
| GET    | `/api/v1/databases/*path`             | Get database by file path |
| GET    | `/api/v1/databases/*path?root=<path>` | Get database in workspace |

The `*path` is the relative file path without the `.hnotesdb` extension (e.g., `projects/tracker`).

**Response**: `200 OK`

Returns the `HnotesDatabase` object (schema + rows).

**Errors**:

- `404 Not Found` — Database file does not exist
- `400 Bad Request` — Invalid path (traversal, null bytes, backslashes)

### Update Database

| Method | Path                                  | Description               |
| ------ | ------------------------------------- | ------------------------- |
| PUT    | `/api/v1/databases/*path`             | Update schema or row data |
| PUT    | `/api/v1/databases/*path?root=<path>` | Update in workspace       |

For database-level updates, the path is the database path (e.g., `projects/tracker`).
For row-level updates, the path includes `/rows/<row_id>` (e.g., `projects/tracker/rows/row_abc123`).

**Database-level Request Body** (all fields optional):

```json
{
  "name": "Renamed Database",
  "add_columns": [{ "name": "Priority", "type": "number" }],
  "rename_columns": { "col_id": "New Name" },
  "remove_columns": ["col_id_to_remove"],
  "reorder_columns": ["col_id1", "col_id2", "col_id3"],
  "default_view": "kanban",
  "sort": { "column_id": "col_id", "direction": "asc" },
  "filters": [{ "column_id": "col_id", "operator": "equals", "value": "Done" }],
  "row_updates": [{ "row_id": "row_abc", "fields": { "col_id": "value" } }]
}
```

- `add_columns`: Array of column definitions to add. Each needs `name`, `type`, and optionally `options`.
- `rename_columns`: Map of column ID → new name.
- `remove_columns`: Array of column IDs to remove. Also removes corresponding cell data from all rows.
- `reorder_columns`: Array of all column IDs in the new order. Must contain exactly the current set of column IDs.
- `default_view`: Must be "table" or "kanban".
- `sort`: Set to a `SortConfig` object, or `null` to clear.
- `filters`: Replace the full filters array.
- `row_updates`: Batch row updates. Each entry has `row_id` and `fields`.

**Row-level Request Body**:

```json
{
  "row_updates": [
    {
      "row_id": "row_abc123",
      "fields": { "col_id1": "Updated value" }
    }
  ]
}
```

**Response**: `200 OK`

Returns the updated `HnotesDatabase` (database-level) or `DatabaseRow` (row-level).

**Errors**:

- `400 Bad Request` — Invalid column type, invalid default view, reorder list doesn't match current columns
- `404 Not Found` — Database or row does not exist

### Delete Database

| Method | Path                                  | Description          |
| ------ | ------------------------------------- | -------------------- |
| DELETE | `/api/v1/databases/*path`             | Delete database file |
| DELETE | `/api/v1/databases/*path?root=<path>` | Delete in workspace  |

For database deletion, the path is the database path (e.g., `projects/tracker`).
For row deletion, the path includes `/rows/<row_id>` (e.g., `projects/tracker/rows/row_abc123`).

**Response**: `200 OK`

**Errors**:

- `404 Not Found` — Database or row does not exist

### Create Row

| Method | Path                                       | Description          |
| ------ | ------------------------------------------ | -------------------- |
| POST   | `/api/v1/databases/*path/rows`             | Add a row            |
| POST   | `/api/v1/databases/*path/rows?root=<path>` | Add row in workspace |

The `*path` is the database file path (e.g., `projects/tracker`), followed by `/rows`.

**Request Body** (optional):

```json
{
  "fields": {
    "col_id1": "Hello",
    "col_id2": 42
  }
}
```

If `fields` is omitted, the row is created with default values for all columns.

**Response**: `201 Created`

Returns the created `DatabaseRow`.

**Errors**:

- `404 Not Found` — Database does not exist

### Reorder Rows

| Method | Path                                          | Description               |
| ------ | --------------------------------------------- | ------------------------- |
| POST   | `/api/v1/databases/*path/reorder`             | Reorder rows              |
| POST   | `/api/v1/databases/*path/reorder?root=<path>` | Reorder rows in workspace |

The `*path` is the database file path (e.g., `projects/tracker`), followed by `/reorder`.

**Request Body**:

```json
{
  "row_ids": ["row_id3", "row_id1", "row_id2"]
}
```

The `row_ids` array specifies the new order of rows. Any rows not included are appended at the end.

**Response**: `200 OK`

**Errors**:

- `400 Bad Request` — Empty `row_ids` array
- `404 Not Found` — Database or a row ID in the list does not exist

## File Tree Integration

`.hnotesdb` files appear in the file tree alongside `.md` files. The `FileNode` struct includes an `is_database` field (`true` for `.hnotesdb` files, `false` for notes and directories). The frontend uses this to display the 🗃️ icon and navigate to the database viewer.

## Error Response Format

All errors return JSON:

```json
{
  "error": "Description of the error"
}
```

## Status Code Summary

| Code | Meaning                                                     |
| ---- | ----------------------------------------------------------- |
| 200  | Success                                                     |
| 201  | Created (database or row)                                   |
| 400  | Bad Request (empty name, invalid column type, invalid path) |
| 404  | Not Found (database or row does not exist)                  |
| 500  | Internal Server Error                                       |

## Changelog

### v0.14.0 — In-Note Databases Rewrite (Path-Based `.hnotesdb` Architecture)

**Breaking changes**: All database endpoints now use path-based routing instead of UUID-based routing. The old `.databases/` hidden directory and separate schema/data files are removed.

**New architecture**:

- Databases stored as `.hnotesdb` files in the regular file tree (alongside notes)
- Single file contains both schema and data (`HnotesDatabase` struct)
- Path-based routing: `/api/v1/databases/*path` instead of `/api/v1/databases/:id`
- Slug-based filenames generated from database name with collision detection
- `.hnotesdb` files visible in the file tree with `is_database: true` field on `FileNode`
- Removed `database:` frontmatter field and `X-Database` response header
- Removed `GET /api/v1/databases` list endpoint (file tree is the listing)
- Row operations use path suffix: `/rows`, `/rows/:row_id`, `/reorder`
- All writes use atomic write pattern (write-to-temp + rename)

**Removed types**: `DatabaseSchema` (old), `DatabaseData`, `ListDatabasesResponse`, `GetDatabaseResponse`

**New types**: `HnotesDatabase`, `DatabaseSchema` (new), `DatabaseRow` (with `serde_json::Map`), `DatabaseEntry`, `DatabasePathAction`

**Removed**: `DATABASES_DIR`, `DB_ID_PREFIX`, `DatabaseSchema.id`, `DatabaseData.database_id`, `Frontmatter.database`, `X-Database` header

### v0.13.1 — Critique Round 1 Fixes (Old Architecture)

Addresses all items from `critique/backend_critique.md` (Round 1, status: changes_requested).

**P1-001**: Replaced custom xorshift32 PRNG for ID generation with `uuid::Uuid::new_v4()`. IDs now use `prefix + uuid_simple` format, matching the project's existing UUID pattern and providing 122 bits of entropy.

**P1-002**: Added path-traversal validation to `delete_database()`.

**P2-001**: Extended input validation: null byte checks for database and row IDs.

**P2-002**: Added 5 integration tests for path-traversal and null-byte injection.

**P2-003**: `parse_column_type()` now used for early validation before blocking closures.

**P3-001**: Removed redundant `fs::metadata` check before `fs::create_dir_all()`.

**P3-002**: Removed dead-code `generate_slug()` function (was not used in old architecture).

**P3-003**: Removed `#[allow(dead_code)]` from `DB_ID_PREFIX`.

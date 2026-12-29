# Databases API

## Overview

The hnotes backend provides REST API endpoints for managing in-note databases — Notion-style structured data tables that are stored as sidecar JSON files in the `.databases/` directory and referenced from note frontmatter.

All endpoints support workspace scoping via the `?root=` query parameter.

## Storage Layout

```
<workspace_root>/
  .databases/
    <db_id>.schema.json    # Database schema (columns, types, options)
    <db_id>.data.json      # Database row data
```

- Database IDs use the `db_` prefix + UUID v4 (e.g., `db_a1b2c3d4e5f6789012345678abcdef01`)
- Column IDs use the `col_` prefix + UUID v4
- Row IDs use the `row_` prefix + UUID v4
- The `.databases/` directory is hidden from the file tree by the existing dot-file filter
- All file writes use the atomic write pattern (write-to-temp + rename) to prevent data corruption

## Data Model

### DatabaseSchema

```json
{
  "id": "db_a1b2c3d4e5f6789012345678abcdef01",
  "name": "Project Tracker",
  "columns": [
    {
      "id": "col_f1e2d3c4b5a6978012345678abcdef02",
      "name": "Task",
      "type": "text",
      "options": []
    },
    {
      "id": "col_b1a2c3d4e5f6978012345678abcdef03",
      "name": "Status",
      "type": "select",
      "options": ["Todo", "In Progress", "Done"]
    }
  ],
  "default_view": "table",
  "sort": null,
  "filters": [],
  "created_at": "2025-01-15T10:30:00+00:00",
  "updated_at": "2025-01-15T10:30:00+00:00"
}
```

### DatabaseData

```json
{
  "database_id": "db_a1b2c3d4e5f6789012345678abcdef01",
  "rows": [
    {
      "id": "row_c1d2e3f4a5b6978012345678abcdef04",
      "fields": {
        "col_f1e2d3c4b5a6978012345678abcdef02": "Design homepage",
        "col_b1a2c3d4e5f6978012345678abcdef03": "In Progress"
      },
      "created_at": "2025-01-15T10:30:00+00:00",
      "updated_at": "2025-01-15T10:30:00+00:00"
    }
  ]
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

## Endpoints

### List Databases

| Method | Path                            | Description                        |
| ------ | ------------------------------- | ---------------------------------- |
| GET    | `/api/v1/databases`             | List all databases                 |
| GET    | `/api/v1/databases?root=<path>` | List databases scoped to workspace |

**Response**: `200 OK`

```json
{
  "databases": [
    {
      "id": "db_17460000000000_12345",
      "name": "Project Tracker",
      "columns": [...],
      "default_view": "table",
      "sort": null,
      "filters": [],
      "created_at": "...",
      "updated_at": "..."
    }
  ]
}
```

Databases are sorted alphabetically by name.

### Create Database

| Method | Path                            | Description                  |
| ------ | ------------------------------- | ---------------------------- |
| POST   | `/api/v1/databases`             | Create a new database        |
| POST   | `/api/v1/databases?root=<path>` | Create database in workspace |

**Request Body**:

```json
{
  "name": "Project Tracker",
  "columns": [
    {
      "name": "Status",
      "type": "select",
      "options": ["Todo", "Done"]
    }
  ]
}
```

The `columns` field is optional. If omitted, a default "Name" text column is created.

**Response**: `201 Created`

Returns the created `DatabaseSchema`.

**Errors**:

- `400 Bad Request` — Empty name, null bytes in name, or invalid column type

### Get Database

| Method | Path                                | Description               |
| ------ | ----------------------------------- | ------------------------- |
| GET    | `/api/v1/databases/:id`             | Get schema and data       |
| GET    | `/api/v1/databases/:id?root=<path>` | Get database in workspace |

**Response**: `200 OK`

```json
{
  "schema": { ... },
  "data": { ... }
}
```

**Errors**:

- `404 Not Found` — Database ID does not exist
- `400 Bad Request` — Invalid database ID (path traversal, null bytes, slashes)

### Update Database

| Method | Path                                | Description         |
| ------ | ----------------------------------- | ------------------- |
| PUT    | `/api/v1/databases/:id`             | Update schema       |
| PUT    | `/api/v1/databases/:id?root=<path>` | Update in workspace |

**Request Body** (all fields optional):

```json
{
  "name": "Renamed Database",
  "add_columns": [{ "name": "Priority", "type": "number" }],
  "rename_columns": { "col_id": "New Name" },
  "remove_columns": ["col_id_to_remove"],
  "reorder_columns": ["col_id1", "col_id2", "col_id3"],
  "update_columns": { "col_id": { "options": ["A", "B", "C"] } },
  "default_view": "kanban",
  "sort": { "column_id": "col_id", "direction": "asc" },
  "filters": [{ "column_id": "col_id", "operator": "equals", "value": "Done" }]
}
```

- `add_columns`: Array of column definitions to add. Each needs `name`, `type`, and optionally `options`.
- `rename_columns`: Map of column ID → new name.
- `remove_columns`: Array of column IDs to remove. Also removes corresponding cell data from all rows.
- `reorder_columns`: Array of all column IDs in the new order. Must contain exactly the current set of column IDs.
- `update_columns`: Map of column ID → column updates. Currently supports `{ "options": [...] }` to update the options list for select/multi_select columns. Preserves existing row data (unlike remove + re-add).
- `default_view`: Must be "table" or "kanban".
- `tasks`: `false` when the rows aren't tasks, though the columns fit (a status column with a done option); `true` to count them again. The schema in responses has it too.
- `sort`: Set to a `SortConfig` object, or `null` to clear.
- `filters`: Replace the full filters array.

**Response**: `200 OK`

Returns the updated `DatabaseSchema`.

**Errors**:

- `400 Bad Request` — Invalid column type, invalid default view, reorder list doesn't match current columns
- `404 Not Found` — Database ID does not exist

### Delete Database

| Method | Path                                | Description            |
| ------ | ----------------------------------- | ---------------------- |
| DELETE | `/api/v1/databases/:id`             | Move database to trash |
| DELETE | `/api/v1/databases/:id?root=<path>` | Delete in workspace    |

**Response**: `200 OK` — Returns a `TrashEntry` JSON body for undo support. WAL/SHM sidecar files (`.hnotesdb-wal`, `.hnotesdb-shm`) are moved alongside the main database file.

```json
{
  "id": "uuid-of-trash-entry",
  "original_path": "Projects/my-db.hnotesdb",
  "is_dir": false,
  "deleted_at": "2025-01-15T10:30:00Z",
  "workspace_root": null
}
```

**Errors**:

- `404 Not Found` — Database does not exist

### Create Row

| Method | Path                                     | Description          |
| ------ | ---------------------------------------- | -------------------- |
| POST   | `/api/v1/databases/:id/rows`             | Add a row            |
| POST   | `/api/v1/databases/:id/rows?root=<path>` | Add row in workspace |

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

- `404 Not Found` — Database ID does not exist

### Update Row

| Method | Path                                             | Description             |
| ------ | ------------------------------------------------ | ----------------------- |
| PUT    | `/api/v1/databases/:id/rows/:row_id`             | Update row cells        |
| PUT    | `/api/v1/databases/:id/rows/:row_id?root=<path>` | Update row in workspace |

**Request Body**:

```json
{
  "fields": {
    "col_id1": "Updated value",
    "col_id2": true
  }
}
```

Only the fields included in the request are updated; other fields are preserved.

**Response**: `200 OK`

Returns the updated `DatabaseRow`.

**Errors**:

- `404 Not Found` — Database or row ID does not exist

### Delete Row

| Method | Path                                             | Description             |
| ------ | ------------------------------------------------ | ----------------------- |
| DELETE | `/api/v1/databases/:id/rows/:row_id`             | Delete a row            |
| DELETE | `/api/v1/databases/:id/rows/:row_id?root=<path>` | Delete row in workspace |

**Response**: `204 No Content` (no response body)

**Errors**:

- `404 Not Found` — Database or row ID does not exist

### Delete Several Rows, and Undo

| Method | Path                                                  | Description                    |
| ------ | ----------------------------------------------------- | ------------------------------ |
| POST   | `/api/v1/databases/:id/rows/delete?root=<path>`       | Delete rows, all or none       |
| POST   | `/api/v1/databases/:id/rows/restore?root=<path>`      | Put them back as they were     |

`delete` takes `{ "row_ids": ["row_id1", "row_id2"] }` and returns `{ "rows": [...] }`: the deleted rows in their order, each with its `position`. Send that same body to `restore` to undo it: the rows get their ids, dates and places back, and values of columns deleted since are left out. It returns `{ "rows": [...] }`.

**Errors**:

- `400 Bad Request` — An empty list
- `404 Not Found` — Database or a row doesn't exist (nothing is deleted)
- `409 Conflict` — `restore`: a row with such an id exists (nothing is restored)

Plugins get one `database.row_deleted` or `database.row_created` event per row.

### Reorder Rows

| Method | Path                                        | Description               |
| ------ | ------------------------------------------- | ------------------------- |
| POST   | `/api/v1/databases/:id/reorder`             | Reorder rows              |
| POST   | `/api/v1/databases/:id/reorder?root=<path>` | Reorder rows in workspace |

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
- `404 Not Found` — Database ID does not exist, or a row ID in the list does not exist

## Note Frontmatter Integration

Notes can reference a database using the `database:` frontmatter field:

```markdown
---
database: .databases/mydb
---

Note content here...
```

When a note has a `database:` field, the `GET /api/v1/notes/:path` response includes an `X-Database` header with the database reference value. The frontend can use this to load and display the database below the note content.

**Response Header**: `X-Database: .databases/mydb`

This header is only present when the note has a `database:` frontmatter field.

## Error Response Format

All errors return JSON:

```json
{
  "error": "Description of the error"
}
```

## Status Code Summary

| Code | Meaning                                                   |
| ---- | --------------------------------------------------------- |
| 200  | Success                                                   |
| 201  | Created (database or row)                                 |
| 400  | Bad Request (empty name, invalid column type, invalid ID) |
| 404  | Not Found (database or row does not exist)                |
| 500  | Internal Server Error                                     |

## Changelog

### v0.15.1 — Database Delete Returns TrashEntry

**Breaking change**: `DELETE /api/v1/databases/*path` now returns a `TrashEntry` JSON body instead of an empty response. Databases are moved to trash (not permanently deleted), and WAL/SHM sidecar files are moved alongside.

### v0.13.0 — In-Note Databases (Phase 1: Backend CRUD + Storage)

**New endpoints**: 9 database CRUD endpoints + X-Database header on notes.

- `GET /api/v1/databases` — List all databases
- `POST /api/v1/databases` — Create database
- `GET /api/v1/databases/:id` — Get schema + data
- `PUT /api/v1/databases/:id` — Update schema
- `DELETE /api/v1/databases/:id` — Delete database
- `POST /api/v1/databases/:id/rows` — Create row
- `PUT /api/v1/databases/:id/rows/:row_id` — Update row
- `DELETE /api/v1/databases/:id/rows/:row_id` — Delete row
- `POST /api/v1/databases/:id/reorder` — Reorder rows
- Note `GET` responses now include `X-Database` header when `database:` frontmatter field is present

**New module**: `src/databases/mod.rs` (core types) and `src/databases/storage.rs` (file I/O with atomic writes)

**8 column types**: text, number, select, multi_select, date, checkbox, url, note_link

**Data model**: Database IDs (`db_`), Column IDs (`col_`), Row IDs (`row_`) — all prefix + UUID v4 (e.g., `db_a1b2c3d4e5f6...`)

### v0.13.1 — Critique Round 1 Fixes

Addresses all items from `critique/backend_critique.md` (Round 1, status: changes_requested).

**P1-001**: Replaced custom xorshift32 PRNG for ID generation with `uuid::Uuid::new_v4()`. IDs now use `prefix + uuid_simple` format (e.g., `db_a1b2c3d4e5f6789012345678abcdef01`) — matching the project's existing UUID pattern and providing 122 bits of entropy. Removed `rand_simple()` function. `DB_ID_PREFIX` constant un-`#[allow(dead_code)]`'d since it's now used by the public `generate_id` API.

**P1-002**: Added path-traversal validation (checking for `..`, `/`, `\`) to `delete_database()` in `src/databases/storage.rs`, matching the validation already present in `read_schema()` and `read_data()`.

**P2-001**: Extended input validation:

- `validate_database_id()` now checks for null bytes (`\0`).
- `validate_row_id()` now checks for path-traversal characters (`..`, `/`, `\`) and null bytes, in addition to emptiness.

**P2-002**: Added 5 integration tests for database endpoint path-traversal and null-byte injection:

- `test_db_get_database_path_traversal_blocked` — `GET /api/v1/databases/..%2F..%2Fetc%2Fpasswd`
- `test_db_delete_database_path_traversal_blocked` — `DELETE /api/v1/databases/..%2F..%2F`
- `test_db_null_byte_in_id_blocked` — GET with `%00` in database ID
- `test_db_row_path_traversal_blocked` — PUT with `..%2F` in row ID
- `test_db_row_null_byte_blocked` — DELETE with `%00` in row ID

**P2-003**: `parse_column_type()` is no longer dead code. It's now used for early validation in `create_database` and `update_database` handlers before entering the `blocking()` closure, providing clear 400 error messages for invalid column types without spawning a blocking task.

**P3-001**: Removed redundant `fs::metadata` check before `fs::create_dir_all()` in `ensure_databases_dir()`. `create_dir_all` is idempotent (no-op if directory exists), so the check-then-act pattern was an unnecessary TOCTOU risk.

**P3-002**: Removed dead-code `generate_slug()` function and its 7 unit tests from `src/databases/storage.rs`. Database filenames use IDs, not slugs.

**P3-003**: Removed `#[allow(dead_code)]` from `DB_ID_PREFIX` since it's now actively used by `generate_id()`.

### v0.19.6 — Critique Phase 5 P2 Fixes

Addresses P2-017, P2-018 from `critique/backend_critique.md` (Round 1).

**P2-017**: Replaced `serde_json::to_value().unwrap()` calls in database handlers with proper error handling using `.map_err(|e| AppError::new(...))`. This prevents potential panics if serialization fails. Affected: `handle_update_database`, `handle_update_row`, `delete_database`, and `post_database_subpath` (create row path).

**P2-018**: Changed `DELETE /api/v1/databases/:id/rows/:row_id` to return `204 No Content` instead of `200 OK` with empty JSON body, following REST convention for deletions with no response body. Database-level deletions (`DELETE /api/v1/databases/:id`) remain `200 OK` because they return a `TrashEntry` for undo support.

## Frontend Integration (Phase 2)

### API Client Functions

The frontend API client (`src/api/client.ts`) provides these database functions, all using the `request<T>()` wrapper with `cache: 'no-store'`:

| Function                                | Method | Endpoint                             | Parameters                      | Returns                 |
| --------------------------------------- | ------ | ------------------------------------ | ------------------------------- | ----------------------- |
| `listDatabases(root?)`                  | GET    | `/api/v1/databases`                  | `root` (optional)               | `ListDatabasesResponse` |
| `createDatabase(name, columns?, root?)` | POST   | `/api/v1/databases`                  | name, columns, root             | `DatabaseSchema`        |
| `getDatabase(id, root?)`                | GET    | `/api/v1/databases/:id`              | id, root                        | `DatabaseResponse`      |
| `updateDatabase(id, body, root?)`       | PUT    | `/api/v1/databases/:id`              | id, UpdateDatabaseRequest, root | `DatabaseSchema`        |
| `deleteDatabase(id, root?)`             | DELETE | `/api/v1/databases/:id`              | id, root                        | `TrashEntry`            |
| `createRow(dbId, fields?, root?)`       | POST   | `/api/v1/databases/:id/rows`         | dbId, fields, root              | `DatabaseRow`           |
| `updateRow(dbId, rowId, fields, root?)` | PUT    | `/api/v1/databases/:id/rows/:row_id` | dbId, rowId, fields, root       | `DatabaseRow`           |
| `deleteRow(dbId, rowId, root?)`         | DELETE | `/api/v1/databases/:id/rows/:row_id` | dbId, rowId, root               | `void`                  |
| `reorderRows(dbId, rowIds, root?)`      | POST   | `/api/v1/databases/:id/reorder`      | dbId, rowIds, root              | `void`                  |

All functions accept an optional `root` parameter for workspace scoping.

### Database Store (`src/stores/database.svelte.ts`)

Svelte 5 runes-based store managing database view state.

**State**: `schema`, `data`, `view` (table/kanban), `loading`, `error`, `isDirty`, `workspaceRoot`

**Key exports** (getter functions and action functions):

| Export                                  | Type         | Description                                                    |
| --------------------------------------- | ------------ | -------------------------------------------------------------- |
| `getCurrentSchema()`                    | getter       | Returns current `DatabaseSchema \| null`                       |
| `getCurrentData()`                      | getter       | Returns current `DatabaseData \| null`                         |
| `getCurrentView()`                      | getter       | Returns `'table' \| 'kanban'`                                  |
| `isLoading()`                           | getter       | Returns loading state                                          |
| `getError()`                            | getter       | Returns error message or null                                  |
| `getIsDirty()`                          | getter       | Returns whether database has unsaved changes                   |
| `getWorkspaceRoot()`                    | getter       | Returns workspace root path                                    |
| `setWorkspaceRoot(root)`                | action       | Sets workspace root for API calls                              |
| `loadDatabase(id)`                      | async action | Fetches database from API, populates state                     |
| `createDatabase(name, columns?)`        | async action | Creates a new database via API, returns schema                 |
| `addRow(dbId)`                          | async action | Adds an empty row                                              |
| `deleteRowById(dbId, rowId)`            | async action | Deletes a row                                                  |
| `reorderRowsByIds(dbId, rowIds)`        | async action | Reorders rows                                                  |
| `addColumn(dbId, colDef)`               | async action | Adds a column                                                  |
| `updateColumn(dbId, colDef)`            | async action | Updates a column (rename, options). Type changes not supported |
| `deleteColumn(dbId, colId)`             | async action | Deletes a column                                               |
| `updateCell(dbId, rowId, colId, value)` | async action | Updates a cell value                                           |
| `updateDatabaseName(dbId, name)`        | async action | Renames the database                                           |
| `setCurrentView(view)`                  | action       | Sets view mode                                                 |
| `clearDatabase()`                       | action       | Clears all state to defaults                                   |
| `resetStore()`                          | action       | Resets store including workspace root                          |

### Router Integration

- `AppView` type includes `'database'` view
- `currentDatabaseId` state tracks active database
- `navigateToDatabase(id)` pushes `/databases/:id` to browser history
- `parseDatabaseId(url)` extracts database ID from URL paths
- `popstate` handler restores database view from browser history

### Note Viewer Integration

- `noteViewer.svelte.ts` stores `databaseId` state, populated from `X-Database` response header
- `getDatabaseId()` getter returns the current note's database reference
- When a note has a `database:` frontmatter field, `NoteViewer.svelte` renders `<DatabaseViewer>` below the note content
- The `getNote` response now includes `database` header capture

### DatabaseViewer Component (`src/components/database/DatabaseViewer.svelte`)

**Props**: `databaseId: string`

**Features**:

- Loads database on mount via `$effect`
- Header with inline name editing (click to rename)
- Table/Kanban view switcher (both functional)
- Table view with column headers (click to sort, right-click for filter/sort/delete)
- Inline cell editing with type-specific cell editor components
- Add column dropdown with column type selection
- Add row button
- Row deletion with confirmation
- Column deletion via right-click context menu with confirmation
- Column management modal (add/rename/reorder/delete columns)
- Sorting (column header click cycles asc/desc/no sort)
- Filtering (type-specific filters via context menu, removable filter chips)
- Kanban view grouping rows by Select/Multi-select column values
- Drag-and-drop kanban cards between columns
- Loading spinner, error state, empty state

### Cell Editor Components

| Component                      | Column Type    | Behavior                                   |
| ------------------------------ | -------------- | ------------------------------------------ |
| `CellEditorText.svelte`        | `text`         | Click-to-edit textarea                     |
| `CellEditorNumber.svelte`      | `number`       | Click-to-edit number input                 |
| `CellEditorSelect.svelte`      | `select`       | Click-to-edit dropdown                     |
| `CellEditorMultiSelect.svelte` | `multi_select` | Click-to-edit multi-select with checkboxes |
| `CellEditorDate.svelte`        | `date`         | Click-to-edit date input                   |
| `CellEditorCheckbox.svelte`    | `checkbox`     | Click-to-toggle (no edit mode)             |
| `CellEditorUrl.svelte`         | `url`          | Click-to-edit URL input                    |
| `CellEditorNoteLink.svelte`    | `note_link`    | Text path input (autocomplete in Phase 3)  |

### CSS Custom Properties

Database viewer uses theme-aware CSS custom properties from `theme.css`:

**Light theme** (`:root`):

- `--color-db-header-bg`, `--color-db-header-text` — Table header background and text
- `--color-db-border` — Table borders and dividers
- `--color-db-cell-hover` — Row hover background
- `--color-db-select-bg`, `--color-db-select-text` — Select dropdown
- `--color-db-multiselect-bg`, `--color-db-multiselect-text` — Multi-select tags
- `--color-db-checkbox-checked` — Checkbox accent
- `--color-db-add-btn-bg`, `--color-db-add-btn-text`, `--color-db-add-btn-hover` — Add button
- `--color-db-name-input-bg` — Name input background
- `--color-db-empty-text` — Empty state text

**Dark theme** (`[data-theme="dark"]`): Override equivalents for all above.

### FileTree Integration

- "+" dropdown menu in FileTree includes "🗃️ New Database" option
- Uses `CreateDatabaseModal` for database name + optional column definitions
- After creation, navigates to the database view via `navigateToDatabase()`

### v0.11.0 — In-Note Databases (Phase 2: Frontend Data Layer + Table View)

**New API client functions**: 9 database endpoint functions in `src/api/client.ts`.

**New store**: `src/stores/database.svelte.ts` — full CRUD operations for databases.

**New components**: `DatabaseViewer.svelte` + 8 cell editors in `src/components/database/`.

**New types** in `src/types/index.ts`: `ColumnType`, `ColumnDef`, `DatabaseSchema`, `DatabaseRow`, `DatabaseData`, `DatabaseResponse`, `ListDatabasesResponse`, `CreateDatabaseRequest`, `UpdateDatabaseRequest`, `CreateRowRequest`, `UpdateRowRequest`, `ReorderRowsRequest`, `SortConfig`, `FilterConfig`, `ColumnDefRequest`, `isColumnType()` type guard, `defaultCellValue()` helper.

**Router updates**: Database view route `/databases/:id`, `navigateToDatabase()`, `currentDatabaseId` state.

**Note viewer updates**: `getDatabaseId()`, `X-Database` header capture, DatabaseViewer rendering below note content.

**`request<T>()` improvement**: Now handles empty response bodies gracefully (200 OK with no body), not just 204 No Content.

### v0.11.1 — Critique Round 1 Bug Fixes

Addresses all P1 and P2 items from `critique/frontend_critique.md` (Round 1).

**P1-001**: `DatabaseViewer.svelte` load effect now uses a generation counter (`loadGeneration`) to discard stale responses. If `databaseId` changes before the previous `loadDatabase()` completes, the old response is discarded.

**P1-002**: Inline name editing uses a `nameJustSaved` flag to prevent `handleSaveName` from firing twice when Enter is followed by blur. The blur handler checks the flag and skips if Enter just saved.

**P2-001**: Added API client tests for `updateDatabase` with `rename_columns`, `remove_columns`, and `reorder_columns` operations, plus `reorderRows` with workspace root parameter.

**P2-002**: `getCellValue` now returns `defaultCellValue(column.type)` for null/undefined values instead of empty string `''`. This ensures type-appropriate defaults (0 for number, false for checkbox, [] for multi_select, etc.).

**P2-003**: `CellEditorCheckbox.svelte` now handles Enter and Space keydown events to toggle the checkbox, with `preventDefault()` to avoid page scroll on Space.

**P2-004**: `CellEditorNoteLink.svelte` validates paths (rejects `..` traversal and absolute paths starting with `/`) before navigation. The href uses `encodedPath()` (split-map-join `encodeURIComponent` pattern) instead of raw hash paths.

**P2-005**: `DatabaseViewer.svelte` now calls `clearDatabase()` in an `$effect` cleanup function to reset store state when the component unmounts or `databaseId` changes.

**P2-006**: Context menu position is now clamped to viewport bounds. If `clientX + menuWidth` exceeds `window.innerWidth`, the menu shifts left. Same for vertical overflow.

**P2-007**: `updateColumn` in `database.svelte.ts` now throws an error if `type` or `options` are provided, since the backend API doesn't support modifying column type/options in-place. The function doc comment clearly states only rename is supported.

### v0.12.0 — In-Note Databases (Phase 3: Kanban View + Polish)

**Kanban View**: New `KanbanView.svelte` component groups database rows by a Select or Multi-select column's values. Each group renders as a vertical column with header (group name + card count) and draggable cards. Column picker dropdown in the kanban header allows changing the grouping column. "Uncategorized" column for rows without a matching select value. Empty state messages for no data and no select columns.

**Kanban Cards**: New `KanbanCard.svelte` component displays compact row data — title (first text column), select/multi-select values as colored pills, checkbox indicators, formatted dates. Click-to-expand opens an inline editor showing all columns with type-appropriate cell editors (reuses existing `CellEditor*.svelte` components).

**Drag-and-Drop**: HTML5 drag events on kanban cards. `draggable="true"` on card elements. `dragstart` stores row ID and source column value in `dataTransfer`. `dragover` on kanban columns adds blue highlight (CSS `--color-db-kanban-drop-target`). `drop` updates the grouping column value via `updateCell()`. Visual feedback: 0.5 opacity while dragging, target column border highlight.

**Column Editor Modal**: New `ColumnEditor.svelte` modal for full column management. Add columns with name + type picker. Edit options (add/remove values) for select/multi_select columns. Rename columns inline. Delete columns with confirmation. Reorder columns via up/down arrow buttons. Triggered by "⚙️ Columns" button in DatabaseViewer header and "Edit column..." in column header context menu.

**Create Database Modal**: New `CreateDatabaseModal.svelte` replaces the simple `PromptModal` for database creation. Provides name input + optional column definitions (name + type pairs, default one "Name" text column). Add/remove columns before creation. Creates via `createDatabase(name, columns)` and navigates to the new database.

**Sorting**: Column header click cycles through ascending (▲) → descending (▼) → no sort. Only one column sorted at a time. Client-side sort of the rows array before rendering — no backend roundtrip. Sort state is local component state (not persisted to schema in Phase 3).

**Filtering**: Column-type-specific filter options via context menu (right-click on column header). Text/URL/Note Link: "Contains..." text input. Select/Multi-select: checkbox options. Checkbox: "Show Checked" / "Show Unchecked" / "Show All". Number: "Equal to" / "Greater than" / "Less than" with number input. Active filters displayed as removable chips above the table. Multiple filters stack with AND logic. Filter state is local component state.

**Theme Support** (new CSS custom properties in `theme.css`):

| Property                          | Light                       | Dark                        | Purpose                      |
| --------------------------------- | --------------------------- | --------------------------- | ---------------------------- |
| `--color-db-kanban-column-bg`     | `#f9fafb`                   | `#252536`                   | Kanban column background     |
| `--color-db-kanban-column-border` | `#e5e7eb`                   | `#4b5563`                   | Kanban column border         |
| `--color-db-kanban-card-bg`       | `#ffffff`                   | `#2a2a3c`                   | Card background              |
| `--color-db-kanban-card-shadow`   | `0 1px 3px rgba(0,0,0,0.1)` | `0 1px 3px rgba(0,0,0,0.3)` | Card box shadow              |
| `--color-db-kanban-card-border`   | `#e5e7eb`                   | `#4b5563`                   | Card border                  |
| `--color-db-kanban-drop-target`   | `rgba(59,130,246,0.15)`     | `rgba(129,140,248,0.2)`     | Drop target column highlight |
| `--color-db-kanban-drag-lift`     | `0.5`                       | `0.5`                       | Dragged card opacity         |

**Store Update**: `createDatabase(name, columns?)` now accepts an optional `columns` parameter for pre-defining columns during creation.

**FileTree Update**: Database creation now uses `CreateDatabaseModal.svelte` instead of `PromptModal.svelte`, allowing column definitions at creation time.

### v0.12.1 / v0.13.2 — Critique Round 2 Fixes (Frontend + Backend)

Addresses P1 and P2 items from `critique/frontend_critique.md` (Round 2).

**P1-001 — ColumnEditor options editor now persists changes**: The `saveEditingOptions()` function in `ColumnEditor.svelte` previously closed the options editor without saving changes. It now calls `onUpdateColumnOptions(columnId, options)` which sends `update_columns: { [columnId]: { options: [...] } }` via the `updateDatabase` API. The backend `UpdateDatabaseRequest` now supports an `update_columns` field (`HashMap<String, ColumnUpdateRequest>`) that updates column options in-place without removing and re-adding the column, preserving existing row data. The `ColumnEditor` component received a new `onUpdateColumnOptions` prop, wired through `DatabaseViewer.svelte` to the `updateColumn` store function. `ColumnUpdateRequest` type added to `@app-types/index`.

**P2-001 — Kanban dragLeave flicker fix**: `handleColumnDragLeave` in `KanbanView.svelte` now checks `event.relatedTarget` against `event.currentTarget.contains()` before clearing the drag highlight. When the cursor moves from the column `<div>` to a child element (card, header), `dragLeave` fires but the highlight is preserved since the related target is still inside the column. The highlight is only cleared when the cursor actually leaves the column bounds.

**P2-002 — KanbanCard keyboard activation**: The compact card in `KanbanCard.svelte` now has an `onkeydown` handler on the `role="button"` element. Enter and Space keys call `e.preventDefault()` and `toggleExpand()`, making the card keyboard-accessible (WCAG 2.1 SC 4.1.2).

### v0.14.3 — Database Code Review Rounds 2 & 3

Addresses DRY, error handling, naming, and polish findings from `goals/backend-database-review.md`.

**DRY / Consolidation**:

- `upsert_meta`/`upsert_meta_in` consolidated: `Transaction` derefs to `Connection`, so a single `upsert_meta(&Connection, key, value)` function serves both contexts. All 11 `upsert_meta_in(&tx, ...)` call sites now use `upsert_meta(&tx, ...)` via auto-deref.
- `db_not_found()`, `resolve_and_require_db()`, `build_col_type_map()` helpers extracted in Round 2 (previously done).
- `decode_row_from_statement()` removed — was dead code with a type mismatch (`HashMap` vs `serde_json::Map`) and a nonexistent `position` field. DRY unification of `read_rows` deferred as too subtle (different map types, `_position` skipping).

**Validation Unification**:

- `validate_db_path()`, `validate_row_id()`, `validate_db_name()`, `validate_folder_path()` are now `pub` in `storage.rs` — the single source of truth.
- API layer (`api/databases.rs`) validation functions are thin wrappers that delegate to storage and convert `io::Error` → `AppError::user(err, err.to_string())`.
- `validate_row_id()` now has specific error messages: "Row ID cannot be empty", "Invalid row ID" (traversal chars), "Row ID cannot contain null bytes".
- `validate_db_name()` extracted as a public function; `create_database_with_columns` calls it instead of inline validation.
- Removed ~70 lines of duplicated validation logic from `api/databases.rs`.

**Error Message Consistency**:

- `From<io::Error> for AppError` now uses `AppError::user(err, err.to_string())` for all 4xx error kinds (`NotFound`, `PermissionDenied`, `AlreadyExists`, `InvalidData`, `InvalidInput`). Storage-layer messages like "Row not found" and "Database not found" are now distinguishable by clients.
- Three `InvalidInput` bare `io::Error` returns in `update_database` handler now use `AppError::user()` with specific messages: "reorder_columns must contain all current column IDs and no extra IDs", "default_view must be 'table' or 'kanban'", "Sort direction must be \"asc\" or \"desc\"".

**Naming Standardization**:

- `read_database` → `get_database` (matches API handler naming).
- `read_database_from_conn` → `get_database_from_conn`.
- All storage public functions now use `db_path: &str` (was mixed `path`/`db_path`).
- `list_databases` now uses `open_db_readonly()` instead of `open_db()` for read-only name lookups.

**DBQUERY_ROW_LIMIT**: Documented that the 500-row limit is application-level (not a SQL LIMIT) so user-supplied LIMIT clauses are capped without conflicting with query structure.

**Backend changes**: `UpdateDatabaseRequest` struct in `src/api/databases.rs` now has an `update_columns: Option<HashMap<String, ColumnUpdateRequest>>` field. `ColumnUpdateRequest` has an `options: Option<Vec<String>>` field. The `update_database` handler processes `update_columns` by updating matching columns' options in-place.

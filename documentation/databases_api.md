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

- Database IDs use the `db_` prefix + timestamp-based unique identifier (e.g., `db_17460000000000_12345`)
- Column IDs use the `col_` prefix + timestamp-based unique identifier
- Row IDs use the `row_` prefix + timestamp-based unique identifier
- The `.databases/` directory is hidden from the file tree by the existing dot-file filter
- All file writes use the atomic write pattern (write-to-temp + rename) to prevent data corruption

## Data Model

### DatabaseSchema

```json
{
  "id": "db_17460000000000_12345",
  "name": "Project Tracker",
  "columns": [
    {
      "id": "col_17460000000000_67890",
      "name": "Task",
      "type": "text",
      "options": []
    },
    {
      "id": "col_17460000000001_11111",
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
  "database_id": "db_17460000000000_12345",
  "rows": [
    {
      "id": "row_17460000000002_22222",
      "fields": {
        "col_17460000000000_67890": "Design homepage",
        "col_17460000000001_11111": "In Progress"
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
- `400 Bad Request` — Invalid database ID (path traversal, slashes)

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
  "default_view": "kanban",
  "sort": { "column_id": "col_id", "direction": "asc" },
  "filters": [{ "column_id": "col_id", "operator": "equals", "value": "Done" }]
}
```

- `add_columns`: Array of column definitions to add. Each needs `name`, `type`, and optionally `options`.
- `rename_columns`: Map of column ID → new name.
- `remove_columns`: Array of column IDs to remove. Also removes corresponding cell data from all rows.
- `reorder_columns`: Array of all column IDs in the new order. Must contain exactly the current set of column IDs.
- `default_view`: Must be "table" or "kanban".
- `sort`: Set to a `SortConfig` object, or `null` to clear.
- `filters`: Replace the full filters array.

**Response**: `200 OK`

Returns the updated `DatabaseSchema`.

**Errors**:

- `400 Bad Request` — Invalid column type, invalid default view, reorder list doesn't match current columns
- `404 Not Found` — Database ID does not exist

### Delete Database

| Method | Path                                | Description              |
| ------ | ----------------------------------- | ------------------------ |
| DELETE | `/api/v1/databases/:id`             | Delete database and data |
| DELETE | `/api/v1/databases/:id?root=<path>` | Delete in workspace      |

**Response**: `200 OK`

**Errors**:

- `404 Not Found` — Database ID does not exist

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

**Response**: `200 OK`

**Errors**:

- `404 Not Found` — Database or row ID does not exist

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

**Data model**: Database IDs (`db_`), Column IDs (`col_`), Row IDs (`row_`) — all prefix + timestamp-based unique identifier

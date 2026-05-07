---
goal_id: frontend-databases
phase: Full
priority: P0
status: completed
owner_skill: hnotes-frontend-dev
depends_on: []
requirements_refs:
  - requirements.md#22-in-note-databases
---

# Goal: In-Note Databases (Notion/Siyuan-style)

## Objective

Add structured data tables to hnotes — Notion-style databases stored as `.hnotesdb` files that live in the file tree alongside notes. Databases are first-class tree citizens: visible in the file tree (🗃️ icon), navigable via wikilinks (`[[database-name]]`), and creatable from any folder or via `/database` slash command. Each database supports multiple column types, table and kanban views, and inline cell editing.

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Storage format | Single `.hnotesdb` file per database | Contains schema + data in one JSON file. Consistent with notes being single `.md` files. Easy to move, rename, delete. |
| File extension | `.hnotesdb` | Unique to hnotes, clearly not a note, easy to identify and filter in the file tree |
| Location | Any folder in the workspace | Databases live alongside notes — `projects/tracker.hnotesdb` sits next to `projects/notes.md`. Folder-scoped, not hidden. |
| File tree visibility | Visible with 🗃️ icon | Databases are first-class citizens, not hidden sidecar files. Users can find, move, rename, and delete them like any file. |
| Wikilink navigation | Extension-agnostic resolution | `[[tracker]]` resolves to `tracker.hnotesdb` (or `tracker.md` if both exist, note wins). Clicking opens the database viewer. |
| API path model | Path-based (like notes) | `/api/v1/databases/projects/tracker` uses the file path, not a UUID. Consistent with how notes are addressed. Row operations keyed off the same path. |
| Row model | Pure database rows in JSON | Rows are data records in the `.hnotesdb` file, not linked note files. Simpler model. |
| Views | Table view + Kanban view | Table for data management, kanban for visual workflow; kanban groups by the first Select/Multi-select column by default |
| Column types | Text, Number, Select, Multi-select, Date, Checkbox, URL, Note Link | Core types cover 90% of use cases |
| Editing | Inline cell editing in table view, field editors in kanban cards | Spreadsheet-like UX for table; simpler editing in kanban cards |
| Slash command | `/database` creates `.hnotesdb` file and inserts `[[name]]` wikilink | Creates the database in the same folder as the current note |
| Sidebar listing | DatabasesList panel shows all `.hnotesdb` files | Clicking navigates to the database viewer. Provides a way to find databases. |

## Data Model

### Database File Structure (`.hnotesdb`)

A single JSON file containing both schema and data:

```json
{
  "type": "hnotesdb",
  "version": 1,
  "schema": {
    "name": "Project Tracker",
    "columns": [
      { "id": "col_01", "name": "Task", "type": "text" },
      { "id": "col_02", "name": "Status", "type": "select", "options": ["Todo", "In Progress", "Done"] },
      { "id": "col_03", "name": "Priority", "type": "select", "options": ["Low", "Medium", "High"] },
      { "id": "col_04", "name": "Due Date", "type": "date" },
      { "id": "col_05", "name": "Done", "type": "checkbox" },
      { "id": "col_06", "name": "Budget", "type": "number" },
      { "id": "col_07", "name": "Tags", "type": "multi_select", "options": ["design", "dev", "docs"] }
    ],
    "default_view": "table",
    "sort": null,
    "filters": []
  },
  "rows": [
    {
      "id": "row_01HZ3K8ABC",
      "col_01": "Design homepage",
      "col_02": "In Progress",
      "col_03": "High",
      "col_04": "2025-02-01",
      "col_05": false,
      "col_06": 5000.00,
      "col_07": ["design", "docs"],
      "created_at": "2025-01-15T10:30:00Z",
      "updated_at": "2025-01-15T10:30:00Z"
    }
  ],
  "created_at": "2025-01-15T10:30:00Z",
  "updated_at": "2025-01-15T10:30:00Z"
}
```

### Storage Layout

```
<workspace_root>/
  projects/
    tracker.hnotesdb       # Database file — visible in file tree
    notes.md               # Note with wikilink [[tracker]]
  ideas/
    brainstorm.hnotesdb    # Another database in a different folder
```

- The `.hnotesdb` file lives in whatever folder the user creates it in
- It is visible in the file tree with a 🗃️ icon
- Wikilinks `[[tracker]]` resolve to `tracker.hnotesdb` (or `tracker.md` — note wins if both exist)
- No hidden `.databases/` directory — everything is in the tree

### Column Types

| Type | Value Storage | Display | Editing |
|------|---------------|---------|---------|
| `text` | String | Plain text | Text input |
| `number` | Number (f64) | Formatted number | Number input |
| `select` | String (from options list) | Colored pill | Dropdown |
| `multi_select` | Array of strings (from options list) | Colored pills | Multi-select dropdown |
| `date` | ISO 8601 date string | Formatted date | Date picker |
| `checkbox` | Boolean | Checkbox | Toggle |
| `url` | String (validated URL) | Clickable link | URL input |
| `note_link` | String (note path) | Wikilink `[[path]]` | Note picker |

### API Endpoints

Path-based routing — databases are addressed by their file path (like notes):

| Method | Path | Handler | Description |
|--------|------|---------|-------------|
| POST | `/api/v1/databases` | `databases::create_database` | Create a `.hnotesdb` file. Body: `{ name, path?, columns? }`. Path is the target folder (default: root). |
| GET | `/api/v1/databases/*path` | `databases::get_database` | Get database by file path. Returns schema + data. |
| PUT | `/api/v1/databases/*path` | `databases::update_database` | Update schema (columns, name, etc.) or row data. |
| DELETE | `/api/v1/databases/*path` | `databases::delete_database` | Delete the `.hnotesdb` file. |
| POST | `/api/v1/databases/*path/rows` | `databases::create_row` | Add a row. |
| PUT | `/api/v1/databases/*path/rows/:row_id` | `databases::update_row` | Update a single cell or entire row. |
| DELETE | `/api/v1/databases/*path/rows/:row_id` | `databases::delete_row` | Delete a row. |
| POST | `/api/v1/databases/*path/reorder` | `databases::reorder_rows` | Reorder rows. |

All endpoints support `?root=` for workspace scoping. The `*path` is the file path relative to the workspace root (e.g., `projects/tracker` — the `.hnotesdb` extension is appended automatically).

### Frontend Routing

- `/databases/:path` route — shows the database viewer (path is URL-encoded)
- `navigateToDatabase(path)` function for navigation
- Wikilinks `[[database-name]]` that resolve to `.hnotesdb` files navigate to the database viewer
- File tree `.hnotesdb` nodes are clickable and navigate to the database viewer

## Tasks

### Phase 1: Backend Rewrite — Path-Based `.hnotesdb` Storage

1. **Rewrite `src/databases/mod.rs`**:
   - `HnotesDatabase` struct: type ("hnotesdb"), version (1), schema (DatabaseSchema), rows (Vec<DatabaseRow>), created_at, updated_at
   - `DatabaseSchema` struct: name, columns (Vec<ColumnDef>), default_view, sort, filters
   - `ColumnDef` struct: id, name, type (ColumnType enum), options (Vec<String>)
   - `DatabaseRow` struct: id, fields (HashMap<String, serde_json::Value>), created_at, updated_at
   - `ColumnType` enum: text, number, select, multi_select, date, checkbox, url, note_link
   - Remove old `DatabaseSchema`/`DatabaseData` separate structs — everything is in one `HnotesDatabase`

2. **Rewrite `src/databases/storage.rs`**:
   - Remove `DATABASES_DIR` constant — no more `.databases/` directory
   - `create_database(root, name, folder_path?)` — creates `<folder_path>/<slug>.hnotesdb` with empty schema + default "Name" column
   - `read_database(root, path)` — reads and parses a `.hnotesdb` file
   - `write_database_atomic(root, path, database)` — atomic write (temp + rename)
   - `delete_database(root, path)` — deletes the `.hnotesdb` file
   - `list_databases(root)` — walks the file tree and finds all `.hnotesdb` files (recursive, similar to how notes are found)
   - Path validation: `PathUtil::sanitize_path()` for traversal prevention
   - Slug generation: name → lowercase + hyphens, collision suffix (check existing files in target folder)
   - Ensure target folder exists before creating

3. **Rewrite `src/api/databases.rs`**:
   - Change from UUID-based `:id` params to path-based `*path` params
   - `create_database` handler: accepts `{ name, path?, columns? }` — creates `.hnotesdb` file at the specified folder
   - `get_database` handler: wildcard path `*path` resolves to `.hnotesdb` file
   - `update_database` handler: updates schema or row data in the `.hnotesdb` file
   - `delete_database` handler: removes the `.hnotesdb` file
   - Row operations: path-based, same wildcard pattern
   - All handlers: `resolve_effective_root()` for workspace scoping, `blocking()` for I/O
   - Register new route pattern in `api/mod.rs` — `/api/v1/databases/*path` (same wildcard pattern as notes)

4. **Update file tree backend** (`src/storage/tree.rs`):
   - Add `.hnotesdb` to recognized file extensions
   - `FileNode` gets `is_database: bool` field (or infer from extension in frontend)
   - `.hnotesdb` files appear in the tree with their filename (minus extension) as the display name

5. **Remove `database` frontmatter field** (`src/frontmatter/mod.rs`):
   - Remove `database: Option<String>` from `Frontmatter` struct
   - Remove `X-Database` response header from `get_note` handler
   - Wikilinks handle all database linkage — no frontmatter needed

6. **Write backend tests**:
   - Unit tests for `HnotesDatabase` serialization/deserialization
   - Integration tests for all CRUD endpoints (path-based)
   - Integration tests for creating databases in subfolders
   - Integration tests for listing databases across folder tree
   - Path traversal tests for the new path-based endpoints

7. **Bump backend version** in `Cargo.toml`

### Phase 2: Frontend Rewrite — Path-Based Data Layer + Table View

8. **Update `frontend/src/types/index.ts`**:
   - `HnotesDatabase` interface: type, version, schema, rows, created_at, updated_at
   - `DatabaseSchema` interface: name, columns, default_view, sort, filters
   - `ColumnDef`, `ColumnType`, `DatabaseRow` stay the same
   - Remove `DatabaseData` and `DatabaseResponse` (no longer separate)
   - Add `isHnotesdb(path)` utility: checks for `.hnotesdb` extension

9. **Rewrite database API client** (`frontend/src/api/client.ts`):
   - `createDatabase(name, path?, columns?, root?)` → `HnotesDatabase` — POST with `{ name, path, columns }`
   - `getDatabase(path, root?)` → `HnotesDatabase` — GET `/databases/<path>`
   - `updateDatabase(path, updates, root?)` → `HnotesDatabase` — PUT `/databases/<path>`
   - `deleteDatabase(path, root?)` → void — DELETE `/databases/<path>`
   - `createRow(dbPath, fields?, root?)` → `DatabaseRow` — POST `/databases/<path>/rows`
   - `updateRow(dbPath, rowId, fields, root?)` → `DatabaseRow` — PUT `/databases/<path>/rows/<row_id>`
   - `deleteRow(dbPath, rowId, root?)` → void — DELETE `/databases/<path>/rows/<row_id>`
   - `reorderRows(dbPath, rowIds, root?)` → void — POST `/databases/<path>/reorder`
   - Remove `listDatabases` from client (the file tree IS the listing)

10. **Rewrite database store** (`frontend/src/stores/database.svelte.ts`):
    - Replace UUID-based `databaseId` with `databasePath` (file path like `projects/tracker.hnotesdb`)
    - `loadDatabase(path, root?)` — fetches via `getDatabase(path)`
    - `createDatabase(name, parentPath?, root?)` — creates in target folder, returns created database
    - All row/cell operations use `dbPath` instead of `dbId`
    - `clearDatabase()` on unmount

11. **Update `DatabaseViewer.svelte`**:
    - Props change: `databasePath` instead of `databaseId`
    - All API calls use path instead of UUID
    - Keep existing table/kanban/sort/filter/cell editor logic

12. **Update NoteViewer.svelte**:
    - Remove frontmatter-based database rendering
    - Wikilinks to `.hnotesdb` files are handled by the wikilink click handler (navigates to `/databases/<path>`)

13. **Update router** (`frontend/src/stores/router.svelte.ts`):
    - `currentDatabasePath` instead of `currentDatabaseId`
    - `/databases/*path` route pattern (like notes)
    - `navigateToDatabase(path)` uses the full file path

14. **Update FileTree** (`FileTree.svelte` + `FileTreeNode.svelte`):
    - `.hnotesdb` files show with 🗃️ icon in the file tree
    - Clicking a `.hnotesdb` node calls `navigateToDatabase(path)`
    - "New Database" in root + folder menus creates `.hnotesdb` file in that folder
    - Remove DatabasesList sidebar panel — the file tree IS the listing now
    - Remove `databasesList.svelte.ts` store — not needed with path-based files

15. **Update wikilink resolution** (`wikilinkMark.ts` + `NoteEditor.svelte`):
    - When resolving `[[tracker]]`, check for both `tracker.md` and `tracker.hnotesdb`
    - If target is `.hnotesdb`, call `navigateToDatabase(path)` instead of `navigateToNote(path)`
    - Wikilink click handler checks the target file extension

16. **Update `/database` slash command** (`slashCommandItems.ts`):
    - Creates `.hnotesdb` in the same folder as the current note
    - Inserts `[[database-name]]` wikilink (without extension — extension-agnostic)
    - Navigates to the database viewer

17. **Write frontend tests**
18. **Bump frontend version** in `package.json`

### Phase 3: Kanban View (existing — minimal changes)

The kanban components (KanbanView, KanbanCard, ColumnEditor) stay largely the same.
Only their API calls change from UUID-based to path-based.

19. **Update kanban components for path-based API**
20. **Update kanban drag-and-drop for path-based cell updates**
21. **Write updated kanban tests**

### Phase 4: File Tree Integration

22. **Add `.hnotesdb` file type to file tree**:
    - Backend `build_tree()` includes `.hnotesdb` files
    - `FileNode` indicates `is_database` (or frontend checks extension)
    - 🗃️ icon for database files (different from 📄 for notes)
    - Clicking navigates to `/databases/<path>`
    - Context menu: rename, delete, move (same as notes)

23. **Remove old infrastructure**:
    - Remove `DatabasesList.svelte` sidebar panel (file tree replaces it)
    - Remove `databasesList.svelte.ts` store
    - Remove `X-Database` header handling from note responses
    - Remove `database:` frontmatter field from Frontmatter struct
    - Remove old UUID-based database API endpoints (replaced by path-based)

24. **Update `/database` slash command**:
    - Creates `.hnotesdb` in the current note's folder
    - Inserts `[[name]]` wikilink (extension-agnostic)
    - Navigates to `/databases/<path>`

25. **Write integration tests**
26. **Bump version**

## Acceptance Criteria

### Backend
- [ ] `POST /api/v1/databases` creates a `.hnotesdb` file at the specified folder path
- [ ] `GET /api/v1/databases/*path` returns the database schema + data by file path
- [ ] `PUT /api/v1/databases/*path` updates schema or row data
- [ ] `DELETE /api/v1/databases/*path` deletes the `.hnotesdb` file
- [ ] `POST /api/v1/databases/*path/rows` adds a row
- [ ] `PUT /api/v1/databases/*path/rows/:row_id` updates a row
- [ ] `DELETE /api/v1/databases/*path/rows/:row_id` deletes a row
- [ ] `POST /api/v1/databases/*path/reorder` reorders rows
- [ ] All endpoints support `?root=` for workspace scoping
- [ ] Database files are stored atomically (write-to-temp + rename pattern)
- [ ] `.hnotesdb` files appear in the file tree (not hidden)
- [ ] Creating a database in a subfolder stores it there (e.g., `projects/tracker.hnotesdb`)
- [ ] No `.databases/` hidden directory — databases are regular tree files
- [ ] No `X-Database` frontmatter header — wikilinks handle linkage
- [ ] All existing backend tests pass

### Frontend — File Tree + Navigation
- [ ] `.hnotesdb` files display with 🗃️ icon in the file tree
- [ ] Clicking a `.hnotesdb` file in the tree opens the database viewer
- [ ] `[[database-name]]` wikilinks resolve to `.hnotesdb` files and open the database viewer
- [ ] `/database` slash command creates a `.hnotesdb` file in the current note's folder and inserts a wikilink
- [ ] "New Database" in folder context menus creates the `.hnotesdb` in that folder
- [ ] No sidebar DatabasesList panel — the file tree IS the listing
- [ ] Databases can be renamed and moved in the file tree (like notes)
- [ ] Deleting a `.hnotesdb` file in the tree moves it to trash (like notes)

### Frontend — Table View
- [ ] `DatabaseViewer` renders table view with column headers and data rows
- [ ] Clicking a cell enters inline edit mode with type-appropriate editor
- [ ] All 8 column types render and edit correctly
- [ ] "+ Add Column" button adds a new column with type picker
- [ ] Column header context menu offers Sort, Filter, Rename, Delete
- [ ] "+ New Row" button adds a row with default values

### Frontend — Kanban View
- [ ] View switcher toggles between Table and Kanban views
- [ ] Kanban view groups cards by the first Select/Multi-select column
- [ ] Dragging a card to a different column updates the grouping column value
- [ ] Column picker dropdown allows changing the grouping column

### Cross-Cutting
- [ ] Dark theme has matching overrides for all new CSS custom properties
- [ ] Version bumped in both `Cargo.toml` and `package.json`
- [ ] Documentation updated

## Out of Scope

- Relation columns (linking rows between different databases) — deferred to v2
- Rollup columns (aggregating data from linked databases) — deferred to v2
- Formula columns (computed values) — deferred to v2
- Database templates (pre-built schemas) — deferred to v2
- Import/export of databases (CSV, etc.) — could be added later
- Inline database blocks embedded in note content
- Real-time collaboration / multi-user editing
- Row-level permissions or column-level visibility settings

## Notes

### Migration from old architecture

The previous implementation used:
- Hidden `.databases/` directory with UUID-based filenames
- `DatabaseSchema` + `DatabaseData` as separate JSON files
- UUID-based API endpoints (`/api/v1/databases/:id` where id = `db_<uuid>`)
- `X-Database` frontmatter header for note↔database linkage
- `DatabasesList` sidebar panel for finding databases

All of these are replaced by the new `.hnotesdb` file-based architecture. The migration involves:
- Rewriting backend storage to use path-based `.hnotesdb` files
- Rewriting API handlers to use `*path` wildcard routes
- Updating frontend to use file paths instead of UUIDs
- Removing frontmatter-based database linkage
- Removing sidebar DatabasesList (file tree replaces it)
- Adding `.hnotesdb` support to the file tree (icon, click handler, context menu)

### Why `.hnotesdb` instead of two separate files

Notes are single `.md` files. Databases should follow the same pattern — single `.hnotesdb` file containing schema + data. This makes moving, renaming, and deleting databases as simple as moving a single file. It also means the file tree and wikilink systems work without any special cases.

### Wikilink extension-agnostic resolution

When the user types `[[tracker]]`, the system needs to find a file matching `tracker.md` OR `tracker.hnotesdb`. If both exist, the note (.md) wins because notes are the primary content type. This is handled in the wikilink resolution logic that already searches the file tree for matches.

### Why no DatabasesList sidebar panel

With databases as visible `.hnotesdb` files in the file tree, a separate sidebar panel is redundant. Users find databases by navigating the tree, just like they find notes. This simplifies the UI and reduces code.
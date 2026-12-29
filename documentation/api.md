# API Endpoint Documentation

## Overview

The hnotes backend exposes a REST API for managing markdown notes, folders, and trash operations.

**Base URL**: `http://localhost:9080`

**BREAKING CHANGE (v0.6.0)**: All API endpoints are now prefixed with `/api/v1/` instead of `/api/`. Legacy `/api/...` routes redirect to `/api/v1/...` with 307 Temporary Redirect (preserves HTTP method and body). Clients should update their base URL to `/api/v1/`.

---

## Endpoints

### Health Check

| Method | Path             | Description         |
| ------ | ---------------- | ------------------- |
| GET    | `/api/v1/health` | Server health check (needs sign-in or an API key; `/api/v1/auth/status` doesn't) |

**Response**: `200 OK` — plain text `"OK"`

---

### File Tree

| Method | Path                        | Description                                         |
| ------ | --------------------------- | --------------------------------------------------- |
| GET    | `/api/v1/files`             | Get the full folder/file tree                       |
| GET    | `/api/v1/files?root={path}` | Get the folder/file tree scoped to a workspace root |

**Query Parameters**:

- `root` (optional): A path (relative or absolute) to scope the tree to. For workspaces with absolute `root_path`, pass the absolute path (e.g., `?root=/home/user/MyNotes`). For relative paths (backward compat), scopes within the `data_dir`. If the specified directory does not exist and is relative, it is auto-created and an empty tree is returned. Absolute paths that don't exist return 400.

**Response**: `200 OK`

```json
[
  {
    "name": "folder",
    "path": "folder",
    "is_dir": true,
    "modified": 1712851200,
    "created": 1712851000,
    "size": null,
    "overview_path": "folder/.folder.md",
    "children": [
      {
        "name": "note.md",
        "path": "folder/note.md",
        "is_dir": false,
        "modified": 1712851200,
        "created": 1712851000,
        "size": 15,
        "children": null
      }
    ]
  }
]
```

**What's listed**: folders, notes (`.md`), databases (`.hnotesdb`), whiteboards, written notes (`.wnote`) and PDFs, each with its `is_*` flag. A note with two headings or more also has `has_headings: true`. Names starting with `.` and symlinks are skipped. Files of a type a plugin enabled in this workspace opens (manifest `client.viewers`, e.g. `.stl`) are listed too, with no flag; the app opens them at `/files/<path>`.

**Scoped Tree Example** (`GET /api/v1/files?root=Documents`):

```json
[
  {
    "name": "readme.md",
    "path": "readme.md",
    "is_dir": false,
    "modified": 1712851200,
    "created": 1712851000,
    "size": 5,
    "children": null
  },
  {
    "name": "projects",
    "path": "projects",
    "is_dir": true,
    "modified": 1712851200,
    "created": 1712851000,
    "size": null,
    "overview_path": "projects/.projects.md",
    "children": [
      {
        "name": "notes.md",
        "path": "projects/notes.md",
        "is_dir": false,
        "modified": 1712851200,
        "created": 1712851000,
        "size": 12,
        "children": null
      }
    ]
  }
]
```

**Field Descriptions**:

- `modified` (number | null): Last modification time as Unix epoch seconds. `null` if unavailable.
- `created` (number | null): Creation (birth) time as Unix epoch seconds. `null` if unavailable (not all platforms support birth time).
- `size` (number | null): File size in bytes. `null` for directories (directories don't have meaningful size).
- `overview_path` (string | null): **Directory nodes only.** Path to the folder's overview note (e.g., `"projects/.projects.md"`). Set when the folder contains a `.<foldername>.md` file; `null` or absent otherwise. Overview notes are hidden from the `children` array — they are represented exclusively via this field. The overview note can be read and edited like any other note via `GET /api/v1/notes/<overview_path>` and `PUT /api/v1/notes/<overview_path>`.

**Dot File/Directory Hiding** (v0.10.0): The file tree API never returns entries whose names start with a dot (`.`). This includes `.trash`, `.assets`, `.icons.json`, `.obsidian`, overview notes (e.g., `.projects.md`), and any other dot-prefixed files or directories at any depth. Dot-prefixed files are still accessible via the note API (`GET /api/v1/notes/.hidden.md`) — they are simply hidden from the tree listing. This filter applies to both unscoped and scoped (`?root=`) tree queries.

**Errors**:

- `400 Bad Request` — The specified `root` is outside the data directory (path traversal) or is an absolute path
- `500 Internal Server Error`

---

### Read Note (Streaming)

| Method | Path                              | Description                               |
| ------ | --------------------------------- | ----------------------------------------- |
| GET    | `/api/v1/notes/*path`             | Stream a note's markdown content directly |
| GET    | `/api/v1/notes/*path?root={path}` | Stream a note scoped to a workspace root  |

**Path Parameters**: `path` — relative path from the effective root (workspace root or data_dir)

**Query Parameters**:

- `root` (optional): Absolute or relative path to resolve the note against. When `root` is absolute, the note path is resolved directly against it (e.g., `GET /notes/my-note.md?root=/home/user/MyNotes`). Without `root`, resolved against the `data_dir`.

**Response**: `200 OK`

- **Content-Type**: `text/markdown; charset=utf-8`
- **X-Modified-Time**: Unix epoch seconds (e.g., `1712851200`) — last modification time for optimistic concurrency
- **Last-Modified**: HTTP-date per RFC 7232 (e.g., `Thu, 11 Apr 2024 12:00:00 GMT`) — standard HTTP modification time
- **Content-Length**: Body size in bytes (e.g., `15`) — allows clients to show progress
- **Body**: Raw markdown content streamed directly from the filesystem

Example response headers:

```
Content-Type: text/markdown; charset=utf-8
X-Modified-Time: 1712851200
Last-Modified: Thu, 11 Apr 2024 12:00:00 GMT
Content-Length: 15
```

Example response body:

```markdown
# My Note

Hello world
```

**Key benefits of streaming**:

- Minimal memory overhead — file content is streamed directly without buffering the entire file
- `X-Modified-Time` header provides modification time for optimistic concurrency control in subsequent PUT requests
- `Last-Modified` header provides RFC 7232-compliant modification time for HTTP caching
- `Content-Length` header enables client-side progress indication
- `X-Banner` header provides banner image path from frontmatter (omitted if no banner)
- Raw markdown response eliminates JSON serialization overhead

**Errors**:

- `404 Not Found` — Note does not exist
- `403 Forbidden` — Permission denied
- `500 Internal Server Error`

---

### Create Note or Folder

| Method | Path                        | Description                              |
| ------ | --------------------------- | ---------------------------------------- |
| POST   | `/api/v1/notes`             | Create a new note or folder              |
| POST   | `/api/v1/notes?root={path}` | Create a note scoped to a workspace root |

**Query Parameters**:

- `root` (optional): Absolute or relative path to resolve the created note against. Required for workspace-scoped creates.

**Request Body**:

```json
{
  "path": "folder/new-note.md",
  "content": "Optional initial content",
  "is_folder": false
}
```

- `path` (required): Relative path from the effective root
- `content` (optional): Initial content for notes (ignored for folders). Must not contain null bytes (`\0`).
- `is_folder` (optional, default `false`): Create a folder instead of a note

**Folder Overview Notes**: When creating a folder with `is_folder: true`, the server automatically creates an empty overview note inside the folder. The overview note follows the naming convention `.<foldername>.md` (e.g., creating folder `projects` also creates `projects/.projects.md`). This overview note can be read and edited like any other note. If the overview note file already exists, it is not overwritten.

**Response**: `201 Created`

```json
{
  "path": "folder/new-note.md"
}
```

- `400 Bad Request` — Invalid path, content contains null bytes, or parent directory does not exist
- `409 Conflict` — Path already exists
- `500 Internal Server Error`

---

### Update Note

| Method | Path                              | Description                              |
| ------ | --------------------------------- | ---------------------------------------- |
| PUT    | `/api/v1/notes/*path`             | Update a note's content                  |
| PUT    | `/api/v1/notes/*path?root={path}` | Update a note scoped to a workspace root |

**Path Parameters**: `path` — relative path from the effective root (workspace root or data_dir)

**Query Parameters**:

- `root` (optional): Absolute or relative path to resolve the note against.

**Request Body**:

```json
{
  "content": "Updated content",
  "expected_modified": 1712851200
}
```

- `content` (required): The new markdown content. Must not contain null bytes (`\0`).
- `expected_modified` (optional): Unix epoch seconds for optimistic concurrency. If provided, the write will fail if the file was modified after this timestamp.

**Response**: `200 OK`

```json
{
  "path": "folder/note.md",
  "modified": 1712851300
}
```

- `path`: The relative path of the updated note.
- `modified`: The modification time as Unix epoch seconds after the write. Use this value as `expected_modified` in subsequent PUT requests for optimistic concurrency control.

**Errors**:

- `400 Bad Request` — Content contains null bytes
- `404 Not Found` — Note does not exist
- `409 Conflict` — Write conflict (file modified since last read)
- `500 Internal Server Error`

---

### Delete Note (Move to Trash)

| Method | Path                              | Description                                     |
| ------ | --------------------------------- | ----------------------------------------------- |
| DELETE | `/api/v1/notes/*path`             | Move a note or folder to trash                  |
| DELETE | `/api/v1/notes/*path?root={path}` | Move a note scoped to a workspace root to trash |

**Path Parameters**: `path` — relative path from the effective root

**Query Parameters**:

- `root` (optional): Absolute or relative path to resolve the note against.

**Response**: `200 OK`

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "original_path": "folder/note.md",
  "is_dir": false,
  "deleted_at": "2026-04-11T17:00:00+00:00"
}
```

**Errors**:

- `403 Forbidden` — Attempted to delete inside trash directory
- `404 Not Found` — Path does not exist
- `500 Internal Server Error`

---

### Move or Rename Note/Folder

| Method | Path                             | Description                     |
| ------ | -------------------------------- | ------------------------------- |
| PUT    | `/api/v1/notes/move`             | Move or rename a note or folder. A file keeps its extension whatever `new_path` ends in; a PDF's annotations move with it. `[[links]]` to it are updated in other notes, PDF comments and note-link database cells, and so are paths in `query` blocks |
| PUT    | `/api/v1/notes/move?root={path}` | Move scoped to a workspace root |

**Query Parameters**:

- `root` (optional): Absolute or relative path to resolve both paths against.

**Request Body**:

```json
{
  "old_path": "folder/old-name.md",
  "new_path": "folder/new-name.md"
}
```

- `old_path` (required): Current relative path from the effective root
- `new_path` (required): New relative path from the effective root

Both paths are validated: they must be non-empty and must not contain null bytes.
Path traversal attempts (e.g., `../`) are blocked by the storage layer's path sanitization.
A file keeps its own extension, whatever `new_path` ends in.
Directories are moved as-is without extension modification.

**Response**: `200 OK`

```json
{
  "path": "folder/new-name.md",
  "links_updated": ["Plans.md", "Jobs.hnotesdb"],
  "links_broken": []
}
```

`links_updated` lists the notes, databases and PDFs whose links were pointed at the new path. `links_broken` lists those left with a link that worked before and no longer does, for example because the new name contains `#`, `|` or `]`.

**Errors**:

- `400 Bad Request` — Empty or invalid path
- `403 Forbidden` — Path traversal attempt
- `404 Not Found` — Source path does not exist
- `409 Conflict` — Destination path already exists
- `500 Internal Server Error`

---

### List Trash

| Method | Path            | Description                 |
| ------ | --------------- | --------------------------- |
| GET    | `/api/v1/trash` | List all items in the trash |

**Response**: `200 OK`

```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "original_path": "folder/note.md",
    "is_dir": false,
    "deleted_at": "2026-04-11T17:00:00+00:00"
  }
]
```

**Error**: `500 Internal Server Error`

---

### Restore from Trash

| Method | Path                    | Description                |
| ------ | ----------------------- | -------------------------- |
| POST   | `/api/v1/trash/restore` | Restore an item from trash |

**Request Body**:

```json
{
  "trash_id": "550e8400-e29b-41d4-a716-446655440000",
  "target_path": "folder/note-restored.md"
}
```

- `trash_id` (required): The trash entry ID to restore
- `target_path` (optional): Custom restore path. If omitted, restores to original path.

**Response**: `200 OK`

```json
{
  "path": "folder/note-restored.md"
}
```

**Errors**:

- `404 Not Found` — Invalid trash ID or trashed item missing on disk
- `409 Conflict` — Destination path already exists
- `500 Internal Server Error`

---

### Empty Trash

| Method | Path                  | Description                           |
| ------ | --------------------- | ------------------------------------- |
| DELETE | `/api/v1/trash/empty` | Permanently delete all trash contents |

**Response**: `204 No Content`

**Error**: `500 Internal Server Error`

---

### Folder Overview

**GET** `/api/v1/folder-overview?path=<folder>&root=<workspace root>&skip_archived_tasks=<bool>&task_folders=<folders>&skip_task_folders=<folders>`

Live statistics for a folder's overview page. Computed on each request; nothing is written. `path` is workspace-relative; empty or absent means the workspace root. Hidden (dot-prefixed) files and folders, including overview notes, are not counted.

```json
{
  "folder": "Projects",
  "name": "Projects",
  "counts": { "notes": 7, "databases": 1, "whiteboards": 0, "written_notes": 0, "pdfs": 0 },
  "last_modified": 1797532749000,
  "recent": [{ "path": "Projects/Active/Desk lamp/Parts.md", "name": "Parts", "modified": 1797532749000 }],
  "subfolders": [{ "name": "Active", "path": "Projects/Active", "notes": 2, "last_modified": 1797532749000, "overview_path": "Projects/Active/.Active.md", "open_tasks": 3 }],
  "databases": [{ "name": "task", "path": "Projects/Active/Walnut box/task.hnotesdb", "rows": 0 }],
  "tasks": { "open": 4, "done": 1, "open_items": [
    { "path": "Projects/Active/Walnut box/task.hnotesdb", "text": "Glue up", "source": "database", "row_id": "row_1f…", "status": "In Progress", "due": "2026-12-19" },
    { "path": "Projects/Active/Desk lamp/Parts.md", "text": "Order LED strip", "source": "markdown", "line_number": 3 }
  ] }
}
```

- `counts`, `databases` and `tasks` cover everything below the folder, recursively. `subfolders` lists only the immediate subfolders, each with a recursive note count and its recursive count of open tasks (`open_tasks`; tasks directly in the folder itself belong to no subfolder).
- `recent`: at most 8 notes, newest first.
- Tasks are markdown checkboxes (from the §53 task index) and open rows of **task databases**: databases with a select column (the one named `Status`, else the first) whose options include `Done`, `Complete`, `Completed`, `Finished`, `Cancelled`/`Canceled` or `Won't do` (any case). A row is open unless its status is one of those; rows with no status are open. Rows with an empty title are blank rows, not tasks, and are skipped. The title is the text column named `Task`/`Name`/`Title` (else the first text column); `due` is the first date column.
- `tasks.open_items`: at most 10 open tasks. Database tasks overdue or due within 7 days come first, soonest first; then everything else, most recently changed first (the note's or the row's last change). `tasks.open` and `tasks.done` are full counts. Markdown items carry `line_number`; database items carry `row_id`, and `status`/`due` when set.
- Task filters, used by the Today page. They only filter tasks; files, notes and databases are always counted and listed.
  - `skip_archived_tasks=true` leaves out tasks under any folder named `Archived` (any case, any depth).
  - `task_folders` keeps only tasks under the listed folders.
  - `skip_task_folders` leaves out tasks under the listed folders.
  - Lists are newline-separated workspace-relative folder paths (`%0A` in the URL). A folder matches itself and everything inside it, not siblings that share a prefix (`Projects/Active` doesn't match `Projects/Activeish`).
- Times are Unix milliseconds. `rows` is `null` when a database file can't be read.
- Errors: `404` when the folder doesn't exist or is a file; `400`/`403` for a path outside the workspace.

#### POST /api/v1/database-tasks/done

Ticks a task-database row done from a task list (Today, folder pages): sets its status column to the done option (`Done` if there is one, else the first done option). `{ "path": "Projects/Lamp/task.hnotesdb", "row_id": "row_…" }`, plus optional `"done": false` (the first open option instead) or `"status": "In Progress"` (that option exactly, e.g. to undo). Responds `{ "status": "Done", "previous": "In Progress" }` (`previous` is `null` when the cell was empty). Errors: `400` not a task database or not an option; `404` no such row or database.

### MCP

**POST** `/api/v1/mcp?workspace=<name or id>`

Model Context Protocol server for AI apps, over Streamable HTTP (stateless JSON-RPC; `GET` → 405). Needs `Authorization: Bearer <key>` with `read` permission, unlike other POSTs, which need `write`; a session cookie alone gets `401`. Read tools: `search_notes`, `read_note`, `list_folder`, `list_tags`, `notes_with_tag`, `open_tasks`, `read_database`, `query`, `related_notes`. With a key that also has `write`: `create_note`, `append_to_note`, `edit_note`, `add_task`, `set_task_done`, `add_database_row`, `update_database_row`, `delete_database_rows`, `create_database`, `add_database_column`, `add_select_options`, `log_to_project`, `move_to_trash` (one file at a time, never a folder; nothing moves, renames or deletes for good). See "Connecting AI apps (MCP)" in hnotes Docs.

### System

| Method | Path                              | Description                                       |
| ------ | --------------------------------- | ------------------------------------------------- |
| GET    | `/api/v1/system/list-directory`   | List a directory on the backend's filesystem      |
| POST   | `/api/v1/system/create-directory` | Create a subdirectory on the backend's filesystem |
| GET    | `/api/v1/system/storage-check`    | Whether a folder outlasts the server's container  |
| GET    | `/api/v1/version`                 | Get the backend's compiled version                |

These endpoints replaced the legacy `POST /api/v1/system/pick-directory` (the native OS folder picker via `rfd`), which was removed because it only worked when the backend and browser ran on the same machine. The frontend now ships an in-app `DirectoryBrowserModal.svelte` that walks the backend's filesystem over these two HTTP endpoints — see `documentation/` (or `frontend/context.md` → Workspace Architecture) for the UI side.

#### `GET /api/v1/system/list-directory`

**Query**: `?path=<absolute_path>` (optional; defaults to the data folder when the server runs in a container with a volume on it, otherwise to the backend process's `$HOME`, or `/` if unset)

Returns the entries of a directory on the backend's filesystem so the browser can render a navigation UI. Entries are sorted directories-first, then case-insensitive alphabetical.

**Response**: `200 OK`

```json
{
  "path": "/home/user/MyNotes",
  "parent": "/home/user",
  "entries": [
    { "name": "subfolder", "is_dir": true },
    { "name": "readme.md", "is_dir": false }
  ]
}
```

- `path` (string): Canonical absolute path of the directory that was listed.
- `parent` (string | null): Parent directory, or `null` when the listed path is the filesystem root.
- `entries` (array): `{ name: string, is_dir: boolean }`.

**Errors**:

- `400 Bad Request` — path is not a directory (`InvalidInput`).
- `404 Not Found` — path does not exist.
- `500 Internal Server Error` — filesystem error.

#### `GET /api/v1/system/storage-check`

**Query**: `?path=<absolute_path>` (the folder may not exist yet)

```json
{ "kept": false, "data_dir": "/home/hnotes/data", "data_dir_kept": true }
```

- `kept` (boolean): `false` when the server runs in a Podman, Docker or Kubernetes container and the folder isn't on a mapped volume or folder, so its files are lost when the container is replaced. A volume without a name counts as not mapped.
- `data_dir` (string): The server's data folder.
- `data_dir_kept` (boolean): The same for the data folder.

#### `POST /api/v1/system/create-directory`

Creates `<parent>/<name>` on the backend's filesystem. `name` must be a single path segment — slashes, `..`, and empty/whitespace are rejected so the request can't traverse outside the parent the caller chose.

**Request body**:

```json
{ "parent": "/home/user/MyNotes", "name": "new-folder" }
```

**Response**: `200 OK`

```json
{ "path": "/home/user/MyNotes/new-folder" }
```

- `path` (string): Canonical absolute path of the newly created directory.

**Errors**:

- `400 Bad Request` — `name` contains a path separator, `..`, or is empty/whitespace.
- `404 Not Found` — `parent` does not exist.
- `409 Conflict` — target already exists.
- `500 Internal Server Error` — filesystem error.

#### `GET /api/v1/version`

**Response**: `200 OK`

```json
{ "version": "0.28.1" }
```

- `version` (string): The backend's compiled version (from `Cargo.toml`).

---

### Tags

| Method | Path                 | Description                             |
| ------ | -------------------- | --------------------------------------- |
| GET    | `/api/v1/tags`       | List all unique tags with note counts   |
| GET    | `/api/v1/tags?root=` | Workspace-scoped tag listing            |
| GET    | `/api/v1/tags/{tag}` | Get all notes containing a specific tag |

#### GET /api/v1/tags

Returns all unique tags sorted by note count descending (then alphabetically for ties).

**Response**: `200 OK`

```json
[
  { "tag": "rust", "count": 5 },
  { "tag": "programming", "count": 3 },
  { "tag": "notes", "count": 1 }
]
```

**Fields**:

- `tag` (string): Tag name without `#` prefix
- `count` (number): Number of notes containing this tag

#### GET /api/v1/tags/{tag}

Returns all notes containing a specific tag.

**Response**: `200 OK`

```json
[{ "path": "notes/rust_basics.md", "title": "rust basics" }]
```

**Fields**:

- `path` (string): Relative path to the note file
- `title` (string): Human-readable title derived from filename

**Error Responses**:

- `400 Bad Request` — Tag name is empty or whitespace-only

**Tag Extraction Rules**:

- Tags are extracted exclusively from the `tags:` field in YAML frontmatter (e.g., `tags: [design, ideas]`).
- Inline `#tag` syntax in note content is treated as plain text — not parsed, not indexed, not rendered as tag badges.
- Tags are stored in the in-memory tag index on create/update/delete/move.
- The tag index is rebuilt from all workspace roots + data directory on server startup.
- Tag names are case-sensitive. Leading `#` is not stored or expected.
- Empty tag names are ignored.

### Search

| Method | Path                             | Description                       |
| ------ | -------------------------------- | --------------------------------- |
| GET    | `/api/v1/search?q=<query>`       | Full-text search across all notes |
| GET    | `/api/v1/search?q=<query>&root=` | Workspace-scoped full-text search |
| POST   | `/api/v1/index/rebuild?root=`    | Rebuild the workspace's tag, search and task indexes from disk |

**Query Parameters**:

- `q` (required): Search query string. Empty query returns 400 Bad Request.
- `root` (optional): Workspace root path for scoping results.

**Response** (200 OK):

```json
{
  "results": [
    {
      "path": "projects/search.md",
      "title": "search",
      "snippet": "...full-text <mark>search</mark> index for all notes...",
      "score": 3.54
    }
  ]
}
```

- Results are ranked by Tantivy relevance score, limited to top 50.
- Snippets contain `<mark>` tags for highlighted match terms (max ~200 chars).
- Empty `q` returns 400 Bad Request. No matches returns 200 with `"results": []`.

See `documentation/search_api.md` for full details.

**Rebuilding the indexes** (backend 0.59+): `POST /api/v1/index/rebuild?root=<workspace root>` re-reads every note of the workspace into the tag index, the search index and the task list, and drops notes whose file no longer exists. It answers when done:

```json
{ "scanned": 412, "updated": 412, "removed": 3 }
```

`scanned` is the notes found on disk, `updated` the notes re-read, `removed` the notes dropped. Semantic search has its own reindex (`POST /api/v1/embeddings/reindex`). hnotes already re-indexes after a git pull or restore, and on startup for notes changed while it was stopped; use this after editing notes outside hnotes while it runs. Needs a read+write API key.

### Import

| Method | Path                   | Description                         |
| ------ | ---------------------- | ----------------------------------- |
| POST   | `/api/v1/notes/import` | Import files/folders into workspace |

**Request**: `multipart/form-data` with `files[]` (multiple files) and `target_path` (target folder).

**Response** (200 OK):

```json
{
  "imported": [
    { "original": "notes.md", "actual": "notes.md", "type": "file" }
  ],
  "failed": [{ "name": "bad.file", "error": "Invalid file type" }]
}
```

- Name collisions are auto-resolved by appending `-2`, `-3`, etc.
- `target_path` must be an existing directory (returns 404 if not found).
- Path traversal in filenames is rejected with 400.

See `documentation/import_api.md` for full details.

### Incoming links

`GET /api/v1/links/incoming?path=<file>&root=<optional>` lists the notes, databases and PDFs (in their comments) with a link that opens the file, sorted by path. Links in code, and the file's links to itself, are left out.

```json
[{ "path": "Plans.md", "text": "Wire up the desk lamp" }]
```

`text` is the line with the link, or the first text of the database row.

### Batch Operations

| Method | Path                  | Description                     |
| ------ | --------------------- | ------------------------------- |
| POST   | `/api/v1/batch/trash` | Move multiple items to trash    |
| POST   | `/api/v1/batch/move`  | Move multiple items to a folder |

**Batch Trash Request**: `{"paths": ["note1.md", "folder/note2.md"], "root": "<optional>"}`

**Batch Move Request**: `{"paths": ["note1.md", "folder/note2.md"], "destination": "target/", "root": "<optional>"}`

**Response** (200 OK):

```json
{
  "succeeded": ["note1.md"],
  "failed": [{ "path": "nonexistent.md", "error": "Not found" }],
  "links_updated": ["Plans.md"],
  "links_broken": []
}
```

Best-effort: all items are processed, succeeded and failed reported separately.

See `documentation/batch_operations_api.md` for full details.

### Assets

| Method | Path                    | Description                 |
| ------ | ----------------------- | --------------------------- |
| GET    | `/api/v1/assets/*path`  | Serve an image asset        |
| POST   | `/api/v1/assets/upload` | Upload an image asset       |
| GET    | `/api/v1/assets/list`   | List available image assets |

**Upload**: `multipart/form-data` with `file` field. Returns `{"path": ".assets/images/filename.png"}`.

**List**: Returns `{"assets": [{"name": "image.png", "path": ".assets/images/image.png", "size": 12345}]}`.

Assets are stored in `.assets/images/` under the workspace root. Valid image types: jpeg, png, gif, webp, svg.

### Themes

| Method | Path                    | Description               |
| ------ | ----------------------- | ------------------------- |
| GET    | `/api/v1/themes`        | List all custom themes    |
| POST   | `/api/v1/themes`        | Create a new custom theme |
| GET    | `/api/v1/themes/active` | Get the active theme      |
| PUT    | `/api/v1/themes/active` | Set the active theme      |
| GET    | `/api/v1/themes/:id`    | Get a specific theme      |
| PUT    | `/api/v1/themes/:id`    | Update a theme            |
| DELETE | `/api/v1/themes/:id`    | Delete a theme            |
| PUT    | `/api/v1/themes/scope`  | Set whether the theme is global or per workspace |
| PUT    | `/api/v1/themes/preferred` | Set the light and dark themes the day/night button swaps between |

**Create**: `{"name": "Ocean", "light": {"--color-text-primary": "#006064"}, "dark": {...}}`. Returns `201` with the theme and its `id`. `light` and `dark` map CSS custom properties to values; every key must start with `--`. Names must be unique, ignoring case (`409`). **Update** takes any of the same fields. **List** returns `id`, `name`, `light_count` and `dark_count` only.

**Active theme**: `{"theme_id": "<id or null>", "mode": "almanac-night"}`. `theme_id: null` means no custom theme. `mode` is one of the built-in themes: `light`, `dark`, `peaches`, `midnight-mint`, `ancient-bronze`, `concrete-mahogany`, `almanac-day`, `almanac-night`. An unknown `theme_id` returns `404`. All three `active`, `scope` and `preferred` endpoints return the full state: `theme_id`, `mode`, `scope`, `preferred_light`, `preferred_dark`.

**Scope**: `{"scope": "global"}` or `{"scope": "per-workspace"}`. **Preferred**: `{"light": "<mode>", "dark": "<mode>"}`, each optional.

Custom themes are stored in `themes.json` and the active theme in `active_theme.json`, both in the data directory. Built-in themes live in the frontend (`frontend/src/styles/theme.css`). User guide: "Themes" in hnotes Docs.

### Workspaces

| Method | Path                        | Description              |
| ------ | --------------------------- | ------------------------ |
| GET    | `/api/v1/workspaces`        | List all workspaces      |
| POST   | `/api/v1/workspaces`        | Create a new workspace (`starter_folders: true` adds Inbox / Projects / Journal / Learning to an empty folder) |
| GET    | `/api/v1/workspaces/active` | Get the active workspace |
| PUT    | `/api/v1/workspaces/active` | Set the active workspace |
| PUT    | `/api/v1/workspaces/:id`    | Update a workspace       |
| DELETE | `/api/v1/workspaces/:id`    | Delete a workspace       |

**Create**: `{"name": "Personal", "root_path": "/home/user/MyNotes", "settings": {}, "initialize": true, "starter_folders": true}`. Only `name` and `root_path` are required.

- `root_path` must be absolute and exist, and can't be inside or contain another workspace's root (`400`). Names must be unique, ignoring case (`409`).
- `initialize` (default `false`): a folder with no `.hnotes-workspace` marker is refused with `400` and code `MARKER_MISSING` unless this is `true`, which writes the marker.
- `starter_folders`: a folder that already has visible files is left alone. The response's `starter_folders` says whether they were added; it is absent when not asked for.

**Response**: `id`, `name`, `root_path`, `settings` (a flat string map), `created_at` (Unix seconds), `open_tabs`, `active_tab`.

**Update** takes any of `name`, `root_path`, `initialize`, `settings`, `open_tabs` and `active_tab`. `settings` is replaced as a whole. For `open_tabs` and `active_tab`, `null` clears the value and leaving the field out keeps it.

**Delete** never deletes files on disk, and clears the active workspace if it was that one. **Active workspace**: `{"workspace_id": "<id>"}`; `GET` returns `404` when none is set.

Workspaces are stored in `.workspaces.json` in the data directory. User guide: "Workspaces" in hnotes Docs.

### Workspace Settings Documents

| Method | Path                                    | Description                              |
| ------ | --------------------------------------- | ---------------------------------------- |
| GET    | `/api/v1/workspace-config?root=`        | Every settings document, keyed by name   |
| PUT    | `/api/v1/workspace-config/:name?root=`  | Replace one document (returns `204`)     |

The user's own settings, one JSON document per group, stored in the workspace at `<root>/.hnotes/config/<name>.json` so they travel with it and are tracked by git. Names are lowercase letters, digits and dashes, up to 64 characters. The backend stores the JSON as is; the frontend owns each shape (`registerConfigBinding` in `@stores/workspaceConfig.svelte`).

### Plugin Endpoints

The hnotes backend dispatches HTTP requests to enabled plugins. Plugins declare their endpoints in their manifest's `server.endpoints` array; the dispatcher returns 404 for any undeclared path. Reserved paths (`enable`, `disable`, `settings`, `client`) win in axum's matcher and never reach the plugin dispatch handler.

| Method | Path                                   | Description                                                           |
| ------ | -------------------------------------- | --------------------------------------------------------------------- |
| POST   | `/api/v1/plugins`                      | Upload a plugin `.zip` (manifest + WASM + HTML views); updates it if installed |
| GET    | `/api/v1/plugins`                      | List installed plugins (`enabled` = in this workspace)                |
| GET    | `/api/v1/plugins/:id`                  | Get plugin detail (this workspace's settings + `secrets_set`)         |
| PUT    | `/api/v1/plugins/:id/enable`           | Enable a plugin in this workspace                                     |
| PUT    | `/api/v1/plugins/:id/disable`          | Disable a plugin in this workspace                                    |
| DELETE | `/api/v1/plugins/:id`                  | Delete a plugin (from the server, with its saved secrets)             |
| GET    | `/api/v1/plugins/:id/settings`         | Read this workspace's settings (JSON object, secrets left out)        |
| PUT    | `/api/v1/plugins/:id/settings`         | Update this workspace's settings and secrets                          |
| GET    | `/api/v1/plugins/:id/client/*filename` | Serve one of the plugin's declared HTML views, sandboxed (§81)        |
| ANY    | `/api/v1/plugins/:id/*endpoint_path`   | Call the plugin's WASM (`hnotes_handle`) for a declared endpoint      |

**Install and update (§82).** Upload answers `201` with the plugin summary for a new plugin and `200` when a plugin with that `id` was installed: it is replaced in place, keeping its settings, secrets and data (if the new version fails any check, the installed one is kept). A plugin with a server part must declare host interface 1 (`"server": { "wasm": …, "interface": 1, … }`) and its WASM must import only `hnotes_v1` host functions this server has and export `memory`, `hnotes_alloc` and `hnotes_handle`; otherwise `400` with the reason. A plugin installed before §82 is still listed, with `legacy_server: true`, but isn't run: calling it is `409` ("needs an update"). The host interface itself is in `plugin_guide.md`.

**Per workspace (§79).** A plugin is installed once for the server, but enabled and configured per workspace. Every route above takes `?root=<absolute-workspace-path>` (default: the data root). Enabled state and settings are stored in the workspace at `.hnotes/config/plugins.json` (git-tracked).

**Secrets.** A manifest setting with `"secret": true` (API keys, tokens) is kept on the server, encrypted, never in the workspace or git, and never returned. Keys `<key>:<suffix>` are items of a secret setting (e.g. one key per printer: `printer_key:<id>`). `GET /plugins/:id` lists the saved names in `secrets_set`. Settings update body:

```json
{ "settings": { "db_path": "prints" },
  "secrets": { "api_key": "new value", "printer_key:p2": null } }
```

A string sets a secret, `null` clears it. A secret key sent inside `settings` is stored as a secret (an empty value keeps the saved one). Naming a non-secret setting in `secrets` is `400`. The plugin reads its settings, secrets included, with the `settings` host function.

**List settings (§81).** A setting of `"type": "list"` has `fields` (string, number, boolean or select; any may be `secret`). Its value is a JSON array string of items, each with an `id` chosen by the client (no `:`), e.g. `"[{\"id\":\"p1\",\"name\":\"Voron\"}]"`. A secret field of an item is the secret `<list>.<field>:<item id>` (`"secrets": { "printers.api_key:p1": "…" }`); putting it inside the list is `400`. When a list is saved, the secrets of items no longer in it are deleted. The plugin sees each item with its secret fields filled in.

**Client model A (§81).** Plugins don't run JavaScript in the hnotes page. The manifest's `client` block declares what the plugin adds, and hnotes runs it:

```json
"client": {
  "slash_commands": [{ "id": "stamp", "label": "Stamp", "description": "…", "icon": "🧪", "endpoint": "command" }],
  "commands":       [{ "id": "sync", "title": "Printers: sync now", "endpoint": "poll" }],
  "fences":         [{ "language": "chart2", "endpoint": "render" },
                     { "language": "cutlist", "view": "views/cutlist.html" }],
  "settings_view":  "views/settings.html"
}
```

Every `endpoint` must be listed in `server.endpoints` (which can't use `settings`, `client`, `enable` or `disable`). A fence has exactly one of `endpoint` or `view`, and can't be `query` or `mermaid`. Views are `.html` files in the zip. A manifest with the old `client.js` is refused at install; a plugin installed before §81 still loads (its server part runs) but its client part is ignored and it is reported with `legacy_client: true`.

The app POSTs JSON to the declared endpoint, with `kind` first:

| `kind` | Body | Reply |
|---|---|---|
| `slash`, `command` | `command`, `note_path`, `selection` | `{ "insert": "markdown", "message": "…", "open": "path/note.md" }`, any of them; plain text is shown as a message |
| `fence` | `language`, `source`, `note_path` | `{ "html": "…" }`, `{ "svg": "…" }` or `{ "error": "…" }`; the markup is cleaned (no scripts, handlers, style sheets, frames, forms, or outside sources except `data:` images) |
| `view` | `view`, `data` (and `language`, `note_path` for a fence view) | anything; handed back to the view (parsed if JSON) |

**Views (§81).** `GET /plugins/:id/client/<view path>` serves only declared views, as `text/html` with `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; …; frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`. The app shows a view in `<iframe sandbox="allow-scripts">`, so it has no cookies, storage or access to the page, and can't load or fetch anything: a view is one self-contained HTML file. It talks to hnotes with `parent.postMessage({ hnotes: 1, type, id?, … }, '*')`; requests with an `id` are answered with `{ hnotes: 1, type: "reply", id, ok, result | error }`.

| `type` | Fields | Notes |
|---|---|---|
| `ready` | | hnotes replies `{ type: "init", context }`: `kind` (`fence`/`settings`), `plugin`, `theme` (CSS custom properties), and for a fence `language`, `source`, `note_path` |
| `resize` | `height` | 40–2000 px |
| `call` | `endpoint`, `data` | one of the plugin's declared endpoints; ≤ 256 KB; ≤ 4 at once |
| `getSettings` | | settings view only: `{ settings, secrets_set }` (saved values or defaults; never secret values) |
| `saveSettings` | `settings`, `secrets` | settings view only; same rules as `PUT /settings` |
| `openNote` | `path` | a workspace-relative note path |
| `notify` | `message` | a short toast |

A fence view is sent `{ type: "update", source }` when the fence text changes. If a view navigates its frame away, hnotes closes it.

**Limits (§80).** Each plugin call (endpoint, scheduled tick or event) runs with:

- 1 billion units of fuel for its own instructions;
- 256 MiB of linear memory;
- at most 10,000 host-function calls, 64 HTTP requests and 120 seconds of wall-clock time. After that, host functions return `-4`.

Files, HTTP bodies and plugin answers are limited to 32 MiB each (`-6` past that).

`http_fetch` re-checks every redirect (at most 5) against the plugin's permissions. Without `local_http_fetch`, a host name that resolves to a loopback, private or link-local address is refused, as is an IPv4 address written in IPv6 form (`[::ffff:127.0.0.1]`).

**Events (§80).** A plugin with `subscribe_events` is called with trigger `event` (method `EVENT`, the event JSON as the body) for writes in each workspace it is enabled in, whatever made the change: the app, MCP, AI chat, batch actions, trash restore, templates, import, git, or another plugin.

| `type` | Fields |
|---|---|
| `note.created`, `note.saved` | `path`, `content` |
| `note.deleted` | `path` |
| `note.renamed` | `path`, `old_path` |
| `database.row_created`, `database.row_updated` | `path` (the `.hnotesdb`), `row_id`, `row` |
| `database.row_deleted` | `path`, `row_id` |
| `workspace.changed` | none: many files changed at once (git pull or restore), so rescan |

`source` is set when the change didn't come from the app: `mcp`, `ai`, `git` or `plugin:<id>`. A plugin is not sent events for its own writes, and writes made while handling an event raise no events.

The plugin dispatch route is the only one that does not have a fixed shape — `endpoint_path` is anything the plugin declared in its manifest. The plugin is given an envelope `{ "interface": 1, "plugin", "trigger": "http", "method", "path", "body" }` (`path` is the endpoint, `body` the request body as text). Its answer is returned verbatim as `application/json`, with the status it set (`200` by default); a plugin that fails or traps is `500` `{"error": "…"}`.

**Workspace resolution** for the dispatched call: the handler accepts EITHER `?root=<absolute-workspace-path>` (headless callers — CLI, scripts) OR `?workspace=<uuid>` (browser extensions; the backend resolves the UUID to its `root_path` via `WorkspaceManager`). `root` wins if both are present; neither means the default data root. The plugin must be enabled in that workspace, else `409` with `{"error": "Plugin is not enabled in this workspace"}`.

`POST /plugins/web-clipper/clip` (older web clipper extension builds) is handled by the built-in clipper below unless a current web-clipper plugin is installed and enabled in that workspace.

### Plugin Store (§70)

The store is a signed static index (the registry, built in the `agentnoise/hnotes-plugins` repository). The server fetches `registry_url` and `registry_url + ".sig"`, verifies the Ed25519 signature against `registry_public_key` (config or `HNOTES_REGISTRY_URL` / `HNOTES_REGISTRY_PUBLIC_KEY`) and caches the index for 15 minutes.

Both default to hnotes' own store, https://agentnoise.github.io/hnotes-plugins/registry.json. To use another store, set both. To turn the store off, set `registry_url` to an empty string (`HNOTES_REGISTRY_URL=`); the server then never contacts it. The index is only fetched when someone opens the Store tab or installs from it.

| Method | Path                                | Description |
| ------ | ----------------------------------- | ----------- |
| GET    | `/api/v1/plugin-registry`           | The cached, verified index: `{ configured, updated, plugins, error? }` |
| POST   | `/api/v1/plugin-registry/refresh`   | Fetch and verify it again |
| POST   | `/api/v1/plugin-registry/install`   | `{ "id": "…", "version"?: "…" }` (default `latest`): download, check the zip's sha256 against the index and `min_host` against this hnotes, install (or update) |

`configured` is false when `registry_url` or `registry_public_key` is empty (the store is off). When the index can't be fetched or fails its signature check, `plugins` is empty and `error` says why; unverified content is never listed.

Each plugin entry: `id`, `name`, `description`, `author`, `category`, `icon?`, `homepage?`, `permissions`, `latest`, and `versions: [{ version, min_host, download, sha256 }]`, newest first.

**Checking a plugin zip** (for store submissions; not an HTTP endpoint): `hnotes-backend check-plugin <plugin.zip> [--json]` installs the zip into a throwaway folder exactly as hnotes would, then lists the host functions its WASM calls next to the permissions it asks for. It exits 0 when hnotes would install it, 1 when not; warnings (a permission asked for but never used, a host function called without its permission) don't fail it.

### Web Clipper

| Method | Path           | Description                                        |
| ------ | -------------- | -------------------------------------------------- |
| POST   | `/api/v1/clip` | Save a web page (converted to Markdown) as a note  |

§83, built in (it was a plugin, §56). Used by the browser extension with an API key that has Write access. The workspace is `?workspace=<uuid>` or `?root=<absolute path>` (default: the data root); an unknown workspace id is `404`.

```http
POST /api/v1/clip?workspace=<uuid>
Authorization: Bearer hn_...
Content-Type: application/json

{
  "title": "Article title",
  "url": "https://example.com/article",
  "markdown": "...",
  "selection": null,
  "clipped_at": "2026-06-20T15:30:00Z",
  "tags": ["later"],
  "workspace": "Clippings"
}
```

- `title` and `markdown` are required (`400 {"error": "title is required"}`).
- `workspace` is a subfolder from the extension's options; when empty, the workspace's Web Clipper folder is used.
- `clipped_at` (ISO 8601) defaults to now; `selection` is quoted above the page when the setting is on.
- A `settings` object sent by older extension builds is ignored.

How the note is named and what frontmatter it gets come from the workspace's Web Clipper settings (`.hnotes/config/web-clipper.json`: `folder`, `filenameTemplate` with `{date}` `{datetime}` `{slug}` `{domain}`, `defaultTags`, `addUrl`, `addClippedAt`, `quoteSelection`). The note is written like any new note (indexed, plugin events raised). If the name is taken, `-2`, `-3`, … is added. Returns `201` with `{"path": "Clippings/2026-06-20-article-title.md"}`.

See "Web clipper" in hnotes Docs for the user guide.

### Databases

| Method | Path                      | Description                                 |
| ------ | ------------------------- | ------------------------------------------- |
| GET    | `/api/v1/databases/*path` | Get database by file tree path              |
| POST   | `/api/v1/databases`       | Create a database                           |
| PUT    | `/api/v1/databases/*path` | Update database schema / reorder columns    |
| DELETE | `/api/v1/databases/*path` | Move database to trash (returns TrashEntry) |
| POST   | `/api/v1/databases/*path` | Row actions (create/update/delete/reorder)  |

All endpoints support `?root=` for workspace scoping. The `*path` parameter is the database's location in the file tree (e.g., `Projects/my-db`). Sub-actions for rows are dispatched via path suffixes parsed internally (`/rows`, `/rows/:row_id`, `/rows/delete` and `/rows/restore` for several rows, `/reorder`). Databases are stored as `.hnotesdb` SQLite files in the Documents directory and appear in the file tree with `is_database: true`.

See `documentation/databases_api.md` for full details.

### Whiteboards

| Method | Path                        | Description                           |
| ------ | --------------------------- | ------------------------------------- |
| POST   | `/api/v1/whiteboards`       | Create a whiteboard at a parent path  |
| GET    | `/api/v1/whiteboards/*path` | Get whiteboard JSON content           |
| PUT    | `/api/v1/whiteboards/*path` | Overwrite whiteboard JSON (auto-save) |

All endpoints support `?root=` for workspace scoping. The `*path` parameter includes the `.whiteboard` extension (e.g., `Projects/ideas.whiteboard`). Whiteboards are freeform Fabric.js canvases stored as JSON with a `{"kind":"whiteboard"}` marker; the backend validates the file parses and carries that marker but not the internal Fabric schema. `POST` accepts `{ name?, parent_path? }` and returns `{ path }`; `PUT` accepts `{ data }` (the full document as a JSON string). Rename, move, trash, and delete reuse the Note CRUD endpoints. Whiteboard files appear in the file tree with `is_whiteboard: true` and are skipped by the markdown search/tag indexer.

> **Removed:** the earlier `/api/v1/diagrams` (`.diagram`, Svelte Flow) endpoints were deleted wholesale in §52 when the diagram editor was replaced by Mermaid. See "Mermaid diagrams" in hnotes Docs.

### Written Notes

| Method | Path                           | Description                              |
| ------ | ------------------------------ | ---------------------------------------- |
| POST   | `/api/v1/written-notes`        | Create a written note at a parent path   |
| GET    | `/api/v1/written-notes/*path`  | Get written-note JSON content            |
| PUT    | `/api/v1/written-notes/*path`  | Overwrite written-note JSON (auto-save)  |

All endpoints support `?root=` for workspace scoping. The `*path` parameter includes the `.wnote` extension (e.g., `Projects/journal.wnote`). Written ("hand-written") notes are the same Fabric.js canvas as whiteboards in a restricted "notebook" layout — they reuse the `{"kind":"whiteboard"}` JSON marker, and the on-disk `.wnote` extension plus the embedded `mode` field are what distinguish them. `POST` accepts `{ name?, parent_path? }` and returns `{ path }`; `PUT` accepts `{ data }` (the full document as a JSON string). Rename, move, trash, and delete reuse the Note CRUD endpoints. Written-note files appear in the file tree with `is_written_note: true` and are skipped by the markdown search/tag indexer. Whiteboards and written notes share a backend helper (`src/api/canvas_files.rs`) for slug generation, collision-safe naming, atomic writes, and `kind`-marker validation.

### Icons

| Method | Path                  | Description                   |
| ------ | --------------------- | ----------------------------- |
| GET    | `/api/v1/icons`       | Get all icon mappings         |
| PUT    | `/api/v1/icons/*path` | Set or remove icon for a path |
| DELETE | `/api/v1/icons/*path` | Remove icon for a path        |

All icon endpoints support `?root=` workspace scoping.

Icons are stored in `.icons.json` at the workspace root as a flat `path → emoji` map. The `*path` parameter is a file-tree path (e.g., `projects/ideas.md`). Icon paths are validated for traversal attacks (`..`) and null bytes.

The file tree endpoint (`GET /api/v1/files`) includes an `icon` field on each `FileNode`. When set, this overrides the default display icon (📄 for notes, 📁/📂 for folders).

#### GET /api/v1/icons

Returns all icon mappings as a flat JSON object.

**Response**: `200 OK`

```json
{
  "notes.md": "📝",
  "projects": "🎯",
  "projects/ideas.md": "💡"
}
```

#### PUT /api/v1/icons/\*path

Sets or removes an icon for a path. This is an idempotent upsert operation — returns `200 OK` whether creating or updating.

**Request body**:

```json
{
  "icon": "🎯"
}
```

Set `icon` to `null` or `""` to remove the icon for that path (same effect as DELETE).

**Response**: `200 OK`

```json
{
  "path": "projects",
  "icon": "🎯"
}
```

**Error responses**:

- `400 Bad Request` — Path contains `..` traversal or null bytes

#### DELETE /api/v1/icons/\*path

Removes the icon mapping for a path.

**Response**: `200 OK`

**Error responses**:

- `400 Bad Request` — Path contains `..` traversal or null bytes

### Emoji Sets

| Method | Path                     | Description                     |
| ------ | ------------------------ | ------------------------------- |
| GET    | `/api/v1/emoji-sets`     | List all emoji sets (summaries) |
| POST   | `/api/v1/emoji-sets`     | Create a custom emoji set       |
| GET    | `/api/v1/emoji-sets/:id` | Get a full emoji set by ID      |
| PUT    | `/api/v1/emoji-sets/:id` | Update an emoji set             |
| DELETE | `/api/v1/emoji-sets/:id` | Delete a custom emoji set       |

All emoji set endpoints support `?root=` workspace scoping. Custom emoji sets are stored in `.emoji-sets/{id}.json` under the workspace root.

The `"default"` emoji set ID is reserved — it cannot be created, updated, or deleted. It is always available and returns a hardcoded set of 8 groups (Objects, People, Nature, Travel, Food, Symbols, Activities, Animals) with 20 emoji per group.

Emoji set IDs are validated to reject path separators (`/`, `\`), traversal (`..`), and null bytes.

#### GET /api/v1/emoji-sets

Returns a summary list of all emoji sets, including the default set.

**Response**: `200 OK`

```json
[
  {
    "id": "custom-set",
    "name": "My Set",
    "group_count": 2,
    "emoji_count": 10
  },
  {
    "id": "default",
    "name": "Default",
    "group_count": 8,
    "emoji_count": 160
  }
]
```

#### POST /api/v1/emoji-sets

Creates a custom emoji set. The `id` must not be `"default"` (reserved).

**Request body**:

```json
{
  "id": "my-set",
  "name": "My Custom Set",
  "groups": [{ "name": "Favorites", "emoji": ["❤️", "⭐", "🔥"] }]
}
```

**Response**: `201 Created`

**Error responses**:

- `400 Bad Request` — Empty ID, ID contains path separators or traversal, null bytes
- `403 Forbidden` — ID is `"default"` (reserved)
- `409 Conflict` — ID already exists

#### GET /api/v1/emoji-sets/:id

Returns the full emoji set including all groups and emoji.

**Response**: `200 OK`

```json
{
  "id": "default",
  "name": "Default",
  "groups": [
    {"name": "Objects", "emoji": ["📁", "📂", "📄", ...]},
    ...
  ]
}
```

**Error responses**:

- `400 Bad Request` — ID contains path separators, traversal, or null bytes
- `404 Not Found` — Custom set not found (default always exists)

#### PUT /api/v1/emoji-sets/:id

Updates an emoji set's name and/or groups. Supports partial updates — only provided fields are changed.

**Request body**:

```json
{
  "name": "Updated Set Name",
  "groups": [{ "name": "New Group", "emoji": ["🧪"] }]
}
```

Both `name` and `groups` are optional. Set `groups` to `null` to update only the name.

**Response**: `200 OK`

**Error responses**:

- `400 Bad Request` — ID contains path separators, traversal, or null bytes
- `403 Forbidden` — Cannot modify the `"default"` set
- `404 Not Found` — Set not found

#### DELETE /api/v1/emoji-sets/:id

Deletes a custom emoji set. The `"default"` set cannot be deleted.

**Response**: `200 OK`

**Error responses**:

- `400 Bad Request` — ID contains path separators, traversal, or null bytes
- `403 Forbidden` — Cannot delete the `"default"` set
- `404 Not Found` — Set not found

---

### AI Integration

#### Configuration

| Method | Path                | Description                    |
| ------ | ------------------- | ------------------------------ |
| GET    | `/api/v1/ai/config` | Get current AI provider config |
| PUT    | `/api/v1/ai/config` | Update AI provider config      |

**GET `/api/v1/ai/config`** — Returns the current AI configuration.

**Response**: `200 OK`

```json
{
  "provider": "ollama",
  "endpoint": "http://localhost:11434",
  "model": "llama3.2",
  "options": null
}
```

When no provider is configured (default state), all fields are `null`.

**PUT `/api/v1/ai/config`** — Update the AI configuration. Currently only `"ollama"` is supported as a provider.

**Request Body**:

```json
{
  "provider": "ollama",
  "endpoint": "http://localhost:11434",
  "model": "llama3.2",
  "options": { "temperature": 0.7, "num_ctx": 4096 }
}
```

**Response**: `200 OK` — Returns the updated config.

**Error Responses**:

- `400 Bad Request` — Unsupported provider, empty endpoint, or invalid URL format.

#### Models

| Method | Path                | Description                         |
| ------ | ------------------- | ----------------------------------- |
| GET    | `/api/v1/ai/models` | List available models from provider |

**Response**: `200 OK`

```json
{
  "models": [
    {
      "name": "llama3.2",
      "size": 2019391408,
      "modified_at": "2024-11-10T00:00:00Z"
    }
  ]
}
```

**Error Responses**:

- `500 Internal Server Error` — Provider not configured or provider unavailable.

#### Conversations

| Method | Path                                 | Description                      |
| ------ | ------------------------------------ | -------------------------------- |
| GET    | `/api/v1/ai/conversations?root=`     | List conversations for workspace |
| POST   | `/api/v1/ai/conversations?root=`     | Create a new conversation        |
| GET    | `/api/v1/ai/conversations/:id?root=` | Get conversation with messages   |
| PUT    | `/api/v1/ai/conversations/:id?root=` | Update conversation (rename)     |
| DELETE | `/api/v1/ai/conversations/:id?root=` | Delete a conversation            |

**POST `/api/v1/ai/conversations?root=`** — Create a new conversation.

**Request Body**:

```json
{ "model": "llama3.2" }
```

**Response**: `201 Created`

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "workspace_id": "default",
  "title": null,
  "model": "llama3.2",
  "created_at": 1700000000000,
  "updated_at": 1700000000000,
  "messages": []
}
```

**GET `/api/v1/ai/conversations/:id?root=`** — Returns the full conversation with all messages.

**DELETE `/api/v1/ai/conversations/:id?root=`** — Permanently deletes the conversation file.

**PUT `/api/v1/ai/conversations/:id?root=`** — Update a conversation (currently supports renaming).

**Request Body**:

```json
{ "title": "New conversation title" }
```

- `title` (optional): New title for the conversation. If omitted, the title is unchanged.

**Response**: `200 OK`

```json
{
  "id": "...",
  "workspace_id": "default",
  "title": "New conversation title",
  "model": "llama3.2",
  "created_at": 1700000000000,
  "updated_at": 1700000001000,
  "messages": [...]
}
```

**Error Responses**:

- `400 Bad Request` — Invalid conversation ID (path traversal, path separators, null bytes)
- `404 Not Found` — Conversation not found

#### Chat (SSE Streaming)

| Method | Path                    | Description                 |
| ------ | ----------------------- | --------------------------- |
| POST   | `/api/v1/ai/chat?root=` | Stream chat response as SSE |

**Request Body**:

```json
{
  "conversation_id": "550e8400-e29b-41d4-a716-446655440000",
  "content": "Summarize @meeting-notes.md",
  "context_notes": ["meeting-notes.md"],
  "model": "llama3.2"
}
```

- `conversation_id` (required): Existing conversation ID
- `content` (required): User message text
- `context_notes` (optional): Array of note paths to inject into the system prompt
- `model` (optional): Override the configured model

**Response**: `200 OK` — Server-Sent Events stream of `ChatChunk` JSON objects:

```
data: {"role":"assistant","content":"Hello","done":false}
data: {"role":"assistant","content":" world","done":false}
data: {"role":"assistant","content":"","done":true,"token_count":{"prompt":25,"completion":10}}
```

When the LLM makes tool calls, the server runs a **tool loop**: it executes the requested tools, feeds the results back to the model, and re-streams the follow-up. The loop repeats until the model returns a tool-call-free response, up to `MAX_TOOL_LOOP_ITERATIONS` (10) iterations and `MAX_TOOL_CALLS` (50) total tool invocations per chat turn.

Each iteration streams its own chunks. Intermediate `tool_results` events carry `done: false`; only the _final_ event in the stream has `done: true`:

```
# Iteration 1 — model asks for a tool
data: {"role":"assistant","content":"","done":false,"tool_calls":[{"id":"create_note_1_0","function":{"name":"create_note","arguments":{"path":"ideas.md","content":"# Ideas\n..."}}}]}
data: {"role":"assistant","content":"","done":false,"tool_results":[{"name":"create_note","success":true,"result":{"path":"ideas.md"}}]}

# Iteration 2 — follow-up text response
data: {"role":"assistant","content":"I created","done":false}
data: {"role":"assistant","content":" ideas.md.","done":false}
data: {"role":"assistant","content":"","done":true,"token_count":{"prompt":120,"completion":15}}
```

Tool call IDs (`id`) are synthesized as `<function_name>_<iteration>_<index>` when the provider doesn't supply one. They appear on each `tool_calls` entry and are used internally to match `role: "tool"` follow-up messages against the calls that produced them.

If a safety cap is reached, the server emits a terminal warning event with `tool_loop_limit_reached` set to either `"max_iterations"` or `"max_tool_calls"`:

```
data: {"role":"assistant","content":"[tool loop stopped: reached max 10 iterations]","done":true,"tool_loop_limit_reached":"max_iterations"}
```

The full tool exchange — assistant messages carrying `tool_calls`, plus one `role: "tool"` message per result with its `tool_call_id` — is persisted to the conversation so subsequent turns have full multi-step context.

**Error Responses**:

- `500 Internal Server Error` — Provider not configured.
- `404 Not Found` — Conversation not found.

#### Completion (Non-Streaming)

| Method | Path                  | Description                 |
| ------ | --------------------- | --------------------------- |
| POST   | `/api/v1/ai/complete` | Non-streaming AI completion |

**Request Body**:

```json
{
  "prompt": "Rewrite this text more concisely",
  "system": "You are a helpful writing assistant.",
  "selected_text": "Original text to improve...",
  "model": "llama3.2"
}
```

- `prompt` (required): The instruction/prompt for the AI
- `system` (optional): System prompt override. Defaults to the hnotes AI system prompt.
- `selected_text` (optional): Text to inject before the prompt (e.g., selected editor text)
- `model` (optional): Override the configured model

**Response**: `200 OK`

```json
{
  "content": "Improved text here...",
  "token_count": { "prompt": 50, "completion": 20 }
}
```

**Error Responses**:

- `500 Internal Server Error` — Provider not configured or unavailable.

All legacy `/api/...` routes redirect to `/api/v1/...` with **307 Temporary Redirect**, which preserves the HTTP method and request body. Clients should update their base URL to `/api/v1/` to avoid redirects.

| Legacy Path                 | Redirects To                   |
| --------------------------- | ------------------------------ |
| `/api/health`               | `/api/v1/health`               |
| `/api/files`                | `/api/v1/files`                |
| `/api/notes`                | `/api/v1/notes`                |
| `/api/notes/move`           | `/api/v1/notes/move`           |
| `/api/notes/*path`          | `/api/v1/notes/*path`          |
| `/api/trash`                | `/api/v1/trash`                |
| `/api/trash/restore`        | `/api/v1/trash/restore`        |
| `/api/trash/empty`          | `/api/v1/trash/empty`          |
| `/api/search`               | `/api/v1/search`               |
| `/api/tags`                 | `/api/v1/tags`                 |
| `/api/databases`            | `/api/v1/databases`            |
| `/api/databases/*path`      | `/api/v1/databases/*path`      |
| `/api/ai/config`            | `/api/v1/ai/config`            |
| `/api/ai/models`            | `/api/v1/ai/models`            |
| `/api/ai/conversations`     | `/api/v1/ai/conversations`     |
| `/api/ai/conversations/*id` | `/api/v1/ai/conversations/*id` |
| `/api/ai/chat`              | `/api/v1/ai/chat`              |
| `/api/ai/complete`          | `/api/v1/ai/complete`          |

## Error Response Format

All errors return JSON:

```json
{
  "error": "Description of the error"
}
```

## Status Code Summary

| Code | Meaning                                            |
| ---- | -------------------------------------------------- |
| 200  | Success                                            |
| 201  | Created                                            |
| 204  | No Content (success with no body)                  |
| 307  | Temporary Redirect (legacy route redirect)         |
| 400  | Bad Request (invalid input, null bytes in content) |
| 403  | Forbidden (path traversal or trash guard)          |
| 404  | Not Found                                          |
| 409  | Conflict (already exists or write conflict)        |
| 500  | Internal Server Error                              |

---

### Templates

| Method | Path                            | Description                                                  |
| ------ | ------------------------------- | ------------------------------------------------------------ |
| GET    | `/api/v1/templates`             | List all templates, categorized by type                      |
| POST   | `/api/v1/templates`             | Create a template from an existing note, database, or folder |
| POST   | `/api/v1/templates/instantiate` | Create a new item from a template                            |
| POST   | `/api/v1/projects`              | New project from the "Project" folder template (§74)         |
| GET    | `/api/v1/daily-notes`           | Daily notes by date (§75, see "Daily notes")                |
| GET    | `/api/v1/daily-notes/tidy`      | Plan renaming daily notes to the date format (§75)           |
| POST   | `/api/v1/daily-notes/tidy`      | Rename the ticked daily notes and update links (§75)         |
| POST   | `/api/v1/project-log`           | Add a dated entry to a project's Log.md (§76, see "Log to project") |
| GET    | `/api/v1/sources`               | The Sources database's rows (§77, see "Sources")            |
| POST   | `/api/v1/sources`               | New source: note from the Source template + a row (§77)      |
| GET    | `/api/v1/sources/existing`      | Notes that could be added to Sources (§77)                   |
| POST   | `/api/v1/sources/existing`      | Add ticked notes to Sources (§77)                            |
| DELETE | `/api/v1/templates/*path`       | Permanently delete a template                                |

**Log to project.** `POST /api/v1/project-log?root=` with `{ project, text, date?, source? }`:

- `project`: the project folder, workspace-relative; must exist and not be hidden.
- `text`: markdown; not empty.
- `date`: `YYYY-MM-DD`, default the server's today.
- `source`: the note the text came from, linked from the entry.

Returns `{ log_path, date, link, project_name, created }`, where `link` is `<project>/Log#YYYY-MM-DD` (the wikilink target the editor inserts). An existing `log.md` in any letter case is reused. The note is written through `notes::create_note` / `notes::update_note` (indexes, plugin events), and a log changed since it was read is refused, not overwritten.

**Sources.**

- `GET /api/v1/sources?folder=` → `{ db_path | null, sources: [{ row_id, title, note, type, author, status, started, finished, link, rating }] }`
- `POST /api/v1/sources` `{ folder, notes_folder, title, type?, author?, link?, status? }` → `201 { note_path, db_path }` (the note is indexed like any new note)
- `GET /api/v1/sources/existing?folder=&notes_folder=` → `{ candidates: [{ path, title, status }] }`
- `POST /api/v1/sources/existing` `{ folder, notes: [{ path, status }] }` → `{ db_path, added }` (missing, hidden, non-markdown and already-listed notes are skipped)

`folder` is where the database lives. Columns are found by name, so renaming one in the app makes its value blank here.

All template endpoints support `?root=` workspace scoping.

#### GET /api/v1/templates

Returns all templates in the workspace, grouped by type.

**Response**: `200 OK`

```json
{
  "notes": [
    {
      "name": "Meeting Notes",
      "path": ".assets/templates/notes/Meeting Notes.md",
      "type": "note"
    }
  ],
  "databases": [
    {
      "name": "Project Tracker",
      "path": ".assets/templates/databases/project-tracker.hnotesdb",
      "type": "database"
    }
  ],
  "folders": [
    {
      "name": "Project Setup",
      "path": ".assets/templates/folders/Project Setup",
      "type": "folder"
    }
  ]
}
```

#### POST /api/v1/templates

Creates a template from an existing note, database, or folder.

**Request body**:

```json
{
  "source_path": "projects/tracker.hnotesdb",
  "source_type": "note" | "database" | "folder"
}
```

Per-type handling:

- **Note**: copies the `.md` file to `.assets/templates/notes/`
- **Database**: creates a schema-only copy (zero rows) in `.assets/templates/databases/`
- **Folder**: recursively clones the directory — notes copied verbatim, databases as schema-only copies

Name defaults to the source object's display name (filename stem for notes, database meta name for databases, directory name for folders). Collision handling auto-renames with `_1`, `_2` suffix.

**Response**: `201 Created`

```json
{
  "template": {
    "name": "Meeting Notes",
    "path": ".assets/templates/notes/Meeting Notes.md",
    "type": "note"
  }
}
```

#### DELETE /api/v1/templates/\*path

Permanently deletes a template. Templates are admin assets — no trash recovery.

**Response**: `200 OK` on success, `404 Not Found` if template doesn't exist.

#### POST /api/v1/templates/instantiate

Creates a new note, database, or folder from a template. The `name` field is validated — it must not contain path separators (`/`, `\`), traversal sequences (`..`), or null bytes.

**Request body**:

```json
{
  "template_path": ".assets/templates/notes/Meeting Notes.md",
  "name": "Weekly Standup",
  "parent_path": "meetings"
}
```

- `template_path` (required): Path of the template to instantiate.
- `name` (required): Name for the new item. Must not be empty, contain path separators, or directory traversal sequences.
- `parent_path` (optional): Directory to create the item in. Created automatically if it doesn't exist.

Per-type behavior:

- **Note template**: Creates a new `.md` file with the template's content. The `.md` extension is appended automatically.
- **Database template**: Creates a new `.hnotesdb` file with the template's schema (zero rows).
- **Folder template**: Clones the template directory tree — notes copied, databases recreated as schema-only copies. The template folder's own page (`.Template.md`, kept when the template is made from a folder) becomes the new folder's page `.FolderName.md`; without one an empty page is created.

**Placeholders** (§74): in note and folder templates, `{{title}}` (the note's name; a folder page's is its folder's name), `{{project}}` (the new folder's name for a folder template, the containing folder's for a note template) and `{{date}}` (YYYY-MM-DD, server's local date) are filled in.

**Response**: `201 Created`

```json
{
  "path": "meetings/Weekly Standup.md"
}
```

**Error responses**:

- `400 Bad Request` — Invalid name (empty, path traversal, path separators, null bytes) or template not found
- `409 Conflict` — An item with the target name already exists

#### POST /api/v1/projects

§74 "New project". Creates `parent_path/name` from the workspace's folder template named `Project` (any case). When there is none, a built-in one is first saved at `.assets/templates/folders/Project`: a page with `Project: {{project}}` / `Date: {{date}}` frontmatter and a `task` database (Task, Status To Do / In Progress / Done, Description, Due Date). Edit that template to change what new projects start with. The new notes are indexed (tags, search, tasks).

**Request body**: `{ "name": "Kiln build", "parent_path": "Projects/Active" }` (`parent_path` optional, created if missing; the frontend sends Today's projects folder, else `Projects/Active`).

**Response**: `201 Created`

```json
{ "path": "Projects/Active/Kiln build", "page": "Projects/Active/Kiln build/.Kiln build.md", "template_created": true }
```

**Errors**: `400` invalid name or parent path; `409` a folder with that name already exists there.

## Changelog

### v0.19.7 — P2 Critique Fixes (Code Quality & Caching)

- **P2-002**: Extracted shared `walk_md_files` function to `src/storage/helpers.rs`, replacing 3 duplicate directory-walk implementations in `src/tags/index.rs`, `src/search/index.rs`, and `src/storage/crud.rs`. The shared function uses a `FnMut` callback pattern so callers can collect results in whatever shape they need while sharing the same dot-entry skip, recursive directory traversal, and `.md` filtering logic.
- **P2-008**: Cached `build_col_type_map` in databases/storage. The `read_rows` and `read_single_row` functions now accept a pre-built `col_type_map` parameter instead of computing a new `HashMap` on every call. `get_database_from_conn` and `update_row` build the map once and thread it through, eliminating redundant allocations.
- **P2-010**: Fixed `find_available_filename` TOCTOU for directory creation. Added `try_create_dir_exclusive` helper that atomically detects collisions (fails with `AlreadyExists` if directory exists). `create_folder_template` now uses a retry loop: if the chosen name collides, it advances the suffix and retries. `instantiate_folder_template` uses `try_create_dir_exclusive` instead of check-then-create. For file creation, documented that `create_new(true)` already catches the race.
- **P2-019**: Added `Cache-Control: no-store` header to AI, diagram, and whiteboard GET responses. Affected endpoints: `GET /api/v1/ai/config`, `GET /api/v1/ai/conversations`, `GET /api/v1/ai/conversations/:id`, `GET /api/v1/diagrams/*path`, `GET /api/v1/whiteboards/*path`. These return mutable data that must not be cached by browsers or CDNs. _(The `/diagrams` endpoint was later removed in §52; the same header now also covers `GET /api/v1/written-notes/*path`.)_

### v0.19.1 — AI Tag & Attribute Tools

**New**: Five additional AI tools exposed via `POST /api/v1/ai/chat`, enabling the model to inspect and modify note metadata directly. Combined with the tool loop, these unlock multi-step flows like "tag every note in `/projects` with `rust`" via a single chat turn (`list_folder_notes` → `batch_update_tags`).

- `update_note_tags(path, add_tags?, remove_tags?)` — Add and/or remove tags on a single note. Idempotent (adding a tag that exists or removing one that doesn't is a no-op). Returns `{ path, tags }`.
- `update_note_attributes(path, set?, remove?)` — Set or remove key-value frontmatter attributes. Values are stored as YAML strings. Rejects `tags` (use `update_note_tags`) and `banner` (use `update_note`). If `set` and `remove` overlap, `remove` wins. Returns `{ path, attributes }`.
- `get_note_info(path)` — Returns `{ path, tags, attributes }` (frontmatter only — no body content). `banner` is excluded from `attributes`.
- `list_folder_notes(path, recursive?)` — Lists notes in a folder with their metadata. `recursive` defaults to `true`. Skips dot-prefixed files. Returns `{ folder, notes: [{ path, tags, attributes }, ...] }`.
- `batch_update_tags(folder_path, add_tags?, remove_tags?, recursive?)` — Applies tag changes to every note in a folder. Returns `{ updated, failed, skipped }` so partial failures don't block the rest. Notes where no tag changes are needed land in `skipped`, preserving idempotency.

After any note modification, both `search_index` and `tag_index` are refreshed for the affected path so subsequent queries see the new state.

All path parameters are validated (no `..`, null bytes, or absolute paths). New frontmatter helpers in `src/frontmatter` (`parse_frontmatter_raw`, `set_frontmatter_key`, `remove_frontmatter_key`, `set_tags_in_frontmatter`) underpin these tools and are fully unit-tested.

### v0.19.0 — AI Tool Loop

**New**: Multi-step tool-call loop for `POST /api/v1/ai/chat`. Tool results are now fed back to the model so it can chain reasoning across multiple tool invocations within a single chat turn.

- The chat handler now loops `model → tool execution → model` up to `MAX_TOOL_LOOP_ITERATIONS` (10) iterations and `MAX_TOOL_CALLS` (50) total invocations per turn. The model can call tools, read the results, and decide what to do next (call more tools, or produce a final text response) without the user manually re-prompting.
- Each iteration streams chunks normally. Intermediate `tool_results` SSE events carry `done: false`; only the final stream event has `done: true`. Frontends already handling a single `tool_results` event now need to handle multiple.
- `ToolCall` now has an optional `id` field. When the provider supplies one it is passed through; otherwise the server synthesizes `<function_name>_<iteration>_<index>` so `role: "tool"` result messages can be correlated.
- The full tool exchange is persisted to the conversation: assistant messages keep their `tool_calls`; one `role: "tool"` message is saved per result with `tool_call_id`, the result `content` (serialized JSON), and a structured `tool_results` field. Subsequent chat turns send the entire exchange back to the model.
- New `Message` fields `tool_call_id` and `tool_results` are serialized with `skip_serializing_if = "Option::is_none"` and deserialize with `#[serde(default)]`, preserving load compatibility with conversations saved before this change.
- New terminal SSE event shape when a safety cap is hit:
  ```json
  {
    "role": "assistant",
    "content": "[tool loop stopped: reached max 10 iterations]",
    "done": true,
    "tool_loop_limit_reached": "max_iterations"
  }
  ```
  `tool_loop_limit_reached` is one of `"max_iterations"`, `"max_tool_calls"`, or `"provider_error"`.

### v0.18.1 — AI Security Hardening

**Fixed**: Security and robustness improvements for the AI integration.

- **P1-001**: Conversation ID path traversal — added `validate_conversation_id()` rejecting `/`, `\\`, `..`, and null bytes in conversation IDs. Applied at both manager layer and API handler layer (defense-in-depth).
- **P1-002**: SSRF protection on Ollama endpoint URL — `validate_endpoint_url()` now rejects private/reserved IPs (10.x, 172.16-31.x, 192.168.x, link-local, multicast, etc.), internal domains (.local, .internal, .localhost), and non-HTTP schemes. Loopback (localhost, 127.0.0.1, ::1) is explicitly allowed.
- **P1-003**: `context_notes` path validation — each path is now validated with `validate_path()` before being passed to `sanitize_path()`, preventing path traversal through `@`-referenced notes.
- **P1-004**: Documented `PUT /api/v1/ai/conversations/:id` endpoint in API docs.
- **P2**: Conversation save errors in SSE stream now logged instead of silently swallowed with `let _ =`. Workspace ID in `conversations_dir` is sanitized (replacing `/`, `\\`, `..`). `resolve_workspace_id` validates the root path.
- Conversation IDs are validated in API handlers: `get_conversation`, `delete_conversation`, and `update_conversation` all reject malformed IDs with 400 Bad Request.

### v0.18.0 — AI Integration

**New**: Multi-provider AI infrastructure with Ollama support, including SSE chat streaming, non-streaming completion, conversation persistence, and tool calling.

- `GET/PUT /api/v1/ai/config` — Get/update AI provider configuration. Currently supports `"ollama"` provider with `endpoint` (HTTP(S) URL) and `model` fields.
- `GET /api/v1/ai/models` — List available models from the configured Ollama instance. Returns 500 if provider is not configured.
- `GET /api/v1/ai/conversations?root=` — List conversations for a workspace, sorted by `updated_at` descending.
- `POST /api/v1/ai/conversations?root=` — Create a new conversation with `{ "model": "..." }`.
- `GET /api/v1/ai/conversations/:id?root=` — Get a conversation with full message history.
- `DELETE /api/v1/ai/conversations/:id?root=` — Delete a conversation.
- `POST /api/v1/ai/chat?root=` — Stream chat response as Server-Sent Events. Supports `context_notes` for @-referenced note injection, `model` override, and Ollama-native tool calling (`create_note`, `update_note`, `search_workspace`).
- `POST /api/v1/ai/complete` — Non-streaming AI completion for slash commands. Supports `system` prompt override and `selected_text` injection.
- Conversations scoped to workspaces, stored in `data/.ai/conversations/<workspace_id>/<id>.json`.
- Config persisted in `data/.ai-config.json` via `AiManager` with `RwLock`.
- `Provider` async trait with manual `Pin<Box<dyn Future>>` return types, `OllamaProvider` implementation with ND-JSON SSE parsing.
- Legacy `/api/ai/*` redirects to `/api/v1/ai/*`.

### v0.16.0 — Custom Icons & Emoji Sets

**New**: Icon and emoji set backend for custom file tree icons.

- `GET /api/v1/icons` — Get all icon mappings (flat `path → emoji` map). Workspace-scoped via `?root=`.
- `PUT /api/v1/icons/*path` — Set or remove an icon for a file-tree path. Idempotent upsert (returns `200 OK`). Request body: `{ "icon": "🎯" }` or `{ "icon": null }` to remove. Path validated for `..` traversal and null bytes.
- `DELETE /api/v1/icons/*path` — Remove icon for a path. Path validated.
- `FileNode.icon` field added to file tree response — when set, overrides the default icon (📄 for notes, 📁/📂 for folders).
- Icons stored in `.icons.json` at workspace root. Icon cleanup on note delete (`remove_icons_for_path`) and move (`rename_icon_path`).
- `GET /api/v1/emoji-sets` — List emoji set summaries (always includes the `"default"` set).
- `GET /api/v1/emoji-sets/:id` — Get full emoji set. Default set is in-memory and always available.
- `POST /api/v1/emoji-sets` — Create custom emoji set. ID `"default"` is reserved (403). ID validated for path separators and traversal.
- `PUT /api/v1/emoji-sets/:id` — Update emoji set name/groups. Cannot update `"default"` (403).
- `DELETE /api/v1/emoji-sets/:id` — Delete custom emoji set. Cannot delete `"default"` (403).
- Emoji sets stored in `.emoji-sets/{id}.json`. Default set provisioned on startup via `ensure_default_emoji_set()`.
- `default_emoji_set()` cached via `OnceLock` for zero allocation after first call.

**New modules**: `icons/mod.rs` (types), `icons/storage.rs` (storage operations), `api/icons.rs` (HTTP handlers).

---

### v0.15.0 — Template API

**New**: Template system backend for creating, listing, and deleting reusable note, database, and folder templates.

- `GET /api/v1/templates` — List all templates, categorized by type (notes, databases, folders). Workspace-scoped via `?root=`.
- `POST /api/v1/templates` — Create a template from an existing note, database, or folder. Per-type handling: note templates copy content; database templates copy schema only (zero rows); folder templates recursively clone the tree with schema-only databases.
- `DELETE /api/v1/templates/*path` — Permanently delete a template (no trash recovery).
- Template paths live under `.assets/templates/` and are hidden from the file tree by the existing dot-file filter.
- Name collision auto-rename with `_1`, `_2` suffix matching asset upload behavior.

**New modules**: `templates/mod.rs` (types), `templates/storage.rs` (storage operations), `api/templates.rs` (HTTP handlers).

---

### v0.14.0 — In-Note Databases Rewrite (Path-Based Architecture)

**BREAKING CHANGE**: Database API completely rewritten. Old UUID-based endpoints replaced with path-based routing. `database:` frontmatter field and `X-Database` response header removed.

**Old endpoints (removed)**:

- `GET /api/v1/databases` — List all databases
- `GET /api/v1/databases/:id` — Get by UUID
- `PUT /api/v1/databases/:id` — Update by UUID
- `DELETE /api/v1/databases/:id` — Delete by UUID
- `POST /api/v1/databases/:id/rows` — Create row
- `PUT /api/v1/databases/:id/rows/:row_id` — Update row
- `DELETE /api/v1/databases/:id/rows/:row_id` — Delete row
- `POST /api/v1/databases/:id/reorder` — Reorder rows

**New endpoints**:

- `GET /api/v1/databases/*path` — Get database by file tree path
- `POST /api/v1/databases` — Create database (body includes `name`, `parent_folder`, `columns`)
- `PUT /api/v1/databases/*path` — Update database schema / reorder columns
- `DELETE /api/v1/databases/*path` — Delete database
- `POST /api/v1/databases/*path` — Row sub-actions dispatched via path suffix (`/rows`, `/rows/:row_id`, `/reorder`)

**Key architecture changes**:

- Databases are now `.hnotesdb` JSON files stored in the Documents directory alongside notes
- Database identity is the file path (not a UUID) — appears in file tree with `is_database: true`
- Auto-generated slug filenames from display names with collision detection (`my-db`, `my-db-2`)
- Sub-actions (row CRUD, reorder) dispatched by parsing path suffixes inside `post_database_subpath`
- `database:` frontmatter field and `X-Database` response header on notes removed
- `FileNode` now includes `is_database: bool` field (defaults `false`)
- Row data uses `serde_json::Map<String, Value>` for flexible cell values
- All writes use atomic write pattern (temp file + rename)

### v0.13.1 — Critique Round 1 Fixes (Databases)

- **P1-001**: Replaced custom xorshift32 PRNG for database/column/row ID generation with `uuid::Uuid::new_v4()`. IDs now use `prefix + uuid_simple` format (122 bits of entropy) matching the rest of the codebase.
- **P1-002**: Added path-traversal validation to `delete_database()` storage function (defense-in-depth, matching `read_schema`/`read_data`).
- **P2-001**: Added null-byte and path-traversal checks to `validate_database_id()` and `validate_row_id()` in API handlers.
- **P2-002**: Added 5 integration tests for database endpoint path traversal and null-byte injection.
- **P2-003**: `parse_column_type()` is no longer dead code — used for early validation in `create_database` and `update_database` handlers.
- **P3-001**: Removed redundant `fs::metadata` check in `ensure_databases_dir()`.
- **P3-002**: Removed dead-code `generate_slug()` function and its 7 tests.
- **P3-003**: Removed `#[allow(dead_code)]` from `DB_ID_PREFIX`.

### v0.13.0 — In-Note Databases (Phase 1: Backend CRUD)

**New**: 8 database CRUD endpoints (UUID-based, superseded by v0.14.0 path-based architecture).

- `GET /api/v1/databases` — List all databases
- `POST /api/v1/databases` — Create database
- `GET /api/v1/databases/:id` — Get schema + data
- `PUT /api/v1/databases/:id` — Update schema
- `DELETE /api/v1/databases/:id` — Delete database
- `POST /api/v1/databases/:id/rows` — Create row
- `PUT /api/v1/databases/:id/rows/:row_id` — Update row
- `DELETE /api/v1/databases/:id/rows/:row_id` — Delete row
- `POST /api/v1/databases/:id/reorder` — Reorder rows
- ~~Note GET responses now include `X-Database` header when `database:` frontmatter is present~~ (removed in v0.14.0)
- 8 column types: text, number, select, multi_select, date, checkbox, url, note_link
- ~~`X-Modified-Time`, `X-Banner`, `X-Database` headers now exposed via `Access-Control-Expose-Headers`~~ (`X-Database` removed in v0.14.0)

**New modules**: `databases/mod.rs` (core types), `databases/storage.rs` (file I/O with atomic writes)

See `documentation/databases_api.md` for full endpoint documentation.

---

### v0.6.0 — Frontend Readiness

**BREAKING CHANGE**: All API endpoints moved from `/api/...` to `/api/v1/...`. Legacy routes redirect with 307 Temporary Redirect.

**Item 1 (HIGH)**: `UpdateNoteResponse` now includes a `modified` field (Unix epoch seconds). The frontend can use this value for optimistic concurrency control in auto-save workflows without a follow-up GET request.

**Item 2 (MEDIUM)**: `FileNode` in the file tree response now includes `modified`, `created`, and `size` fields. Files have all three populated; directories have `modified` and `created` but `size` is `null`. The `created` field may be `null` on platforms that don't support birth time.

**Item 3 (MEDIUM)**: API versioning prefix `/api/v1/` added to all endpoints. Legacy `/api/...` routes redirect to `/api/v1/...` with 307 Temporary Redirect (preserves HTTP method and body).

**Item 4 (LOW)**: PUT `/api/v1/notes/*path` now validates that `content` does not contain null bytes (`\0`). Returns 400 Bad Request if null bytes are detected.

---

### v0.4.1 — Code Review Round 1 Fixes

Addresses all items from `critique/backend_critique.md` (Round 1, status: changes_requested).

**P1 Blockers Fixed:**

- **P1-001**: Added comprehensive API handler tests (22 tests in `src/api/tests.rs`) covering all 9 endpoints, validation, path traversal, and error cases. Total test count: 59 (22 API + 37 storage/logging).
- **P1-002**: Non-atomic create+write now attempts cleanup on write failure. If `write_note` fails after `create_note`, the orphaned empty file is moved to trash (best-effort). Future improvement: add `initial_content` to `StorageEngine::create_note` for true atomicity.

**P2 Items Fixed:**

- **P2-001**: Removed unused imports (`StorageEngine` from files.rs/trash.rs, `NoteContent` from notes.rs, `Router` from main.rs). Added `#[allow(unused_imports)]` to storage/mod.rs re-exports (library API). Added `#[allow(dead_code)]` to `normalize_separators` and reserved methods (`read_note`, `move_or_rename`).
- **P2-002**: `get_note` modified time fallback changed from `unwrap_or(0)` (which made notes un-editable via OCC) to current time fallback, preventing 409 deadlock.
- **P2-003**: Error messages sanitized for non-500 responses. NotFound → "Resource not found", PermissionDenied → "Access denied", AlreadyExists → "Resource already exists", InvalidInput → "Invalid request". Write conflict messages preserved (contain useful relative path context). 500 errors log full detail and return generic message.
- **P2-004**: `restore_trash` now returns relative path instead of absolute OS path. Added `StorageEngine::relative_path()` helper and made `root_dir` pub(crate).
- **P2-005**: Replaced `impl IntoResponse` with concrete response types: `CreateNoteResponse`, `UpdateNoteResponse`, `RestoreResponse`. All endpoints now return `Result<Json<T>, AppError>` or `Result<(StatusCode, Json<T>), AppError>`.
- **P2-006**: Added CORS layer via `tower-http::cors` with permissive defaults for development (configurable for production).
- **P2-007**: Added request validation in `create_note`: rejects empty, whitespace-only, and null-byte-containing paths with 400 Bad Request.
- **P2-008**: DELETE returns 200 with TrashEntry body (preserved for undo UX). Empty trash returns 204 No Content.

**v0.19.6 — Phase 5 P2 Critique Fixes:**

- **P2-013**: CORS layer now sets `allow_credentials(true)` when origins are restricted (production mode). In wildcard/development mode, credentials are incompatible with `allow_origin(Any)` per the CORS spec, documented in code comments.
- **P2-020**: CORS `allow_headers` now uses an explicit list (`content-type`, `authorization`, `x-modified-time`, `x-banner`) when origins are restricted, instead of `allow_headers(Any)`. Wildcard mode still uses `Any` for development convenience. `allow_methods` also changed to an explicit list (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`).
- **P2-016**: `instantiate_template` handler's post-instantiation filesystem reads (`read_to_string`, `metadata`, directory walks) are now wrapped in `blocking()` calls to avoid stalling the async runtime. Replaced `scan_dir_for_tags`/`scan_dir_for_search` with a single `collect_md_entries` function called within `blocking()`.
- **P2-017**: All `serde_json::to_value().unwrap()` calls in database handlers replaced with `.map_err(|e| AppError::new(...)))` to prevent potential panics from serialization failures.
- **P2-018**: Delete endpoints with no response body now return `204 No Content` instead of `200 OK`. Affected: `DELETE /databases/:id/rows/:row_id`, `DELETE /emoji-sets/:id`, `DELETE /templates/:id`, `DELETE /icons/:path`, `DELETE /ai/conversations/:id`. Delete endpoints that return a `TrashEntry` for undo support still return `200 OK`.
- **P2-021**: `.expect()` calls on response builders in `notes.rs` and `assets.rs` replaced with `.map_err(|e| AppError::new(...))` to prevent panics from invalid header values.
- **P2-022**: `conversations_dir` in `ai/manager.rs` now strips null bytes from workspace IDs (previously only handled `/`, `\`, `..`).
- **P2-023**: AI `complete` endpoint now validates field lengths: `prompt` ≤ 100K chars, `selected_text` ≤ 100K chars, `system` ≤ 10K chars. AI `chat` endpoint validates `content` ≤ 1M chars. Returns 400 Bad Request if limits exceeded.
- **P2-024**: AI chat stream now skips saving the chat turn if the conversation was deleted during the stream, instead of creating an orphan conversation with a mismatched ID. Logs a warning when this occurs.

**v0.19.9 — Round 2 Critique Regression Fixes:**

- **P2-019-R**: Added `Cache-Control: no-store` header to `GET /api/v1/ai/models` (`list_models`). This endpoint was missed in the original P2-019 sweep — it returns volatile data (available Ollama models can change) and must not be cached. Now uses `no_store_json_response` consistent with all other AI GET endpoints.
- **P3-005-R**: Fixed CRLF byte-offset miscount in `content_for_search`. Extended `find_frontmatter_bounds` in `src/frontmatter/mod.rs` to handle the empty-frontmatter case (`---\n---\nbody`) where the closing delimiter immediately follows the opening delimiter's newline, with no preceding `\n`. The fallback CRLF-unsafe path in `src/search/extractor.rs` has been removed entirely — `find_frontmatter_bounds` now covers all cases correctly. Added tests for CRLF endings and empty frontmatter with both LF and CRLF.
- **P3-022-R**: Added documentation comment to the `_query` parameter in the `complete` handler explaining its forward-compatibility purpose (matching the `chat` handler's `?root=` workspace scoping pattern).

**v0.19.8 — P3 Critique Fixes:**

- **P3-001**: Removed dead `is_overview_note` helper from `storage/helpers.rs` (unused anywhere in the codebase).
- **P3-002**: Simplified `set_icon` in `icons/storage.rs` — eliminated redundant `emoji` binding, now uses `icon` parameter directly via `if let Some(emoji) = icon`.
- **P3-003**: Removed `s()` helper from `icons/storage.rs`; replaced all `s("…")` calls with `"…".to_string()` in `build_default_emoji_set()`.
- **P3-005**: Fixed `content_for_search` in `search/extractor.rs` — uses `find_frontmatter_bounds` as primary path with an inlined fallback for the `None` case (empty frontmatter blocks like `---\n---\n`). Removed `strip_frontmatter_fallback` function.
- **P3-006**: Added `canonical_root = root.canonicalize()` before `collect_md_contents` in `TagIndex::build_from_workspace_roots` and `SearchIndex::build_from_workspace_roots` to match `walk_md_files` behavior.
- **P3-007**: Wrapped `delete_row` + `_updated_at` meta update in a transaction in `databases/storage.rs`, matching `update_row`/`create_row` pattern.
- **P3-009**: Extracted `prefix_path_for_index(root, relative_path)` to `storage/helpers.rs`; replaced inline duplicate logic in `tags/index.rs` and `search/index.rs`.
- **P3-010**: Added `format_version: Option<u32>` field to `EmojiSet` struct. `build_default_emoji_set` sets `format_version: Some(2)`. `ensure_default_emoji_set` now compares on-disk version vs code version and overwrites when stale.
- **P3-012**: Added doc comment on `complete` handler noting system prompt override risk.
- **P3-013**: Extracted `map_provider_error(e: ProviderError) -> AppError` helper in `api/ai.rs`; replaced 5 repeated `ProviderError → AppError` match blocks with single-line calls.
- **P3-015**: Added TOCTOU documentation comment on `unique_canvas_path` in `canvas_files.rs`, noting the race window and the `create_new(true)` mitigation available in the caller.
- **P3-016**: `OllamaProvider::new()` now delegates to `new_with_client()` to share a single connection pool.
- **P3-017**: Added per-chunk timeout (60 seconds) to `chat_stream` in `ai/ollama.rs`. If no chunk arrives within the timeout, the stream sends a `ProviderError::Timeout` error and breaks, preventing zombie streams.
- **P3-018**: Extracted `percent_encode_path(path)` helper in `api/mod.rs`; replaced duplicated percent-encoding logic in all four legacy redirect handlers.
- **P3-019**: Added `context_notes` length limit (max 20) to the chat handler. Returns 400 Bad Request if exceeded.
- **P3-020**: Added doc comments on `delete_note` and `delete_database` explaining why they return 200 with `TrashEntry` instead of 204 No Content (undo support).
- **P3-021**: Added doc comment on `list_themes` explaining why it returns `ThemeSummary` instead of full `CustomTheme` (payload optimization; full theme fetched on demand).
- **P3-022**: Added `Query(_query): Query<AiQuery>` to the `complete` handler signature for forward compatibility with `?root=` workspace scoping, matching the `chat` handler pattern.
- **P3-023**: Added tests for `move_or_rename_at`: note rename, folder rename, source traversal blocking, destination traversal blocking, and source-not-found error.
- **P3-024**: Updated several storage tests to use `engine.write_note()` instead of `fs::write()` directly, giving the atomic-write path direct test coverage.

**Dev-dependencies added:** `tower` v0.5 (with `util` feature), `http-body-util` v0.1, `http` v1.0.

---

## Request Tracing

All HTTP requests are traced via `tower-http` TraceLayer with INFO-level logging of method, path, and response status.

## Async Architecture

All storage engine operations are synchronous (blocking I/O). API handlers use `tokio::task::spawn_blocking` to run storage operations in a dedicated thread pool, preventing blocking of the async Tokio runtime.

## See Also

- [rate_limiting.md](rate_limiting.md) — per-IP rate limiting and the auth endpoint reference (`/auth/status`, `/auth/setup`, `/auth/login`, `/auth/logout`, `/auth/change-pincode`), including the 429 / `Retry-After` response shape and `trusted_proxies` config.
- "Web clipper" (in hnotes Docs) — the built-in web clipper (§83) and its browser extension: `POST /clip`, Settings → Web Clipper, workspace routing via `?workspace=<uuid>`, the `cors_extension_ids` config field, sideload instructions for Chrome + Firefox, and the extension's options panel.
- "Workspaces" (in hnotes Docs) — workspace CRUD and the `?root=` query parameter used by headless plugin dispatch.

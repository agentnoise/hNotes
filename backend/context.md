# hnotes Backend Context

## Rust Edition & Build

- **Edition**: 2021
- **Package**: `hnotes-backend` v0.14.0
- **Binary**: `hnotes-backend` (single binary, no workspace)
- **Build**: `cargo build --release` → `target/release/hnotes-backend`

## Key Crates

| Crate              | Version     | Role                                                    |
| ------------------ | ----------- | ------------------------------------------------------- |
| axum               | 0.7         | HTTP framework, routing, extractors                     |
| tokio              | 1 (full)    | Async runtime                                           |
| tower-http         | 0.5         | TraceLayer, CorsLayer middleware                        |
| serde / serde_json | 1.0 / 1.0   | Serialization                                           |
| serde_yaml         | 0.9         | YAML config parsing                                     |
| tracing            | 0.1         | Structured logging                                      |
| tracing-subscriber | 0.3         | Log output (env-filter, json)                           |
| config             | 0.14        | Layered config (file + env)                             |
| uuid               | 1.0 (v4)    | Trash entry IDs, workspace IDs, database/column/row IDs |
| chrono             | 0.4 (serde) | Timestamps (ISO 8601)                                   |
| nix                | 0.29 (user) | Rootless UID check                                      |
| rfd                | 0.15        | Native OS file/folder dialog                            |
| tantivy            | 0.22        | Full-text search engine                                 |
| zip                | 2           | ZIP archive creation (export)                           |
| rusqlite           | 0.39 (bundled, hooks) | SQLite driver for `.hnotesdb` files; `hooks` enables the read-only authorizer used by query embeds |
| sqlparser          | 0.62        | SQLite-dialect AST parsing for `dbquery` embed safety + editability detection |

### Dev Dependencies

| Crate                 | Role                         |
| --------------------- | ---------------------------- |
| tokio-test            | Async test helpers           |
| tempfile              | Temporary dirs in tests      |
| tower                 | Service test utilities       |
| http-body-util / http | Body inspection in API tests |

## Module Layout (`src/`)

| Module                  | Purpose                                                                                                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.rs`               | Entry point, CLI flag handling (`--health-check`), config loading, server startup, tag index build                                                                                                                                                  |
| `config.rs`             | `Settings` struct: loads from `config.yaml` + `HNOTES_*` env vars                                                                                                                                                                                   |
| `databases/mod.rs`      | HTTP DTO types for in-note databases: `HnotesDatabase`, `DatabaseSchema`, `DatabaseRow`, `ColumnDef`, `ColumnType`, `SortConfig`, `FilterConfig`, `DatabaseEntry`; `generate_id()` uses UUID v4 with prefix; `slug_from_name()` for filename generation. The `db_type` / `version` JSON-format fields were dropped when storage moved to SQLite. |
| `databases/storage.rs`  | High-level CRUD for `.hnotesdb` files (which are SQLite databases under the hood): create with slug + collision detection, read, schema diff (add/drop/rename columns inside a transaction), delete, list (recursive walk; opens each file RO to read the name from `_hnotesdb_meta`), row CRUD, reorder, query. Path-traversal validation on all parameters. Public function signatures preserved across the JSON→SQLite swap so the API layer is unchanged. |
| `databases/sqlite.rs`   | SQLite plumbing: `BOOTSTRAP_SQL` (creates `_hnotesdb_meta`, `_hnotesdb_columns`, `data`); `open_db()` / `open_db_readonly()`; `install_readonly_authorizer()` denying anything but `Select`/`Read`/`Function`/`Recursive`; cell encode/decode (`encode_cell`, `decode_cell`, `decode_cell_untyped`); `quote_ident`, `column_type_str`/`column_type_from_str`, `sqlite_affinity`; `FORMAT_VERSION` constant. |
| `databases/query.rs`    | `dbquery` embed safety + analysis. `analyze_select(sql) -> AnalyzedQuery { sql, editable, injected_row_id }`. Rejects anything that isn't a single `SELECT`. A query is editable iff its FROM is the bare `data` table with no JOIN, subquery, CTE, DISTINCT, HAVING, GROUP BY, or aggregate; editable queries auto-prepend `_row_id` to the projection. Aggregate detection uses the `AGGREGATE_FUNCTIONS` constant (`count`/`sum`/`avg`/`min`/`max`/`total`/`group_concat`/etc). |
| `logging.rs`            | `init()` fn: sets up tracing subscriber (pretty or JSON format)                                                                                                                                                                                     |
| `frontmatter/mod.rs`    | YAML frontmatter parser: extracts `banner` and `tags` fields from note frontmatter                                                                                                                                                                  |
| `api/mod.rs`            | Router construction, route definitions, health handler                                                                                                                                                                                              |
| `api/helpers.rs`        | `blocking()`, `resolve_effective_root()`, `validate_root_path()`, `join_root()`, `tag_index_path()`                                                                                                                                                 |
| `api/state.rs`          | `AppState` struct: holds `Arc<StorageEngine>`, `Arc<RwLock<TagIndex>>`, `Arc<SearchIndex>`, `ThemeManager`, `WorkspaceManager`, shared state                                                                                                        |
| `api/assets.rs`         | `GET /api/v1/assets/*path` handler for serving image files                                                                                                                                                                                          |
| `api/batch.rs`          | Batch trash and batch move handlers for `/api/v1/batch/trash` and `/batch/move`                                                                                                                                                                     |
| `api/error.rs`          | `AppError { error, message }` → `IntoResponse`, maps io errors to HTTP status, preserves safe user messages for 4xx                                                                                                                                 |
| `api/files.rs`          | `GET /api/v1/files` handler                                                                                                                                                                                                                         |
| `api/databases.rs`      | Database CRUD handlers for `/api/v1/databases/*` — path-based routing with internal action dispatch (rows, reorder); create, get, update, delete databases and rows                                                                                 |
| `api/import.rs`         | `POST /api/v1/notes/import` handler — multipart file upload, directory preservation, collision-safe naming                                                                                                                                          |
| `api/export.rs`         | `GET /api/v1/notes/export` handler — ZIP archive download (workspace/folder/note) and raw markdown download for single notes                                                                                                                        |
| `api/notes.rs`          | CRUD + move handlers for `/api/v1/notes/*`, tag + search index updates on create/update/delete/move                                                                                                                                                 |
| `api/system.rs`         | `POST /api/v1/system/pick-directory` — opens OS native folder dialog via rfd                                                                                                                                                                        |
| `api/trash.rs`          | Trash list/restore/empty handlers for `/api/v1/trash/*`                                                                                                                                                                                             |
| `api/tags.rs`           | `GET /api/v1/tags` and `GET /api/v1/tags/:tag` handlers                                                                                                                                                                                             |
| `api/themes.rs`         | Re-exports from `themes::handler` (theme CRUD + active theme)                                                                                                                                                                                       |
| `api/workspaces.rs`     | Re-exports from `workspaces::handler` (workspace CRUD + active workspace)                                                                                                                                                                           |
| `api/tests.rs`          | Integration tests for all API endpoints including tag, theme, and workspace APIs                                                                                                                                                                    |
| `tags/mod.rs`           | Module declaration, re-exports (`extract_tags`, `TagIndex`, `TagCount`, `NoteInfo`)                                                                                                                                                                 |
| `tags/extractor.rs`     | Tag extraction from YAML frontmatter `tags:` field (frontmatter-only, inline `#tag` NOT recognized)                                                                                                                                                 |
| `tags/index.rs`         | `TagIndex` with build/lookup/update/remove methods, `TagCount` and `NoteInfo` structs                                                                                                                                                               |
| `search/mod.rs`         | Module declaration, re-exports (`SearchIndex`, `SearchResult`)                                                                                                                                                                                      |
| `search/index.rs`       | `SearchIndex` with Tantivy: schema, build/update/query methods, `SearchResult` struct                                                                                                                                                               |
| `search/extractor.rs`   | Content extraction for search: frontmatter stripping, tag extraction for index fields                                                                                                                                                               |
| `storage/mod.rs`        | `StorageEngine` struct (root_dir, metadata_lock), re-exports                                                                                                                                                                                        |
| `storage/types.rs`      | `FileNode` (with `overview_path` for folder overview notes), `TrashEntry` structs, constants (`TRASH_DIR_NAME`, etc.)                                                                                                                               |
| `storage/path_util.rs`  | `PathUtil` struct: path sanitization, traversal prevention                                                                                                                                                                                          |
| `storage/helpers.rs`    | `rename_with_fallback`, `rename_exclusive`, `copy_dir_recursive`, `is_write_conflict`, `cleanup_empty_parents`                                                                                                                                      |
| `storage/tree.rs`       | `build_tree` recursive, `get_file_tree` impl                                                                                                                                                                                                        |
| `storage/crud.rs`       | `create_note`, `create_folder`, `open_note` (retained for tests/future streaming, currently unused by handlers), `move_or_rename`, `write_note`                                                                                                     |
| `storage/trash.rs`      | `move_to_trash`, `restore_from_trash`, `empty_trash`, `reconcile_trash`                                                                                                                                                                             |
| `storage/tests.rs`      | Unit tests for storage module                                                                                                                                                                                                                       |
| `themes/mod.rs`         | `ThemeManager`: CRUD for custom themes, active theme persistence (themes.json + active_theme.json)                                                                                                                                                  |
| `themes/handler.rs`     | Theme API handlers (list, create, get, update, delete, active)                                                                                                                                                                                      |
| `workspaces/mod.rs`     | `WorkspaceManager`: CRUD for workspaces, active preference persistence (.workspaces.json)                                                                                                                                                           |
| `workspaces/handler.rs` | Workspace API handlers (list, create, update, delete, active)                                                                                                                                                                                       |

## Storage

- **Engine**: `StorageEngine` — filesystem-backed for notes (`.md`) and metadata. Per-file SQLite for `.hnotesdb` databases (each `.hnotesdb` is its own SQLite file, opened lazily through rusqlite; no shared/global database).
- **Root**: configurable via `data_dir` (default `./data`).
- **Trash**: `.trash` hidden directory + `.trash_metadata.json` for tracking.
- **Workspaces**: `.workspaces.json` for workspace list and active preference.
- **Concurrency**: `Mutex<()>` on `metadata_lock` for trash metadata operations. SQLite work runs inside `tokio::task::spawn_blocking` (via `api::helpers::blocking()`); the storage layer itself is sync.
- **Optimistic concurrency**: `rename_exclusive` uses `O_EXCL` / write-conflict detection; `X-Modified-Time` header for note updates.
- **`.hnotesdb` schema**: bootstrapped by `databases::sqlite::BOOTSTRAP_SQL` on first open. Three tables — `_hnotesdb_meta` (key/value: name, default_view, sort_json, filters_json, format_version, created_at, updated_at), `_hnotesdb_columns` (id, name, type, options, position), and the user-facing `data` table whose `col_<uuid>` columns are added via `ALTER TABLE`. WAL mode + `foreign_keys=ON` at open. Type changes are not supported in v1 (no in-place ALTER TYPE in SQLite); add/drop/rename/reorder all work.
- **No migrations** for notes — pure filesystem. Database files carry `format_version` in `_hnotesdb_meta` for future schema evolution.

## Tag Index

- **In-memory**: `TagIndex` uses `HashMap<String, HashSet<String>>` mapping tag names to note paths.
- **Async-safe**: Wrapped in `Arc<tokio::sync::RwLock<TagIndex>>` in `AppState`.
- **Multi-root**: For absolute workspace roots, stores full paths (`/root/path/note.md`) so tag prefix filtering works across workspaces. Built via `build_from_workspace_roots()`.
- **Startup**: Built from scratch by scanning `.md` files across all workspace roots + data directory.
- **Incremental**: Updated on note create, update, delete, and move operations via `tag_index_path()`.
- **Lifecycle**: Rebuilt on each server restart; persistence planned for Phase 3.

## API Surface

Routes defined in `api/mod.rs` under `/api/v1/`. Legacy `/api/...` paths redirect with 307.

| Method | Path                            | Handler                            |
| ------ | ------------------------------- | ---------------------------------- |
| GET    | `/api/v1/health`                | `health`                           |
| GET    | `/api/v1/assets/*path`          | `assets::get_asset`                |
| POST   | `/api/v1/assets/upload`         | `assets::upload_asset`             |
| GET    | `/api/v1/assets/list`           | `assets::list_assets`              |
| GET    | `/api/v1/files`                 | `files::get_file_tree`             |
| GET    | `/api/v1/tags`                  | `tags::list_tags`                  |
| GET    | `/api/v1/tags/:tag`             | `tags::get_notes_for_tag`          |
| POST   | `/api/v1/notes`                 | `notes::create_note`               |
| GET    | `/api/v1/notes/*path`           | `notes::get_note`                  |
| PUT    | `/api/v1/notes/*path`           | `notes::update_note`               |
| DELETE | `/api/v1/notes/*path`           | `notes::delete_note`               |
| PUT    | `/api/v1/notes/move`            | `notes::move_note`                 |
| POST   | `/api/v1/notes/import`          | `import::import_notes`             |
| GET    | `/api/v1/notes/export`          | `export::export_notes`             |
| GET    | `/api/v1/trash`                 | `trash::list_trash`                |
| POST   | `/api/v1/trash/restore`         | `trash::restore_trash`             |
| DELETE | `/api/v1/trash/empty`           | `trash::empty_trash`               |
| POST   | `/api/v1/batch/trash`           | `batch::batch_trash`               |
| POST   | `/api/v1/batch/move`            | `batch::batch_move`                |
| GET    | `/api/v1/databases/*path`       | `databases::get_database`          |
| POST   | `/api/v1/databases`             | `databases::create_database`       |
| POST   | `/api/v1/databases/*path`       | `databases::post_database_subpath` (dispatches sub-actions: `/rows`, `/rows/:id`, `/reorder`, `/query`) |
| PUT    | `/api/v1/databases/*path`       | `databases::update_database`       |
| DELETE | `/api/v1/databases/*path`       | `databases::delete_database`       |
| GET    | `/api/v1/search`                | `search::search_notes`             |
| GET    | `/api/v1/themes`                | `themes::list_themes`              |
| POST   | `/api/v1/themes`                | `themes::create_theme`             |
| GET    | `/api/v1/themes/active`         | `themes::get_active_theme`         |
| PUT    | `/api/v1/themes/active`         | `themes::set_active_theme`         |
| GET    | `/api/v1/themes/:id`            | `themes::get_theme`                |
| PUT    | `/api/v1/themes/:id`            | `themes::update_theme`             |
| DELETE | `/api/v1/themes/:id`            | `themes::delete_theme`             |
| GET    | `/api/v1/workspaces`            | `workspaces::list_workspaces`      |
| POST   | `/api/v1/workspaces`            | `workspaces::create_workspace`     |
| GET    | `/api/v1/workspaces/active`     | `workspaces::get_active_workspace` |
| PUT    | `/api/v1/workspaces/active`     | `workspaces::set_active_workspace` |
| PUT    | `/api/v1/workspaces/:id`        | `workspaces::update_workspace`     |
| DELETE | `/api/v1/workspaces/:id`        | `workspaces::delete_workspace`     |
| POST   | `/api/v1/system/pick-directory` | `system::pick_directory`           |

**Auth model**: None (not yet implemented).

## Error Handling

- `AppError { error: io::Error, message: Option<String> }` wraps all handler errors.
- `AppError::new(err)` creates an error without a user-facing message (generic fallback).
- `AppError::user(err, message)` creates an error with a safe user-facing message for 4xx.
- `impl IntoResponse` maps `io::ErrorKind` → HTTP status:
  - `NotFound` → 404, `PermissionDenied` → 403, `AlreadyExists` → 409,
    `InvalidData`/`InvalidInput` → 400, write conflict → 409, else → 500.
- For 4xx responses, uses `self.message` if provided, otherwise a generic sanitized message.
- For 5xx errors, always uses a generic message and logs at `tracing::error!` level.
- Write conflict messages are passed through since they contain useful context
  (the relative note path) and no absolute filesystem paths.
- Response body: `{ "error": "<message>" }`

## Logging / Tracing

- `logging::init(level, format)` called from `main.rs` after config load.
- Formats: `pretty` (human-readable) or `json` (structured).
- Level controlled by `HNOTES_LOG_LEVEL` or `config.yaml` `log_level`.
- Container default: `RUST_LOG=hnotes_backend=info`.
- HTTP request/response tracing via `tower_http::TraceLayer`.

## Build Artifacts

| Path                            | Description                   |
| ------------------------------- | ----------------------------- |
| `target/release/hnotes-backend` | Release binary                |
| `target/debug/hnotes-backend`   | Debug binary                  |
| `target/debug/deps/`            | Incremental compilation cache |

## Architecture Boundaries

### API Layer vs Storage Layer

- **API handlers** (`src/api/*.rs`) handle HTTP concerns: extracting path/query params, status codes, response formatting. They delegate business logic to the storage layer.
- **Storage layer** (`src/storage/*.rs`) owns path resolution, validation, and filesystem operations. API handlers should not construct paths or resolve roots directly — use `StorageEngine::resolve_root()` or the `resolve_effective_root` / `validate_root_path` helpers in `api/helpers.rs`.
- **Path validation** always goes through `validate_path()` or `sanitize_path()` in `storage/path_util.rs`. Never accept user-provided paths without validation.
- **URL encoding** uses `percent_encoding::utf8_percent_encode` from the `percent-encoding` crate. Never hand-roll URL encoding.

### Shared Helpers

Before creating a new helper function, check these files for existing utilities:

- `src/api/helpers.rs` — `blocking()`, `resolve_effective_root()`, `validate_root_path()`, `join_root()`
- `src/storage/helpers.rs` — `atomic_write_json()`, `rename_with_fallback()`, `rename_exclusive()`, `copy_dir_recursive()`, `is_write_conflict()`, `cleanup_empty_parents()`
- `src/storage/path_util.rs` — `PathUtil::sanitize_path()`, `PathUtil` methods

### Atomic Operations

- Always prefer atomic primitives: `create_new(true)`, `atomic_write_json()`, `rename_exclusive()`.
- Never use check-then-act patterns for filesystem operations without atomic guarantees. The TOCTOU window is real.
- When persisting data, write to a temp file then rename to the target (the `atomic_write_json` pattern).

### Error Handling

- Use `AppError::user(err, message)` for 4xx errors — the message is safe for clients.
- Use `AppError::new(err)` for 5xx errors — never leak internal details.
- The `blocking()` free function in `api/state.rs` replaces `spawn_blocking+map_error` boilerplate. Use it for all blocking operations.

---

_Last updated: 2026-05-10. If you find this file stale, flag it to the user — do not silently work around it._

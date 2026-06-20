# Backend Module Documentation

## `config` Module

- **Purpose**: Handles application configuration loading and merging.
- **Key Logic**: Uses the `config` crate to merge default values, `config.yaml`, and environment variables (prefixed with `HNOTES_`).
- **Primary Struct**: `Settings` — includes port, data_dir, log_level, log_format, cors_origins, security_level.
- **File**: `src/config.rs`

## `logging` Module

- **Purpose**: Provides structured observability for the application.
- **Key Logic**: Initializes a `tracing-subscriber` with an `EnvFilter`, allowing log levels to be controlled via the `RUST_LOG` environment variable.
- **File**: `src/logging.rs`

## `frontmatter` Module

- **Purpose**: Parses YAML frontmatter from markdown notes.
- **Key Logic**: Extracts `banner` and `tags` fields from YAML frontmatter between `---` delimiters.
- **File**: `src/frontmatter/mod.rs`

## `storage` Module

- **Purpose**: Manages the physical markdown file hierarchy on disk.
- **Architecture**: Split into focused submodules for maintainability.

### Module Structure

| File           | Responsibility                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------- |
| `types.rs`     | `FileNode` (with `modified`, `created`, `size` fields), `TrashEntry` structs + constants          |
| `helpers.rs`   | `rename_with_fallback`, `copy_dir_recursive`, `is_write_conflict`, `atomic_write_json`            |
| `path_util.rs` | `PathUtil` struct: `sanitize_path()` for path validation and traversal prevention                 |
| `tree.rs`      | `build_tree`, `get_file_tree_at` — tree building with dot-file hiding and overview note detection |
| `crud.rs`      | `create_note(_at)`, `create_folder(_at)`, `open_note`, `write_note(_at)`, `move_or_rename(_at)`   |
| `trash.rs`     | All trash operations + `reconcile_trash` + private helpers                                        |

### Key Types

- **`FileNode`**: Recursive data structure representing a file or folder in the note tree. Fields: `name`, `path`, `is_dir`, `children`, `modified`, `created`, `size`, `overview_path` (for folder overview notes).
- **`TrashEntry`**: Metadata for a trashed item (id, original_path, is_dir, deleted_at).

### `_at()` Variants (v0.11.0)

Storage operations accept `_at()` variants that take an explicit root path parameter: `create_note_at(root, path)`, `write_note_at(root, path, ...)`, `move_or_rename_at(root, old, new)`, `move_to_trash_at(root, path)`, `get_file_tree_at(root)`. These support workspace-scoped operations where the API passes `?root=` as an absolute path.

### Atomic Write Strategy

`write_note` writes content to a UUID-named temporary file, syncs to disk, then atomically renames to the target path. `atomic_write_json()` applies the same pattern to JSON config files (themes, workspaces).

### Optimistic Concurrency Control

- `write_note` accepts `expected_modified: Option<SystemTime>`.
- When `Some(timestamp)`, compares file's current mtime against expected value.
- If mismatch or file deleted → write conflict error (HTTP 409).

### Trashcan (Soft Delete) Design

- Items moved to `.trash/<uuid>` with metadata tracking.
- `reconcile_trash()` auto-repairs mismatches between metadata and disk.
- `.trash` directory excluded from tree listings.

## `api` Module

- **Purpose**: HTTP API layer using Axum web framework.
- **Architecture**: Split into focused submodules for maintainability.

### Module Structure

| File            | Responsibility                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mod.rs`        | Router construction, API prefix `/api/v1/`, legacy `/api/...` redirects (307), shared constants                                                                                          |
| `helpers.rs`    | `resolve_effective_root()`, `validate_root_path()`, `join_root()`, `tag_index_path()`, `blocking()`                                                                                      |
| `state.rs`      | `AppState`: holds `Arc<StorageEngine>`, `Arc<RwLock<TagIndex>>`, `ThemeManager`, `WorkspaceManager`                                                                                      |
| `notes.rs`      | Note CRUD handlers (create, read, update, delete, move) — all support `?root=` query parameter                                                                                           |
| `files.rs`      | File tree endpoint handler — `GET /api/v1/files?root={path}`                                                                                                                             |
| `assets.rs`     | Asset upload (`POST /upload`), serving (`GET /assets/*`), listing (`GET /list`)                                                                                                          |
| `batch.rs`      | Batch trash and batch move handlers — support `?root=` + per-path validation                                                                                                             |
| `system.rs`     | `GET /api/v1/system/list-directory` (in-app directory browser) + `POST /api/v1/system/create-directory` + `GET /api/v1/version` — replaced the old `rfd`-based `pick-directory` endpoint |
| `trash.rs`      | Trash operations (list, restore, empty)                                                                                                                                                  |
| `tags.rs`       | Tag listing (`GET /api/v1/tags`) and per-tag note listing (`GET /api/v1/tags/:tag`)                                                                                                      |
| `themes.rs`     | Re-exports from `themes::handler` (theme CRUD + active theme)                                                                                                                            |
| `workspaces.rs` | Re-exports from `workspaces::handler` (workspace CRUD + active workspace)                                                                                                                |
| `error.rs`      | `AppError` type — maps `io::ErrorKind` → HTTP status, sanitizes 5xx messages                                                                                                             |
| `tests.rs`      | Integration tests for all API endpoints (957 total backend tests)                                                                                                                        |

### Key Handlers

**`resolve_effective_root(storage_root, root: Option<&str>)`**: Resolves a `?root=` parameter to a `PathBuf`. For absolute `root` paths, canonicalizes and returns directly (no joining with `storage_root`). For relative paths (backward compat), joins with `storage_root` and ensures containment.

**`tag_index_path(root, path)`**: Computes the path stored in the tag index. For absolute roots, returns `root/path` (full path). For relative roots, returns just `path`. Ensures tags API prefix filtering works correctly for both cases.

## `tags` Module

- **Purpose**: Tag extraction and in-memory indexing.
- **File**: `src/tags/mod.rs`, `extractor.rs`, `index.rs`

### Tag Index (`index.rs`)

- `HashMap<String, HashSet<String>>` mapping tag names → note paths.
- `build_from_dir(path)` — indexes all `.md` files under a directory.
- `build_from_workspace_roots(roots)` — indexes .md files across multiple workspace roots (absolute paths stored as `root/relative`).
- Incremental updates: `update_note(path, tags)`, `remove_note(path)`.
- Rebuilt on each server restart; persistence planned for Phase 3.

### Tag Extraction (`extractor.rs`)

- Extracts tags exclusively from YAML frontmatter `tags:` field (e.g., `tags: [design, ideas]`).
- Inline `#tag` syntax in note content is NOT recognized.
- Supports both `tags: [a, b, c]` and `tags: a` formats.

## `themes` Module

- **Purpose**: Theme CRUD and active theme persistence.
- **Files**: `src/themes/mod.rs` (`ThemeManager`), `src/themes/handler.rs` (API handlers)
- Persisted to `.themes.json` and `.active_theme.json`.
- All writes use `atomic_write_json()` for crash safety.

## `workspaces` Module

- **Purpose**: Workspace CRUD and active workspace preference.
- **Files**: `src/workspaces/mod.rs` (`WorkspaceManager`), `src/workspaces/handler.rs` (API handlers)
- Persisted to `.workspaces.json`.
- `root_path` must be absolute and exist as a directory.
- `check_workspace_overlap()` prevents nested/overlapping workspace roots.
- No auto-provisioning — server starts with zero workspaces.

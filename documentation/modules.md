# Backend Module Documentation

## `config` Module
- **Purpose**: Handles application configuration loading and merging.
- **Key Logic**: Uses the `config` crate to merge default values, `config.yaml`, and environment variables (prefixed with `HNOTES_`).
- **Primary Struct**: `Settings`

## `logging` Module
- **Purpose**: Provides structured observability for the application.
- **Key Logic**: Initializes a `tracing-subscriber` with an `EnvFilter`, allowing log levels to be controlled via the `RUST_LOG` environment variable.

## `storage` Module
- **Purpose**: Manages the physical markdown file hierarchy on disk.
- **Architecture**: Split into focused submodules for maintainability.

### Module Structure

| File | Responsibility |
|------|---------------|
| `types.rs` | `FileNode` (with `modified`, `created`, `size` fields), `TrashEntry` structs + constants (`TRASH_DIR_NAME`, `TRASH_METADATA_FILE`, `WRITE_CONFLICT_PREFIX`, `EXDEV_ERROR_CODE`) |
| `helpers.rs` | `rename_with_fallback`, `copy_dir_recursive`, `is_write_conflict` |
| `tree.rs` | `build_tree`, `get_file_tree` impl block (populates `modified`, `created`, `size` from filesystem metadata) |
| `crud.rs` | `create_note`, `create_folder`, `open_note`, `move_or_rename`, `write_note` |
| `trash.rs` | All trash operations + `reconcile_trash` + private helpers |
| `tests.rs` | All 27 unit tests |

### Key Types
- **`FileNode`**: Recursive data structure representing a file or folder in the note tree. Fields: `name`, `path`, `is_dir`, `children`, `modified` (Option<u64> epoch seconds), `created` (Option<u64> epoch seconds), `size` (Option<u64> bytes; None for directories).
- **`TrashEntry`**: Metadata for a trashed item (id, original_path, is_dir, deleted_at).
### Constants
- `TRASH_DIR_NAME` (`.trash`): Hidden directory for soft-deleted items.
- `TRASH_METADATA_FILE` (`.trash_metadata.json`): JSON metadata file within `.trash`.
- `WRITE_CONFLICT_PREFIX` (`"Write conflict:"`): Prefix for detecting write conflict errors.
- `EXDEV_ERROR_CODE`: Platform-specific cross-device link error (18 on Unix, 17 on Windows).

### CRUD Operations
- `create_note(path)`: Creates a new `.md` file with path sanitization.
- `create_folder(path)`: Creates a new directory.
- `open_note(path)`: Opens a note file for streaming, returning `(File, SystemTime, u64)` — file handle, modification time, and size in bytes from a single metadata call (M16).
- `move_or_rename(old_path, new_path)`: Moves or renames files/directories with cross-filesystem fallback. Used by the PUT /api/v1/notes/move endpoint.
- `write_note(path, content, expected_modified)`: Atomically writes note content. Accepts `Option<SystemTime>` for optimistic concurrency control.

### Atomic Write Strategy
`write_note` writes content to a UUID-named temporary file, syncs to disk, then atomically renames to the target path.

### Optimistic Concurrency Control
- `write_note` accepts `expected_modified: Option<SystemTime>`.
- When `Some(timestamp)`, compares file's current mtime against expected value.
- If mismatch or file deleted → write conflict error.
- `is_write_conflict(error)` detects conflict errors for API layer (→ HTTP 409).
- Pass `None` for unconditional writes.

### Trashcan (Soft Delete) Design
- `move_to_trash(path)`: Moves to `.trash/<uuid>` with metadata tracking and TOCTOU hardening.
- `list_trash()`: Returns all trash entries (auto-reconciles first).
- `restore_from_trash(trash_id, target_path)`: Restores to original or custom path, with `.trash` guard.
- `empty_trash()`: Permanently deletes all trash contents.
- `reconcile_trash()`: Removes stale metadata entries and orphaned disk files.
- `.trash` directory is excluded from `get_file_tree()`.
- Metadata persisted atomically in `.trash_metadata.json`.
- Canonical path comparison prevents deleting/restoring items inside `.trash`.

### File Locking
- `metadata_lock: Mutex<()>` on `StorageEngine` serializes load-modify-save sequences in trash operations.
- Mutex poison recovery via `unwrap_or_else(|e| e.into_inner())`.

### TOCTOU Hardening
- In `move_to_trash`, after `sanitize_path`:
  - `symlink_metadata()` captures file type.
  - Re-canonicalization verifies type consistency.
  - Returns `"Path changed during operation"` error on mismatch.

### Cross-Filesystem Rename Fallback
- `rename_with_fallback(src, dst)`: Falls back to copy-then-delete on `EXDEV` errors.
- `copy_dir_recursive(src, dst)`: Recursively copies directory trees.
- Used in `move_to_trash`, `restore_from_trash`, `move_or_rename`, `write_note`.

### Crash Recovery
- `reconcile_trash()`: Called automatically (best-effort) at start of `list_trash()`.
  1. Removes stale metadata entries whose disk files are missing.
  2. Removes orphaned disk files not referenced in metadata.
  3. Saves cleaned metadata only if changes were made.
- `empty_trash()` has a TODO for additional crash consistency.

### Error Handling
- Corrupted `.trash_metadata.json` returns `Err(InvalidData)`.
- Write conflict errors use `WRITE_CONFLICT_PREFIX` constant.
- Error messages include path context.

### Deferred Items
- **Future**: Async filesystem operations (`tokio::fs` or `spawn_blocking`).
- **Future**: Typed `uuid::Uuid` for `TrashEntry.id` instead of `String`.

## `api` Module
- **Purpose**: HTTP API layer using Axum web framework.
- **Architecture**: Split into focused submodules for maintainability.

### Module Structure

| File | Responsibility |
|------|---------------|
| `mod.rs` | Router construction with `/api/v1/` prefix + legacy `/api/...` redirects (307 Temporary Redirect) |
| `notes.rs` | Note CRUD handlers (create, read, update, delete, move) + `UpdateNoteResponse` with `modified` field + null byte content validation |
| `files.rs` | File tree endpoint handler |
| `trash.rs` | Trash operations (list, restore, empty) |
| `error.rs` | `AppError` type for error handling |
| `state.rs` | `AppState` type alias (Arc<StorageEngine>) |
| `tests.rs` | All 83 API handler tests |

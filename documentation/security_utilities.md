# Shared Security Utilities

## Overview

The `api/helpers.rs` module provides shared input validation helpers used across all API endpoints that accept `?root=` query parameters or path parameters. These functions implement defense-in-depth checks at the API layer before reaching the storage engine.

**Added in**: v0.8.1

---

## Functions

### `validate_root_path(root: &str) -> Result<(), AppError>`

Quick, purely syntactic validation of a `?root=` query parameter. Rejects:

- `..` path traversal segments (e.g., `../etc`, `foo/../bar`)
- Empty path segments from double slashes (`//` or `\\`)

Returns `AppError` with `InvalidInput` status code (400) on failure.

**Usage**: Call before any filesystem operations on the root parameter. This provides early rejection of malformed requests without touching the filesystem.

### `resolve_effective_root(storage_root: &Path, root: &Option<String>) -> Result<PathBuf, AppError>`

Resolves the effective root directory for workspace-scoped operations:

1. If `root` is `None` or empty/whitespace, returns `storage_root` unchanged.
2. Calls `validate_root_path` for syntactic validation.
3. Joins `root` with `storage_root`.
4. If the resulting directory exists, canonicalizes both paths and verifies the resolved path stays within `storage_root` (containment check).

Returns `AppError` on failure:
- 400 for `..` segments or empty segments
- 403 for paths that escape the storage root
- 500 for canonicalization failures

**Usage**: Used by `get_asset`, `upload_asset`, `list_assets`, and `get_note` to resolve workspace-scoped paths.

### `join_root(root: &str, path: &str) -> String`

Simple concatenation helper for joining a root path with a relative path. If `root` ends with `/`, concatenates directly; otherwise inserts `/` between them.

Replaces raw `format!("{}/{}", root, path)` concatenation, ensuring consistent separator handling.

**Usage**: Used by `batch_trash` and `batch_move` to construct full paths from workspace root and relative path.

### `validate_path(path: &str) -> Result<(), AppError>` (in `api/notes.rs`)

Validates note/path strings for basic sanity. Rejects:

- Empty or whitespace-only paths
- Paths containing `..` traversal segments (both `/` and `\\` separators)
- Paths containing null bytes (`\0`)

**Visibility**: `pub` — used by both `notes.rs` handlers and `batch.rs`.

---

## Change Log

### v0.8.1 — Round 2 Critique Fixes

Addressed all items from Round 2 backend critique (Phase 1 — Shared Security Utilities):

- **[P1-001]** Extracted `resolve_effective_root`, `validate_root_path`, and `join_root` into `api/helpers.rs`. Updated `assets.rs`, `notes.rs`, `batch.rs`, and `files.rs` to use these shared helpers instead of hand-rolled or duplicated logic.
- **[P1-002]** Added `validate_path` calls for each path in `batch_trash` and `batch_move` loop bodies, before delegating to storage operations.
- **[P2-001]** Enhanced `validate_path` in `notes.rs` to also check for `..` path traversal components (both `/` and `\\` separators).
- **[P2-002]** Added `validate_path` calls to `delete_note`, `update_note`, and `get_note` handlers in `notes.rs`.
- **[P2-003]** Replaced hand-rolled root directory joining in `get_note` with `resolve_effective_root` from `api/helpers.rs`.
- **[P2-004]** Added `validate_root_path` call to `get_file_tree` in `files.rs` for early API-layer rejection.
- **[P2-005]** Moved `Theme`, `ThemesConfig`, `ActiveTheme` types to `themes/mod.rs` and `Workspace`, `WorkspacesConfig` types to `workspaces/mod.rs`. Updated all imports across `themes/handler.rs`, `workspaces/handler.rs`, `api/tests.rs`, and removed them from `storage/types.rs`.
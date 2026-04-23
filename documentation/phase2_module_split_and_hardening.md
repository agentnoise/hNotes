# Phase 2: Module Splitting & Hardening — v0.3.0

## Overview

This document covers the Phase 2 deferred items implemented for the hnotes-backend storage module, bumping the version from 0.2.0 to 0.3.0.

## 1. Module Splitting

The monolithic `src/storage/mod.rs` (1051 lines) was split into focused submodules:

| File | Responsibility |
|------|---------------|
| `mod.rs` | Re-exports, module declarations, `StorageEngine` struct definition |
| `types.rs` | `FileNode`, `TrashEntry`, `NoteContent` structs + constants (`TRASH_DIR_NAME`, `TRASH_METADATA_FILE`, `WRITE_CONFLICT_PREFIX`, `EXDEV_ERROR_CODE`) |
| `path_util.rs` | `PathUtil` struct with `sanitize_path` and `normalize_separators` |
| `helpers.rs` | `rename_with_fallback`, `copy_dir_recursive`, `cleanup_empty_parents`, `is_write_conflict` |
| `tree.rs` | `build_tree`, `get_file_tree` methods (impl block for `StorageEngine`) |
| `crud.rs` | `create_note`, `create_folder`, `read_note`, `read_note_with_metadata`, `move_or_rename`, `write_note` |
| `trash.rs` | All trash operations: `move_to_trash`, `list_trash`, `restore_from_trash`, `empty_trash`, `reconcile_trash` + private helpers |
| `tests.rs` | All 27 unit tests |

**Public API remains fully backward-compatible** via re-exports in `mod.rs`.

## 2. File Locking for Metadata

A `metadata_lock: Mutex<()>` field was added to `StorageEngine`:

- **`move_to_trash`**: Acquires lock around load-modify-save metadata sequence
- **`restore_from_trash`**: Acquires lock around load-modify-save metadata sequence
- **`empty_trash`**: Acquires lock around delete-all + save-empty-metadata sequence
- **`reconcile_trash`**: Acquires lock around load-filter-save metadata sequence
- **`list_trash`**: Calls `reconcile_trash()` (which acquires lock) before loading metadata

Mutex poison is recovered via `unwrap_or_else(|e| e.into_inner())`.

## 3. TOCTOU Hardening for move_to_trash

After `sanitize_path` returns a canonical path, `move_to_trash` now:

1. Calls `fs::symlink_metadata()` on the canonical path to capture the file type
2. Re-canonicalizes the path and verifies the file type matches
3. Returns `"Path changed during operation"` error if verification fails

This prevents race conditions where a symlink replaces a directory between sanitize and rename.

**Known limitation**: The verification runs before lock acquisition. For MVP this is acceptable; future work could use `openat2` with `RESOLVE_BENEATH` on Linux.

## 4. Crash Recovery — reconcile_trash()

New `pub fn reconcile_trash(&self) -> io::Result<()>` method that:

1. **Removes stale metadata entries**: Checks each entry's disk file exists; removes entries whose files are missing
2. **Removes orphaned disk files**: Scans `.trash` directory for files/dirs not referenced in metadata and removes them
3. **Saves cleaned metadata**: Only writes to disk if changes were made

`list_trash()` automatically calls `reconcile_trash()` (best-effort, logs errors) before returning entries.

## 5. Bug Fix — .expect() Panics

Replaced `.expect("sanitize_path guarantees path is within root_dir")` in `move_to_trash` with `.map_err()` to return a proper `InvalidData` error instead of panicking.

Added `tracing::warn!` to the `canonicalize` fallback in `cleanup_empty_parents`.

## 6. Version Bump

`Cargo.toml` version updated from `0.2.0` to `0.3.0`.

## Test Coverage

27 tests total (24 original + 3 new):

| New Test | Purpose |
|----------|---------|
| `test_reconcile_trash_removes_stale_entries` | Verifies stale metadata entries are removed when disk files are missing |
| `test_reconcile_trash_removes_orphaned_files` | Verifies orphaned disk files are removed when not in metadata |
| `test_reconcile_trash_no_changes_when_consistent` | Verifies reconcile is a no-op when metadata and disk are consistent |

## Code Review Summary

Reviewed by developer agent. Key findings addressed:

- **Critical (Fixed)**: `.expect()` replaced with `.map_err()` to prevent panics
- **Medium (Fixed)**: Added `tracing::warn!` for silent canonicalize fallback
- **Documented (Not fixed, MVP)**: TOCTOU verification runs before lock acquisition

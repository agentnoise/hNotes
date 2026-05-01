# Backend Fix Implementation Plan

**Created**: 2026-04-28
**Source**: `critique/full_review_findings.md` Sections 1-5
**Decisions**: All 6 phases, config-driven CORS, move Theme/Workspace types to their own modules
**Scope**: 4 P1 items, 40 P2 items (29 P2 items addressed, 11 P3 items deferred)

---

## Phase 1: Shared Security Utilities

**Goal**: Extract shared validation helpers that all `?root=` consumers use. Foundational phase — everything else depends on these utilities.

### 1a. Create `api/helpers.rs` — shared validation functions

**New file**: `src/api/helpers.rs`

Extract these functions:
- `resolve_effective_root(storage_root, root) -> Result<PathBuf, AppError>` — from `api/assets.rs:73-129`. Validates `..` segments, empty segments, canonicalizes and checks containment.
- `validate_root_path(root: &str) -> Result<(), AppError>` — just the `..` and empty segment checks, without canonicalization. Used for early rejection before any filesystem ops.
- `join_root(root: &str, path: &str) -> String` — replaces the `format!("{}/{}", root, path)` pattern in `batch.rs`.

Update `api/mod.rs`:
- Add `pub mod helpers;`
- Declare `pub use helpers::{resolve_effective_root, validate_root_path, join_root};`

**Closes**: DRY-009, DRY-015, DRY-010

### 1b. Enhance `validate_path` — add `..` component check

**File**: `api/notes.rs:70-87`

Add before the null byte check:
```rust
if path.split('/').any(|c| c == "..") {
    return Err(AppError::user(
        io::Error::new(io::ErrorKind::InvalidInput, "Path cannot contain '..' segments"),
        "Path cannot contain '..' segments".to_string(),
    ));
}
```

**Closes**: API-003

### 1c. Add `validate_path` calls to missing handlers

**Files**: `api/notes.rs`
- `delete_note` (line 324): add `validate_path(&path)?;`
- `update_note` (line 280): add `validate_path(&path)?;`
- `get_note` (line 134): add `validate_path(&path)?;` and call `validate_root_path` on `query.root`

**Closes**: SEC-013, SEC-014, SEC-015

### 1d. Use shared helpers in all `?root=` consumers

**Files to update**:
- `api/notes.rs:get_note` — replace hand-rolled root joining (lines 140-149) with `resolve_effective_root`
- `api/files.rs:get_file_tree` — add `validate_root_path` call before delegating to storage
- `api/assets.rs` — replace local `resolve_effective_root` with import from `helpers`
- `api/batch.rs:batch_trash` — use `validate_root_path` + `join_root` instead of format concatenation
- `api/batch.rs:batch_move` — same

**Closes**: SEC-012, SEC-017, API-002

### 1e. Move Theme/Workspace types out of `storage/types.rs`

**Files**:
- Move `Theme`, `ThemesConfig`, `ActiveTheme` from `storage/types.rs:51-85` to `themes/mod.rs`
- Move `Workspace`, `WorkspacesConfig` from `storage/types.rs:87-110` to `workspaces/mod.rs`
- Keep `storage/types.rs` for: `FileNode`, `TrashEntry`, `TRASH_DIR_NAME`, `TRASH_METADATA_FILE`, `WRITE_CONFLICT_PREFIX`, `EXDEV_ERROR_CODE`
- Update all imports across the codebase

**Closes**: STYLE-005

### Phase 1 Verification
- `cargo build --all` — compilation check
- `cargo test --all` — all 220+ tests must pass
- `cargo clippy -- -D warnings` — no new warnings

---

## Phase 2: Storage Layer Hardening

**Goal**: Fix TOCTOU races, symlink traversal, and DRY violations in the storage layer.

### 2a. `write_note` — use `create_new(true)` for temp file
**File**: `storage/crud.rs:220` — replace `fs::File::create(&temp_path)` with `fs::OpenOptions::new().write(true).create_new(true).open(&temp_path)`
**Closes**: SEC-008

### 2b. `create_note` — use `create_new(true)`, remove exists check
**File**: `storage/crud.rs:12-29` — replace `if final_path.exists() … File::create` with `OpenOptions::new().write(true).create_new(true).open()`, mapping `AlreadyExists` error
**Closes**: SEC-009

### 2c. `sanitize_path` — canonicalize parent for non-existent paths
**File**: `storage/path_util.rs:15-23` — when path doesn't exist, canonicalize the parent directory and verify it starts with `canonical_root`
**Closes**: SEC-007

### 2d. `copy_dir_recursive` — skip symlinks
**File**: `storage/helpers.rs:92-105` — use `entry.file_type()` to detect symlinks, skip them with a warning log
**Closes**: SEC-011

### 2e. Extract overview note helpers
Add `overview_note_name(dir_name: &str) -> String` and `is_overview_note(file_name, parent_dir_name) -> bool` to `storage/helpers.rs` or `types.rs`. Update all 3 consumers in `crud.rs` and `tree.rs`.
**Closes**: DRY-003, DRY-004

### 2f. Use `self.relative_path()` in `build_tree`
**File**: `storage/tree.rs:100-108, 161-169` — replace duplicated canonicalize+strip pattern with `self.relative_path(&path)`
**Closes**: DRY-005

### 2g. Reorder `get_file_tree_scoped` — validate before creating dir
**File**: `storage/tree.rs:59-74` — move `fs::create_dir_all` to after the containment check
**Closes**: EFF-004

### Phase 2 Verification
- `cargo test --all` — especially `cargo test -- storage`
- `cargo clippy -- -D warnings`

---

## Phase 3: API Layer Consistency

**Goal**: Reduce boilerplate, fix error leaking, share constants.

### 3a. Add `AppState::block()` helper
**File**: `api/state.rs` — add `async fn blocking<F, T>()` method wrapping `spawn_blocking` + JoinError → AppError conversion. Update all ~12 call sites.
**Closes**: DRY-007, STYLE-008

### 3b. `get_note` — single file read
**File**: `api/notes.rs:153-168` — use `File::open` + `metadata()` + `read_to_end` in one open
**Closes**: EFF-007

### 3c. Batch error mapping — sanitize 5xx errors
**File**: `api/batch.rs:144-149, 352-360` — replace `_ => e.to_string()` with `_ => "Internal error".to_string()`
**Closes**: STYLE-012

### 3d. Share `MAX_UPLOAD_SIZE` and `ASSETS_DIR` constants
**File**: `api/mod.rs` — add constants, update `assets.rs` and router definition to reference them
**Closes**: DRY-001, STYLE-010

### 3e. Add depth limit to `visit_dir`
**File**: `api/assets.rs:380-429` — add `depth` param, limit to 2 levels max
**Closes**: STYLE-011

### 3f. Remove duplicate `create_dir_all`
**File**: `api/assets.rs:316` — remove the second `create_dir_all` call
**Closes**: EFF-012

### Phase 3 Verification
- `cargo test --all`, `cargo clippy -- -D warnings`, `cargo fmt -- --check`

---

## Phase 4: Atomic Persistence & TOCTOU Fixes

**Goal**: Crash-safe persistence for themes and workspaces.

### 4a. Extract `atomic_write_json()` helper
**File**: `storage/helpers.rs` — add async-safe atomc write (temp file + rename). Wraps in `spawn_blocking` for tokio callers.

### 4b-c. Use `atomic_write_json` in ThemeManager and WorkspaceManager
**Files**: `themes/mod.rs`, `workspaces/mod.rs` — replace `tokio::fs::write` with atomic write
**Closes**: SEC-020, SEC-021

### 4d. Fix `save_active` order — update memory before disk
**File**: `themes/mod.rs:101-108` — reverse order: update in-memory, write disk, revert on failure
**Closes**: API-007

### 4e. Fix `update_theme` TOCTOU — pass name into atomic update
**File**: `themes/mod.rs:73-85` — add `new_name: Option<&str>` parameter, check duplicate inside write lock (same as WorkspaceManager pattern). Update `themes/handler.rs` to remove pre-check.
**Closes**: STYLE-014

### Phase 4 Verification
- `cargo test --all`, `cargo clippy -- -D warnings`
- Manual: kill server during theme save, verify recovery

---

## Phase 5: Tag Index Service

**Goal**: Centralize tag index updates so they can't get out of sync with storage operations.

### 5a. Create service methods on AppState
**File**: `api/state.rs` — add `delete_note_with_tags`, `move_note_with_tags`, `create_note_with_tags`, `update_note_with_tags`. Update all `notes.rs` handlers to call these instead of doing storage + tag index updates manually.
**Closes**: DRY-008, DRY-011

### 5b. Refactor `build_from_dir` to use `collect_md_contents`
**File**: `tags/index.rs:84-132` — replace `scan_dir_recursive` with call to `collect_md_contents` + tag extraction loop. Remove `scan_dir_recursive`.
**Closes**: DRY-012

### 5c. Batch spawn_blocking — group all I/O per batch
**File**: `api/batch.rs` — single `spawn_blocking` for all paths, collect results, then one tag index update pass
**Closes**: EFF-010

### Phase 5 Verification
- `cargo test --all` — especially tag index and API integration tests
- Verify tag panel updates correctly after CRUD operations

---

## Phase 6: Remaining P2 Items

### 6a. Config-driven CORS
**File**: `config.rs` — add `cors_origins: Vec<String>` field, default `["*"]`. **File**: `main.rs` — use config value to build CorsLayer. When `cors_origins != ["*"]`, parse as specific origins.
**Closes**: SEC-001

### 6b. Repurpose `security_level`
**File**: `config.rs` — when `security_level: "strict"` and `cors_origins` not explicitly set, default cors_origins to `["http://localhost:5173"]`
**Closes**: SEC-002

### 6c. Update Containerfile VERSION
**File**: `Containerfile:10,37` — change `ARG VERSION=0.6.0` to `0.8.0`, remove duplicate declaration
**Closes**: SEC-003

### 6d. Replace hand-rolled percent-encoding
Add `percent-encoding = "2"` to `Cargo.toml`. **File**: `api/mod.rs:130-151` — replace `redirect_notes_path` and `redirect_workspace_id` with `percent_encoding::utf8_percent_encode`
**Closes**: STYLE-002, STYLE-003

### 6e. Add `StorageEngine::resolve_root()` method
**File**: `storage/mod.rs` — storage-layer equivalent of `resolve_effective_root` for internal callers
**Closes**: STYLE-007

### 6f. Validate root in `files.rs`; document `is_circular_move` limitation
**File**: `api/files.rs` — call `validate_root_path`. **File**: `api/batch.rs:376` — add comment about lexical comparison limitation
**Closes**: API-002, API-006

### Phase 6 Verification
- `cargo test --all`, `cargo clippy -- -D warnings`, `cargo fmt -- --check`
- Test CORS from different origin

---

## P3 Items — Deferred

All 29 P3 items documented in `critique/full_review_findings.md`. Notable for future:

| ID | Title | Note |
|----|-------|------|
| SEC-004 | VOLUME directive orphaned volumes | Accept trade-off |
| SEC-006 | Cargo.lock should be committed | Quick fix, safe |
| SEC-018 | Upload content-type fallback | Document behavior |
| SEC-022 | Tilde fence not recognized | Markdown spec |
| STYLE-001 | Import grouping | Cosmetic |
| DRY-002 | Legacy redirects | May remove legacy |
| EFF-008 | create+write non-atomic | Future: create_with_content |
| EFF-013 | Tag index rebuild on startup | Phase 3 persistence |
| API-008 | Theme CSS not sanitized | Defense-in-depth |

---

## Dependency Graph & Execution Order

```
Phase 1 (Shared Security) ──┬──> Phase 3 (API Consistency) ──> Phase 5 (Tag Index Service)
                             ├──> Phase 4 (Atomic Persistence)
                             └──> Phase 6 (Remaining P2s)
Phase 2 (Storage Hardening) — independent, can run parallel with Phase 1
```

**Recommended**: Run Phases 1 & 2 in parallel, then 3, 4, 6 in any order, then 5 last.

**Per phase**: Run full test suite + clippy + fmt. Commit per phase.
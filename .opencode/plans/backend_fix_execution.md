# Backend Fix Execution Plan

**Created**: 2026-04-28
**Strategy**: Phase-by-phase. Copy findings into `critique/backend_critique.md` with status `changes_requested`, then invoke `hnotes-backend-dev` skill to implement. After each phase, run `cargo test --all && cargo clippy -- -D warnings && cargo fmt -- --check`.

---

## Execution Protocol

For each phase:
1. Update `critique/backend_critique.md` with the items for that phase (set `status: changes_requested`, increment `round`)
2. Invoke `hnotes-backend-dev` skill — it will read the critique and address items
3. After the skill completes, verify: `cargo test --all && cargo clippy -- -D warnings && cargo fmt -- --check`
4. Commit the phase with a descriptive message
5. Move to next phase

---

## Phase 1: Shared Security Utilities

### Backend Critique Content (write to `critique/backend_critique.md`)

```markdown
---
round: 2
status: changes_requested
reviewed_version: 0.8.0
---

# Backend Code Critique — Round 2 (Full Review: Phase 1 — Shared Security)

This round addresses findings from the full backend code review (Sections 1-5). Phase 1 focuses on extracting shared security utilities and fixing inconsistent input validation across API handlers.

### P1 (Blocker)

- **[P1-001]** `?root=` parameter validation is inconsistent across endpoints. `assets.rs` has `resolve_effective_root` with `..` checking and containment verification, but `batch.rs` uses raw `format!("{}/{}", root, path)` concatenation, and `notes.rs` does hand-rolled `storage.root_dir.join(root)`. All three are different implementations of the same concern. **Fix**: Extract `resolve_effective_root`, `validate_root_path`, and `join_root` into a new `api/helpers.rs` module. Use them from ALL `?root=` consumers: `assets.rs`, `batch.rs` (trash + move), `notes.rs` (get_note), and `files.rs` (get_file_tree).

- **[P1-002]** `batch_trash` and `batch_move` accept arbitrary paths without calling `validate_path` or validating the `root` parameter. Individual paths in the batch array are passed directly to storage without API-layer validation. **Fix**: Call `validate_path` for each path in batch operations. Use `validate_root_path` for the `root` parameter.

### P2 (Should Fix)

- **[P2-001]** `validate_path` in `notes.rs` checks for empty paths and null bytes but does NOT check for `..` path traversal components. Path traversal validation is deferred entirely to `sanitize_path` in the storage layer. **Fix**: Add a `..` segment check to `validate_path`.

- **[P2-002]** `delete_note`, `update_note`, and `get_note` do not call `validate_path`. Only `create_note` and `move_note` validate their path inputs. **Fix**: Add `validate_path(&path)?;` to `delete_note`, `update_note`, and `get_note`.

- **[P2-003]** `get_note` constructs its effective root directory by joining `state.storage.root_dir` with the raw `query.root` value (lines 140-149), without the `..` validation that `resolve_effective_root` provides. **Fix**: Use `resolve_effective_root` from `api/helpers.rs`.

- **[P2-004]** `get_file_tree` in `files.rs` does not validate the `root` query parameter at the API layer — validation is deferred to `StorageEngine::get_file_tree_scoped`. **Fix**: Add `validate_root_path` call before delegating to storage.

- **[P2-005]** `Theme`, `ThemesConfig`, `ActiveTheme`, `Workspace`, `WorkspacesConfig` types are defined in `storage/types.rs` (lines 51-110) — a storage module — even though they have nothing to do with storage. This mixes concerns and creates confusing dependencies. **Fix**: Move `Theme`/`ThemesConfig`/`ActiveTheme` to `themes/mod.rs` and `Workspace`/`WorkspacesConfig` to `workspaces/mod.rs`. Keep `storage/types.rs` for `FileNode`, `TrashEntry`, and storage-specific constants only. Update all imports across the codebase.
```

### Implementation Details for hnotes-backend-dev

#### New file: `src/api/helpers.rs`
Create this file with three functions extracted from `assets.rs`:

1. **`resolve_effective_root`** — Move the function from `api/assets.rs:73-129`. This is the full validation function (checks `..` segments, empty segments, canonicalizes, verifies containment). Update `assets.rs` to import from helpers.

2. **`validate_root_path(root: &str) -> Result<(), AppError>`** — Extract just the `..` and empty segment checks from `resolve_effective_root`. Returns early error without any filesystem operations. Used for quick API-layer rejection.

3. **`join_root(root: &str, path: &str) -> String`** — Simple helper: if `root` ends with `/`, concatenate; otherwise add `/` between. Replaces the `format!("{}/{}", root, path)` pattern in `batch.rs`.

#### `api/mod.rs` changes
- Add `pub mod helpers;`
- Add `pub use helpers::{resolve_effective_root, validate_root_path, join_root};`

#### `api/notes.rs` changes
- Add `..` segment check to `validate_path` (before the null byte check)
- Add `validate_path(&path)?;` to `delete_note`, `update_note`, `get_note`
- In `get_note`, replace lines 140-149 (hand-rolled root joining) with:
  ```rust
  let root_dir = super::helpers::resolve_effective_root(&state.storage.root_dir, &query.root)?;
  ```
- If `query.root` is Some, also call `validate_root_path` first for early rejection

#### `api/files.rs` changes
- Add `validate_root_path` call before the match on `query.root`:
  ```rust
  if let Some(ref root) = query.root {
      if !root.trim().is_empty() {
          super::helpers::validate_root_path(root.trim())?;
      }
  }
  ```

#### `api/assets.rs` changes
- Replace the local `resolve_effective_root` function (lines 73-129) with:
  `use super::helpers::resolve_effective_root;`
- Remove the local function definition
- All three handlers (`get_asset`, `upload_asset`, `list_assets`) already call `resolve_effective_root` — no handler changes needed

#### `api/batch.rs` changes
- Add at top: `use super::helpers::{validate_root_path, join_root};`
- In `batch_trash`: validate `root` parameter with `validate_root_path` if present
- In `batch_trash`: replace the root prefix concatenation (lines 112-121) with `join_root`
- In `batch_move`: same — validate root, use `join_root` for both destination and path concatenation
- Add `validate_path` for each path in the batch (inside the loop, before `move_to_trash` / `move_or_rename`)

#### `storage/types.rs` type reorganization
- Move lines 51-85 (`Theme`, `ThemesConfig`, `ActiveTheme`) to `themes/mod.rs` — add `use serde::{Deserialize, Serialize};` and `use std::collections::HashMap;` imports
- Move lines 87-110 (`Workspace`, `WorkspacesConfig`) to `workspaces/mod.rs` — add same imports
- Keep in `storage/types.rs`: `FileNode`, `TrashEntry`, all constants
- Update imports in:
  - `themes/mod.rs` — remove `use crate::storage::types::{ActiveTheme, Theme, ThemesConfig};`, use local definitions
  - `themes/handler.rs` — change `use crate::storage::types::{ActiveTheme, Theme};` to `use crate::themes::{ActiveTheme, Theme};`
  - `workspaces/mod.rs` — remove `use crate::storage::types::{Workspace, WorkspacesConfig};`, use local definitions
  - `workspaces/handler.rs` — change `use crate::storage::types::Workspace;` to `use crate::workspaces::Workspace;`
  - `storage/mod.rs` — remove Theme/ActiveTheme/ThemesConfig/Workspace/WorkspacesConfig from re-exports (lines 22-25)
  - `api/batch.rs` — if it imports `BatchFailure` from types, keep; check for any Theme/Workspace import

---

## Phase 2: Storage Layer Hardening

### Backend Critique Content

```markdown
---
round: 3
status: changes_requested
reviewed_version: 0.8.0
---

# Backend Code Critique — Round 3 (Full Review: Phase 2 — Storage Hardening)

### P2 (Should Fix)

- **[P2-001]** `write_note` uses `fs::File::create(&temp_path)` for the temp file (line 220). If a temp file with the same UUID name already exists (extremely unlikely), it would be silently truncated. Use `create_new(true)` to match the atomic pattern established in `assets.rs::write_file_atomic`. **Fix**: Replace with `fs::OpenOptions::new().write(true).create_new(true).open(&temp_path)`.

- **[P2-002]** `create_note` has a TOCTOU race: it checks `if final_path.exists()` then uses `fs::File::create`. Between the check and create, another process could create the file and have it overwritten. **Fix**: Remove the existence check. Use `fs::OpenOptions::new().write(true).create_new(true).open()`. If it returns `AlreadyExists`, map to the same error message.

- **[P2-003]** `sanitize_path` doesn't canonicalize the parent directory for non-existent paths. A newly created path could resolve outside the root if a symlink exists within it. **Fix**: When the full path doesn't exist, canonicalize its parent directory and verify containment against the canonical root, then return the full path.

- **[P2-004]** `copy_dir_recursive` follows symlinks, which could leak files from outside the data root during EXDEV cross-device moves. **Fix**: Use `entry.file_type()?` to detect symlinks and skip them with a warning log. Use the `FileType` result for `is_dir()` checks instead of `path.is_dir()`.

- **[P2-005]** Overview note naming pattern `format!(".{}.md", dir_name)` is duplicated in `storage/crud.rs` (lines 46, 134-135) and `storage/tree.rs` (line 113). The detection logic in `tree.rs:148-157` is also a local reimplementation. **Fix**: Extract `overview_note_name(dir_name: &str) -> String` and `is_overview_note(file_name: &str, parent_dir_name: &str) -> bool` into `storage/helpers.rs`. Update all consumers.

- **[P2-006]** The canonicalize-then-strip-prefix path relativization pattern is duplicated in `storage/mod.rs:54-68` and `storage/tree.rs:100-108, 161-169`. **Fix**: Use `self.relative_path(&path)` inside `build_tree` instead of duplicating the logic.

- **[P2-007]** `get_file_tree_scoped` creates the workspace directory before validating containment via canonicalization. If validation fails, an orphaned directory is left behind. **Fix**: Reorder: validate components → canonicalize root → check containment → create directory → build tree.
```

### Implementation Details

Exact code changes are documented in `.opencode/plans/backend_fix_plan.md` Phase 2 section. The skill should follow those instructions for each sub-item.

---

## Phase 3: API Layer Consistency

### Backend Critique Content

```markdown
---
round: 4
status: changes_requested
reviewed_version: 0.8.0
---

# Backend Code Critique — Round 4 (Full Review: Phase 3 — API Consistency)

### P2 (Should Fix)

- **[P2-001]** The `spawn_blocking + .map_err(|e| std::io::Error::other(e.to_string()))??` pattern is repeated 12+ times across API handlers. This is verbose, error-prone, and inconsistent. **Fix**: Add an `async fn blocking<F, T>(&self, f: F) -> Result<T, AppError>` method to `AppState` that encapsulates the spawn_blocking + JoinError conversion. Update all call sites.

- **[P2-002]** `get_note` reads the file twice: `std::fs::read(&safe_path)` for content and `std::fs::metadata(&safe_path)` for modification time. These are two separate syscalls with a TOCTOU window between them. **Fix**: Use `File::open(&safe_path)` once, call `file.metadata()` on the handle, then `read_to_end` for content.

- **[P2-003]** Batch error mapping in `batch.rs` uses `_ => e.to_string()` for unmatched io::ErrorKind variants, which leaks internal error details (potentially filesystem paths) for 5xx-type errors. This is inconsistent with `AppError::into_response` which sanitizes 5xx. **Fix**: Replace `_ => e.to_string()` with `_ => "Internal error".to_string()` in both `batch_trash` and `batch_move` error mapping blocks.

- **[P2-004]** `MAX_UPLOAD_SIZE` and `ASSETS_DIR` are defined locally in `assets.rs` (lines 32, 35), but the same 10MB value is hardcoded in `api/mod.rs:63` as `DefaultBodyLimit::max(10 * 1024 * 1024)`. These must match but are in different files. **Fix**: Define `pub const MAX_UPLOAD_SIZE: u64 = 10 * 1024 * 1024;` and `pub const ASSETS_DIR: &str = ".assets/images";` in `api/mod.rs`. Reference them from `assets.rs` and the router definition.

- **[P2-005]** `visit_dir` in `assets.rs` is recursive with no depth limit. A deeply nested `.assets/images/` structure could cause stack overflow or slow response. **Fix**: Add a `depth: u32` parameter, start at 0, limit to 2 levels. Flat structure is expected.

- **[P2-006]** `upload_asset` calls `std::fs::create_dir_all(&assets_dir)` twice (lines 310, 316). The second call is a copy-paste artifact. **Fix**: Remove the duplicate call on line 316.
```

---

## Phase 4: Atomic Persistence & TOCTOU Fixes

### Backend Critique Content

```markdown
---
round: 5
status: changes_requested
reviewed_version: 0.8.0
---

# Backend Code Critique — Round 5 (Full Review: Phase 4 — Atomic Persistence)

### P2 (Should Fix)

- **[P2-001]** `ThemeManager::persist_themes` and `save_active` use `tokio::fs::write` which truncates and writes non-atomically. A crash during write corrupts the JSON file. **Fix**: Extract an `atomic_write_json(path, data)` function in `storage/helpers.rs` that writes to a temp file then renames. Use it for both theme persistence functions. Wrap in `spawn_blocking` since the implementation is synchronous.

- **[P2-002]** `WorkspaceManager::persist` uses `tokio::fs::write` non-atomically. Same risk as P2-001. **Fix**: Use `atomic_write_json` for workspace persistence. Also update the auto-provisioning code in `WorkspaceManager::new` (line 65).

- **[P2-003]** `ThemeManager::save_active` writes to disk (line 105) BEFORE updating the in-memory state (lines 106-107). If the in-memory update fails (e.g., poisoned lock), disk and memory diverge. **Fix**: Update in-memory state first, then persist to disk. If disk write fails, revert the in-memory change.

- **[P2-004]** `update_theme` handler in `themes/handler.rs` checks for duplicate names outside the write lock (lines 207-224), creating a TOCTOU race. `WorkspaceManager::update_workspace` does this correctly inside the lock. **Fix**: Add `new_name: Option<&str>` parameter to `ThemeManager::update_theme`. Move the duplicate name check inside the write lock. Remove the pre-check in the handler.
```

---

## Phase 5: Tag Index Service

### Backend Critique Content

```markdown
---
round: 6
status: changes_requested
reviewed_version: 0.8.0
---

# Backend Code Critique — Round 6 (Full Review: Phase 5 — Tag Index Service)

NOTE: This round exceeds the 5-round iteration cap. The reviewer acknowledges this and permits the fix as these are findings from a comprehensive code review, not iterative failures.

### P2 (Should Fix)

- **[P2-001]** Every mutation handler (`create_note`, `update_note`, `delete_note`, `move_note`, `batch_trash`, `batch_move`, `restore_trash`) manually acquires the tag index write lock and calls update/remove methods. This pattern is duplicated 7+ times. If the tag index update logic changes, all locations must be updated. **Fix**: Create service methods on `AppState` that combine storage operations + tag index updates: `delete_note_with_tags`, `move_note_with_tags`, `create_note_with_tags`, `update_note_with_tags`. Handlers call these instead of managing tag index manually.

- **[P2-002]** `TagIndex::scan_dir_recursive` and `collect_md_contents`/`walk_dir_for_md` do the same thing: walk a directory, skip hidden dirs, find `.md` files, read content. `scan_dir_recursive` indexes tags while `walk_dir_for_md` returns (path, content) pairs. **Fix**: Refactor `build_from_dir` to call `collect_md_contents`, then iterate results and index tags. Remove `scan_dir_recursive`.

- **[P2-003]** `batch_move` spawns a separate `spawn_blocking` per path (up to 100 paths = 100+ spawns). Each spawn has overhead. **Fix**: Group all filesystem operations into a single `spawn_blocking` call. Collect (path, success/failure) results, then do a single tag index update pass after.
```

---

## Phase 6: Remaining P2 Items

### Backend Critique Content

```markdown
---
round: 7
status: changes_requested
reviewed_version: 0.8.0
---

# Backend Code Critique — Round 7 (Full Review: Phase 6 — Remaining P2)

NOTE: Exceeds 5-round cap. Permitted as these are from a comprehensive code review.

### P2 (Should Fix)

- **[P2-001]** CORS allows all origins unconditionally (`CorsLayer::new().allow_origin(Any)`). There is no config-driven toggle. When auth is added, this becomes a CSRF vector. **Fix**: Add `cors_origins: Vec<String>` to `Settings`. Default `["*"]`. In `main.rs`, if `cors_origins == ["*"]`, use `Any`; otherwise parse as specific `HeaderValue` origins.

- **[P2-002]** `security_level` config field is declared but never read — dead code that misleads. **Fix**: When `security_level: "strict"` and `cors_origins` is not explicitly configured, default `cors_origins` to `["http://localhost:5173"]`. This gives the field actual behavior.

- **[P2-003]** Containerfile `ARG VERSION=0.6.0` is 3 versions behind. Also duplicated on lines 10 and 37. **Fix**: Change to `ARG VERSION=0.8.0`. Remove the duplicate declaration on line 37.

- **[P2-004]** `redirect_notes_path` in `api/mod.rs` hand-rolls percent-encoding with byte-by-byte matching. This could miss multi-byte UTF-8 characters. `redirect_workspace_id` doesn't encode at all — inconsistent. **Fix**: Add `percent-encoding = "2"` to `Cargo.toml`. Replace both functions with `percent_encoding::utf8_percent_encode`.

- **[P2-005]** Path resolution logic in `get_note` (constructing effective root) belongs in the storage layer, not the API handler. **Fix**: Add `StorageEngine::resolve_root(root: Option<&str>) -> io::Result<PathBuf>` method that validates and resolves the root directory. API handlers delegate to this.

- **[P2-006]** `is_circular_move` in `batch.rs` uses lexical string matching, not path canonicalization. It doesn't resolve `..` segments or handle symlinks. **Fix**: Add a doc comment noting this is a lexical best-effort check. The subsequent `sanitize_path` call catches actual traversal. `files.rs` also needs root validation at API layer (currently deferred to storage).
```

---

## Version Bumping

After each phase, increment the version in `Cargo.toml`:
- After Phase 1: bump to 0.8.1
- After Phase 2: bump to 0.8.2
- After Phase 3: bump to 0.8.3
- After Phase 4: bump to 0.8.4
- After Phase 5: bump to 0.8.5
- After Phase 6: bump to 0.9.0 (minor bump for config change + new dependency)

---

## Post-Phase Verification Commands

After EACH phase, run:
```bash
cargo test --all
cargo clippy -- -D warnings
cargo fmt -- --check
```

All must pass before moving to the next phase.
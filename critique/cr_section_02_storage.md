# Code Review — Section 2: Storage Layer & File I/O

**Reviewed:** 2026-06-02
**Scope:** `src/storage/*.rs` (8 files, 3,359 LOC including tests) + `src/api/canvas_files.rs` (canvas storage helpers)
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The storage layer is the foundation of the application and is well-organized. Path safety via `PathUtil::sanitize_path` is excellent — it canonicalizes the root, checks the resolved path is inside the root, and walks up to find ancestors for non-existent paths (defending against TOCTOU). The atomic-write pattern (temp file + rename) is used consistently. Trash operation uses proper metadata locking and EXDEV fallback. The CRUD layer (`storage/crud.rs`) is straightforward but has some opportunities for DRY improvements around atomic writes and `.md` extension handling.

Backend v0.26.1, 3,359 LOC across storage/* + 161 LOC in canvas_files.rs. Well-tested (1,709 LOC of tests in storage/tests.rs).

The biggest concerns:
1. **P1: Three different atomic-write implementations** with slightly different semantics (sync_all in some, not others; `create_new` in some, not others)
2. **P2: `unique_canvas_path` has a documented TOCTOU window** — known but unmitigated for canvas files
3. **P2: `reconcile_trash` sidecar detection** could be exploited by a malicious trash file with a name starting with a known UUID
4. **P2: `get_file_tree` loads icons via synchronous I/O** on every API call — could be cached

---

## Findings

### Security

#### [P2-001] `unique_canvas_path` has documented TOCTOU window
**Status:** Open (known limitation, see comment)
**File:** `src/api/canvas_files.rs:36-58`
**Issue:** The function checks `!candidate.exists()` then returns the path. The caller writes to it. There's a race window where another request could create the same file between the check and the write. The comment acknowledges this. For canvas files, the window is small but the worst case is a 409 conflict on the write.
**Fix:** Combine with `write_canvas_atomic` which uses `create_new(true)` and retry the suffix loop on `AlreadyExists`. Better: use `O_EXCL` semantics at the OS level.

#### [P2-002] `reconcile_trash` sidecar detection logic
**Status:** Open
**File:** `src/storage/trash.rs:492-496`
**Issue:** The sidecar detection:
```rust
let is_sidecar = known_ids.iter().any(|id| {
    file_name.starts_with(id)
        && file_name.len() > id.len()
        && file_name.as_bytes()[id.len()] == b'.'
});
```
This treats any file in `.trash` whose name starts with a known UUID prefix followed by a dot as a sidecar. A malicious file placed in `.trash` with a name like `<known_uuid>.evil` would be preserved as a "sidecar" and not cleaned up. The sidecar file extension list is hardcoded to `["-wal", "-shm"]` but the detection is more permissive.
**Fix:** Strict check: `file_name.starts_with(format!("{}.", id)) && KNOWN_SIDECAR_EXTS.contains(&file_name[id.len()..])`. Or: rename sidecar files to a clearly-distinctive prefix (e.g., `.sidecar-<uuid>`) so collision is impossible.

#### [P2-003] `.trash` deletion prevention only checks canonical path
**Status:** Open
**File:** `src/storage/trash.rs:114-124`
**Issue:** `safe_path == canonical_trash || safe_path.starts_with(&canonical_trash)` prevents deleting `.trash` itself or items inside it. But `safe_path` is the user-supplied (sanitized) path, not the canonical path. If a user creates a symlink inside `.trash` that points outside, the canonicalize-then-check would resolve through the symlink. The check should be done on the canonicalized `safe_path`:
```rust
let canonical_safe = safe_path.canonicalize()?;
if canonical_safe.starts_with(&canonical_trash) { ... }
```
**Fix:** Canonicalize `safe_path` before the trash-directory check, or use `symlink_metadata` first to detect symlinks.

#### [P2-004] `move_to_trash_at` TOCTOU hardening uses `safe_path.canonicalize()` which can fail
**Status:** Open
**File:** `src/storage/trash.rs:131-144`
**Issue:** The re-verification at line 132:
```rust
let re_verified = safe_path.canonicalize();
if let Ok(re_verified_path) = re_verified {
    // check type
} else {
    return Err(io::Error::other(
        "Path changed during operation: path no longer resolves",
    ));
}
```
The error message is generic and doesn't include the path. Also, the `else` branch fails the operation if the path is gone, but the user might just have moved it — the operation should arguably be idempotent.
**Fix:** Return more specific error messages. Consider treating "path no longer exists" as a no-op (return a "already deleted" success response) since the postcondition is satisfied.

#### [P3-001] `format!("{}.{}", base_slug, ext)` in `unique_canvas_path` doesn't escape special characters
**Status:** Open
**File:** `src/api/canvas_files.rs:45,50`
**Issue:** The function uses `format!` with the raw slug and extension. If the slug contains a `/` (which it shouldn't after `slug_from_name`, but could if the function is called with user input directly), the resulting path could escape the parent directory. `slug_from_name` should always produce a safe slug, but a defensive check would prevent accidental misuse.
**Fix:** Add a `debug_assert!(!base_slug.contains('/'))` or `assert!(parent_dir.starts_with(safe_root))` after computing the candidate.

---

### DRY (Don't Repeat Yourself)

#### [P2-005] Four different atomic-write implementations
**Status:** ✅ Closed (sprint8-atomic-write-unify, 2026-06-08)
**Files:** `src/storage/crud.rs:248-258` (`write_note_at`), `src/storage/trash.rs:75-86` (`save_trash_metadata`), `src/storage/helpers.rs:193-207` (`atomic_write_json`), `src/api/canvas_files.rs:81-93` (`write_canvas_atomic`)
**Issue:** Four functions all do the same thing — write to a temp file, fsync, then rename. But with subtle differences:
- `write_note_at`: temp name = `.tmp_<uuid>.md` (UUID-based)
- `save_trash_metadata`: temp name = `.trash_metadata.json.tmp` (path-based, with `with_extension("json.tmp")` which is wrong — it strips the `.json` first)
- `atomic_write_json`: temp name = `path.with_extension("tmp")` (path-based)
- `write_canvas_atomic`: temp name = `path.with_extension("tmp")` (path-based)

**Critical bug in `save_trash_metadata`**: `with_extension("json.tmp")` is wrong. `with_extension` REPLACES the extension. So if the file is `.trash_metadata.json`, the temp becomes `.trash_metadata.json.tmp`? No wait — `with_extension("json.tmp")` means replace "json" with "json.tmp", so the result is `.trash_metadata.json.tmp` — actually correct. But if the file is `foo.json`, `with_extension("json.tmp")` makes it `foo.json.tmp`. For our case it works but it's a fragile pattern.
**Resolution:** Audit found the four impls were actually two distinct **patterns**, not just stylistic copies:
- **Sibling-`.tmp` pattern** (`atomic_write_bytes`, `write_canvas_atomic`, `save_trash_metadata`): assumes the writer is serialized (manager lock, single-owner config). Concurrent writes would collide on the temp file (`AlreadyExists`).
- **UUID-temp pattern** (`write_note_at`): note content can be written from arbitrary handler tasks (autosave + manual save + AI tool loop + plugin endpoint), so two writes to the same path must not collide on temp creation.

Captured both as explicit primitives in `src/storage/helpers.rs`:
- `atomic_write_bytes(path, data)` — sibling-`.tmp` (existing, now with explicit concurrency contract in the doc).
- `atomic_write_bytes_unique(path, data)` — NEW, UUID-named sibling temp; preserves the extension so a crash leaves `.tmp_<uuid>.md` rather than a stray `.tmp` that would block sibling-variant writers.

Then:
- `write_note_at` collapsed from 14 lines of inline write/fsync/rename to a single call to `atomic_write_bytes_unique`. Behavior unchanged.
- `write_canvas_atomic` **deleted** (was a 13-line near-duplicate of `atomic_write_bytes` that used bare `fs::rename` instead of `rename_with_fallback` — strictly less safe). Two call sites switched to `atomic_write_bytes`. Behavior unchanged except cross-filesystem `EXDEV` is now handled (previously would have errored).
- `save_trash_metadata` collapsed from 22 lines to 2 — uses `atomic_write_json(&metadata_path, entries)` directly. Drops the fragile `with_extension("json.tmp")` pattern.

+6 unit tests in `helpers.rs` covering both helpers (writes content + leaves no temp + overwrites + preserves extension + extensionless path + repeated writes). 972/972 backend tests pass.

Net **-30 LOC** across the three call sites. The atomic-write algorithm now has exactly two named primitives, and the choice between them is explicit at the call site.

#### [P2-006] Path-to-forward-slash conversion repeated
**Status:** ✅ Closed (subsumed by P2-010, sprint7-dry-trivial-bundle 2026-06-07)
**Files:** `src/storage/crud.rs:325-328`, `src/storage/crud.rs:353-357`
**Issue:** Both in `walk_md_files`:
```rust
let rel_str = rel
    .components()
    .map(|c| c.as_os_str().to_string_lossy().into_owned())
    .collect::<Vec<_>>()
    .join("/");
```
**Resolution:** Subsumed by P2-010's `forward_slash_relative(canonical_path, canonical_root, fallback)` helper. That helper contains the components+join("/") logic plus the strip_prefix fallback handling — both walk_md_files branches now route through it, so the standalone path-to-forward-slash extraction this entry called for is already covered. Kept as a private fn in crud.rs rather than promoting to helpers.rs because no caller outside crud.rs uses it.

#### [P2-007] Sidecar file handling duplicated in `move_to_trash_at` and `restore_from_trash`
**Status:** ✅ Closed 2026-06-07 (sprint7-trash-sidecar-dry)
**Files:** `src/storage/trash.rs:177-192`, `src/storage/trash.rs:327-342`, `src/storage/trash.rs:416-421`
**Issue:** The `["-wal", "-shm"]` sidecar extension list and the loop that moves/restores/deletes them appears 3 times. Each occurrence has slightly different error handling.
**Fix:** Extracted as module-local helpers in `trash.rs`:
```rust
const SIDECAR_EXTS: &[&str] = &["hnotesdb-wal", "hnotesdb-shm"];
fn sidecar_paths(base: &Path) -> impl Iterator<Item = PathBuf> + '_ { ... }
```
Each callsite filters on `.exists()` and applies its own action — pair-iteration via `.zip()` aligns src→dst for move/restore, single iteration for delete. Kept module-local because no caller outside `trash.rs` references the sidecar suffix list (the original suggestion targeted `helpers.rs` but that would broaden the scope without a second consumer).

#### [P2-008] `walk_md_files` has two implementations
**Status:** ✅ Closed (sprint8-walk-md-non-recursive, 2026-06-08)
**Files:** `src/storage/helpers.rs:23-58` (canonical walker, recursive only), `src/storage/crud.rs:305-361` (local copy with non-recursive support)
**Issue:** The `list_md_files_at` function in crud.rs has its own copy of the walk logic with a "non-recursive" branch. The shared `walk_md_files` only does recursive. The local copy duplicates the recursive logic and the path conversion.
**Resolution:** Audit rejected the proposed `recursive: bool` parameter on the canonical `walk_md_files` — all 3 production callers (`tags::index`, `search::index`, `crud::walk_md_files` recursive arm) and 6 test callers want recursive, so threading a flag would add noise to every existing call site for one new caller's benefit. Instead, added a sibling **`walk_md_files_in_dir(dir, callback)`** to `storage::helpers` — non-recursive, same dot-skip + `.md` filter as the recursive walker, no `root` argument (the caller decides how to relate `dir` to the workspace). Re-exported alongside `walk_md_files` from `storage::mod`. Refactored `crud::walk_md_files` to dispatch between the two helpers — both arms now share a single per-entry closure (canonicalize → forward-slash → push), with the recursive vs non-recursive choice expressed solely by which helper is called. The local read_dir+filter loop in the non-recursive arm is gone; the `.md` extension filter and dot-prefix skip now live only in `helpers.rs`. Net **-19 LOC** in `crud.rs`; +18 LOC in `helpers.rs` (new helper + doc); +4 unit tests covering immediate-children listing, dot/non-md skip, subdirectory skip (including the misleading `dir-named-foo.md` case), and missing-dir error. 976/976 backend tests pass.

#### [P2-009] `.md` extension enforcement scattered
**Status:** ✅ Closed (sprint8-ext-constants, 2026-06-08)
**Files:** `src/storage/crud.rs:21-23` (`create_note_at`), `src/storage/crud.rs:215-217` (`write_note_at`), `src/storage/crud.rs:130-144` (`move_or_rename_at`)
**Issue:** The pattern `if final_path.extension().and_then(|s| s.to_str()) != Some("md") { final_path.set_extension("md"); }` appears 3 times. The hard-coded `"md"` should be a constant.
**Resolution:** Audit found bare-form ext literals at **15 production sites** across 7 files — not just the 3 the cr called out. Added `NOTE_EXT = "md"`, `WHITEBOARD_EXT = "whiteboard"`, `DIAGRAM_EXT = "diagram"` to `src/storage/types.rs` and re-exported from `storage::mod`. Added `HNOTESDB_EXT_BARE = "hnotesdb"` to `src/databases/mod.rs` as a const-context companion to the existing dotted `HNOTESDB_EXT` (since `trim_start_matches` isn't const-fn). Migrated all bare-form sites:
- `crud.rs` (6 sites in 3 fns — create_note_at, move_or_rename_at, write_note_at)
- `helpers.rs` (2 walkers — `walk_md_files`, `walk_md_files_in_dir`)
- `tree.rs` (4 sites in the file-tree builder — md/hnotesdb/whiteboard/diagram tagging)
- `databases/path_resolve.rs` (1 site — DB file extension filter)
- `api/trash.rs` (1 site — tag-index re-tagging on restore)
- `api/whiteboards.rs` + `api/diagrams.rs` — `CanvasSpec.ext` now reads `WHITEBOARD_EXT` / `DIAGRAM_EXT` instead of inline literals

**Scope decision: dotted-form sites left alone.** The codebase has ~9 sites using `.ends_with(".md")` / `.strip_suffix(".md")` in API/templates code, some of which also handle `.markdown` (e.g. `export.rs:214`). Adding a `NOTE_EXT_DOT` and migrating them was tempting but not what the cr asked for and risks regressing the `.md OR .markdown` accept logic. Out of scope. Final sanity grep confirms zero bare-form `Some("md")` / `Some("hnotesdb")` / `Some("whiteboard")` / `Some("diagram")` literals remain in production code (only tests/fixtures retain them). 976/976 backend tests pass.

#### [P2-010] Format-relative-path duplicated between `list_md_files_at` and `walk_md_files`
**Status:** ✅ Closed 2026-06-07 (sprint7-dry-trivial-bundle)
**Files:** `src/storage/crud.rs:320-329`, `src/storage/crud.rs:351-358`
**Issue:** Two slightly different code blocks for canonicalize + strip_prefix + components + join("/"). Should be one helper.
**Fix:** Extracted `forward_slash_relative(canonical_path, canonical_root, fallback)` as a private helper at the bottom of `crud.rs`. Both branches pass their own fallback (recursive uses the original abs_path; non-recursive uses dir-relative); the helper takes &Path and returns String.

---

### Efficiency

#### [P2-011] `PathUtil::sanitize_path` calls `canonicalize()` on every call
**Status:** Open
**File:** `src/storage/path_util.rs:79,82,109`
**Issue:** `canonicalize()` is a syscall that walks the filesystem. Every call to `sanitize_path` (which is called from every CRUD operation, every API handler) re-canonicalizes the root. For batch operations like "list all files", this is O(n) `canonicalize` calls.
**Fix:** Cache the canonical root in `StorageEngine` (compute once in `new()`). Pass the cached canonical root to `sanitize_path` as a parameter.

#### [P2-012] `get_file_tree` loads icons on every API call
**Status:** Open
**File:** `src/storage/tree.rs:29-30,40-41`
**Issue:** `load_icons_map_for_tree` is called on every `get_file_tree` request. This reads `.icons.json` from disk synchronously. For a high-frequency API (frontend polls on tab focus), this is a waste.
**Fix:** Cache the icons map in `StorageEngine` with invalidation on `set_icon` / `remove_icon`. Add `get_file_tree_cached`.

#### [P2-013] `walk_md_files` re-canonicalizes each file in non-recursive mode
**Status:** Open
**File:** `src/storage/crud.rs:347`
**Issue:** In the non-recursive branch, `canonicalize()` is called for every file entry. This is expensive for large directories.
**Fix:** Compare paths as-is (without canonicalize) — the caller is expected to pass a canonicalized root and the entries are relative to it. If symlink safety is needed, use `symlink_metadata()` instead of `canonicalize()` (cheaper).

#### [P2-014] `reconcile_trash` does redundant `fs::read_dir` and `HashSet` build on every call
**Status:** Open
**File:** `src/storage/trash.rs:442-521`
**Issue:** `reconcile_trash` is called on every `list_trash()` call. It reads the entire `.trash` directory, builds a HashSet of all known IDs, scans for orphans, and does a full `load_trash_metadata` + `save_trash_metadata`. For a user who frequently views trash, this is wasteful.
**Fix:** Move reconciliation to a background task (spawn it on save/delete), or cache the last reconciliation time and skip if recent.

#### [P3-002] `format_http_date` in `notes.rs` is recreated on every note read
**Status:** Open
**File:** `src/api/notes.rs:97-107`
**Issue:** `chrono::DateTime::from_timestamp(secs, 0)` and `.format()` are called on every GET on a note. While the SystemTime is cached, the formatting is not.
**Fix:** Static `HTTP_DATE_FORMAT: Lazy<...>` with cached formatter. Or: move formatting inside the blocking closure to avoid re-formatting on the same read.

---

### Extensibility

#### [P2-015] `StorageEngine` tightly coupled to filesystem
**Status:** Open
**File:** `src/storage/mod.rs:31-55`
**Issue:** `StorageEngine` directly uses `std::fs::*` and `std::path::*`. There's no abstraction for alternative storage backends (S3, in-memory for tests, etc.). The `StorageEngine` struct is the only struct — testing requires real filesystem operations.
**Fix:** Introduce a `StorageBackend` trait with `read`, `write`, `rename`, `delete`, `read_dir`, `metadata` methods. `FilesystemBackend` implements it; `InMemoryBackend` for tests. This is a significant refactor but enables better testing and future cloud backends.

#### [P2-016] `FileNode` has 3 boolean discriminator fields
**Status:** Open
**File:** `src/storage/types.rs:17-53`
**Issue:** `FileNode` has `is_dir: bool`, `is_database: bool`, `is_whiteboard: bool`, `is_diagram: bool`. The `is_dir` should be exclusive with the others, but the three file-type flags (`is_database`, `is_whiteboard`, `is_diagram`) could be a single enum `FileKind { Note, Database, Whiteboard, Diagram }` (with `Directory` for dirs). Frontend code in `frontend/src/stores/fileTree.svelte.ts` and `FileNode` handling would need to switch on this.
**Fix:** `kind: FileKind` instead of three booleans. Breaking change for frontend types, but cleaner.

#### [P2-017] Canvas file creation is duplicated between whiteboards and diagrams
**Status:** ✅ Closed 2026-06-07 (sprint7-canvas-diagram-dry)
**Files:** `src/api/whiteboards.rs:74-126`, `src/api/diagrams.rs:51-...` (implied, same structure)
**Issue:** Both implement `create_*` with: validate path, resolve root, sanitize, unique_canvas_path, write_canvas_atomic. The only differences are the extension, the kind, and the empty template. This was identified in Section 1 as [P3-003] but the fix is in `canvas_files.rs` not `api/whiteboards.rs`.
**Fix:** Closed together with §01 P3-003. `canvas_files.rs` now owns a generic `CanvasSpec` struct (ext + kind + friendly + default_name + empty_template) and three shared handlers — `handle_create`, `handle_get`, `handle_update`. `whiteboards.rs` and `diagrams.rs` collapse to 82 LOC each: a per-type `CanvasSpec` constant + three handler shells that delegate. Adding a future mindmap/sticky-note canvas type is now ~80 LOC of adapter, not a copy-paste of a 211-LOC trio.

#### [P3-003] Hardcoded `"md"`, `"whiteboard"`, `"diagram"`, `"hnotesdb"` extension strings
**Status:** Open
**Files:** `src/storage/crud.rs:21,132,141,215`, `src/api/whiteboards.rs:31`, `src/api/diagrams.rs:32`
**Issue:** The 4 file extensions are hardcoded as string literals. Renaming an extension or supporting more types requires touching many files.
**Fix:** Define `pub const NOTE_EXT: &str = "md";` etc. in `storage/types.rs`. Import where needed.

---

### Theme Compliance

N/A — backend has no UI.

---

## Cross-Section Patterns

- **Path canonicalization is done at every call site** instead of being cached. This is a hot path.
- **Atomic write has 4 implementations** with subtle differences. The most important fix here.
- **File extension strings are hardcoded** throughout. The kind enum pattern from `FileNode` would be cleaner.
- **Sidecar handling duplicated 3x** in trash.rs.

## Recommended Fix Order

1. **P2-005**: Centralize atomic write. Most user-impacting fix.
2. **P2-002, P2-003**: Trash security — sidecar detection and `.trash` path check.
3. **P2-011, P2-012**: Cache canonical root and icons map. Efficiency wins.
4. **P2-016, P3-003**: Introduce `FileKind` enum. Long-term extensibility.
5. **P2-007, P2-010**: Sidecar helper + path conversion helper. DRY.

## Notes for Future Sections

- Section 3 (Auth) shares many patterns with storage (atomic write, path validation). Will likely re-review P2-005 and P2-011.
- Section 5 (Dataviz/Diagram/Mindmap storage) will have similar issues with the duplicated canvas file creation flow.
- The plugin system (Section 4) has its own atomic write code that should adopt the helper.

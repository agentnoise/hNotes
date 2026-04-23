# Phase 2 Code Review — hnotes-backend v0.3.0

**Reviewer**: Master Developer Agent  
**Date**: 2026-04-11  
**Scope**: Module splitting, file locking, TOCTOU hardening, crash recovery, test coverage

---

## Summary

The Phase 2 refactoring successfully splits the monolithic `storage/mod.rs` (1051 lines) into 8 well-separated submodules. The metadata lock, TOCTOU hardening, and reconcile_trash are sound in design. There are **2 critical issues**, **4 medium issues**, and several minor observations detailed below.

---

## Critical Issues

### C1. Panic risk in `trash.rs:134` — `.expect()` on `strip_prefix`

**File**: `src/storage/trash.rs`, line 134  
**Severity**: 🔴 Critical

```rust
let relative_path = safe_path
    .strip_prefix(&self.root_dir.canonicalize()?)
    .expect("sanitize_path guarantees path is within root_dir")
```

The `expect()` can panic if `safe_path` (which was canonicalized by `sanitize_path`) has a different canonical representation than `self.root_dir.canonicalize()`. This can happen when:
- The root directory is a symlink and the file's canonical path resolves through a different symlink chain.
- On Windows, `canonicalize()` returns `\\?\` prefixed UNC paths which may not match.

**Recommendation**: Replace `.expect()` with proper error handling:

```rust
let canonical_root = self.root_dir.canonicalize()?;
let relative_path = safe_path
    .strip_prefix(&canonical_root)
    .map_err(|_| io::Error::new(
        io::ErrorKind::InvalidData,
        format!("Failed to compute relative path for: {}", safe_path.display())
    ))?
    .to_string_lossy()
    .into_owned();
```

---

### C2. TOCTOU gap in `move_to_trash` — verification occurs before lock acquisition

**File**: `src/storage/trash.rs`, lines 100–125  
**Severity**: 🟡 Medium-High (design limitation)

The TOCTOU hardening (lines 100–120: `symlink_metadata` + re-canonicalize + type check) runs **before** the `metadata_lock` is acquired (line 125). This creates a window between verification and the actual `rename_with_fallback` call (line 141) where the path could still be replaced by a symlink or renamed.

```rust
// Lines 100-120: TOCTOU verification (NO lock held)
let symlink_meta = fs::symlink_metadata(&safe_path)?;
let is_dir = symlink_meta.is_dir();
let re_verified = safe_path.canonicalize();
// ...

// Line 125: Lock acquired AFTER verification
let _lock = self.metadata_lock.lock().unwrap_or_else(|e| e.into_inner());

// Line 141: Operation occurs (lock held, but TOCTOU gap before lock)
rename_with_fallback(&safe_path, &trash_dest)?;
```

The `metadata_lock` protects the load-modify-save sequence for metadata, **not** the filesystem operations. This is a fundamental limitation of POSIX filesystems — truly closing this window requires `O_PATH` + `openat2()` on Linux or file descriptor-based operations.

**Recommendation**: This is acceptable for the MVP. For a future hardening pass:
1. Move the TOCTOU verification inside the lock scope.
2. Consider using `openat2` with `RESOLVE_BENEATH` on Linux for true path resolution safety.
3. Document this as a known limitation.

---

## Medium Issues

### M1. `tree.rs:30` — Absolute filesystem paths leaked to frontend

**File**: `src/storage/tree.rs`, line 30  
**Severity**: 🟡 Medium

```rust
path: path.to_string_lossy().into_owned(),
```

This produces **absolute paths** on the server (e.g., `/data/notes/my_folder/note.md`), which:
- Leaks server filesystem structure to clients
- Makes path-based API calls require absolute server paths
- Breaks portability (paths differ between deployments)

**Recommendation**: Use relative paths from `root_dir` instead:
```rust
path: path.strip_prefix(&self.root_dir)
    .unwrap_or(&path)
    .to_string_lossy()
    .into_owned(),
```

---

### M2. `helpers.rs:58` — `cleanup_empty_parents` returns `io::Result` but caller discards errors

**File**: `src/storage/helpers.rs`, line 58  
**Severity**: 🟡 Medium

```rust
pub fn cleanup_empty_parents(path: &Path, root: &Path) -> io::Result<()> {
```

The function signature returns `io::Result<()>`, but:
- Line 70 in trash.rs calls it as `let _ = cleanup_empty_parents(parent, &canonical_root);` — discarding the result
- Inside the function, line 69 `fs::remove_dir` errors are caught and logged but don't propagate
- Line 66 `fs::read_dir` errors DO propagate

This is inconsistent: some errors are silently swallowed, others are propagated but then discarded by the caller.

**Recommendation**: Make the signature match actual behavior. Either:
- Change return type to `()` and handle all errors internally (true best-effort), or
- Keep `io::Result` and have the caller actually handle the error.

---

### M3. `trash.rs:145` — Silent fallback for root canonicalization in cleanup path

**File**: `src/storage/trash.rs`, line 145  
**Severity**: 🟡 Medium

```rust
let canonical_root = self.root_dir.canonicalize().unwrap_or_else(|_| self.root_dir.clone());
```

If `canonicalize()` fails (e.g., root dir was deleted between operations), this silently falls back to the non-canonical `self.root_dir`. This could cause `cleanup_empty_parents` to stop too early or too late because the path comparison won't match canonical paths correctly.

**Recommendation**: Propagate the error or at minimum log a warning:
```rust
let canonical_root = self.root_dir.canonicalize().unwrap_or_else(|e| {
    tracing::warn!(error = %e, "Failed to canonicalize root_dir for cleanup");
    self.root_dir.clone()
});
```

---

### M4. `path_util.rs:13` — `canonicalize()` requires root directory to exist

**File**: `src/storage/path_util.rs`, line 13  
**Severity**: 🟡 Medium

```rust
let canonical_root = root.canonicalize()?;
```

If the root directory doesn't exist, `sanitize_path` returns an error. This means `StorageEngine::new()` must be called with an existing directory, but this is not validated or documented.

**Recommendation**: Either validate `root_dir` exists in `StorageEngine::new()` (creating it if needed), or document this precondition clearly.

---

## Minor Issues

### m1. `types.rs:12` — `EXDEV_ERROR_CODE` is platform-specific but not documented for non-unix/non-windows

**File**: `src/storage/types.rs`, lines 9–12  

The `#[cfg(unix)]` / `#[cfg(windows)]` constants cover the main targets but will fail to compile on other platforms (e.g., wasm32). Add a fallback or document the limitation.

```rust
#[cfg(not(any(unix, windows)))]
compile_error!("EXDEV_ERROR_CODE not defined for this platform");
```

---

### m2. `types.rs:32` — `TrashEntry.deleted_at` is a `String` not a typed datetime

**File**: `src/storage/types.rs`, line 32  

Using `String` for `deleted_at` loses compile-time type safety. Consider using `chrono::DateTime<chrono::Utc>` with serde serialization. The current approach works but requires manual validation on deserialization.

---

### m3. `trash.rs:209` — Redundant `.to_string()` on `&str`

**File**: `src/storage/trash.rs`, line 209  

```rust
let restore_rel_path = target_path
    .map(|p| p.to_string())  // p is &str, .to_string() allocates
    .unwrap_or(entry.original_path.clone());
```

`p.to_string()` on a `&str` is equivalent to `p.to_owned()`. Minor, but `to_owned()` is slightly more idiomatic for `&str → String`.

---

### m4. `mod.rs:14,17` — `#[allow(unused_imports)]` on re-exports

**File**: `src/storage/mod.rs`, lines 14, 17  

These `#[allow(unused_imports)]` attributes suppress warnings for re-exports. They're fine for a library crate but suggest the re-exports might not actually be used externally. Verify these are consumed by the API layer; if not, remove the dead re-exports.

---

### m5. `path_util.rs:30` — `#[allow(dead_code)]` on `normalize_separators`

**File**: `src/storage/path_util.rs`, line 30  

This function is unused. Either integrate it into path handling or remove it to keep the codebase clean.

---

### m6. `helpers.rs:11` — `is_write_conflict` uses string prefix matching

**File**: `src/storage/helpers.rs`, line 11  

```rust
error.to_string().starts_with(super::types::WRITE_CONFLICT_PREFIX)
```

String matching on error descriptions is fragile. Consider using a custom error type with `thiserror` or an enum variant instead. Works for now but is a maintenance risk.

---

## Test Coverage Assessment

**27 tests total** — Good coverage of happy paths and many edge cases.

### Covered ✅
- CRUD operations (create, read, write, rename)
- Path traversal prevention
- Optimistic concurrency (no conflict, conflict detected, file deleted, bypass)
- Trash operations (single note, folder, metadata, nonexistent, excluded from tree, multiple same-name deletes)
- Trash guard (prevent deleting items inside .trash)
- Corrupted metadata error handling
- Restore (original path, custom path, folder, nonexistent ID, destination conflict)
- Empty trash (normal and empty state)
- Empty parent directory cleanup
- `is_write_conflict` helper
- Reconcile trash (stale entries, orphaned files, consistent state)

### Missing Coverage ❌

| Test | Why Important |
|------|-------------|
| Concurrent metadata lock | Verify `metadata_lock` prevents interleaved load-modify-save |
| Mutex poison recovery | Verify `unwrap_or_else(|e| e.into_inner())` works after panic |
| TOCTOU symlink attack | Verify symlink_metadata check catches symlink replacement |
| EXDEV cross-device rename | Verify `rename_with_fallback` copy-then-delete path |
| Write note temp file cleanup | Verify temp file is cleaned up on write failure |
| Restore into .trash prevention | Verify `restore_from_trash` rejects restoring INTO .trash |
| `write_note` creating new file | Verify `write_note` creates file when `expected_modified=None` and file doesn't exist |
| Large metadata file | Verify performance with many trash entries |
| Race between `move_to_trash` and `restore_from_trash` | Concurrent operations on same trash ID |

---

## Public API Compatibility

The module split maintains full backward compatibility via re-exports in `mod.rs`:

```rust
pub use types::{FileNode, TrashEntry, NoteContent, TRASH_DIR_NAME, TRASH_METADATA_FILE, WRITE_CONFLICT_PREFIX, EXDEV_ERROR_CODE};
pub use path_util::PathUtil;
pub use helpers::{is_write_conflict, rename_with_fallback, copy_dir_recursive, cleanup_empty_parents};
```

New public APIs added:
- `StorageEngine::read_note_with_metadata()` — additive, backward-compatible ✅
- `StorageEngine::restore_from_trash()` — new method, no breaking change ✅
- `StorageEngine::empty_trash()` — new method, no breaking change ✅
- `StorageEngine::reconcile_trash()` — new method, no breaking change ✅
- `NoteContent` struct — new type, no breaking change ✅

**No breaking changes detected.** ✅

---

## Mutex Analysis

`metadata_lock: Mutex<()>` is used in 4 methods:

| Method | Lock Scope | Purpose |
|--------|-----------|---------|
| `move_to_trash` | Lines 125–163 | Serialize metadata load-modify-save |
| `restore_from_trash` | Lines 186–245 | Serialize metadata load-modify-save |
| `empty_trash` | Lines 252–280 | Serialize metadata + disk deletion |
| `reconcile_trash` | Lines 291–359 | Serialize metadata cleanup |

**Poison recovery**: All uses employ `unwrap_or_else(|e| e.into_inner())` which is correct for this application. If a thread panics while holding the lock, the data protected by the lock (metadata file on disk) is not in an inconsistent state because disk state is always authoritative. The mutex only prevents interleaving of load-modify-save sequences. ✅

**Potential deadlock**: None detected. The lock is held for short, bounded durations and no method calls another method that acquires the lock. The only concern is `list_trash` which calls `reconcile_trash` (acquires lock) then `load_trash_metadata` (no lock), creating a window for concurrent modification. This is acceptable — `list_trash` is a read operation and stale reads are tolerable. ✅

---

## TOCTOU Hardening Effectiveness

The symlink_metadata + re-canonicalize check in `move_to_trash` (lines 100–120) provides:

- ✅ Detection of symlink replacement attacks
- ✅ Detection of file type changes (file↔directory swap)
- ✅ Verification that path still resolves after sanitization

Limitations:
- ❌ Does NOT close the TOCTOU window between verification and rename (see C2)
- ❌ Does NOT protect against in-place file content modification
- ❌ Does NOT protect against DACL/permission changes on the file

**Verdict**: Good defense-in-depth improvement for the MVP. The remaining gap (C2) should be documented as a known limitation.

---

## Reconcile Trash Correctness

`reconcile_trash()` (trash.rs:289–360) correctly handles:

1. ✅ Removing stale metadata entries (disk file missing)
2. ✅ Removing orphaned disk files (not in metadata)
3. ✅ Preserving `.json.tmp` temp files from atomic writes
4. ✅ Only saving metadata when changes are detected (`changed` flag)
5. ✅ Best-effort deletion of orphaned directories (logs failures, continues)

**Bug found**: Step 2 (orphaned files) does NOT set `changed = true`. While this doesn't affect metadata correctness (orphans aren't in metadata), if a reconcile removes orphans AND stale entries in the same call, only stale entry removal triggers a metadata save. This is actually correct since orphan removal only affects disk, not metadata. ✅

**Minor issue**: If `reconcile_trash` fails partway through orphan removal (e.g., permission error on `remove_dir_all`), some orphans may be left behind. This is acceptable — reconcile is called at every `list_trash`, so it will be retried. ✅

---

## Architecture Assessment

The module split is clean and well-organized:

```
mod.rs         (34 lines)  — Re-exports + StorageEngine struct definition
├── types.rs    (42 lines)  — Data types and constants
├── path_util.rs (38 lines) — Path sanitization
├── helpers.rs  (83 lines)  — Utility functions
├── tree.rs     (56 lines)  — File tree building
├── crud.rs     (139 lines) — CRUD operations
├── trash.rs    (361 lines) — Trash operations + reconcile
└── tests.rs    (546 lines) — Test suite (27 tests)
```

Each module has a clear single responsibility. The `use super::*` pattern in tests.rs gives access to all internals, which is appropriate for unit tests.

---

## Verdict

**Phase 2 implementation is mostly sound.** The module split is clean, mutex usage is correct, TOCTOU hardening adds meaningful protection, and reconcile_trash provides proper crash recovery.

**Must-fix before merge:**
1. 🔴 Replace `.expect()` with proper error handling in `trash.rs:134`

**Should-fix before merge:**
2. 🟡 Fix absolute path leak in `tree.rs:30` (use relative paths)
3. 🟡 Validate root_dir exists in `StorageEngine::new()` or document the precondition

**Can-fix later:**
4. Add the missing test cases listed above
5. Replace string-based `is_write_conflict` with custom error type
6. Add `compile_error!` for unsupported platforms for `EXDEV_ERROR_CODE`
7. Clean up `#[allow(dead_code)]` and `#[allow(unused_imports)]` attributes

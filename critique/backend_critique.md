---
round: 7
status: approved
reviewed_version: 0.10.0
---

# Backend Code Critique — Round 7 (Goal 20: Dot File/Folder Hiding)

## Summary

Goal 20 replaces the specific `.trash` directory check and `is_overview_note()` file-level check in `build_tree()` with a single general `file_name.starts_with('.')` filter. This correctly hides all dot-prefixed entries (`.trash`, `.assets`, `.icons.json`, `.obsidian`, overview notes like `.projects.md`, etc.) from the file tree while preserving access via direct API calls and overview note path construction. The implementation is clean, well-tested (7 new unit tests + 2 new integration tests), and the documentation has been updated. All 236 tests pass and clippy is clean.

## Items

### [P3-001] Dead `is_overview_note` function retained with `#[allow(dead_code)]`

**Priority:** P3 (nice to have)
**Location:** `src/storage/helpers.rs:127`
**Issue:** `is_overview_note()` is no longer called by any code in the crate. It is retained with `#[allow(dead_code)]` and re-exported from `storage/mod.rs` (also with `#[allow(unused_imports)]`). The doc comment says "this function may be useful for other modules," but no module currently uses it and no future plan references it. Dead code with suppression annotations is a mild code smell.
**Suggested fix:** Either remove `is_overview_note` entirely (and its re-export from `mod.rs`) if no consumer exists, or add a concrete use case. If keeping it, consider moving it to a `utils` or `shared` module rather than the storage helpers, since its purpose is conceptual rather than storage-specific.

### [P3-002] API allows creating dot-prefixed notes that are invisible in the tree

**Priority:** P3 (nice to have)
**Location:** `src/api/notes.rs:73` (`validate_path`)
**Issue:** `validate_path()` does not reject paths starting with `.` (e.g., `POST /api/v1/notes` with `{"path": ".secret.md"}`). The file gets created on disk but never appears in `GET /api/v1/files`, making it effectively invisible to the user. Per the requirements (Goal 20), this is intentional — "dot-prefixed files are still accessible via the note API — they are simply hidden from the tree listing." However, there is no mechanism for a user to discover such files once created, which could lead to confused users who create a dot-prefixed file and can't find it.
**Suggested fix:** Consider adding a warning log when a dot-prefixed note is created, or documenting this behavior in the API docs for the create endpoint. Alternatively, the API could return a hint in the `CreateNoteResponse` when the path starts with `.`, e.g., `"warning": "This file will not appear in the file tree because its name starts with a dot."`.

## Deferred from Prior Rounds

- **[P2-001]** CORS config-driven origins — not yet implemented.
- **[P2-003]** Containerfile `ARG VERSION` outdated — not yet updated.
- **[P2-004]** Path encoding in redirects — fixed (percent-encoding crate added).
- **[P2-005]** Path resolution in API layer — not yet moved to storage layer.
- **[P2-006]** `is_circular_move` doc comment for lexical check — not yet added.

## Verification

- `cargo test --all`: 236 passed, 0 failed
- `cargo clippy -- -D warnings`: clean, no warnings
- Version bumped: 0.9.0 → 0.10.0 in `Cargo.toml`
- Documentation updated: `documentation/api.md` includes dot file hiding section
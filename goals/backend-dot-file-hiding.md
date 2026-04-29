---
goal_id: backend-dot-file-hiding
phase: Middle
priority: P1
status: shipped
owner_skill: hnotes-backend-dev
depends_on: []
requirements_refs:
  - requirements.md#20-dot-filefolder-hiding
---

# Goal 20: Backend — Dot File/Folder Hiding

**Status**: Shipped in v0.10.0. All acceptance criteria met. 236 backend tests passing.

## Objective

Filter dot-prefixed files and folders from the file tree API response so that internal/system entries (e.g., `.trash`, `.assets`, `.icons.json`, `.emoji-sets`) never appear in the UI. Overview notes (`.foldername.md`) must still be accessible when a user clicks a folder, but discovered via path construction rather than tree listing.

## Tasks

1. **[x] Add dot-file filter to `build_tree()`** in `src/storage/tree.rs`: added `if file_name.starts_with('.') { continue; }` at the top of the entry loop, replacing the specific `.trash` check and the separate overview-note detection logic. This single filter covers both cases and all other dot-prefixed entries.

2. **[x] Update overview note resolution**: overview notes were already found via path construction in the directory branch (lines 104-113 of original `tree.rs`). The dot-file filter in the file branch subsumed the old `is_overview_note()` check, so that code was removed. No changes needed to `crud.rs` or `api/` — overview notes continue to work via `overview_path` on directory nodes.

3. **[x] Verify existing tests**: all 229 existing tests still pass. The `.trash` exclusion test (`test_trash_excluded_from_file_tree`) passes because `.trash` starts with `.`. Overview note tests pass because `overview_path` is still populated by path construction.

4. **[x] Add tests**: 7 new tests added:
   - `test_dot_files_hidden_from_file_tree` — `.hidden.md`, `.icons.json`, `.assets/`, `.obsidian/`, `.trash/` all hidden
   - `test_dot_files_in_subdirectories_hidden` — dot files/dirs in visible subdirectories also hidden
   - `test_overview_notes_accessible_via_path_construction` — overview_path still set, children still empty
   - `test_create_dot_prefixed_note_not_in_tree` — disk write succeeds but tree doesn't show it
   - `test_scoped_tree_hides_dot_files` — scoped tree also hides dot entries
   - `test_file_tree_hides_dot_entries` — API integration test
   - `test_file_tree_overview_path_still_set` — API integration test for overview_path

5. **[x] Bump version** in `Cargo.toml` to 0.10.0.

## Acceptance Criteria

- [x] `GET /api/v1/files` returns a tree where no `FileNode` has a `name` starting with `.` at any depth level.
- [x] `GET /api/v1/files` when `.trash/`, `.assets/`, and `.icons.json` exist does not include any of them in the response.
- [x] Opening a folder that has an overview note (`.dirname.md`) still works via path construction — the note content is readable via `GET /api/v1/notes/.dirname.md` or the folder's auto-open endpoint.
- [x] Creating a file named `.hidden.md` succeeds (the file is written) but it does not appear in subsequent `GET /api/v1/files` responses.
- [x] All 229+ existing backend tests continue to pass (236 total, including 7 new).

## Out of Scope

- Frontend changes to hide or show dot files (the backend filter is sufficient; the frontend never sees them).
- A toggle to show/hide dot files (always hidden, per requirements).
- Tag index changes (tag extractor already skips dot files since `walk_dir_for_md` filters them).
- Search index changes (dot files should not appear in search results either — the search indexer, when built, should also skip them).

## Notes

- The filter is simple: `if file_name.starts_with('.') { continue; }` at the top of the `build_tree()` entry loop. This single check replaced the previous `TRASH_DIR_NAME` check for directories and the `is_overview_note()` check for files.
- Overview notes rely on path construction, not iteration. After filtering dot files from the tree, the frontend/backend can still find a folder's overview note by constructing the path `<folder_path>/.<folder_name>.md`.
- This is a pure backend change — once the tree no longer includes dot entries, the frontend automatically stops showing them.
- `is_overview_note()` in `helpers.rs` is retained as a public utility with `#[allow(dead_code)]` since it may be useful for other modules, even though the tree builder no longer calls it.
- The tag index's `walk_dir_for_md()` function already skips hidden files/directories (line 38-41 of `index.rs`), so no changes were needed there.
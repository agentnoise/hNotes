---
goal_id: goal-17a-backend-folder-overviews
phase: Middle
priority: P2
status: not_started
owner_skill: hnotes-backend-dev
depends_on: []
requirements_refs:
  - requirements.md#11-folder-overviews
---

# Goal 17a: Backend — Folder Overview Notes API

## Objective

Extend the folder creation endpoint to automatically generate a hidden overview note alongside every new folder. The overview note is named with a dot prefix matching the folder name (e.g., folder `projects` → `.projects.md` inside that folder). Additionally, provide a way for the frontend to retrieve a folder's overview note, and ensure the file tree representation distinguishes overview notes from regular notes so the frontend can render folders differently.

## Tasks

1. **Modify `StorageEngine::create_folder`** to automatically create a `.md` file inside the new folder with the dot-prefixed name. The file path follows the pattern `<folder_path>/.<folder_name>.md`.
   - For example, `create_folder("projects")` creates the directory `projects/` and then writes `projects/.projects.md` with an empty (or default) body.
   - The function should remain idempotent-safe: if the `.projects.md` file already exists (e.g., from a prior failed attempt), do not overwrite it.

2. **Add a `StorageEngine::get_folder_overview` method** that, given a folder path, returns the content and modified timestamp of its overview note file. Return a `NotFound` error if the folder has no overview note.

3. **Add `GET /api/v1/notes/*path` support for overview notes**: the existing `get_note` handler already serves any note by path. Ensure that `.<foldername>.md` files inside a folder are accessible via the existing `GET /api/v1/notes/<folder_path>/.<foldername>.md` route. Verify that path sanitization does not reject dot-prefixed filenames (they should be allowed since they don't traverse directories).

4. **Extend the `FileNode` struct** (or its serialization) to include an optional `overview_path` field on directory nodes. When `build_tree` processes a directory, it checks whether a file matching `.<dirname>.md` exists inside it. If so, `overview_path` is set to the relative path of that file (e.g., `"projects/.projects.md"`). If not, it is `null`.

5. **Handle overview notes on folder delete**: when a folder is deleted (moved to trash), its overview note moves with it as part of the directory — no special handling needed since the entire directory tree is moved.

6. **Handle overview notes on folder move/rename**: when a folder is renamed, the overview note inside it must also be renamed. In `move_or_rename`, after moving a directory, check if it contains a `.<old_dirname>.md` file. If so, rename it to `.<new_dirname>.md` and update its path accordingly. If `.<new_dirname>.md` already exists, do not overwrite it (log a warning and leave the old overview note in place).

7. **Handle overview notes when creating a folder via `POST /api/v1/notes`**: the `create_note` handler already handles `is_folder: true`. After calling `create_folder`, call `write_note` to create the overview note with empty content. Return the folder path in the response as before; the overview note creation is a side effect.

8. **Write unit tests** for:
   - Creating a folder produces an overview note at the correct path.
   - `get_folder_overview` returns content and modified timestamp for an existing overview note.
   - `get_folder_overview` returns a `NotFound` error when no overview note exists.
   - Renaming a folder renames its overview note.
   - Renaming a folder when the target overview note already exists does not overwrite the existing file.
   - `build_tree` includes `overview_path` on directory nodes that contain an overview note.
   - `build_tree` omits `overview_path` (or sets it to `null`) on directories without an overview note.
   - Deleting a folder removes the overview note along with the directory.
   - Accessing an overview note via `GET /api/v1/notes/<folder_path>/.<foldername>.md` returns the note content.
   - Path sanitization allows dot-prefixed filenames but rejects `..` path traversal.

9. **Write integration tests** for the API endpoints:
   - `POST /api/v1/notes` with `is_folder: true` creates both the folder and its overview note; a subsequent `GET /api/v1/files` shows the folder with `overview_path` set.
   - `PUT /api/v1/notes/move` renaming a folder renames the overview note; the file tree reflects the new overview path.
   - `GET /api/v1/notes/<folder>/.<folder>.md` returns the overview note content.
   - `DELETE /api/v1/notes/<folder>` moves the folder and its overview note to trash together.

10. **Bump version** in `Cargo.toml`.

## Acceptance Criteria

- [ ] `POST /api/v1/notes` with `is_folder: true` and `path: "projects"` creates the directory `projects/` and the file `projects/.projects.md` with empty content.
- [ ] A subsequent `GET /api/v1/notes/projects/.projects.md` returns 200 with the (empty) content and `X-Modified-Time` header.
- [ ] `GET /api/v1/files` returns directory nodes with an `overview_path` field. For a directory `projects` that contains `.projects.md`, `overview_path` is `"projects/.projects.md"`. For a directory without such a file, `overview_path` is `null`.
- [ ] Renaming a folder via `PUT /api/v1/notes/move` from `"projects"` to `"work-projects"` renames the overview note inside from `.projects.md` to `.work-projects.md`, and `overview_path` in the file tree updates accordingly.
- [ ] Renaming a folder when the destination already has an overview note does not overwrite the existing overview note.
- [ ] Deleting a folder via `DELETE /api/v1/notes/projects` moves the folder and its `.projects.md` to trash together; no orphaned overview note remains in the tree.
- [ ] Path sanitization allows filenames starting with a single dot (e.g., `.projects.md`) but rejects `..` as a path component (directory traversal prevention).
- [ ] Creating a folder whose overview note file already exists does not overwrite the existing file.
- [ ] All existing tests continue to pass.

## Out of Scope

- Frontend UI for displaying or editing overview notes (handled by Goal 17b).
- Workspace-specific behavior — overview notes follow the same workspace-scoping as regular notes.
- Overview notes for the root directory (no `.root.md` at the data root).
- User-configurable overview note naming convention — always `.<foldername>.md`.
- Auto-populating overview notes with any default content beyond empty — the note starts blank and the user edits it.

## Notes

- The naming convention `.<foldername>.md` mirrors Unix hidden-file conventions. Files starting with a dot are conventionally hidden, which aligns with "this is metadata about the folder, not a user-created note."
- The backend does not need to enforce that overview notes cannot be deleted independently. If a user deletes `.projects.md`, that folder simply has no overview until the folder is recreated or the user manually creates the file. The file tree should still show the folder — just with `overview_path: null`.
- The `overview_path` field on `FileNode` is optional because not all folders will always have an overview note (e.g., folders created before this feature was added, or folders where the user deleted the overview note).
- For folders created before this feature ships, no `.foldername.md` file exists. The frontend should handle `overview_path: null` gracefully (e.g., show an empty editor or a "Create overview" prompt).
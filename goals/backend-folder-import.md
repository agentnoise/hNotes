---
goal_id: backend-folder-import
phase: Full
priority: P2
status: not_started
owner_skill: hnotes-backend-dev
depends_on: [backend-dot-file-hiding]
requirements_refs:
  - requirements.md#14-import--export
---

# Goal 14a: Backend — Folder Import Endpoint

## Objective

Add a backend `POST /api/v1/notes/import` endpoint that accepts multipart file uploads and imports them into the workspace, preserving directory structure and auto-suffixing names on collision. This enables the frontend to import files/folders via right-click context menu and drag-and-drop.

## Tasks

1. **Add `POST /api/v1/notes/import` endpoint** in `src/api/notes.rs` (or a new `src/api/import.rs`):
   - Accepts multipart/form-data with one or more files.
   - Required `target_path` field: the folder path under which imported files are placed.
   - Optional `root` query parameter for workspace scoping.
   - Each file part includes its relative path (preserving directory structure from the upload).
   - For name collisions, auto-suffix with `-2`, `-3`, etc. (e.g., `note.md` → `note-2.md`).

2. **Implement collision-safe file writing**: before writing each file, check if a file with the same name exists at the target path. If so, append `-2`, `-3`, etc. until a free name is found. This applies to both files and directories.

3. **Validate target path**: ensure the `target_path` exists and is a directory. Return 404 if the target folder doesn't exist. Use `validate_path()` and `sanitize_path()` for security.

4. **Handle directory structure**: if the uploaded files include relative path separators (e.g., `subdir/note.md`), create intermediate directories as needed.

5. **Return a response** listing the imported files with their actual paths (after collision resolution):
   ```json
   {
     "imported": [
       { "original": "notes/idea.md", "actual": "notes/idea.md" },
       { "original": "notes/idea.md", "actual": "notes/idea-2.md" }
     ],
     "failed": []
   }
   ```

6. **Respect dot-file hiding**: imported files with names starting with `.` should still be written to disk but will be hidden from the tree (per Goal 20 backend filter).

7. **Write tests** for:
   - Importing a single file to an empty target folder.
   - Importing multiple files preserving directory structure.
   - Name collision with auto-suffix (`note.md` → `note-2.md`).
   - Target path that doesn't exist returns 404.
   - Path traversal in file names is rejected.
   - Importing files with `.` prefix (written but hidden from tree).

8. **Bump version** in `Cargo.toml`.

## Acceptance Criteria

- [ ] `POST /api/v1/notes/import` with a single file and `target_path=projects` returns 200 and the file appears at `projects/filename.md`.
- [ ] Importing a file whose name collides with an existing file auto-suffixes to `filename-2.md`.
- [ ] Importing multiple files with relative paths (e.g., `subdir/file.md`) creates intermediate directories and places files correctly.
- [ ] `target_path` pointing to a non-existent directory returns 404.
- [ ] File names containing `..` or path traversal characters are rejected with 400.
- [ ] The response lists each imported file with both its original and actual path.
- [ ] Imported files with names starting with `.` are written to disk but not visible in `GET /api/v1/files`.
- [ ] All 229+ existing backend tests continue to pass.

## Out of Scope

- Frontend UI for import (handled by frontend goal).
- Drag-and-drop handling (frontend concern).
- Siyuan/Obsidian/Notion-specific import converters (future scope).
- ZIP file extraction on the backend (frontend extracts and uploads individual files).
- Export functionality.

## Notes

- The frontend will handle file picker / drag-and-drop and send files as multipart form data. The backend just receives and stores them.
- Auto-suffixing only applies to the filename stem (before the extension): `note.md` → `note-2.md`, `note.md` → `note-3.md`.
- Directory collisions are not auto-suffixed — if a directory already exists, files are placed inside it.
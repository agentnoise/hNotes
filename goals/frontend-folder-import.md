---
goal_id: frontend-folder-import
phase: Full
priority: P2
status: not_started
owner_skill: hnotes-frontend-dev
depends_on: [backend-folder-import, frontend-attributes-modal]
requirements_refs:
  - requirements.md#14-import--export
  - requirements.md#15-drag-and-drop-enhancements
---

# Goal 14b/15: Frontend — Folder Import + Drag-and-Drop

## Objective

Add frontend UI for importing files and folders into the workspace via right-click context menu and drag-and-drop from the OS. This includes a directory picker mode (`webkitdirectory`), an "Import" context menu action on file tree folders, and drag-and-drop handlers for external files on the file tree.

## Tasks

1. **Add directory picker support to `openFilePicker()`** in `src/utils/filePicker.ts`: add an option for `webkitdirectory` mode that allows selecting a folder from the OS file picker, returning all files within it with their relative paths preserved.

2. **Add `importFiles()` function to `src/api/client.ts`**: takes an array of `File` objects (or file-like objects with `name` and `relativePath`), a target path, and optional workspace root. Sends a multipart POST to `POST /api/v1/notes/import`. Returns the import response with actual paths.

3. **Add "Import" context menu item to `FileTreeNode.svelte`**: when right-clicking a folder, show an "Import" option. Clicking it opens the file picker (with multi-file support or directory picker), then calls `importFiles()` with the target folder path.

4. **Add drag-and-drop handlers for external files** on both `FileTree.svelte` and `FileTreeNode.svelte`:
   - Listen for `dragenter`, `dragover`, `dragleave`, and `drop` events.
   - On `dragenter`/`dragover` on a folder node, highlight it as a drop target.
   - On `drop`, collect the dropped `File` objects (with their `webkitRelativePath` for directory drops), call `importFiles()`, and refresh the tree.
   - On `dragleave`, remove the highlight.
   - Invalid drop targets (dropping a parent onto its own child) show a rejection state.

5. **Add visual feedback for drag-and-drop**:
   - Drop target folders highlight with a distinct CSS class (e.g., `--color-drop-target-bg`).
   - A drag preview shows the file count being moved ("Import 3 files" or similar).
   - On successful import, show a brief toast notification.

6. **Write tests** for:
   - `importFiles()` sends correct multipart request to `POST /api/v1/notes/import`.
   - `importFiles()` handles collision-resolved response paths correctly.
   - `openFilePicker({ directory: true })` invokes the OS directory picker.
   - Drop event handlers correctly extract files from `DataTransfer`.

7. **Bump version** in `package.json`.

## Acceptance Criteria

- [ ] Right-clicking a folder in the file tree shows an "Import" context menu item.
- [ ] Clicking "Import" opens the OS file picker (multi-file or directory mode).
- [ ] Selecting files in the picker imports them under the target folder via `POST /api/v1/notes/import`.
- [ ] Dragging files from the OS file manager onto a folder in the file tree imports them under that folder.
- [ ] Dragging a folder from the OS file manager onto a file tree folder imports all files within it, preserving directory structure.
- [ ] Drop target folders highlight with a visual indicator during drag-over.
- [ ] Name collisions are auto-resolved (backend handles suffixing) and the file tree refreshes to show imported files.
- [ ] After successful import, the file tree refreshes to show the new files.
- [ ] All 1068+ existing frontend tests continue to pass.

## Out of Scope

- Backend import endpoint (handled by `backend-folder-import` goal).
- Siyuan/Obsidian/Notion-specific import converters.
- Export functionality (ZIP download, PDF export).
- Internal drag-and-drop moves (already handled by existing move API).
- ZIP file handling (frontend extracts and sends individual files).

## Notes

- The `webkitdirectory` attribute on `<input type="file">` allows selecting a folder and receiving all files within it with their relative paths. This is supported in Chromium-based browsers and Firefox. Safari has limited support.
- The `webkitRelativePath` property on `File` objects contains the relative path when using directory picker mode.
- For drag-and-drop, `DataTransfer.items` and `DataTransfer.files` are used. The `webkitGetAsEntry()` method can be used to read directory contents from drag events.
- Import progress indication can be a simple spinner or progress bar in the file tree header during upload.
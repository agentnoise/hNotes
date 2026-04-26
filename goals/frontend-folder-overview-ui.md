---
goal_id: goal-17b-frontend-folder-overviews
phase: Middle
priority: P2
status: not_started
owner_skill: hnotes-frontend-dev
depends_on: [goal-17a-backend-folder-overview-api]
requirements_refs:
  - requirements.md#11-folder-overviews
---

# Goal 17b: Frontend — Folder Overview Notes UI

## Objective

Enable the frontend to display folder overview notes when a user clicks a folder in the file tree. When the backend provides an `overview_path` on a directory `FileNode`, clicking that folder should both expand/collapse its children AND open the overview note in the editor. This makes folders act as self-documenting organizational units — each folder has a landing page that the user can edit to describe its contents.

## Tasks

1. **Update the `FileNode` type** in `src/types/index.ts` to include an optional `overview_path` field:
   ```typescript
   interface FileNode {
     name: string;
     path: string;
     is_dir: boolean;
     modified: number | null;
     size: number | null;
     children: FileNode[] | null;
     overview_path?: string | null;  // NEW: path to the folder's overview note (e.g., "projects/.projects.md")
   }
   ```

2. **Update `FileTreeNode.svelte` click behavior**: when a folder is clicked and the folder's `node.overview_path` is not null/undefined, open the overview note in the editor by calling `setSelectedPath(node.overview_path)`. The click should also toggle the folder's expand/collapse state. If `overview_path` is null, the folder only toggles expand/collapse (current behavior).

3. **Update `FileTreeNode.svelte` visual treatment**: add a subtle visual indicator on folders that have an overview note (e.g., a small document icon overlay, a subtle background tint, or an italicized name). This helps users discover which folders have overviews. Folders without an overview note should look the same as today.

4. **Auto-create overview notes for folders that lack them**: when a user clicks a folder with `overview_path: null`, the frontend should create the missing overview note by calling `POST /api/v1/notes` with the path `<folder_path>/.<folder_name>.md` and empty content. After creation, select the new overview note in the editor and toggle the folder's expand/collapse state. This ensures backward compatibility with folders created before this feature shipped and handles cases where someone deleted their overview file. The creation call should be fire-and-forget if creation fails — fall back to simply expanding/collapsing the folder without opening a note.

5. **Update `FileTree.svelte`** (and the `fileTree.svelte.ts` store) to ensure `overview_path` data from the backend is preserved through the tree data flow. No special processing needed — just pass it through.

6. **Update the `CreateItemModal`** (or wherever folders are created via `POST /api/v1/notes` with `is_folder: true`) so that after a folder is successfully created, the file tree is refreshed AND the new folder's overview note is automatically selected/opened in the editor. The backend creates the `.foldername.md` file, so the next `getFileTree()` call will include `overview_path`.

7. **Handle folder rename**: when a folder is renamed via `PUT /api/v1/notes/move`, the backend renames the overview note inside. After the move completes, the frontend should refresh the file tree. If the overview note was open in the editor, the editor should reflect the new path (this is the same rename behavior as any other note — the current move/rename flow should handle it).

8. **Handle folder delete**: when a folder is deleted, its overview note moves to trash with it (the backend handles this). The frontend should clear the editor if the currently open note was the overview note of the deleted folder (same as closing any deleted note).

9. **Write component tests** for `FileTreeNode.svelte`:
   - Clicking a folder with `overview_path` calls both `toggleExpanded` and `setSelectedPath` with the overview path.
   - Clicking a folder without `overview_path` calls the create-note API to auto-create the overview, then calls `setSelectedPath` with the new path, and calls `toggleExpanded`.
   - Clicking a folder without `overview_path` where creation fails still calls `toggleExpanded` (graceful degradation).
   - Folders with `overview_path` display a visual indicator.

10. **Write store tests** for the `fileTree.svelte.ts` store:
    - `getFileTree()` with backend data containing `overview_path` fields correctly populates the tree.
    - `overview_path: null` on directory nodes is handled gracefully.

11. **Document** the folder overviews feature in `documentation/folder_overviews.md`.

12. **Bump version** in `package.json`.

## Acceptance Criteria

- [ ] Updating the `FileNode` type to include `overview_path?: string | null` does not break any existing tests.
- [ ] Clicking a folder node with `overview_path` set (e.g., `"projects/.projects.md"`) opens that overview note in the editor AND toggles the folder's expand/collapse state.
- [ ] Clicking a folder node with `overview_path: null` auto-creates the overview note (via `POST /api/v1/notes` with path `<folder_path>/.<folder_name>.md` and empty content), then opens the newly created overview note in the editor AND toggles the folder's expand/collapse state. If creation fails, the folder still expands/collapses but no editor content loads.
- [ ] Folders with an `overview_path` display a visual indicator distinguishing them from folders without one.
- [ ] After creating a new folder via `POST /api/v1/notes` with `is_folder: true`, the file tree refreshes and the new folder's overview note is automatically opened in the editor.
- [ ] After renaming a folder via `PUT /api/v1/notes/move`, the file tree refreshes and the overview note path updates. If the overview note was open in the editor, it reflects the new path.
- [ ] After deleting a folder that had an overview note open in the editor, the editor clears (same as deleting any open note).
- [ ] `GET /api/v1/files` response data containing `overview_path` on directory nodes is correctly passed through to `FileTreeNode` components without loss.
- [ ] All existing tests continue to pass (848+).

## Out of Scope

- Backend API changes for creating/renaming overview notes (handled by Goal 17a).
- Editing the overview note content — it's a regular note, the existing editor handles it.
- Any special formatting or rendering of overview notes in the file tree (they are not shown as separate nodes in the tree, only as the folder's landing page).
- Workspace-specific behavior — overview notes follow the same workspace-scoping as regular notes.
- Auto-populating overview notes with any template content — they start empty.

## Notes

- The `overview_path` from the backend will look like `"projects/.projects.md"`. The frontend passes this directly to `setSelectedPath`, which triggers the existing note-loading flow. No special API call is needed to load an overview note — it's just a regular note loaded by path.
- The dual action on folder click (expand + open note) is intentional. If the user only wants to expand/collapse, they can click the expand arrow (the `handleArrowClick` function already handles this — it calls only `toggleExpanded` and does not open the note).
- For folders created before this feature shipped, `overview_path` will be `null`. The frontend handles this by auto-creating the overview note on first click. This also covers the case where a user deleted their overview file — clicking the folder again will recreate it.
- The visual indicator for folders with overviews should be subtle (not distractingly prominent). Consider a small overlay icon or a slightly different folder icon color.
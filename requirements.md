# hnotes — Requirements

## Phase 1: MVP (Shipped)

### 1. Logging System
- Structured logging (tracing) with configurable level and format (pretty/json).
- Health check endpoint for container orchestration.

### 2. Note CRUD Operations
- Create, read, update, delete notes and folders via REST API.
- Notes stored as `.md` files on disk; folders as directories.
- Atomic writes (write-to-tmp + rename) to prevent data loss.
- Optimistic concurrency control via `X-Modified-Time` / `expected_modified`.
- Move/rename notes and folders.
- Recursive folder deletion (folder + all contents moved to trash).

### 3. Trashcan (Soft Delete / Recovery)
- Deleting a note or folder moves it to a `.trash` directory with metadata tracking.
- Restore from trash to original or custom path.
- Empty trash permanently.

### 4. Configurable Settings
- YAML + environment variable configuration (port, data directory, log level/format).
- Runtime settings via `config.yaml` and `HNOTES_*` env vars.

### 5. Document Tree Management
- `GET /api/v1/files` returns hierarchical `FileNode[]` tree with name, path, is_dir, modified, size, children.
- Optional `root` query parameter scopes tree to a workspace subdirectory.

### 6. API Endpoints for the Frontend
- All CRUD, trash, move, health, and file tree endpoints.
- CORS enabled for local development.
- Streaming note retrieval with `X-Modified-Time` header.

---

## Phase 2: Middle (In Progress)

### 7. Workspaces
- Backend CRUD for workspaces (name, root_path, settings, id).
- Auto-provision a default workspace (named "hnotes", root path "Documents") on first startup when no workspaces exist.
- Active workspace persistence (server-side + localStorage).
- Frontend workspace switcher dropdown in file tree header.
- Workspaces section in the Settings modal for full workspace management (list, create, edit, delete).
- Quick-create workspace option from the WorkspaceSwitcher dropdown (opens Settings → Workspaces).
- File tree and note APIs scoped to active workspace root path.
- Workspace-aware save operations (captured workspace root, not current root).

### 8. Theme System
- CSS custom properties foundation (all hardcoded colors replaced).
- Light/dark mode toggle with system preference detection.
- Settings modal framework for extensible configuration.
- Backend theme API: CRUD for custom themes, active theme persistence.
- Custom theme editor with color pickers and live preview.

### 9. Tagging System
- Backend tag extraction from note content (excludes code blocks, headings, frontmatter).
- In-memory tag index with incremental updates on create/update/delete/move.
- Tag panel showing all tags with note counts.
- Click tag to filter notes.

### 10. In-App Modals
- Reusable Modal, ConfirmModal, PromptModal, AlertModal components.
- Replace all `window.confirm`, `window.prompt`, `window.alert` calls.
- CreateItemModal for new note/folder creation with custom naming.
- Focus trap, Escape-to-close, ARIA attributes, theme support.

### 11. Folder Overviews ✅
- When a folder is created, a hidden overview note is automatically generated alongside it.
- The overview note is named with a dot prefix matching the folder name (e.g., folder `projects` → `.projects.md`).
- Clicking a folder in the file tree opens its overview note in the editor, providing a landing page for that folder's contents.
- Overview notes are regular markdown files that can be edited like any other note.
- The overview note acts as a summary or table of contents for the folder, allowing folders to serve as self-documenting organizational units.
- Folders without an overview note auto-create one on first click.
- Folders with overviews display a visual indicator (📂 icon, blue tint) in the file tree.

### 12. Note Banner Images ✅
  - Each note can have a banner image displayed at the top of the note view, below the toolbar.
  - Banner images provide visual identity and context for notes, similar to Obsidian and Siyuan Notes.
  - A default header space is reserved at the top of every note (even when no banner image is set), serving as a consistent visual anchor point.
  - Users can set, change, or remove a banner image by clicking the banner header area, which opens a picker modal with live image preview.
  - Banner images are set via the note's YAML frontmatter (`banner` field) — the UI modifies frontmatter automatically.
  - When no custom banner is set, the header space shows a subtle default treatment (gradient) from the theme system.
  - Banner images are served by the backend assets endpoint and referenced by relative path in frontmatter.
  - OS file picker integration (v0.8.0): users can upload images directly from their computer via the "Upload image" button in the banner picker. Selected files are copied to `.assets/images/` in the workspace via `POST /api/v1/assets/upload`, and the returned path is set as the banner.

### 18. OS File Picker Integration
  - Users can invoke the native OS file picker (open/save dialog) from the web UI to select files for import, export, and asset operations.
  - Required for: banner image selection (picking an image file to copy into the workspace), import of markdown/ZIP archives, export of notes to local files.
  - The picker must support multi-file selection where applicable (bulk import, multi-file export).
  - Selected files are read client-side (FileReader/Blob APIs) and sent to the backend via appropriate API endpoints.
  - For banner images: the picker filters for image MIME types (image/jpeg, image/png, image/gif, image/webp, image/svg+xml). ✅ Implemented in v0.8.0.
  - Backend must provide endpoints for uploading assets (`POST /api/v1/assets/upload`, `GET /api/v1/assets/list`) — ✅ Implemented in v0.8.0.
  - **Remaining**: Import/export flows (Goal 14 dependency) — the file picker utility is reusable but the import/export UI has not been built yet.

### 17. Multi-Select File Tree ✅
- Users can select multiple items in the file tree using standard desktop conventions: Ctrl+Click (Cmd+Click on Mac) to toggle individual items, Shift+Click to select a contiguous range (replaces current selection).
- Selected items are visually highlighted with a distinct selection style (using `--color-surface-multi-selected` CSS custom property from the theme system).
- A floating action bar appears at the bottom of the file tree when items are selected, offering bulk operations: move to trash, move to folder.
- Backend provides batch API endpoints for bulk operations: `POST /api/v1/batch/trash` (move multiple items to trash), `POST /api/v1/batch/move` (move multiple items to a target folder).
- Batch operations follow a best-effort model — all items are processed and results reported as succeeded/failed arrays, enabling granular error feedback.
- Clicking on empty space in the file tree or pressing Escape clears the multi-selection.
- Single-click (without modifier) replaces the multi-selection with a single selection, reverting to normal behavior.

---

## Phase 3: Full (Planned)

### 13. Full-Text Search
- Tantivy-based search index.
- `GET /api/v1/search?q=` with relevance ranking and content snippets.
- Debounced search input (300ms) in the UI.
- Search results show note name, path, and highlighted match terms.

### 14. Import / Export
- Import from Siyuan Notes, Obsidian markdown vaults, Notion HTML exports, and generic markdown/ZIP.
- Export single notes to PDF or standalone HTML.
- Export workspace as ZIP of `.md` files.
- Progress indication for bulk import/export.

### 15. Drag-and-Drop Enhancements
- Visual feedback during drag (drop target highlight, drag preview).
- Folder-as-drop-target with auto-expand on hover.
- Cross-folder moves via drag.

### 16. Custom Icons for Notes and Folders
- Users can click a note or folder's default icon in the file tree to open an emoji picker and select a custom icon.
- The selected emoji replaces the default icon (📄 for notes, 📁 for folders) in the file tree.
- Icons are persisted via the backend and survive page reloads and workspace switches.
- A built-in default emoji set is provided covering common note/folder categories (people, places, work, hobbies, etc.).
- Users can import custom emoji sets (JSON files defining a named collection of emoji characters).
- Imported emoji sets appear as tabs or groups in the emoji picker for organized browsing.
- Notes and folders without a custom icon continue to display the default icons.

---

## Status Summary

| Phase | Status |
|-------|--------|
| Phase 1 (MVP) | ✅ Shipped |
| Phase 2 (Middle) | 🔄 In Progress — workspaces shipped, themes shipped, tags shipped, modals shipped, folder overviews shipped, multi-select shipped, banner images shipped (including OS file picker for upload), OS file picker for import/export pending Goal 14 |
| Phase 3 (Full) | 📋 Planned — search, import/export, drag-and-drop enhancements, custom icons |
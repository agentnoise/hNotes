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

### 11. Folder Overviews
- When a folder is created, a hidden overview note is automatically generated alongside it.
- The overview note is named with a dot prefix matching the folder name (e.g., folder `projects` → `.projects.md`).
- Clicking a folder in the file tree opens its overview note in the editor, providing a landing page for that folder's contents.
- Overview notes are regular markdown files that can be edited like any other note.
- The overview note acts as a summary or table of contents for the folder, allowing folders to serve as self-documenting organizational units.

---

## Phase 3: Full (Planned)

### 12. Full-Text Search
- Tantivy-based search index.
- `GET /api/v1/search?q=` with relevance ranking and content snippets.
- Debounced search input (300ms) in the UI.
- Search results show note name, path, and highlighted match terms.

### 13. Import / Export
- Import from Siyuan Notes, Obsidian markdown vaults, Notion HTML exports, and generic markdown/ZIP.
- Export single notes to PDF or standalone HTML.
- Export workspace as ZIP of `.md` files.
- Progress indication for bulk import/export.

### 14. Drag-and-Drop Enhancements
- Visual feedback during drag (drop target highlight, drag preview).
- Folder-as-drop-target with auto-expand on hover.
- Cross-folder moves via drag.

---

## Status Summary

| Phase | Status |
|-------|--------|
| Phase 1 (MVP) | ✅ Shipped |
| Phase 2 (Middle) | 🔄 In Progress — themes shipped, workspaces 16a–16e + 16c shipped, 16f/16g remaining, folder overviews not started |
| Phase 3 (Full) | 📋 Planned |
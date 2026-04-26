# Frontend Development Goals

**Objective**: Build a TypeScript-based WYSIWYG markdown notes frontend using Svelte that connects to the hnotes backend (v0.6.4, localhost:9080), providing document tree navigation, rich markdown editing with auto-save, wikilinks, trash management, and URL-based routing.

**Reference**: `requirements.md` -> Phase 1: Document Tree & Navigation, Editor & Experience; Phase 2: Search & Organization, Data Interoperability

**Backend Connection**: `http://localhost:9080/api/v1/` (CORS permissive for local dev; legacy `/api/` routes redirect with 307)

**Note**: Container/deployment work is **DEPRIORITIZED**. The frontend will be developed and tested locally first. Container deployment will be addressed once the frontend is feature-complete and stable.

---

### [x] Goal 1: Project Scaffolding
- **Tasks**:
    - [x] Initialize a TypeScript frontend project using Vite + Svelte.
    - [x] Configure `tsconfig.json` with strict mode and path aliases.
    - [x] Install core dependencies: `svelte`, `@sveltejs/kit` (or `svelte-routing`), and a markdown rendering library compatible with Svelte (e.g., `svelte-markdown` or `marked`).
    - [x] Set up a Vite dev server proxy to forward `/api/v1/` requests to `http://localhost:9080` during development.
    - [x] Create an API client module (`src/api/client.ts`) with typed functions for all 10 backend endpoints using `fetch`.
    - [x] Define TypeScript interfaces matching backend response schemas: `FileNode`, `TrashEntry`, `CreateNoteResponse`, `UpdateNoteResponse`, `RestoreResponse`, `MoveResponse`.
    - [x] Set up project directory structure: `src/api/`, `src/components/`, `src/stores/`, `src/routes/`, `src/types/`, `src/utils/`.
    - [x] Add ESLint + Prettier configuration for consistent code style.
    - [x] Create `documentation/frontend_setup.md` documenting the development setup, proxy configuration, and how to run backend + frontend together.
- **Acceptance Criteria**:
    - `npm run dev` starts the frontend dev server on a non-privileged port (e.g., 5173).
    - API calls to `/api/v1/health` via the proxy return `"OK"` from the backend.
    - TypeScript compiles with zero errors in strict mode.
    - All backend response types are defined as TypeScript interfaces.
- **Priority**: P0
- **Dependencies**: Backend v0.6.0 running on localhost:9080

---

### [x] Goal 2: Document Tree Component
- **Tasks**:
    - [x] Create a recursive `FileTree` Svelte component that renders `FileNode[]` from `GET /api/v1/files`.
    - [x] Display folders as expandable/collapsible nodes with toggle arrows.
    - [x] Display files with a markdown icon and name; folders with a folder icon and name.
    - [x] Highlight the currently selected note in the tree.
    - [x] Implement inline create actions: "New Note" and "New Folder" context menu/toolbar buttons.
    - [x] Implement inline rename: double-click on a name enters edit mode, pressing Enter calls `PUT /api/v1/notes/move`.
    - [x] Implement inline delete: right-click or context menu triggers `DELETE /api/v1/notes/*path`, then refreshes the tree.
    - [x] Implement drag-and-drop to move notes/folders between directories using `PUT /api/v1/notes/move` (use a Svelte-compatible DnD library such as `svelte-dnd-action`).
    - [x] Auto-expand and select the parent folder when creating a new note.
    - [x] Refresh the tree after create, delete, move, and rename operations.
    - [ ] Display file size and modified timestamp from `FileNode.modified` / `FileNode.size` fields (human-readable format) — *backend provides these fields, frontend display not yet implemented*
- **Acceptance Criteria**:
    - Tree renders the full hierarchical structure from the backend.
    - User can create a note, rename it, move it to another folder, and delete it — all without a page refresh.
    - Selected note is visually highlighted.
    - Drag-and-drop completes a move operation and the tree reflects the new structure.
- **Priority**: P0
- **Dependencies**: Goal 1

---

### [x] Goal 3: Note Viewer
- **Tasks**:
    - [x] Create a `NoteViewer` Svelte component that fetches and renders markdown from `GET /api/v1/notes/*path`.
    - [x] Render markdown with proper formatting: headers (h1-h6), bold, italic, lists (ordered/unordered), code blocks with syntax highlighting, blockquotes, horizontal rules, tables, links, and images.
    - [x] Apply a CSS stylesheet for readable typography and consistent spacing.
    - [x] Show a loading state while content streams from the backend (use `Content-Length` header for progress if feasible).
    - [x] Show an error state for 404 (note not found) and other errors.
    - [x] Display note metadata: file path, last modified time (from `X-Modified-Time` response header).
- **Acceptance Criteria**:
    - Markdown renders correctly with all standard formatting elements.
    - Code blocks display with syntax highlighting.
    - Loading and error states are displayed appropriately.
    - The `X-Modified-Time` header value is captured and stored for OCC use.
- **Priority**: P0
- **Dependencies**: Goal 1

---

### [x] Goal 4: WYSIWYG Markdown Editor
- **Tasks**:
    - [x] Integrate a WYSIWYG markdown editor library with Svelte support (e.g., TipTap with its Svelte wrapper, or a native Svelte rich text editor such as `svelte-tiptap`).
    - [x] Implement seamless transition between view mode (Goal 3) and edit mode — **notes are editable immediately on selection, no Edit button required**.
    - [x] Provide a formatting toolbar with buttons for: Heading, Bold, Italic, Strikethrough, Ordered List, Unordered List, Code Block, Blockquote, Link, Horizontal Rule.
    - [x] Ensure the editor outputs standard markdown (not HTML) for saving to the backend.
    - [x] Support keyboard shortcuts: Ctrl+B (bold), Ctrl+I (italic), Ctrl+K (link).
    - [x] Preserve scroll position when toggling between edit and view modes.
    - [x] Handle large notes (1MB+) without noticeable lag.
- **Acceptance Criteria**:
    - Clicking a note opens it directly in edit mode (no Edit button, no view-mode intermediate step).
    - All toolbar formatting options produce correct markdown output.
    - Saved content matches standard markdown that the backend can store and re-serve.
    - Transition between modes is seamless with no content loss.
- **Priority**: P0
- **Dependencies**: Goal 1, Goal 3

---

### [x] Goal 5: Auto-save with Optimistic Concurrency Control
- **Tasks**:
    - [x] Implement debounced auto-save: after the user stops typing for 1 second (configurable), automatically save the note content. **No Save button — auto-save is the only save mechanism.**
    - [x] On initial note load from `GET /api/v1/notes/*path`, capture the `X-Modified-Time` response header value.
    - [x] On auto-save, send `PUT /api/v1/notes/*path` with `expected_modified` set to the last known modified timestamp.
    - [x] On save success (200 OK), update the local modified timestamp from the `modified` field in `UpdateNoteResponse` for the next OCC write.
    - [x] On 409 Conflict: display a conflict notification with options to "Overwrite" (save without `expected_modified`) or "Reload" (re-fetch the note).
    - [x] Show a visual save status indicator: "Unsaved" (dot), "Saving..." (spinner), "Saved" (checkmark), "Conflict" (warning).
    - [x] Cancel pending auto-save when the user navigates away from a note.
    - [x] Ensure only one save request is in flight at a time (serialize saves).
- **Acceptance Criteria**:
    - Note content auto-saves after 1 second of inactivity. **No manual Save button exists; auto-save is the sole persistence mechanism.**
    - Save status indicator reflects current state accurately.
    - OCC prevents silent overwrites: a concurrent edit triggers the conflict UI.
    - The OCC loop works end-to-end: GET (capture X-Modified-Time) → edit → PUT (with expected_modified) → receive new modified → repeat.
    - No data loss when navigating away from a note with pending changes.
- **Priority**: P0
- **Dependencies**: Goal 1, Goal 4

---

### [x] Goal 6: Slash Commands
- **Tasks**:
    - [x] Detect `/` key press at the start of a line or after whitespace in the editor to open a command menu.
    - [x] Display a floating menu with at least 5 basic formatting commands: Heading, Bold, Italic, Bullet List, Code Block.
    - [x] Include additional commands: Numbered List, Blockquote, Horizontal Rule, Checkbox/Task List, Table (3x3 default), Date (insert current date).
    - [x] Filter commands as the user types after `/` (e.g., `/hea` shows "Heading").
    - [x] Insert the selected formatting at the cursor position and close the menu.
    - [x] Dismiss the menu on Escape, clicking outside, or deleting the `/` trigger.
- **Acceptance Criteria**:
    - `/` opens a menu with at least 5 formatting options.
    - Typing after `/` filters the command list.
    - Selecting a command inserts the correct markdown formatting.
    - Menu dismisses on Escape or outside click.
- **Priority**: P1
- **Dependencies**: Goal 4

---

### [x] Goal 7: Wikilinks & Backlinks
- **Tasks**:
    - [x] Parse `[[wikilink]]` syntax in the markdown renderer: render as a clickable link styled differently from regular links.
    - [x] On wikilink click, navigate to the target note (resolve path by matching note name in the file tree).
    - [x] If the target note does not exist, offer to create it via `POST /api/v1/notes`.
    - [x] In the editor, provide an autocomplete dropdown when typing `[[` that searches existing note names.
    - [x] Implement a backlinks panel at the bottom or side of the note viewer that lists all notes containing `[[current-note-name]]`.
    - [x] Build a lightweight backlink index by scanning note content from the file tree data (or a dedicated search if available in Phase 2).
- **Acceptance Criteria**:
    - `[[wikilink]]` syntax renders as a clickable link in view mode.
    - Clicking a wikilink navigates to the target note.
    - Non-existent wikilink targets prompt for creation.
    - Backlinks panel shows incoming links to the current note.
- **Priority**: P1
- **Dependencies**: Goal 1, Goal 2, Goal 3
- **Status**: ✅ Complete — implemented at v0.7.0. Code review approved (round 5). 74 new tests passing (439 total). Wikilink navigation confirmed working at v0.7.8.

---

### [x] Goal 8: Create / Delete / Move Operations
- **Tasks**:
    - [x] Create Note: modal or inline form accepting a note name; calls `POST /api/v1/notes` with `is_folder: false` and auto-appends `.md` extension.
    - [x] Create Folder: modal or inline form accepting a folder name; calls `POST /api/v1/notes` with `is_folder: true`.
    - [x] Create Folder context: if no folder is selected in the tree, create the new folder at root level; if a folder is selected, create the new folder inside that selected folder.
    - [x] Delete Note/Folder: confirmation dialog, then calls `DELETE /api/v1/notes/*path`; displays the returned `TrashEntry` info for undo.
    - [ ] Delete Folder with children: when deleting a folder, all contained notes and subfolders are moved to trash together (backend handles recursive deletion). Frontend should warn the user that all contents will be deleted.
- [x] Implement undo toast after delete: "Note deleted. [Undo]" — clicking Undo calls `POST /api/v1/trash/restore` with the `trash_id` from the delete response.
    - [x] Move/Rename: inline editing in the file tree (see Goal 2) or a modal; calls `PUT /api/v1/notes/move` with `old_path` and `new_path`.
    - [x] Refresh the file tree after every successful operation.
    - [x] Handle error responses: 400 (invalid input), 409 (already exists), 404 (not found) with user-friendly error messages.
- **Acceptance Criteria**:
    - User can create a note and folder from the UI.
    - New folders are created inside the selected folder, or at root if nothing is selected.
    - Deleting a note moves it to trash with an undo option.
    - Deleting a folder moves the folder and all its sub-notes/subfolders to trash; user is warned before deletion.
    - Moving/renaming a note updates the tree and navigates to the new path if the current note was moved.
    - All error states display user-friendly messages.
- **Priority**: P0
- **Dependencies**: Goal 1, Goal 2

---

### [x] Goal 9: Trash Management
- **Tasks**:
    - [x] Create a Trash view accessible from a sidebar icon or navigation item.
    - [x] Fetch and display trashed items from `GET /api/v1/trash`, showing `original_path`, `is_dir`, and `deleted_at` timestamp.
    - [x] Implement per-item restore: click "Restore" calls `POST /api/v1/trash/restore` with `trash_id`; optional `target_path` input for custom restore location.
    - [x] Implement "Empty Trash" button with confirmation dialog: calls `DELETE /api/v1/trash/empty`.
    - [x] Refresh the trash list after restore and empty operations.
    - [x] Refresh the file tree after a restore operation.
    - [x] Show empty state when no items are in the trash.
- **Acceptance Criteria**:
    - Trash view lists all deleted items with their original paths and deletion timestamps.
    - User can restore a single item to its original or a custom path.
    - "Empty Trash" permanently removes all items after confirmation.
    - File tree reflects restored items immediately.
- **Priority**: P0
- **Dependencies**: Goal 1, Goal 2
- **Status**: ✅ Complete — implemented at v0.7.9. Code review approved (Round 11). 34 new tests (515 total). `/trash` URL route with deep link and popstate support.

---

### [x] Goal 10: URL-based Routing
- **Tasks**:
    - [x] Configure Svelte routing with route pattern /notes/:path* (custom History API router — svelte-routing incompatible with Svelte 5)
    - [x] When a note is selected in the tree, update the browser URL to /notes/folder/note.md without a page reload
    - [x] When the browser URL changes (direct navigation, bookmark, back/forward), load the corresponding note
    - [x] Preserve scroll position per route (custom scroll restoration using Map storage)
    - [x] Handle 404 gracefully: if URL references a non-existent note, show a 'Note not found' view with link back to root
    - [x] Support deep links: navigating directly to http://localhost:5173/notes/folder/note.md loads that note
- **Acceptance Criteria**:
    - Selecting a note updates the browser URL.
    - Refreshing the page at a note URL loads the same note.
    - Browser back/forward navigates between previously viewed notes.
    - Bookmarked note URLs work when opened later.
    - Non-existent note paths show a "not found" view.
- **Priority**: P0
- **Dependencies**: Goal 1, Goal 2, Goal 3

---

### [x] Goal 11: User-Configurable Theme System ✅

**This goal has been decomposed into 5 sequential sub-goals. All shipped:**

| Sub-goal | File | Description | Status |
|----------|------|-------------|--------|
| 11a | `frontend-theme-css-foundation.md` | CSS Custom Properties Foundation — audit hardcoded colors, define variables, replace all literals | ✅ Shipped |
| 11b | `frontend-theme-toggle.md` | Theme Toggle + Default Light/Dark — toggle in tree header, localStorage, prefers-color-scheme | ✅ Shipped |
| 11c | `frontend-settings-modal.md` | Settings Modal Framework — extensible settings dialog with Appearance section | ✅ Shipped v0.7.34 |
| 11d | `backend-theme-api.md` | Backend Theme API — CRUD endpoints for custom themes, active theme persistence | ✅ Shipped v0.6.11 |
| 11e | `frontend-custom-theme-editor.md` | Custom Theme Editor — color pickers, save/load themes, dropdown selector | ✅ Shipped v0.7.38 |

**Build order: 11a → 11b → 11c → 11e (frontend), 11d (backend, parallel with 11b/11c). Goal 11e depends on all prior.**

**Design decisions (user-specified):**
- Themes stored in backend (NOT workspace config) — theme persists across workspace switches
- Light/dark toggle in top-left of file tree, next to + (create) button
- Settings icon opens extensible settings modal (framework for future settings)
- Custom theme editor: `Property: Light (color picker) : Dark (color picker)` layout
- Default theme is built-in; custom themes saved with names and appear in dropdown

---
---

### [ ] Goal 12: Full-text Search
- **Tasks**:
    - [ ] Add a search input in the app header or sidebar.
    - [ ] Create a search results component showing note name, path, and content snippet with highlighted match terms.
    - [ ] Clicking a search result navigates to that note.
    - [ ] Connect to backend search API endpoint `GET /api/v1/search?q=` for querying the tantivy index.
    - [ ] Debounce search input (300ms) to avoid excessive API requests.
    - [ ] Display relevance ranking and content snippets from backend results.
    - [ ] Handle empty results and error states gracefully.
- **Acceptance Criteria**:
    - Typing a search query returns matching notes within 500ms for workspaces with up to 500 notes.
    - Search results display matching content snippets with highlighted terms.
    - Clicking a result navigates to the note.
    - Search uses backend tantivy index, not client-side indexing.
- **Priority**: P2
- **Dependencies**: Goal 1, Goal 2, Backend Search API

---

### [x] Goal 13: Tagging System ✅ (v0.7.14)
- **Tasks**:
    - [x] Parse `#tag` syntax in markdown content during rendering; style tags as clickable badges.
    - [x] Connect to backend tag extraction API to build tag index (tags extracted from note content server-side).
    - [x] Create a tag sidebar/panel showing all unique tags with note counts.
    - [x] Clicking a tag filters the file tree or displays a list of notes with that tag.
    - [x] Handle tag click navigation to show filtered results.
- **Acceptance Criteria**:
    - `#tag` syntax renders as a styled, clickable badge.
    - Tag panel displays all unique tags with counts from backend index.
    - Clicking a tag shows all notes containing that tag.
    - Tag index updates on note create/update/delete.
- **Priority**: P2
- **Dependencies**: Goal 1, Goal 3, Backend Tag API

---
### [ ] Goal 14: Import / Export

- **Tasks**:
    - [ ] Implement Siyuan Notes import (highest priority) — parse Siyuan's data format and convert to hnotes markdown.
    - [ ] Import Obsidian markdown vault (lower priority) — read folder structure, convert wikilinks, handle Obsidian-specific syntax.
    - [ ] Import Notion HTML exports (lower priority) — parse HTML, extract content, convert to markdown.
    - [ ] Import generic markdown files: accept a file upload or ZIP; call `POST /api/v1/notes` for each file.
    - [ ] Validate and clean up imported markdown (normalize line endings, remove non-standard formatting, sanitize HTML).
    - [ ] Export single note to PDF using a client-side PDF generator (e.g., `html2pdf.js` or browser print-to-PDF).
    - [ ] Export single note to standalone HTML with embedded CSS.
    - [ ] Export entire workspace as a ZIP of markdown files (use `JSZip` + `FileSaver.js`), fetching all note content from the file tree.
    - [ ] Show import/export progress for bulk operations.
- **Acceptance Criteria**:
    - User can import a Siyuan Notes export and all notes appear in the file tree with correct content.
    - User can import one or more generic markdown files (or a ZIP) into the workspace.
    - User can export a single note as PDF or HTML.
    - User can export the entire workspace as a ZIP of `.md` files.
    - Import validates and cleans up content before saving.
    - Progress indicator shows during bulk import/export.
- **Priority**: P2
- **Dependencies**: Goal 1, Goal 8, Goal 15 (modals for progress/import dialogs)

---

### [x] Goal 15: In-App Modals
- **Tasks**:
    - [x] Create a reusable `Modal.svelte` component with overlay, focus trap, Escape-to-close, and ARIA attributes.
    - [x] Create `ConfirmModal.svelte` to replace all `window.confirm()` calls (delete confirmation, empty trash confirmation, etc.).
    - [x] Create `PromptModal.svelte` to replace all `window.prompt()` calls.
    - [x] Create `AlertModal.svelte` to replace all `window.alert()` calls.
    - [x] Audit all components for system dialog usage and replace with in-app modals.
    - [x] Create `CreateItemModal.svelte` for new note/folder creation — shows modal asking for object name instead of auto-naming ("Untitled", "New Folder").
    - [x] Pre-fill default name (e.g., "Untitled.md") with text selected for easy replacement in CreateItemModal.
    - [x] Allow cancel (no creation) or confirm with custom name in CreateItemModal.
    - [x] Update FileTree.svelte and FileTreeNode.svelte to use CreateItemModal instead of auto-naming + rename workflow.
    - [x] Ensure all modals support light and dark themes (respect theme CSS variables).
- **Acceptance Criteria**:
    - Zero `window.confirm()`, `window.alert()`, or `window.prompt()` calls remain in the codebase.
    - Creating a new note or folder opens a modal asking for the name with pre-filled default.
    - User can cancel creation from the modal (no item is created).
    - User can type a custom name and confirm creation.
    - Modals have focus trap, Escape-to-close, and correct ARIA attributes.
    - Modals render correctly in both light and dark themes.
- **Priority**: P2
- **Dependencies**: Goal 1
- **Status**: ✅ Complete — implemented at v0.7.13. All system dialogs replaced with in-app modals. CreateItemModal replaces auto-naming workflow. 32 new tests (590 total). Code review pending.

---

### [ ] Goal 16: Workspaces

**This goal has been decomposed into 3 sequential sub-goals:**

| Sub-goal | File | Description | Status |
|----------|------|-------------|--------|
| 16a | `backend-workspace-api.md` | Backend Workspace API — CRUD endpoints, active workspace persistence | ✅ Shipped v0.7.2 |
| 16b | `frontend-workspace-switcher.md` | Frontend Workspace Switcher — dropdown, store, API client | ✅ Code review approved v0.7.41 |
| 16c | `frontend-workspace-integration.md` | Frontend Workspace Integration — file tree scoping, note path prefixing | ✅ Shipped |

**Build order: 16a (backend) → 16b (frontend) → 16c (frontend). Goal 16c depends on 16a and 16b.**

- **Tasks**:
    - [x] Create a workspace switcher dropdown component at the top of the document tree.
    - [x] Workspace data model: each workspace has a display name, a root path, and optional settings.
    - [x] Switching workspaces changes the root directory for the file tree and notes.
    - [x] Connect to backend workspace API for CRUD operations on workspaces.
    - [x] Persist workspace configuration in backend (workspace list, active workspace).
    - [x] Save/load active workspace preference in `localStorage`.
    - [x] Update file tree and note loading to use the active workspace's root path.
- **Acceptance Criteria**:
    - [ ] User can create a new named workspace with a custom root path.
    - [x] User can switch between workspaces via the dropdown at the top of the document tree.
    - [x] Switching workspaces reloads the file tree with the new root directory's contents.
    - [x] Workspace list and settings persist across page reloads (backend-persisted).
    - [x] Active workspace preference persists in localStorage.
- **Priority**: P2
- **Dependencies**: Goal 1, Goal 2, Goal 15 (modals for workspace creation), Backend Workspace API

---

### [ ] Goal 17: Folder Overviews

**This goal has been decomposed into 2 sequential sub-goals:**

| Sub-goal | File | Description | Status |
|----------|------|-------------|--------|
| 17a | `backend-folder-overview-api.md` | Backend — Auto-create overview notes on folder creation, add `overview_path` to FileNode, handle rename/delete | ❌ Not started |
| 17b | `frontend-folder-overview-ui.md` | Frontend — Open overview note on folder click, visual indicator for folders with overviews | ❌ Not started |

**Build order: 17a (backend) → 17b (frontend). Goal 17b depends on 17a.**

- **Tasks**:
    - [ ] Modify `create_folder` to auto-create a `.<foldername>.md` overview note inside the new folder.
    - [ ] Add `overview_path` field to `FileNode` on directory nodes.
    - [ ] Handle overview note rename when a folder is renamed.
    - [ ] Clicking a folder with an overview note opens the overview in the editor AND toggles expand/collapse.
    - [ ] Add a visual indicator on folders that have an overview note.
    - [ ] Folders without an overview note behave as they do today (expand/collapse only).
- **Acceptance Criteria**:
    - [ ] Creating a folder `projects` also creates `projects/.projects.md`.
    - [ ] `GET /api/v1/files` returns `overview_path` on directory nodes that contain an overview note.
    - [ ] Clicking a folder with `overview_path` opens the overview note in the editor.
    - [ ] Renaming a folder renames its overview note.
   - [ ] Deleting a folder removes the overview note along with the directory.
- **Priority**: P2
- **Dependencies**: Goal 1, Goal 2, Goal 3, Goal 4

---

## Priority Summary

| Priority | Goals | Description |
|----------|-------|-------------|
| P0 (MVP) | 1, 2, 3, 4, 5, 8, 9, 10 | Project setup, tree, viewer, editor, auto-save, CRUD ops, trash, routing |
| P1 (Important) | 6, 7 | Slash commands, wikilinks/backlinks |
| P2 (Phase 2) | 15, 13, 11, 16, 17, 14 | In-app modals, tagging, themes, workspaces, folder overviews, import/export |
| P2 (Phase 2 — search) | 12 | Full-text search (requires backend Search API) |

## Recommended Build Order (Phase 2)

1. **Goal 15**: In-App Modals — foundation for other Phase 2 features (modals used by Goals 11, 14, 16)
2. **Goal 13**: Tagging System — backend tag extraction + tag panel
3. **Goal 11a**: CSS Custom Properties Foundation — audit hardcoded colors, define variables, replace all literals
4. **Goal 11b**: Theme Toggle + Default Light/Dark — toggle in tree header, localStorage, prefers-color-scheme
5. **Goal 11d**: Backend Theme API — CRUD endpoints for custom themes (can run in parallel with 11b/11c)
6. **Goal 11c**: Settings Modal Framework — extensible settings dialog with Appearance section
7. **Goal 11e**: Custom Theme Editor — color pickers, save/load themes, dropdown selector (depends on 11a+11b+11c+11d)
8. **Goal 16**: Workspaces — named, switchable workspaces with backend persistence
9. **Goal 17**: Folder Overviews — auto-create overview notes for folders, open on click (17a backend → 17b frontend)
10. **Goal 14**: Import / Export — Siyuan Notes import first, then Obsidian, then export
11. **Goal 12**: Full-text Search — requires backend tantivy integration first

## Backend API Quick Reference

| Endpoint | Method | Path | Key Details |
|----------|--------|------|-------------|
| Health | GET | `/api/v1/health` | Returns `"OK"` |
| File Tree | GET | `/api/v1/files` | Returns `FileNode[]` with `modified`, `created`, `size` |
| Read Note | GET | `/api/v1/notes/*path` | Streaming; `X-Modified-Time` header for OCC |
| Create | POST | `/api/v1/notes` | Body: `{path, content?, is_folder?}` → 201 |
| Update | PUT | `/api/v1/notes/*path` | Body: `{content, expected_modified?}` → `{path, modified}` |
| Delete | DELETE | `/api/v1/notes/*path` | Returns `TrashEntry` `{id, original_path, is_dir, deleted_at}` → 200 |
| Move/Rename | PUT | `/api/v1/notes/move` | Body: `{old_path, new_path}` → `{path}` |
| List Trash | GET | `/api/v1/trash` | Returns `TrashEntry[]` |
| Restore | POST | `/api/v1/trash/restore` | Body: `{trash_id, target_path?}` → `{path}` |
| Empty Trash | DELETE | `/api/v1/trash/empty` | Returns 204 No Content |
| Search | GET | `/api/v1/search` | Query: `?q=` → Search results with snippets (Phase 2) |
| Tags | GET | `/api/v1/tags` | Returns tag index with note counts (Phase 2) |
| Workspaces | GET | `/api/v1/workspaces` | Returns workspace list (Phase 2) |

**Error format**: All errors return `{"error": "message"}

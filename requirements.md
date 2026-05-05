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

- All CRUD, trash, move, health, file tree, tags, themes, workspaces, assets, batch, system endpoints.
- CORS enabled for local development (config-driven via `cors_origins`).
- Streaming note retrieval with `X-Modified-Time` header.
- `POST /api/v1/system/pick-directory` — OS native folder picker via rfd.

---

## Phase 2: Middle (Complete)

### 7. Workspaces

- Backend CRUD for workspaces (name, root_path, settings, id).
- **No auto-provisioning** — server starts with zero workspaces; user creates their own.
- `root_path` must be absolute (starts with `/`), validated to exist as directory at creation time.
- Workspace nesting blocked: reject if new root is inside or contains an existing workspace root.
- Active workspace persistence (server-side + localStorage).
- `POST /api/v1/system/pick-directory` — OS native folder picker endpoint for selecting workspace roots.
- Frontend workspace switcher dropdown in file tree header.
- Workspaces section in the Settings modal for full workspace management (list, create, edit, delete).
- Quick-create workspace option from the WorkspaceSwitcher dropdown (opens Settings → Workspaces).
- File tree and note APIs scoped to active workspace root path via `?root=` query parameter (absolute paths, not prefix-joined).
- Workspace-aware save operations (captured workspace root, not current root).
- Multi-root tag index: tags indexed across all independent workspace roots.
- Zero-workspace startup: `EmptyWorkspaceCTA` guides users to create their first workspace.

### 8. Theme System

- CSS custom properties foundation (all hardcoded colors replaced).
- Light/dark mode toggle with system preference detection.
- Settings modal framework for extensible configuration.
- Backend theme API: CRUD for custom themes, active theme persistence.
- Custom theme editor with color pickers and live preview.

### 9. Tagging System (Frontmatter-Only)

- Tags are extracted exclusively from the `tags:` field in YAML frontmatter (e.g., `tags: [design, ideas]`). Inline `#tag` syntax in note content is treated as plain text — not parsed, not indexed, not rendered as tag badges.
- Backend `extractor.rs` parses `tags:` from YAML frontmatter into a `Vec<String>`. The in-memory tag index rebuilds incrementally on create/update/delete/move.
- Tag panel showing all tags with note counts; click a tag to filter notes. The tag panel is collapsible and collapsed by default — users click the panel header to expand it, revealing the tag list.
- Tags editor accessible via: (1) toolbar button in the editor, (2) `/tags` slash command in the editor, (3) the Attributes modal (§15).
- The TipTap `tagExtension` that rendered inline `#tag` syntax as `[data-tag]` styled badges is removed. The `NoteViewer.svelte` `[data-tag]` event handler and `.tag-badge` CSS are removed.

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
- When no banner image is set, no default gradient or placeholder is shown. Instead, an "Add banner" button appears in the editor toolbar, allowing users to add a banner without editing frontmatter.
- When a banner image is set, clicking the banner opens a picker modal to change or remove it (no toolbar buttons for change/remove — the toolbar stays clean).
- Users can set a banner image via the "Add banner" toolbar button (when no banner is set), or by clicking the banner header area when one exists, which opens a picker modal with live image preview, upload support, and a "Remove banner" action.
- Banner images are set via the note's YAML frontmatter (`banner` field) — the UI modifies frontmatter automatically.
- Banner images are served by the backend assets endpoint and referenced by relative path in frontmatter.
- OS file picker integration (v0.8.0): users can upload images directly from their computer via the "Upload image" button in the banner picker. Selected files are copied to `.assets/images/` in the workspace via `POST /api/v1/assets/upload`, and the returned path is set as the banner.

### 13. OS File Picker Integration ✅

- Users can invoke the native OS file picker (open/save dialog) from the web UI to select files for import, export, and asset operations.
- Required for: banner image selection (picking an image file to copy into the workspace), import of markdown/ZIP archives, export of notes to local files.
- The picker must support multi-file selection where applicable (bulk import, multi-file export).
- Selected files are read client-side (FileReader/Blob APIs) and sent to the backend via appropriate API endpoints.
- For banner images: the picker filters for image MIME types (image/jpeg, image/png, image/gif, image/webp, image/svg+xml). ✅ Implemented in v0.8.0.
- Backend must provide endpoints for uploading assets (`POST /api/v1/assets/upload`, `GET /api/v1/assets/list`) — ✅ Implemented in v0.8.0.
- Import/export flows reuse the file picker utility (§13).

### 14. Multi-Select File Tree ✅

- Users can select multiple items in the file tree using standard desktop conventions: Ctrl+Click (Cmd+Click on Mac) to toggle individual items, Shift+Click to select a contiguous range (replaces current selection).
- Selected items are visually highlighted with a distinct selection style (using `--color-surface-multi-selected` CSS custom property from the theme system).
- A floating action bar appears at the bottom of the file tree when items are selected, offering bulk operations: move to trash, move to folder.
- Backend provides batch API endpoints for bulk operations: `POST /api/v1/batch/trash` (move multiple items to trash), `POST /api/v1/batch/move` (move multiple items to a target folder).
- Batch operations follow a best-effort model — all items are processed and results reported as succeeded/failed arrays, enabling granular error feedback.
- Clicking on empty space in the file tree or pressing Escape clears the multi-selection.
- Single-click (without modifier) replaces the multi-selection with a single selection, reverting to normal behavior.

### 15. Attributes Modal ✅

- A modal that allows users to inspect and edit YAML frontmatter key-value pairs for the selected note.
- Displays all frontmatter keys (e.g., `banner`, `tags`, custom keys) with their current values in an editable form.
- Users can add new frontmatter keys, edit existing values, and remove keys.
- The modal does not allow editing the note content — only frontmatter metadata.
- Utility functions: `setFrontmatterKey(content, key, value)` and `removeFrontmatterKey(content, key)` in `frontmatter.ts` handle programmatic frontmatter manipulation.
- Accessible via: (1) "Attributes" context menu item on a file tree node, (2) `/attributes` slash command, (3) toolbar button.
- Tags can be viewed and edited within the Attributes modal (Goal 9 integration).

### 16. Dot File/Folder Hiding ✅

- Files and folders whose names start with a dot (e.g., `.trash`, `.assets`, `.icons.json`, `.obsidian`) are always hidden from the file tree.
- There is no toggle to show dot entries — they are always filtered out at the backend `build_tree()` level.
- Overview notes (`.foldername.md`) are still found and opened when the user clicks a folder, using path construction (`.<dirname>.md`) rather than appearing in the tree listing.
- The dot-file filter applies to both regular files and directories at all tree depth levels.
- This ensures internal/system files (`.trash`, `.assets`, `.icons.json`, `.emoji-sets`, etc.) never clutter the user-facing tree view.

---

## Phase 3: Full (In Progress)

### 17. Full-Text Search (Backend ✅)

- Tantivy-based search index, in-memory and rebuilt on server startup.
- Workspace-scoped: `GET /api/v1/search?q=<query>&root=<workspace>` returns results only from the active workspace.
- Response includes `path`, `title`, `snippet` (with `<mark>` highlighted match terms via Tantivy's `SnippetGenerator`), and `score` (relevance ranking). Top 50 results.
- Empty `q` returns 400 Bad Request. No matches returns 200 with empty results.
- Index is incrementally updated on note create, update, delete, and move (same hook points as tag index).
- Debounced search input (300ms) in the UI.
- Search results show note name, path, and highlighted match terms.

### 18. Import / Export

- Import markdown files and folder hierarchies into the workspace.
- Folder import: users can right-click a folder in the file tree and select "Import" to open a directory picker (`webkitdirectory`), or drag-and-drop files/folders from the OS onto a file tree node.
- Imported files are placed under the target folder; name collisions are auto-resolved by appending `-2`, `-3`, etc. (e.g., `note.md` → `note-2.md`).
- Backend `POST /api/v1/notes/import` endpoint accepts multipart file uploads with a target path parameter, handles directory structure preservation, and auto-suffixes colliding names.
- Import from Siyuan Notes, Obsidian markdown vaults, Notion HTML exports, and generic markdown/ZIP (Phase 3 Full scope).
- Export single notes to PDF or standalone HTML.
- Export workspace as ZIP of `.md` files.
- Progress indication for bulk import/export.

### 19. Drag-and-Drop Enhancements

- Visual feedback during drag (drop target highlight, drag preview).
- Folder-as-drop-target with auto-expand on hover.
- Cross-folder moves via drag (internal file tree items).
- External file drop: drag files/folders from the OS file manager onto the file tree to import them (delegates to §18 import endpoint).
- Drop targets highlight with a visual indicator; invalid drop targets (e.g., dropping a parent onto its own child) show a rejection state.

### 20. Custom Icons for Notes and Folders

- Users can click a note or folder's default icon in the file tree to open an emoji picker and select a custom icon.
- The selected emoji replaces the default icon (📄 for notes, 📁 for folders) in the file tree.
- Icons are persisted via the backend and survive page reloads and workspace switches.
- A built-in default emoji set is provided covering common note/folder categories (people, places, work, hobbies, etc.).
- Users can import custom emoji sets (JSON files defining a named collection of emoji characters).
- Imported emoji sets appear as tabs or groups in the emoji picker for organized browsing.
- Notes and folders without a custom icon continue to display the default icons.

### 21. AI Integration

- Multi-provider AI integration supporting Ollama first, with an extensible provider trait for future OpenAI, Anthropic, and Gemini support.
- No provider is configured by default — the user must explicitly configure one via Settings → AI section. Provider configuration is persisted server-side in `data/.ai-config.json` (atomic write), not in localStorage.
- **AI Chat**: A chat panel in the sidebar for multi-turn conversations with an AI assistant. Conversations are workspace-scoped — switching workspaces switches the conversation list. Chat history is stored server-side as JSON files in `data/.ai/conversations/<workspace-id>/<conversation-id>.json`.
- **Context injection**: Users manually add note context by @-mentioning a note name (e.g., `@meeting-notes`) or clicking "Use current note as context". The backend reads the referenced note content and injects it into the LLM prompt. No auto-search or full-workspace context injection.
- **Slash commands (5 AI commands)**: In the editor, `/ask`, `/write`, `/summarize`, `/improve`, and `/translate` trigger AI completions that replace the selected text or insert at the cursor. Slash command completions are non-streaming (returned as complete text for clean selection replacement).
- **Tool calling**: The AI can create notes, update notes, and search the workspace in chat via function/tool calls (`create_note`, `update_note`, `search_workspace`). Changes are confirmed by the user before being applied — the frontend shows a "AI wants to create note `path.md`. Apply?" confirmation step.
- **Streaming**: Chat responses stream token-by-token via SSE (Server-Sent Events). The `POST /api/v1/ai/chat` endpoint streams `ChatChunk` objects with `role`, `content`, `done`, and optional `tool_calls`.
- **Models endpoint**: `GET /api/v1/ai/models` lists available models from the configured provider (e.g., Ollama's `GET /api/tags`). This populates a model selector in both the Settings AI section and the chat panel header.
- **Token tracking**: Each assistant message stores `prompt_tokens` and `completion_tokens` from the provider response. Not displayed in the UI until paid providers are added.
- **AI configuration**: The Settings modal includes an AI section where the user selects a provider, enters the endpoint URL, selects a model (fetched from the provider), and adjusts options (temperature, context window). Clicking "Test connection" validates the endpoint and model availability.
- **Error handling**: Provider unreachable → "AI provider not available. Check your configuration in Settings." Model not found → "Model not found. It may need to be pulled first." Timeout → "AI request timed out. Try again or use a smaller model."

---

## Status Summary

| Phase            | Status                                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1 (MVP)    | ✅ Shipped                                                                                                                                                                                               |
| Phase 2 (Middle) | ✅ Complete — workspaces ✅, themes ✅, modals ✅, folder overviews ✅, multi-select ✅, banner images ✅, OS file picker ✅, dot file hiding ✅, tag overhaul ✅, attributes modal ✅, folder import ✅ |
| Phase 3 (Full)   | 🔄 In Progress — search backend ✅ (v0.12.0, shipped), search frontend 📋, drag-and-drop enhancements 📋, custom icons 📋, import/export 📋, AI integration 📋                                           |

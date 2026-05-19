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

### 17. Full-Text Search ✅

- Tantivy-based search index, in-memory and rebuilt on server startup.
- Workspace-scoped: `GET /api/v1/search?q=<query>&root=<workspace>` returns results only from the active workspace.
- Response includes `path`, `title`, `snippet` (with `<mark>` highlighted match terms via Tantivy's `SnippetGenerator`), and `score` (relevance ranking). Top 50 results.
- Empty `q` returns 400 Bad Request. No matches returns 200 with empty results.
- Index is incrementally updated on note create, update, delete, and move (same hook points as tag index).
- Debounced search input (300ms) in the UI.
- Search results show note name, path, and highlighted match terms.

### 18. Import / Export ✅

#### Import — Generic Markdown

- Import markdown files and folder hierarchies into the workspace via three entry points: (1) "+" menu in file tree header and folder context menus ("Import Files", "Import Folder"), (2) drag-and-drop external files/folders from the OS onto a file tree node, (3) right-click context menu "Import" on a folder.
- File import: opens the OS file picker with `.md` filter and multi-file selection enabled. Selected files are uploaded to the target folder via `POST /api/v1/notes/import`.
- Folder import: opens the OS file picker with `webkitdirectory` attribute to select a directory. All `.md` files within the directory (recursively) are uploaded, preserving directory structure.
- Frontend `importNotes(files, targetPath, root?)` function in `api/client.ts` builds `FormData` with `target_path` + file parts, sends multipart POST to the import endpoint.
- Import results are shown to the user (N imported, M failed with reasons).
- The backend `POST /api/v1/notes/import` endpoint (shipped v0.11.6) handles multipart file uploads, directory structure preservation, and auto-suffix collision resolution (`note.md` → `note-2.md`).
- `filePicker.ts` is extended with `webkitdirectory` and `accept: '.md'` options for import flows.

#### Import — ZIP Archives

- Users can import a ZIP file containing markdown files and directories.
- ZIP extraction is performed client-side (no backend ZIP dependency). The frontend extracts `.md` files from the ZIP, preserves relative directory structure, and uploads them via the existing multipart import endpoint.
- Accepted ZIP files: generic markdown ZIP, SiYuan Notes export ZIP.
- A `zipExtractor.ts` utility decompresses ZIP archives using a lightweight JS library (fflate or JSZip).

#### Import — SiYuan Notes Converter ✅

- SiYuan Notes export ZIP import: users export their SiYuan workspace using SiYuan's built-in "Export Data" feature (which produces a ZIP of `.sy` JSON files + `storage/av/` databases + `assets/`), then import the ZIP into hnotes.
- A `siyuanConverter.ts` utility processes the entire SiYuan export ZIP client-side before import (see `goals/frontend-siyuan-converter.md` for full design):
  - **Directory structure**: SiYuan notebook `.sy` files become folders with `.Title.md` folder notes. Notes with children become folders; leaf notes become `.md` files. All SiYuan IDs are replaced with human-readable titles.
  - **Content conversion**: SiYuan's JSON content tree (`NodeParagraph`, `NodeHeading`, `NodeList`, `NodeTable`, `NodeTextMark`, etc.) is rendered to Markdown. Block references `((block-id))` resolve to `[[title]]` wikilinks via a global ID→title map built from all `.sy` files.
  - **Database conversion**: SiYuan Attribute View databases (`storage/av/*.json`) are converted to `.hnotesdb` SQLite files using `sql.js`. Column types map: `block`→`text`, `select`→`select`, `mSelect`→`multi-select`, `number`→`number`, `checkbox`→`checkbox`, `date`→`date`, `url`→`url`, `relation`→`note-link`. `rollup` columns are dropped. Each database retains its name, select options, and kanban/table default view.
  - **Asset handling**: Images from `assets/` are moved to `.assets/images/` with path rewriting in frontmatter (`title-img` → `banner`) and content. `.excalidraw` files are skipped.
  - **Node types dropped**: `NodeBlockQueryEmbed` (SiYuan JS queries), `NodeWidget` (whiteboards), `NodeSuperBlock` wrappers, and heading markers.
  - **Frontmatter extraction**: `icon` hex codes → emoji, `title-img` → `banner`, `custom-*` properties → frontmatter keys (except `custom-avs`, `custom-sy-av-view`, `custom-kanban-plugin` which are SiYuan-specific).
- The converter runs client-side during import. Outputs (`.md`, `.hnotesdb`, images) are uploaded via the existing multipart import endpoint.

#### Export

- Export workspace (or a folder) as a ZIP of `.md` files.
- Backend `GET /api/v1/notes/export?root=<workspace>&format=zip` streams a ZIP file containing all `.md` files in the workspace, preserving directory structure. Uses `Content-Disposition: attachment` for browser download.
- Frontend "Export as ZIP" option in the file tree header menu.
- No PDF or standalone HTML export in this phase (deferred to a later phase).

#### Progress and Feedback

- Progress indication for bulk import: shows "Importing 3/12 files..." in a toast or inline progress bar.
- Import completion toast shows summary: "12 files imported, 2 failed" with expandable failure details.
- Export shows a loading state during ZIP generation and download.

### 22. In-Note Databases ✅

- Databases stored as `.hnotesdb` files — each file is a **SQLite database** living in the file tree alongside notes (no hidden `.databases/` directory). The HTTP API contract is unchanged from the prior JSON implementation; the on-disk format swap is invisible to the frontend.
- Each SQLite file holds three internal tables: `_hnotesdb_meta` (key-value metadata: name, default*view, sort/filter JSON, format_version, timestamps), `_hnotesdb_columns` (column id, display name, type, options, position), and `data` (the user-facing rows table — name is always `data` so embed queries are predictable). Column IDs (`col*<uuid>`) are reused as SQLite column names so display-name renames touch only `\_hnotesdb_columns.name`, not `ALTER TABLE`.
- File tree shows `.hnotesdb` files with a 🗃️ icon; clicking opens the database viewer; files can be renamed, moved, and deleted like notes.
- Path-based REST API: `POST /api/v1/databases`, `GET/PUT/DELETE /api/v1/databases/*path`, row sub-routes (`/rows`, `/rows/:id`, `/reorder`), and the new query endpoint (see below). All endpoints support `?root=` workspace scoping.
- Eight column types: text, number, select, multi-select, date, checkbox, URL, note-link. Inline cell editing for all types. multi-select stored as JSON TEXT (queryable via SQLite JSON1); number is REAL; checkbox is INTEGER 0/1; everything else is TEXT.
- **Table view**: column headers (right-click to sort/delete), add/remove columns with type picker, select-column option editing via gear icon, add/delete rows, drag-reorder rows.
- **Kanban view**: lanes from any select column's options, drag-and-drop cards between lanes, inline card title editing, add/delete cards per lane, group-column picker when multiple select columns exist.
- Wikilinks: `[[database-name]]` resolves to the `.hnotesdb` file and navigates to the database viewer (note wins if both `.md` and `.hnotesdb` exist for the same slug).
- `/database` slash command creates a `.hnotesdb` file in the current note's folder and inserts a `[[name]]` wikilink.
- File-tree rename preserves `.hnotesdb` extension (backend `move_or_rename_at` patched to preserve source extension).
- **Type changes are not supported in v1** — SQLite has no in-place ALTER TYPE. Add column / rename / drop / reorder all work; rebuild-and-copy migration is deferred.

### 22a. In-Note Database Queries (`dbquery` embeds) ✅

- A ` ```dbquery ` fenced code block in any note renders an embedded, live SQL query result against an `.hnotesdb` file. The block author marks the target database with a `-- @from <path>` SQL comment directive at the top of the body; the rest is plain SQLite SQL run against the database's `data` table.
- Created via the `/dbquery` slash command, which inserts a templated fence with a starter directive and `SELECT * FROM data` body. Editing the SQL in place re-runs the query reactively and updates the embed.
- Implemented as a TipTap node view (`DbqueryAwareCodeBlock` extends `CodeBlockLowlight`) so the underlying markdown round-trips as a standard fenced code block — no custom node type, no markdown serialization changes.
- Read-only safety is layered three ways: the backend opens the SQLite file with `OPEN_READ_ONLY`, installs a SQLite authorizer that denies anything other than `SELECT` / `READ` / `FUNCTION` / `RECURSIVE`, and rejects non-`SELECT` statements at the SQL parser level (sqlparser SQLite dialect).
- **Editability detection**: a query is editable iff its `FROM` clause is exactly the table `data`, with no JOIN, subquery, CTE, `DISTINCT`, `HAVING`, `GROUP BY`, or aggregate function. Editable queries auto-prepend `_row_id` to the projection so the frontend knows which row to PATCH on cell edit. Non-editable queries (joins, aggregates) render as a read-only table.
- Editable embeds reuse the existing cell editor components (`CellEditorText`, `CellEditorNumber`, `CellEditorSelect`, etc.); saves go through the database store's `updateCell`, which bumps a per-path revision counter so any other embed against the same database re-fetches.
- Bare `col_<uuid>` projections in the response are resolved to the user-visible display name from `_hnotesdb_columns.name`. Aliased projections (`SELECT col_x AS Foo`) keep their alias.
- Underscore-prefixed metadata columns (`_row_id`, `_created_at`, `_updated_at`, `_position`) are hidden by default in the rendered table; users can alias them to surface explicitly (`SELECT _created_at AS Created FROM data`).
- API: `POST /api/v1/databases/*path/query` with body `{ "sql": "SELECT ..." }`. Response: `{ columns: [{name, col_id, type, options}], rows, editable, injected_row_id }`.

### 19. Drag-and-Drop Enhancements ✅

- Visual feedback during drag (drop target highlight, drag preview).
- Folder-as-drop-target with auto-expand on hover (500ms delay).
- Cross-folder moves via drag (internal file tree items).
- External file drop: drag files/folders from the OS file manager onto the file tree to import them. This delegates to the `importNotes()` function from §18 — the drop handler detects `DataTransfer.files` and calls the import flow. The implementation of external file drop is part of the §18 import/export goal.
- Drop targets highlight with a blue visual indicator (line above/below for reordering, blue background for insert-into-folder); invalid drop targets (e.g., dropping a parent onto its own child) show a red rejection state.
- "Drop files to import" overlay appears when external files are dragged over the file tree.

### 20. Custom Icons for Notes and Folders ✅

- Users can click a note or folder's default icon in the file tree to open an emoji picker and select a custom icon.
- The selected emoji replaces the default icon (📄 for notes, 📁 for folders) in the file tree.
- Icons are persisted via the backend and survive page reloads and workspace switches.
- A built-in default emoji set is provided covering common note/folder categories (people, places, work, hobbies, etc.).
- Users can import custom emoji sets (JSON files defining a named collection of emoji characters).
- Imported emoji sets appear as tabs in the emoji picker for organized browsing.
- Notes and folders without a custom icon continue to display the default icons.
- Icons are stored in `.icons.json` at the workspace root (flat path→emoji map).
- Backend CRUD: `PUT /icons/*path` (upsert), `DELETE /icons/*path`, `GET /icons`.
- `FileNode.icon` field on the tree API response carries the custom icon (canonical source).
- Emoji picker uses `position: fixed` with `getBoundingClientRect()` for proper floating popover.
- Icon cleanup on move/delete handled by backend with `tracing::warn!` for observability.

### 23. Templates ✅

- Templates are reusable copies of notes, databases, or folder structures stored under `.assets/templates/` within the workspace. They are workspace-scoped: each workspace has its own template collection.
- Templates are created via "Make Template" in the file tree right-click context menu. This copies the selected object to the appropriate subdirectory under `.assets/templates/`.
- **Storage layout**: `.assets/templates/notes/<name>.md`, `.assets/templates/databases/<name>.hnotesdb`, `.assets/templates/folders/<name>/` (folder templates contain cloned children).
- **Note templates**: the `.md` file content is copied verbatim. Creating a new note from a note template copies the template's content into the new note body. The new note is independent — later changes to the template do not affect it.
- **Database templates**: only the schema (columns, types, options, default view, sort/filters) is copied; row data is excluded. Creating a new database from a database template pre-fills the column definitions and settings with zero rows.
- **Folder templates**: the entire folder subtree is cloned — notes get their content copied, databases get their schema-only copies (zero rows). The newly created folder is a full structural clone of the template.
- Template name defaults to the source object's display name (database meta name, filename stem for notes, folder name for folders). If a template with the same name already exists, auto-rename with suffix (`tracker_1`, `tracker_2`, etc.), matching existing asset upload collision behavior.
- **Creation modals**: a "Templates" section at the top of CreateItemModal (notes & folders) and CreateDatabaseModal shows available templates as selectable options. Selecting a template pre-fills the name field. On confirm, the new object is created from the template content/schema rather than blank.
- **Backend API**: `GET /api/v1/templates` (list), `POST /api/v1/templates` (create from source), `DELETE /api/v1/templates/*path` (delete template). All workspace-scoped via `?root=`. Template deletion is permanent (no trash — templates are admin assets like images).
- **`POST /api/v1/templates`** accepts `{ source_path: string, source_type: "note" | "database" | "folder" }` and copies the source object to `.assets/templates/` with per-type handling. Returns the created template metadata.
- **`GET /api/v1/templates`** returns categorized lists: `{ notes: [...], databases: [...], folders: [...] }`. Each entry includes `name`, `path`, and `type`.

### 24. Creation Slash Commands ✅

- `/new-note` slash command in the editor opens the CreateItemModal for a note, scoped to the current note's parent folder. If the current note is at `Workspace/Folder 1/Folder 2/note.md`, the new note is created under `Folder 2`. If at `Workspace/Folder 1/note.md`, under `Folder 1`. Root-level notes create at root.
- `/new-folder` slash command opens the CreateItemModal for a folder, with the same parent-folder scoping logic as `/new-note`.
- Both commands delete the slash trigger text and open the creation modal — the modal handles naming and template selection. No content is inserted into the editor by the slash command itself.
- The folder path derivation uses `getSelectedPath()` (same pattern as the existing `/database` slash command): take the current note path, extract the parent directory, pass as `parentPath` to the modal store.

### 21. AI Integration ✅

- Multi-provider AI integration supporting Ollama first, with an extensible provider trait for future OpenAI, Anthropic, and Gemini support.
- No provider is configured by default — the user must explicitly configure one via Settings → AI section. Provider configuration is persisted server-side in `data/.ai-config.json` (atomic write), not in localStorage.
- **AI Chat**: A chat panel in the sidebar for multi-turn conversations with an AI assistant. Conversations are workspace-scoped — switching workspaces switches the conversation list. Chat history is stored server-side as JSON files in `data/.ai/conversations/<workspace-id>/<conversation-id>.json`.
- **Context injection**: Users manually add note context by @-mentioning a note name (e.g., `@meeting-notes`) or clicking "Use current note as context". The backend reads the referenced note content and injects it into the LLM prompt. No auto-search or full-workspace context injection.
- **Slash commands (5 AI commands)**: In the editor, `/ask`, `/write`, `/summarize`, `/improve`, and `/translate` trigger AI completions that replace the selected text or insert at the cursor. Slash command completions are non-streaming (returned as complete text for clean selection replacement). A "Thinking…" placeholder appears in the editor while the AI request is in flight.
- **Tool calling**: The AI can create notes, update notes, and search the workspace in chat via function/tool calls (`create_note`, `update_note`, `search_workspace`). Changes are confirmed by the user before being applied — the frontend shows a "AI wants to create note `path.md`. Apply?" confirmation step.
- **Streaming**: Chat responses stream token-by-token via SSE (Server-Sent Events). The `POST /api/v1/ai/chat` endpoint streams `ChatChunk` objects with `role`, `content`, `done`, and optional `tool_calls`.
- **Models endpoint**: `GET /api/v1/ai/models` lists available models from the configured provider (e.g., Ollama's `GET /api/tags`). This populates a model selector in both the Settings AI section and the chat panel header.
- **Token tracking**: Each assistant message stores `prompt_tokens` and `completion_tokens` from the provider response. Not displayed in the UI until paid providers are added.
- **AI configuration**: The Settings modal includes an AI section where the user selects a provider, enters the endpoint URL, selects a model (fetched from the provider), and adjusts options (temperature, context window). Clicking "Test connection" validates the endpoint and model availability.
- **Error handling**: Provider unreachable → "AI provider not available. Check your configuration in Settings." Model not found → "Model not found. It may need to be pulled first." Timeout → "AI request timed out. Try again or use a smaller model."

### 21a. AI Tool Loop and Multi-Step Reasoning ✅

- **Tool-result-to-model loop**: After the AI model makes tool calls and the backend executes them, the tool results are fed back to the model for a follow-up response. This loop continues until the model produces a response with no tool calls, or a maximum iteration count is reached (10 iterations, 50 total tool calls). This enables multi-step reasoning: "search → discover notes → update tags on several notes."
- **Conversation persistence for tool exchanges**: Assistant messages with `tool_calls` and `role: "tool"` messages with `tool_results` are saved to the conversation history. On subsequent chat turns, the full tool exchange history is included in the model context so the AI retains awareness of what it previously did.
- **Ollama compatibility**: Tool result messages use `role: "tool"` with `tool_call_id` matching the assistant's tool call ID, as required by the Ollama chat API. If Ollama does not provide `tool_call_id` in responses, a synthetic ID is generated from the function name + sequential index.

### 21b. AI Tag and Attribute Modification Tools ✅

- **5 new AI tools** for modifying note metadata via chat:
  - `update_note_tags` — Add and/or remove tags on a single note. Accepts `path` (required), `add_tags` (optional string array), `remove_tags` (optional string array). Modifies the `tags:` field in YAML frontmatter.
  - `update_note_attributes` — Set key-value attributes and/or remove attribute keys from a note's frontmatter. Accepts `path` (required), `set` (optional object of string key-value pairs), `remove` (optional string array of keys to delete). Does not modify `tags` or `banner` (those have dedicated tools).
  - `get_note_info` — Read a note's frontmatter metadata. Returns the note's path, tags, and all other frontmatter attributes (key-value pairs, excluding `banner`). Does not return note body content.
  - `list_folder_notes` — List notes in a folder. Returns each note's path, tags, and attributes. Accepts `path` (required), `recursive` (boolean, default true).
  - `batch_update_tags` — Add/remove tags on all notes in a folder. Accepts `folder_path` (required), `add_tags` (optional string array), `remove_tags` (optional string array), `recursive` (boolean, default true). Returns `{ updated: [...paths], failed: [...paths with errors], skipped: [...paths with no changes needed] }` for partial success reporting.
- **Backend frontmatter utilities** (`src/frontmatter/mod.rs`): New functions `parse_frontmatter_raw()` (returns all key-value pairs as `HashMap`), `set_frontmatter_key()` (insert/update a key-value pair in note content), `remove_frontmatter_key()` (remove a key from frontmatter), `set_tags_in_frontmatter()` (replace the tags array). These operate on raw note content strings and return modified strings, matching the pattern used in the frontend's `frontmatter.ts`.
- **Safety**: All path parameters are validated via `validate_path()` (rejects `..`, null bytes, absolute paths). `batch_update_tags` skips non-markdown files. Tool descriptions include guidance on how to use tags and attributes, their YAML format, and common patterns.
- **Search/tag index updates**: After any tool modifies a note's content (tags, attributes), the search index and tag index are updated incrementally, matching the behavior of the existing `update_note` API endpoint.

### 25. Whiteboard (Freeform Canvas) ✅

- A `.whiteboard` file is a first-class workspace object that appears in the file tree alongside notes, databases, and diagrams. It holds a freeform drawing canvas powered by **Fabric.js** — a framework-agnostic vanilla canvas library used imperatively from Svelte (no React, no external editor app).
- **Capabilities**: freehand pen drawing, basic shapes (rectangle, ellipse, line/arrow), editable text boxes, image placement, multi-select, and move/resize/rotate of objects — all from Fabric.js built-ins. No custom canvas engine is built.
- A `/whiteboard` slash command creates a new `.whiteboard` file in the current note's folder and inserts a `[[whiteboard-name]]` wikilink. Clicking a whiteboard file in the tree, or a wikilink resolving to one, opens a full-page whiteboard editor.
- **Content** is stored as the Fabric `canvas.toJSON()` serialization plus a `{"kind":"whiteboard"}` marker. The backend treats it as opaque JSON: it validates that the file parses and carries the whiteboard marker, but does not validate the internal object schema.
- **File management** (rename, move, trash, delete) reuses the existing note CRUD endpoints — they operate on any path regardless of extension. Content read/write uses dedicated path-based endpoints `GET/PUT/POST /api/v1/whiteboards/*path`.
- **Auto-save**: changes are debounced (1s) and written atomically. A dirty indicator shows unsaved state. The editor follows the active hnotes theme (light/dark).
- `.whiteboard` files are skipped by the markdown search indexer (they are JSON, not prose).

### 26. Diagram Editor (Node-Based) ✅

- A `.diagram` file is a first-class workspace object that appears in the file tree alongside notes, databases, and whiteboards. It holds a node/edge diagram powered by **Svelte Flow** (`@xyflow/svelte`) — a native Svelte library (no React).
- **Capabilities**: add nodes (text/sticky/shape cards with in-node editable labels), connect them with edges/arrows, pan/zoom an infinite canvas, plus minimap and canvas controls — all from Svelte Flow built-ins. Suited to flowcharts and architecture diagrams.
- A `/diagram` slash command creates a new `.diagram` file in the current note's folder and inserts a `[[diagram-name]]` wikilink. Clicking a diagram file in the tree, or a wikilink resolving to one, opens a full-page diagram editor.
- **Content** is stored as `{ nodes, edges, viewport }` (Svelte Flow shape) plus a `{"kind":"diagram"}` marker. The schema is kept general so a future mindmap feature can reuse the `.diagram` format as a constrained layout rather than a new file type. The backend treats it as opaque JSON, validating only parse + the diagram marker.
- **File management** reuses existing note CRUD endpoints; content read/write uses dedicated path-based endpoints `GET/PUT/POST /api/v1/diagrams/*path`.
- **Auto-save**: debounced (1s), atomic writes, dirty indicator, follows hnotes theme.
- `.diagram` files are skipped by the markdown search indexer.
- **Future (out of scope for v1)**: mindmap mode — a constrained, auto-laid-out diagram reusing this file format and editor.

### 27. In-Note Images ✅

- Images can be inserted inline in notes via a `/image` slash command or a 🖼️ editor-toolbar button, both opening an **image picker** modal with **Upload** (pick a file → uploaded to `.assets/images/`) and **Browse** (grid of existing workspace images) tabs plus an optional caption field.
- Images also insert via **paste** (clipboard image data) and **drag-and-drop** of image files onto the editor; an upload indicator shows progress. The drop handler ignores internal file-tree drags so note moves are unaffected.
- A custom block **image** TipTap node renders the image inline with an editable caption, a selection toolbar (size presets S/M/L/Full, alignment L/C/R, delete), and drag-to-resize handles.
- **Markdown**: images serialize as standard `![caption](.assets/images/photo.jpg)` (portable). Width and alignment are editor-only state and intentionally not represented in markdown.
- **Read-only viewer**: `![alt](path)` renders as a captioned figure with the asset resolved through the `/api/v1/assets/` endpoint (workspace-root scoped); external/absolute image URLs pass through unchanged.
- No new backend endpoints — reuses the existing `uploadAsset` / `listAssets` asset pipeline (10 MB limit; JPEG/PNG/GIF/WebP/SVG). Shares the asset pool with banner images.

---

## Status Summary

| Phase            | Status                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1 (MVP)    | ✅ Shipped                                                                                                                                                                                                                                  |
| Phase 2 (Middle) | ✅ Complete — workspaces ✅, themes ✅, modals ✅, folder overviews ✅, multi-select ✅, banner images ✅, OS file picker ✅, dot file hiding ✅, tag overhaul ✅, attributes modal ✅, folder import ✅                                    |
| Phase 3 (Full)   | ✅ Complete — search ✅, import/export ✅ (SiYuan converter ✅), drag-and-drop ✅, databases ✅, custom icons ✅, templates ✅, creation slash commands ✅, AI ✅, AI tool loop ✅, AI tag/attr tools ✅, whiteboard ✅, diagram ✅, in-note images ✅ |

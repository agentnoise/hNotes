# hnotes — Requirements (Phase 6)

> Phases 1–3 archived in `requirements-archive/requirements-phase1-2-3.md`.
> Phase 5 archived in `requirements-archive/requirements-phase5.md`.

## Phase 6: Dataviz, Mindmap, External API, Plugin System, Pincode Auth

### 33. Dataviz — Chart Embeds for Databases

Inline chart visualization embedded in notes, querying `.hnotesdb` databases and rendering results as charts.

- **Fenced code block syntax**: A `dataviz` language tag in a code block specifies a chart configuration:
  ````markdown
  ```dataviz
  -- @from projects/tracker
  chart: bar
  x: Status
  y: Count
  ```
  ````
- **`-- @from <path>` directive**: Identical to `dbquery` — specifies which database to query. Configuration lines after `@from` use YAML-like key-value pairs.
- **Chart types**: `bar`, `line`, `pie`, `scatter`, `area`, `table`, `heatmap`, `treemap`
- **Auto-SQL generation**: Frontend generates a SQL `SELECT` from the chart config and sends it to the existing `POST /api/v1/databases/:path/query` endpoint. For `y: Count`, the SQL includes `GROUP BY`. For `table`, renders raw data (equivalent to a simple `dbquery`). No backend changes needed.
- **Rendering**: Each chart type renders as an interactive SVG/Canvas. Charts are read-only — no cell editing (use `dbquery` for editing).
- **TipTap integration**: `DatavizAwareCodeBlock` extension detects `language === 'dataviz'` and renders a `<DatavizEmbed>` below the editable code. `parseDatavizFence()` extracts path and config.
- **NoteViewer hydration**: `dataviz` blocks produce `<div data-dataviz-embed data-dataviz-path="..." data-dataviz-config="...">` placeholders, hydrated by `hydrateDatavizEmbeds()`.
- **Revision tracking**: Dataviz embeds subscribe to `dbRevisions[path]` and re-fetch data when the underlying database changes.
- **Error states**: Missing `@from`, invalid chart type, query errors, and empty results all display inline error messages.

**Technology**: Chart.js (MIT) for all 8 chart types. Heatmap via `chartjs-chart-matrix` plugin, treemap via `chartjs-chart-treemap` plugin. ~70KB gzipped with tree-shaking. Svelte integration via thin reactive wrapper component. No custom SVG/Canvas rendering.

### 34. Workspace Mindmap

A radial mindmap view of the workspace file tree enriched with backlink cross-links, always available via a toolbar button — not a file type.

- **Toolbar button**: A mindmap icon in the main toolbar opens the mindmap in a modal overlay. Shows the active workspace.
- **Radial layout**: Root node (workspace name) in the center. Top-level folders radiate outward. Files leaf from their parent folder. Backlinks appear as dashed cross-link edges between file nodes.
- **Node content**: Each file/folder node shows the file's custom icon (emoji) and a truncated name. Click a node to open that file. Double-click a folder to expand/collapse its children.
- **Backlink edges**: Files that link to each other via wikilinks have dashed connector edges, derived from the existing backlink index. Drawn in a lighter color to distinguish from tree edges.
- **Svelte Flow rendering**: Uses `@xyflow/svelte` (same as diagram editor). `MindmapLayout` utility computes radial positions. Custom `MindmapNode` component for compact icon+label rendering.
- **Auto-generated**: Derived from file tree + backlink index. No manual editing, no `.mindmap` file. Re-computed on open (or when tree changes while open). Ephemeral state — closed overlay discards it.
- **Interactivity**: Pan and zoom (Svelte Flow defaults). Collapse/expand subtrees. Hover to highlight backlink connections. Double-click to open file.

### 35. External API with Authentication

Expose the existing hnotes API with optional API key authentication for third-party integrations.

- **API key authentication**: New Axum middleware validates `Authorization: Bearer <key>` header. If present and valid, request proceeds with attached permissions. If absent, request proceeds as unauthenticated (current local behavior preserved). If present but invalid, returns `401 Unauthorized`.
- **API key storage**: `<data_dir>/.api_keys.json`. Each key has: `id` (UUID), `label` (user-provided name), `key_hash` (SHA-256 of raw key), `key_prefix` (first 4 chars for display), `permissions` (array of scopes: `"read"`, `"write"`, `"admin"`), `created_at` (Unix timestamp), `expires_at` (optional Unix timestamp).
- **Key management endpoints** (require localhost origin or admin-scope API key):
  - `GET /api/v1/api-keys` — list keys (masked: only first 4 chars visible)
  - `POST /api/v1/api-keys` — create key (returns full key once, then stored as hash only)
  - `DELETE /api/v1/api-keys/:id` — revoke key
- **Key hashing**: Raw keys are 32 bytes hex-encoded (64 chars). Stored as SHA-256 hashes. Lookup uses `ring::constant_time::verify_hashes_are_equal`. No plain-text storage after creation.
- **Middleware behavior**: No header → proceed normal. Valid key → attach permissions to request via Axum extensions. Invalid key → `401` with `WWW-Authenticate: Bearer`.
- **Permission enforcement**: Route guards check permissions from key. `read` permits GET. `write` permits POST/PUT/DELETE. `admin` permits all + key management.
- **CORS interaction**: `Authorization` header already whitelisted. When CORS is `*`, credentials are not sent — third-party browser integrations must configure explicit origins.
- **Configuration**: `config.yaml` gains `api_keys_enabled: bool` (default: `true`). When `false`, auth middleware is no-op.
- **Not in scope for v1**: Rate limiting, OAuth2, JWT tokens.

**Technology**: `ring` crate for SHA-256 hashing + constant-time comparison + secure random. `uuid::Uuid::new_v4()` (already a dependency) for key IDs. Auth middleware via `axum::middleware::from_fn_with_state`.

**Settings UI — ApiKeysSection.svelte**:

- Registered in Settings sidebar with icon `🔑`, label "API Keys", placed after Icon Packs.
- **Key list**: Table showing Label, Key (masked, e.g. `a1b2••••••••`), Permissions (badges: `read`/`write`/`admin`), Created (relative timestamp), Expires (date or "Never"), Actions (Revoke button with ConfirmModal).
- **Create key flow**: "Create API Key" button opens inline form — Label (required), Permissions checkboxes (`read` default, `write`, `admin`), Expiration (optional date picker or "No expiration"). On submit → `POST /api/v1/api-keys` → one-time reveal modal shows full key with copy-to-clipboard button and warning: "Copy this key now. It will not be shown again." Dismissed via "I've saved this key" confirmation button.
- **Revoke key**: Each key row has a "Revoke" button → ConfirmModal → `DELETE /api/v1/api-keys/:id`.
- **State**: `apiKeys.svelte.ts` store manages key list reactively (fetch on mount, create, revoke).

### 36. Plugin System

A hybrid plugin system with server-side WASM sandboxing and client-side JS module hooks.

- **Plugin manifest** (`manifest.json`):
  ```json
  {
    "id": "com.example.my-plugin",
    "name": "My Plugin",
    "version": "1.0.0",
    "description": "Does something useful",
    "permissions": ["read:notes", "write:notes"],
    "server": "server/index.wasm",
    "client": "client/index.js",
    "settings": [
      {
        "key": "apiKey",
        "label": "API Key",
        "type": "string",
        "required": true
      }
    ]
  }
  ```
- **Plugin storage**: `<data_dir>/.plugins/<plugin-id>/`. Manifest + WASM binary + client JS module, uploaded as ZIP.
- **Permission model**: Declared in manifest, prompted on install. Pattern: `<action>:<resource>` (e.g. `read:notes`, `write:databases`). Enforced by WASM runtime host functions.
- **Server-side (WASM)**:
  - `.wasm` binary runs in Wasmtime sandbox (no filesystem/network access except through host functions).
  - **Host functions**: `hnotes_read_note`, `hnotes_write_note`, `hnotes_query_database`, `hnotes_list_files`, `hnotes_http_fetch` (opt-in permission).
  - **Custom endpoints**: `GET|POST|PUT|DELETE /api/v1/plugins/<plugin-id>/<path>` routes to plugin's `handle_request` WASM export.
  - **Data transform hooks**: `transform_note(path, content)` and `transform_dbquery_result(path, result)` for processing content on read/write.
- **Client-side (JS modules)**:
  - ES module (`client/index.js`) exports hook functions:
    - `registerSettingsPanel(container)` — add a section to Settings modal
    - `registerEditorToolbar(buttons)` — add buttons to note editor toolbar
    - `registerSidebarPanel(panel)` — add a sidebar panel
    - `registerSlashCommands()` — return array of `SlashCommandItem`-shaped objects to add to the slash menu
  - Runs in main browser context (v1; iframe sandboxing is future work).
  - **Plugin slash commands**: Commands get IDs prefixed with `plugin:<plugin-id>:` to avoid collisions. On disable, commands are removed by filtering on the prefix. Commands can call their own WASM endpoints for server-side logic.
  - Accesses data through the hnotes API (potentially with API key auth).
  - **Slash command hook example**:
    ```js
    export function registerSlashCommands() {
      return [
        {
          label: "Summarize Thread",
          description: "Summarize the current note using AI",
          icon: "🧵",
          id: "summarize-thread",
          action: async ({ editor, range }) => {
            const content = editor.getJSON();
            const res = await fetch(
              "/api/v1/plugins/com.example.thread-ai/summarize",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ content }),
              },
            );
            const { summary } = await res.json();
            editor
              .chain()
              .focus()
              .deleteRange(range)
              .insertContent(summary)
              .run();
          },
        },
      ];
    }
    ```
- **Plugin endpoints**:
  - `POST /api/v1/plugins/upload` — upload ZIP, install plugin
  - `GET /api/v1/plugins` — list installed plugins with status
  - `PUT /api/v1/plugins/<id>/enable` — enable plugin (loads WASM + client)
  - `PUT /api/v1/plugins/<id>/disable` — disable plugin (unloads, keeps files)
  - `DELETE /api/v1/plugins/<id>` — remove plugin entirely
  - `GET/PUT /api/v1/plugins/<id>/settings` — read/update plugin settings
- **V1 scope**: Plugin loader, manifest format, WASM runtime scaffolding, host function surface, client-side hook registration points (settings panel, editor toolbar, sidebar panel, slash commands), custom endpoint routing. Real-world plugins and iframe sandboxing are future work.

**Settings UI — PluginsSection.svelte**:

- Registered in Settings sidebar with icon `🧩`, label "Plugins", placed after API Keys.
- **Plugin list**: Each plugin card shows: name, version, description (from manifest), status badge (`Enabled` green / `Disabled` gray / `Error` red), permissions as badges (`read:notes`, `write:databases`, etc.), action buttons (Enable/Disable toggle, Settings gear if manifest declares settings, Remove with ConfirmModal).
- **Install flow**: "Install Plugin" button opens file picker (`.zip` filter). ZIP uploaded to `POST /api/v1/plugins/upload`. Backend validates manifest, extracts WASM + client JS, stores in `.plugins/<id>/`. Plugin appears as "Disabled". User clicks Enable → `PUT /api/v1/plugins/<id>/enable` → WASM loaded, client module dynamically imported and hooks registered.
- **Plugin settings**: If manifest declares `settings`, a gear icon on the card expands an inline settings panel. For v1, settings are key-value pairs persisted via `GET/PUT /api/v1/plugins/<id>/settings`. Client JS hook `registerSettingsPanel(container)` can render custom UI into the settings area.
- **State**: `plugins.svelte.ts` store manages plugin list reactively (fetch, install, enable/disable, remove, settings CRUD).
- **Error states**: Invalid ZIP → toast "Invalid plugin archive". Manifest validation fails → toast with specific error. WASM load failure → plugin shows `Error` badge with expandable error details. Missing client JS → plugin works server-side only, no UI hooks.

### 37. Pincode Authentication

Replace the current no-auth-by-default API with pincode-based user authentication. All endpoints require either a valid session cookie (from pincode login) or a valid API key Bearer token, except requests from localhost which bypass auth.

- **Pincode**: 4-digit numeric code, set during first-run setup. Hashed with Argon2id (random 16-byte salt). Stored in `<data_dir>/.pincode.json`. Cannot be disabled — auth is always active once set.
- **First-run flow**: On first launch (no `.pincode.json` exists), the frontend shows a full-page "Create your pincode" overlay. User sets a 4-digit PIN → confirms → session created → proceeds to workspace selection.
- **Lock screen**: When `pincode_set === true` and no valid session cookie, the frontend shows a full-page lock screen overlay with a masked 4-digit pincode input. "Remember me for 30 days" checkbox creates a persistent session cookie; without it, the session expires when the browser closes.
- **Session management**: `POST /api/v1/auth/login` with `{ pin, remember }` returns `{ ok: true }` and sets an HttpOnly `hnotes_session` cookie. Sessions are stored server-side in `<data_dir>/.sessions.json`. Remember-me sessions expire after 30 days; session-only cookies have no server-side expiry (cleaned up on load).
- **Auth endpoints** (all accessible without authentication):
  - `GET /api/v1/auth/status` → `{ pincode_set: bool }` — tells UI whether setup or login is needed
  - `POST /api/v1/auth/setup` → `{ pin: "1234" }` — creates initial pincode (400 if already set), returns session cookie
  - `POST /api/v1/auth/login` → `{ pin: "1234", remember?: bool }` — verifies pincode, returns session cookie (401 on wrong pin)
  - `POST /api/v1/auth/logout` — clears session cookie, removes session from store
  - `POST /api/v1/auth/change-pincode` → `{ current_pin: "...", new_pin: "..." }` — verifies current, sets new
- **Localhost bypass**: Requests from `127.0.0.1` or `::1` pass through without authentication. This mirrors local-only access patterns (the app runs on localhost for personal use; auth protects against network access).
- **Rate limiting**: Login and setup endpoints track failed attempts per IP in-memory. After 5 failures, the IP is locked out for 30 seconds. Configurable via `rate_limit_max_attempts` and `rate_limit_lockout_seconds` in `config.yaml`.
- **Middleware flow** (applied to all `/api/v1/*` routes):
  1. Auth endpoint paths (`/auth/*`) → always pass through
  2. Localhost request (`127.0.0.1`/`::1`) → pass through with admin permissions
  3. Valid session cookie → `AuthInfo { source: Session, permissions: [Admin] }`
  4. Valid Bearer token → `AuthInfo { source: ApiKey, permissions: [from key] }`
  5. Otherwise → 401 with `WWW-Authenticate: Bearer realm="hnotes"`
- **API key integration**: Existing API key system (§35) continues to work for external integrations. Session auth users have admin permissions; API key auth users have their configured permissions. The `check_admin_or_respond` handler in `api_keys.rs` requires `AuthInfo` (restored to reject unauthenticated requests).
- **Configuration changes**: `api_keys_enabled` and `security_level` fields removed from `config.yaml`. New fields: `session_max_age_hours` (default: 720), `rate_limit_max_attempts` (default: 5), `rate_limit_lockout_seconds` (default: 30).
- **Technology**: `argon2` crate for PIN hashing (Argon2id with high iteration count suitable for short PINs). `ring::rand::SystemRandom` for session token generation (32 bytes hex). `axum::extract::CookieJar` for cookie handling. In-memory `HashMap<IpAddr, (u32, Instant)>` for rate limiting (no external dependency).
- **Frontend**:
  - `LockScreen.svelte` — full-page overlay with pincode input (4 masked digits, auto-advance, shake animation on error), "Remember me" checkbox, rate-limit countdown display
  - `PincodeSetup.svelte` — full-page overlay for first-run: create PIN, confirm PIN, proceed to workspace
  - `auth.svelte.ts` store — reactive state (`pincodeSet`, `authenticated`, `loading`), auth API calls, 401 interceptor
  - `client.ts` — `credentials: 'same-origin'` on all fetch calls, global 401 handler triggers lock screen
  - Settings — "Security" section with "Change Pincode" inline form (no disable option)

### 50. Daily Notes

A one-click "Daily Note" button in the file tree header that creates (or opens) today's note, named by a configurable date format, in a configurable folder, optionally seeded from a template. Configured per-workspace via a new "Daily Notes" section in Settings.

- **File tree button**: A `CalendarPlus` icon button in the `.tree-actions` row of the file tree header, between the Refresh button and the "+ New" dropdown. One click creates today's note (or opens it if it already exists). Disabled when no workspace is active (`disabled={getWorkspaces().length === 0}`), matching the Mindmap nav button pattern.
- **Click behavior**:
  1. Compute today's date string from the configured date format (default `YYYY-MM-DD`).
  2. Resolve the configured folder path (relative to workspace root, default `Daily`).
  3. If the full note path already exists in the tree → open it in a tab (no duplicate).
  4. If it doesn't exist → auto-create any missing folder segments via `createNote({ is_folder: true })`, then either:
     - If a template is configured → `instantiateTemplate(templatePath, name, folderPath)` then open the new note in a tab.
     - If no template → `createNote({ path, content: '' })` then open the new note in a tab.
- **Date format**: Configurable token-based format string. Tokens: `YYYY`, `MM`, `DD`, `HH`, `mm`. Everything else (`-`, `/`, `_`, `:`, `.`) passes through verbatim. `/` creates nested folders (e.g. `YYYY/MM/DD` → `2026/06/18.md` nested under the configured folder). Default `YYYY-MM-DD`. No new date-library dependency — uses a ~10-line `formatDailyNoteName` helper in `@utils/format.ts` following the existing `padStart` precedent.
- **Template**: Optional. Dropdown of existing note-type templates plus a "None" option. When set, the daily note's body is the template's content (copied verbatim by the backend's `instantiateTemplate`). No fresh `created:` frontmatter stamp is injected — the template's frontmatter (if any) lands as-is.
- **Settings section — DailyNotesSection.svelte**:
  - Registered in Settings sidebar with the `CalendarPlus` icon, label "Daily Notes".
  - **Folder** text input (relative to workspace root, default `Daily`). Leading/trailing slashes stripped on blur.
  - **Date format** text input (default `YYYY-MM-DD`) with a live preview line showing today's date rendered with the current format (e.g. `→ 2026/06/18.md`), updating as the user types. Validation rejects characters outside `[A-Za-z0-9/_\-\.: ]` with an inline error and disables the save button.
  - **Template** dropdown of `getNoteTemplates()` (note-type only) refreshed on mount, plus a "None" option (default).
- **Persistence (per-workspace)**: Three new keys in the existing `Workspace.settings` flat `Record<string, string>` bag: `daily_note_folder`, `daily_note_format`, `daily_note_template` (template path string, or `none`). Written via `syncActiveWorkspaceSettings(updated)` + fire-and-forget `apiUpdateWorkspace(ws.id, { settings: updated })` — the lighter pattern used by theme/sidebar, not the heavier `workspaceStore.updateWorkspace` wrapper. Read via `getActiveWorkspace()?.settings.<key>` (undefined = use default).
- **No backend changes**: The daily-note config lives entirely in `Workspace.settings` (already persisted); `createNote` / `instantiateTemplate` already do what's needed. The backend never learns what a "daily note" is.
- **Not in scope**: Automatic creation at midnight (no cron), yesterday/tomorrow navigation, fresh `created:` frontmatter stamping on templated notes, keyboard shortcut, global (localStorage) config.

### 51. Semantic Search (Opt-in)

Add a meaning-based search alongside the current Tantivy lexical search. Query → embedding vector → cosine similarity ranking against per-note chunk vectors, so "PostgreSQL tuning" can match a note titled "Speeding up our DB queries" even though they share no tokens. This is **strictly opt-in and off by default** — hnotes must remain fully functional with the current lexical search and zero AI dependencies.

**Guiding principle: AI is optional, never required.**

Every dependency on AI in this feature is gated by a workspace setting. When semantic search is disabled (the default), no embedding requests are made, no vector storage exists, no AI client is constructed for it, and the search UI behaves exactly as it does today. Users who never enable AI should never see this feature mentioned in their everyday flow except as a single toggle in Settings.

- **Activation surface**: under Settings → AI section, add a new "Semantic Search" subsection (collapsed/disabled-looking when the parent AI config has no provider yet). Single primary toggle: `Enable semantic search` (default `false`). When toggled on, exposes the embedding-specific config below.
- **Config (per-workspace, stored in `Workspace.settings`)**:
  - `semantic_search_enabled` — `"true" | "false"` (default `"false"`)
  - `embedding_provider` — `"ollama"` (only supported provider in v1; Anthropic has no native embedding API, dropdown but with one option)
  - `embedding_endpoint` — inherits from the existing AI config's endpoint if set, can be overridden
  - `embedding_model` — text input (default `"nomic-embed-text"`; show a "Pull from /api/tags" helper button if endpoint matches Ollama)
  - All four fields hidden when `semantic_search_enabled === "false"`.
- **What "off" actually means**:
  - No `.hnotes_embeddings.db` file is created.
  - No embedding requests are made on note save.
  - The `/api/v1/search` endpoint silently ignores `&mode=semantic`/`&mode=hybrid` and behaves as if `mode=lexical` was passed.
  - The `SearchPanel` mode chip is not rendered (no "Hybrid / Semantic / Lexical" toggle visible).
  - The "Related notes" sidebar and any RAG-augmented chat features (Phase 3) are also hidden.
- **Backend (`src/embeddings/` new module)**:
  - `chunker.rs` — heading-aware split (`H2`/`H3` boundaries) with fallback to ~512-token chunks and ~64-token overlap. Frontmatter + tags are embedded as part of chunk 0.
  - `storage.rs` — per-workspace SQLite file at `<workspace_root>/.hnotes_embeddings.db`. Schema:
    ```sql
    CREATE TABLE chunks (
      id INTEGER PRIMARY KEY,
      path TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      chunk_text TEXT NOT NULL,
      embedding BLOB NOT NULL,        -- packed f32s
      note_modified INTEGER NOT NULL,
      UNIQUE(path, chunk_index)
    );
    CREATE INDEX idx_chunks_path ON chunks(path);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- meta keys: embedding_model, embedding_dim, schema_version
    ```
  - `search.rs` — flat cosine scan returning top-K. SIMD f32 dot product; ~5ms for 10k chunks. No HNSW until a workspace passes ~100k chunks.
  - `indexer.rs` — orchestrates first-time walk (background `tokio::spawn`) and incremental updates from note CRUD hooks (300ms debounce to coalesce rapid saves).
- **Provider trait extension**: add `async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, ProviderError>` to the existing `Provider` trait. `OllamaProvider` hits `/api/embed`; `AnthropicProvider` returns `ProviderError::Unsupported` with a clear message (UI handles this by hiding the Anthropic option in the embedding provider dropdown).
- **API**:
  - `GET /api/v1/search?q=...&root=...&mode=lexical|semantic|hybrid&limit=20` — extended with `mode` query param (default `hybrid` if semantic is enabled for the workspace, `lexical` otherwise). Response gains `match_type: "lexical" | "semantic" | "hybrid"` per result and an optional `chunk_snippet` for semantic matches.
  - `GET /api/v1/embeddings/status?root=...` — returns `{ enabled, indexed, total, model, last_reindex }`. Returns `enabled: false` and zero counts when off; never errors.
  - `POST /api/v1/embeddings/reindex?root=...` — 202 Accepted, kicks off background full reindex. Returns 409 if semantic search is disabled for the workspace (defensive — the UI shouldn't expose the button when off).
  - Progress streamed via SSE on `/api/v1/embeddings/progress?root=...`.
- **Hybrid scoring**: Reciprocal Rank Fusion (RRF) over the BM25 and cosine result lists. No tunable weight in v1 — keep it simple, RRF is robust without parameter tuning.
- **Frontend (when enabled)**:
  - `SearchPanel.svelte` gets a small mode chip below the input: `[Hybrid] [Semantic] [Lexical]`, default `Hybrid`. Hidden when `semantic_search_enabled === "false"`.
  - Per-result `match_type` badge when not `hybrid` (small text label), so users see _why_ a result is showing.
  - New `EmbeddingsSection.svelte` (or fold into existing `AiSection.svelte` as a subsection) with the four config fields + reindex button + progress display.
  - Empty-state hint when semantic mode is selected but no embedding model is configured: "Set an embedding model in Settings → AI → Semantic Search."
- **Privacy posture**: If a pincode is set, encrypt `.hnotes_embeddings.db` at rest using the pincode-derived key (existing `security/secret.rs` infrastructure). Decrypt on workspace activation. Embedding requests to Ollama go to a local endpoint by default; no cloud-provider data leakage unless the user explicitly configures a remote Ollama. (Anthropic for embeddings is out of scope for v1.)
- **Phasing**:
  - **Phase 1** — Backend `src/embeddings/` module, Ollama embed integration, full-walk indexer, flat cosine search, `mode=semantic` query param. No frontend changes; endpoint is curl-able. Toggle config exists but UI doesn't render it yet.
  - **Phase 2** — Incremental indexing hooks in note CRUD, hybrid mode (RRF), `SearchPanel` mode chip + match-type badges, settings UI with toggle + reindex + progress. End-to-end usable.
  - **Phase 3** — "Related notes" sidebar in the editor (top-K most similar to current note); RAG mode for AI chat that pulls top-K chunks into chat context. Both gated by the same `semantic_search_enabled` flag.
- **Not in scope (v1)**: Cross-workspace search, approximate-NN indices (HNSW), cloud embedding providers (OpenAI / Voyage / Anthropic), automatic model upgrade migrations (changing models requires full reindex, surfaced as a confirmation in settings), embedding cache across reindexes.

### 52. KaTeX + Mermaid (replaces the diagram editor)

Add KaTeX math rendering and Mermaid diagram rendering as fenced/inline markdown extensions, and **remove the existing Svelte Flow diagram editor**. Both pieces ship together because Mermaid is the justification for dropping the diagram editor: Mermaid covers flowcharts, sequence diagrams, class/ER/state diagrams, Gantt charts, mindmaps, and more — substantially more diagram types than the editor's five node types (rect/circle/triangle/sticky/image), and authored as plain text inside a `.md` file so it round-trips through the existing markdown pipeline without a separate file kind.

**Whiteboard (Fabric.js freeform canvas) and the mindmap overlay are unaffected** — they serve different needs (freeform sketching, backlink navigation respectively). This removal is specifically for the structured node-edge diagram surface.

**Guiding principle: text-first authoring, no separate file kinds for content that markdown can carry.**

#### Part A — KaTeX (math)

- **Syntax**: `$inline math$` for inline, `$$block math$$` for block. Standard markdown math conventions.
- **Editor (TipTap)**: add an inline-math mark and a block-math node. Either via `@aarkue/tiptap-math-extension` or a small custom extension over `katex` directly. Math edits round-trip through `tiptap-markdown` so the `.md` file stays human-editable.
- **Viewer (`NoteViewer.svelte` → `@utils/markdown.ts`)**: extend the `marked` pipeline with a math tokenizer + a `katex.renderToString()` renderer pass. Sanitize after rendering (DOMPurify, which already runs). KaTeX adds ~75KB gzipped — lazy-load the css + font files only when a note actually contains math.
- **Slash command**: `/math` inserts a block-math node with the cursor inside.
- **No new file kind, no API changes.** Math is just markdown.

#### Part B — Mermaid (text-based diagrams)

- **Syntax**: fenced code block with `mermaid` info string:

  ````
  ```mermaid
  graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[Continue]
    B -->|No| D[Stop]
  ````

  ```

  ```

- **Reuses the existing fenced-code-block node-view infrastructure.** `@utils/dbqueryNodeExtension.ts` already has `CodeBlockWithEmbeds` (a `CodeBlockLowlight` extension that dispatches to a Svelte node view by info-string). Extend the dispatch to recognize `mermaid` alongside `dbquery` and `dataviz` — render via a new `MermaidEmbed.svelte` similar in shape to `DatavizEmbed.svelte`.
- **Editor**: same source-editable `<pre><code>` plus the rendered diagram directly below (mirrors the `dbquery`/`dataviz` UX). Editing the source live-updates the rendered diagram with a small debounce.
- **Viewer**: `@utils/markdown.ts` already calls `hydrateEmbeds()` for `dbquery` and `dataviz` placeholders in rendered HTML. Extend it to do the same for `mermaid` blocks.
- **Mermaid library**: `mermaid` npm package. ~700KB gzipped — heavier than KaTeX, so **lazy-load only when a `mermaid` fence is encountered** (dynamic `import('mermaid')` in the node view).
- **Theming**: pass `theme: 'default' | 'dark' | 'neutral'` to `mermaid.initialize()` based on `getCurrentMode()` from `@stores/theme.svelte`. Re-render diagrams on theme change.
- **Slash command**: `/mermaid` inserts a `mermaid` fence with a small starter template (a 3-node flowchart) so users see something rendered immediately.
- **No new file kind, no API changes.** Mermaid is just a fenced code block.

#### Part C — Remove the diagram editor

The structured-diagram feature (Svelte Flow editor over `.diagram` JSON files) is removed wholesale. With Mermaid covering structured diagrams as plain text inside notes, the parallel surface is no longer justified — it adds ~200KB of `@xyflow/svelte` to the bundle, has its own file kind to maintain, and most users will land in Mermaid for what the diagram editor offered.

**What gets removed:**

| Layer               | What                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend components | `src/components/diagram/` directory — `DiagramEditor.svelte`, `DiagramNodeToolbar.svelte`, `RectNode.svelte`, `CircleNode.svelte`, `TriangleNode.svelte`, `StickyNode.svelte`, `ImageNode.svelte`. Also `CreateDiagramModal.svelte`. |
| Frontend stores     | `src/stores/diagram.svelte.ts`, `src/stores/diagramEdit.svelte.ts`, `src/stores/createDiagramModal.svelte.ts`.                                                                                                                       |
| Frontend utils      | `src/utils/diagramOrientation.ts`, `src/utils/nodeEditing.ts` (sole caller is diagram).                                                                                                                                              |
| Frontend api        | `src/api/diagrams.ts`.                                                                                                                                                                                                               |
| Backend             | `src/api/diagrams.rs` handler module; the three `/api/v1/diagrams/*` routes (`POST`, `GET *path`, `PUT *path`) in `api/mod.rs`.                                                                                                      |
| Router              | `AppView` value `'diagram'`; `/diagrams/<path>` URL pattern; `navigateToDiagram`, `getCurrentDiagramPath`.                                                                                                                           |
| Wikilinks           | `WikilinkItemKind` value `'diagram'`; resolver-side handling.                                                                                                                                                                        |
| Slash commands      | `/Diagram` entry in `SLASH_COMMANDS`.                                                                                                                                                                                                |
| File-tree node-kind | `FileNode.is_diagram` flag (backend `storage/types.rs`) and the `.diagram` extension indexing in `storage/tree.rs`.                                                                                                                  |
| Dependency          | `@xyflow/svelte` from `frontend/package.json`.                                                                                                                                                                                       |
| Tests               | `src/components/diagram/*.test.ts`, `src/stores/diagram.test.ts`, related test fixtures.                                                                                                                                             |
| Docs                | All `frontend/context.md` and `backend/context.md` references to the diagram surface.                                                                                                                                                |

**What stays:**

- `WhiteboardEditor` (Fabric.js freeform canvas) — unchanged.
- `MindmapOverlay` (radial backlink view) — unchanged.
- `canvas_files.rs` (backend) — still serves whiteboards and written-notes.

**Migration story for existing `.diagram` files**: hard removal, no migration. Decided 2026-06-20 — no `.diagram` files exist in any workspace that needs preservation. The file kind, the route, and all UI affordances are removed in one cut as part of Phase 3. Any stray `.diagram` files left on disk simply stop appearing in the file tree (the indexer no longer recognizes the extension) and stop being routable. They aren't deleted from disk — users can manually open them as raw JSON if they ever care to recover the content.

#### Phasing

- **Phase 1 — KaTeX.** Editor extension, viewer pipeline, `/math` slash command, lazy-load CSS+fonts. Lowest risk, no removal.
- **Phase 2 — Mermaid.** Code-block node view extension, viewer hydration, `/mermaid` slash command, theme-reactive rendering, lazy-load library.
- **Phase 3 — Drop the diagram editor.** Apply the chosen migration option (A/B/C); delete the files in the "What gets removed" table; update both context.md files; bump frontend version (major or minor depending on how the migration option is framed for users).

#### Not in scope (v1)

- KaTeX equation labels, `\tag`, `\ref` cross-references (not commonly used in note-taking).
- Mermaid Live Editor integration (no external service dependency).
- Inline editing of rendered Mermaid (the source-editable code block is the editing UX).
- Math autocomplete (`\alp...` → `\alpha`).
- Mermaid → PNG/SVG export from the embed UI (browser save-as still works).

### 53. Task Aggregation (dbquery over markdown tasks)

Index task-list items (`- [ ]` and `- [x]`) from every `.md` file in a workspace into a per-workspace sidecar SQLite database, and expose it as a queryable target for the existing `dbquery` fenced-code-block surface. Lets a user write one note that pulls every open task across the workspace, filtered by source-note tags / folder / due date — without leaving the markdown source as the canonical truth.

**Guiding principle: tasks live in the notes that contain them; the index is a derived projection, never authoritative.**

Markdown stays the source of truth. A user "completes a task" by toggling the checkbox in the source note (whether by clicking it in the TipTap viewer/editor or by editing the raw `.md`). The indexer reflects the change on the next save. The aggregated table is read-only from `dbquery`'s perspective — no `UPDATE`/`INSERT`/`DELETE` allowed via the existing read-only authorizer. There is no separate "task model" or "tasks app" to learn — the workspace's tasks are just whatever the workspace's markdown says they are.

#### Storage

Per-workspace SQLite file at `<workspace_root>/.hnotes/tasks.hnotesdb`. The `.hnotes/` hidden directory is the conventional home for derived sidecar databases (semantic-search embeddings §51 will use the same dir). Schema:

```sql
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,            -- source note path (relative to workspace root)
  line_number INTEGER NOT NULL,  -- 1-based, for "go to source" navigation
  text TEXT NOT NULL,            -- task text after the "- [ ] " or "- [x] "
  done INTEGER NOT NULL,         -- 0 = open, 1 = completed
  tags TEXT NOT NULL,            -- JSON array of source-note frontmatter tags
  note_modified INTEGER NOT NULL,
  UNIQUE(path, line_number)
);
CREATE INDEX idx_tasks_done ON tasks(done);
CREATE INDEX idx_tasks_path ON tasks(path);

CREATE TABLE _hnotesdb_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- meta keys: schema_version, last_full_walk
```

Notes on the schema:

- Uses the same `_hnotesdb_meta` table name as user-created `.hnotesdb` databases for consistency with existing infrastructure, but doesn't include `_hnotesdb_columns` (this is a fixed-schema system table, not a user-shaped database).
- `tags` as a JSON-string column rather than a separate `task_tags` table keeps the query surface simple — `dbquery` users can write `json_extract(tags, '$') LIKE '%project-X%'` or `tags LIKE '%"project-X"%'` (SQLite has `json_extract` built in).
- `line_number` is the column that makes "click → jump to source" possible in the dbquery result.

#### Backend (`src/tasks/` new module)

- `extractor.rs` — `extract_tasks(path: &str, content: &str, note_tags: &[String]) -> Vec<TaskRow>`. Pattern: `^\s*-\s*\[([ xX])\]\s+(.+)$` on each line. Captures the source line number, the box state, the trailing text. Tags are passed in (already extracted by the existing tag indexer); no re-parse.
- `storage.rs` — `TaskIndex` wrapper around the sidecar SQLite file. `upsert_for_note(path, content, tags)` deletes existing rows for the note then inserts the freshly extracted ones (single transaction). `remove_for_note(path)` for deletes. `remove_prefix(dir)` for folder moves/deletes. `query_readonly(sql)` opens RO with the existing `databases::sqlite::install_readonly_authorizer()` and returns rows. `build_from_workspace_root(root)` for the full walk on first encounter.
- `mod.rs` — re-exports.

Plug into the existing note-CRUD hook points the same way the tag index and search index already do:

| Hook                 | Action                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `notes::create_note` | Extract from new content, insert rows.                                                                                              |
| `notes::update_note` | Re-extract, upsert (delete-then-insert).                                                                                            |
| `notes::delete_note` | Remove rows for that path.                                                                                                          |
| `notes::move_note`   | Update `path` in-place (or remove-and-reinsert for simplicity).                                                                     |
| `batch::batch_*`     | Iterate the per-path hooks.                                                                                                         |
| Startup              | Full walk per workspace root if `.hnotes/tasks.hnotesdb` is missing or `last_full_walk` is older than some threshold (e.g. 7 days). |

#### `dbquery` integration

`dbquery` already routes via a `-- @from <path>` SQL-comment directive (`parseDbqueryFence` in `@utils/markdown.ts`). Two additions:

1. **Standard path**: `-- @from .hnotes/tasks` — the user references the sidecar like any other `.hnotesdb` file. Backend resolves the relative path, opens RO, runs the query.
2. **System alias**: `-- @from $tasks` (the `$` prefix marks system tables). Backend rewrites this to the actual sidecar path before opening. Same result, less ceremony.

Backend `databases/query.rs`'s `analyze_select` doesn't need to change — the query is still a single `SELECT` against the `tasks` table, the editable-detection logic correctly marks it as **not editable** (because the FROM table is `tasks`, not the bare `data` table the editor pattern expects). The frontend `DbQueryEmbed` already handles non-editable results — they render as a plain table without inline cell editors.

#### Frontend surface

No new editor UI. Existing TipTap `TaskList`/`TaskItem` extensions already render checkboxes and persist `- [ ]` / `- [x]` to markdown — that's the only authoring surface.

What does change:

- **New slash command `/tasks`** — inserts a `dbquery` fence with a starter query:

  ````
  ```dbquery
  -- @from $tasks
  SELECT text, path, line_number
  FROM tasks
  WHERE done = 0
  ORDER BY note_modified DESC
  LIMIT 50
  ````

  ```

  ```

- **"Go to source" affordance**: when a `dbquery` result includes both `path` and `line_number` columns, `DbQueryEmbed.svelte` renders each row with a clickable indicator that opens the source note via `openTab(path)` and (Phase 2) scrolls to the line. Generic — works for any `dbquery` that surfaces those two columns, not just tasks.
- **Slash-command starter templates** (Phase 2): a few common patterns under a `/tasks-*` family — `/tasks-open` (all open), `/tasks-done-this-week` (completed since 7d ago), `/tasks-by-tag` (grouped by source-note tags), `/tasks-mine` (filter by `@<user>` mention in task text).

#### Inline metadata (Phase 2 — out of scope for v1)

Common task formats include inline metadata: `- [ ] write spec 📅 2026-06-25 #project-X !high @max`. The extractor can be extended to parse these:

- `📅 YYYY-MM-DD` or `due:YYYY-MM-DD` → `due_date` column
- `#tag` inline → adds to the row's `tags` (alongside source-note frontmatter tags)
- `!low|!medium|!high` → `priority` column
- `@username` → `assignee` column

Decision deferred to Phase 2. v1 stores only the four columns above (text/done/path/line_number/tags-from-frontmatter) — simplest possible thing that delivers cross-note task queries.

#### Phasing

- **Phase 1** — `src/tasks/` backend module, sidecar SQLite, extractor, CRUD hooks, `$tasks`/`.hnotes/tasks` `dbquery` routing. Full walk on first encounter per workspace. No frontend changes — `/tasks` slash command not added yet; users can manually write `-- @from $tasks` queries.
- **Phase 2** — `/tasks` slash command + a small family of starter queries; generic "go to source" affordance in `DbQueryEmbed` (path + line_number → click-to-open); dataviz-friendly examples in the slash-command templates (e.g. completion-rate bar chart by week).
- **Phase 3** — inline metadata (due dates, inline tags, priority, assignee) per the section above; calendar view of upcoming due dates via `dataviz`; optional notification surface for overdue tasks.

#### Not in scope (v1)

- Inline metadata parsing (deferred to Phase 3 above).
- Subtask hierarchy (nested `- [ ]` lines are flattened into separate rows; the `text` column doesn't preserve outline structure).
- Recurring tasks (no `- [ ] backup database (weekly)` semantics).
- Project / area groupings beyond the source-note's tags + folder path.
- Editing tasks via `dbquery` — tasks are derived data, source-of-truth is the markdown. To complete a task, the user goes to the source note.
- Cross-workspace task aggregation — same scoping rule as search and tags.
- Task reminders / notifications.
- A dedicated `TasksPanel` UI — the design intent is "tasks are notes" and the `dbquery` surface is the dashboard. If a dedicated panel ever ships, it'd just be `dbquery` under the hood.

### 54. Workspace-Scoped Encryption at Rest

Make a workspace's content unreadable from the filesystem without the user's pincode. A new Settings → Workspaces toggle marks the active workspace as encrypted; on enable, every file under the workspace root is encrypted in place. On disk an attacker sees random bytes; in the app the user sees normal notes once they've authenticated.

#### Threat model — what this protects against, and what it doesn't

**Protects against:**

- Lost / stolen laptop with the data dir accessible.
- Backup leak (rsync, cloud-sync, accidental git push of the workspace dir).
- Other OS users reading the workspace files.
- A malicious sysadmin reading the workspace files via filesystem access.

**Does NOT protect against:**

- A compromised backend process while a workspace is unlocked — the DEK is in memory and notes are decrypted on demand.
- Network adversaries between frontend and backend — that's HTTPS / loopback's job, not this feature's.
- An attacker who learns the pincode (pincode strength matters; we already enforce 4–32 digits, Argon2id-hashed).
- File metadata leakage — see "What still leaks" below.

#### Guiding principle: trust boundary is the backend process

The backend holds the keys, does all encryption/decryption, and serves plaintext to the frontend. This is _server-side encryption at rest_, not E2E. The frontend never sees ciphertext. That choice keeps the existing editor/viewer/indexer code unchanged — they always see plaintext bytes — and lets us add this feature without rebuilding the frontend's data layer. (True E2E would require frontend-side crypto, key derivation in the browser, and the backend serving opaque blobs. That's a much bigger project; out of scope.)

#### Key management — KEK / DEK pattern

Two-tier key hierarchy, standard for this kind of feature:

- **KEK (key-encryption key)**: derived from the user's pincode via Argon2id (existing `auth/pincode.rs` already uses Argon2id). One KEK per pincode, held in memory after successful login.
- **DEK (data-encryption key)**: 256-bit random key, one per encrypted workspace. Generated at the moment encryption is enabled for that workspace. Used to encrypt every file in the workspace.
- The DEK is stored encrypted-by-the-KEK in `<workspace_root>/.hnotes/dek.bin`. Format: `[salt 16B][nonce 12B][wrapped DEK 32B + tag 16B]`.

Why the two tiers:

- Changing the pincode re-wraps the DEK; it doesn't require re-encrypting every note.
- A workspace can be unlocked independently of others — the DEK is unsealed lazily when the user switches to that workspace.
- Lost pincode = lost data. There is no recovery; the spec is explicit about this.

**Pincode prerequisite**: the Settings toggle is disabled with helper text when no pincode is set ("Set a pincode in Security to enable encryption"). The toggle is also hidden if the workspace is mounted somewhere that the pincode shouldn't gate (e.g. a future read-only public workspace mode).

#### Algorithm + per-file format

- **AEAD**: AES-256-GCM via `ring::aead`. AES-NI is hardware-accelerated on every machine that matters; ~GB/s throughput, negligible per-note latency.
- **Per-file random nonce**: 96 bits, generated via `ring::rand`. Stored in the file header.
- **Per-file format**:
  ```
  [magic 6B: "HNENC1"][version 1B: 0x01][reserved 1B][nonce 12B][ciphertext...][gcm tag 16B]
  ```
  Total overhead: 36 bytes per file. The magic bytes let the backend detect encrypted vs plaintext files at read time (so mixed workspaces work during the encrypt/decrypt migration windows).
- **Authenticated**: any modification to the ciphertext (or the header) fails the GCM tag check on decrypt; we surface a clear error rather than silently returning garbage.

#### What gets encrypted

Every byte stored on disk under the workspace root, including:

| Path / file kind                                    | Encrypted?                                | Notes                                                                                                                                 |
| --------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `*.md` notes                                        | ✅                                        | The headline case. Frontmatter is part of the file body, so tags / banner paths are also encrypted at rest.                           |
| `*.wnote` written notes                             | ✅                                        | Hand-written canvas JSON.                                                                                                             |
| `*.whiteboard` Fabric.js canvases                   | ✅                                        |                                                                                                                                       |
| Asset files (`.assets/images/*`)                    | ✅                                        | Images, attachments. Browsers can't render encrypted images natively, so the backend decrypts and serves through `assets::get_asset`. |
| `.hnotesdb` databases                               | Not in v1 — per **Decision 1** below      | Encrypted workspaces are markdown-only in v1; existing `.hnotesdb` files block the encryption toggle. Phase 3 revisits.               |
| `.hnotes/tasks.hnotesdb` (§53 tasks sidecar)        | ✅                                        | Same SQLite question as above.                                                                                                        |
| `.hnotes/embeddings.db` (§51 embeddings sidecar)    | ✅                                        | Same. §51's spec already calls for this when a pincode is set.                                                                        |
| Tantivy search index (per-workspace)                | In-memory only — per **Decision 2** below | No disk persistence while the workspace is encrypted; rebuilt from decrypted notes at unlock (~500ms for 200 notes).                  |
| `.icons.json`                                       | ✅                                        |                                                                                                                                       |
| `.workspaces.json` (workspace registry itself)      | ❌                                        | Lives outside any single workspace. Stays plaintext — needed to list workspaces and discover their root paths before any unlock.      |
| `.pincode.json`, `.sessions.json`, `.api_keys.json` | ❌                                        | Auth infrastructure, outside any single workspace's root. Different threat model — argon2-hashed values, not content.                 |

#### What still leaks (intentional, documented)

This is **at-rest encryption**, not metadata-hiding encryption. From the filesystem, an attacker can still observe:

- File names and folder structure (e.g. `Finance/2026/Q1-budget.md` reveals the topic even if the bytes are random).
- File sizes (encrypted file = plaintext size + 36 bytes; small notes vs long ones are visibly different).
- Modification times.
- Total file counts.

Hiding all of that requires per-file padding, name encryption, mtime randomization, etc. — much more complex, and a separate feature if ever desired. v1 documents the leakage and is explicit that _content confidentiality_ is what's being delivered.

#### Lock / unlock lifecycle

- **App startup**: every workspace starts locked. The backend doesn't hold any DEKs in memory.
- **User logs in with pincode**: KEK is derived (one-time Argon2id cost — ~100ms). Held in memory for the session.
- **User switches to an encrypted workspace**: backend reads `.hnotes/dek.bin`, unwraps the DEK using KEK, caches the DEK keyed by workspace id. From this point, reads of files in that workspace transparently decrypt.
- **User logs out (or session expires)**: KEK + all cached DEKs are zeroed and dropped. Frontend gets bounced to the LockScreen.
- **Backend process restart**: same as fresh startup — everything locked.

A workspace switch to an encrypted workspace BEFORE login (or after logout) returns a 401-like response → frontend shows the unlock UI.

The KEK / DEKs never touch disk in their unwrapped form. They live in `std::sync::Mutex<HashMap<workspace_id, [u8; 32]>>` in `AppState`. On drop, the bytes are zeroed via `zeroize::Zeroize` (new dep — small, ubiquitous, no runtime cost).

#### Settings UI

A new toggle in Settings → Workspaces (per-workspace section, since this is workspace-scoped state):

- **`Encrypt this workspace at rest`** — checkbox, default off.
- When the user toggles ON for the first time:
  - Confirm modal: "This will encrypt every file in this workspace. You won't be able to read this workspace without your pincode. **Lost pincode = lost data — there is no recovery.** Continue?"
  - On confirm: kick off a background migration (see below) and show a progress bar in the settings page.
  - On migration complete: workspace is now encrypted; show a small lock icon next to the workspace name in WorkspaceSwitcher.
- When the user toggles OFF:
  - Confirm modal: "This will decrypt every file in this workspace, restoring them to plaintext on disk. Continue?"
  - On confirm: reverse migration. On complete: lock icon disappears.

A small lock-icon indicator next to encrypted workspaces in `WorkspaceSwitcher.svelte` and in `EmptyWorkspaceCTA.svelte` (when the workspace is mounted but locked).

#### Migration (enable / disable)

Both directions are file-walk operations done by the backend:

- **Enable encryption**: walk the workspace, for each file: `read plaintext → encrypt → write to <path>.tmp → fsync → rename to <path>`. Atomic per-file via the existing `rename_with_fallback` helper. Idempotent: files already starting with `HNENC1` magic bytes are skipped.
- **Disable encryption**: same shape, reversed: `read → decrypt → write tmp → rename`. Files without the magic bytes are skipped.

Both are kicked off as a background `tokio::spawn`, with progress streamed via SSE on `/api/v1/workspaces/:id/encryption-progress?total=<n>&done=<n>`. Settings page subscribes and renders a progress bar. The migration is interruptible — partial-state workspaces are valid because each file is independently encrypted/plaintext, and the migration is idempotent on retry.

If the user closes the app mid-migration, the next backend startup detects partial state (some files have magic bytes, some don't, but `Workspace.settings.encrypted = "true"`) and resumes from where it left off.

#### Backend module — `src/encryption/`

New module with:

- `crypto.rs` — `seal(plaintext, dek) -> Vec<u8>`, `open(ciphertext, dek) -> Result<Vec<u8>>` using `ring::aead`. Pure functions.
- `keystore.rs` — in-memory KEK + per-workspace DEK cache; `unwrap_dek(workspace_root, kek)`; `wrap_dek(dek, kek)`; `Zeroize` on drop.
- `file_io.rs` — `read_file(workspace_id, abs_path)` and `write_file(workspace_id, abs_path, bytes)` that route through encryption when the workspace has it enabled, transparent otherwise. The rest of the storage layer calls these wrappers instead of `std::fs::read`/`write` directly.
- `migration.rs` — `encrypt_workspace`, `decrypt_workspace`, progress reporting.
- `mod.rs` — re-exports.

The storage layer's read/write paths are updated to go through `encryption::file_io` so encryption is transparent to every existing handler. This is the largest code-touch surface in the feature — every direct `std::fs::read` / `std::fs::write` in `src/storage/` and `src/api/` needs to route through the wrapper.

#### API surface

- `PUT /api/v1/workspaces/:id` body extended with optional `encrypted: bool`. Setting to `true` triggers the encrypt migration; `false` triggers decrypt.
- `GET /api/v1/workspaces/:id/encryption-status` → `{ encrypted: bool, migrating: bool, progress: { done: number, total: number } | null }`.
- `GET /api/v1/workspaces/:id/encryption-progress` SSE stream for live migration progress.
- `POST /api/v1/auth/unlock-workspace` body `{ workspace_id }` — explicit unlock if not already in the session's cache (currently, switching to the workspace would auto-unlock; this endpoint exists for completeness).

When a workspace is encrypted and not unlocked, every other endpoint scoped to it returns `423 Locked` (per RFC 4918) with `{ error: "workspace_locked", workspace_id }`. Frontend's auth-error handler catches `423` and routes to the unlock UI.

#### Decisions (signed off 2026-06-20)

1. **`.hnotesdb` files in encrypted workspaces — Decision: (A) Defer.** Encrypted workspaces are markdown-only in v1. UI hides the "Create Database" action while the workspace is encrypted; existing `.hnotesdb` files in the workspace block the encryption toggle (the user must move or delete them before enabling). Rationale: ships v1 without taking a new C-build dependency (SQLCipher) and keeps the crypto layer pure-Rust. The restriction is revisited in Phase 3 — see phasing below.

2. **Tantivy search index in encrypted workspaces — Decision: (A) In-memory only.** For encrypted workspaces, the per-workspace Tantivy index lives in RAM only and is rebuilt from decrypted notes at unlock time. No disk persistence for that index while the workspace is encrypted. Rationale: back-of-envelope budget for 200 notes is ~500ms total (file I/O + AES-NI decryption + Tantivy single-threaded indexing + commit), imperceptible to the user. The approach scales cleanly to ~5,000 notes; beyond that a persisted-encrypted-index Phase-4 add-on becomes worthwhile, but the spec does not pre-commit to one.

3. **Per-workspace random DEK wrapped by KEK — Decision: confirmed.** Each encrypted workspace gets a fresh 256-bit random DEK stored encrypted-by-KEK in `<workspace_root>/.hnotes/dek.bin`. Deterministic derivation from `Argon2id(pincode, workspace_root_path)` was considered and rejected — it would re-derive a different DEK on workspace-root path changes (rare but possible) and brick the workspace. The wrapped-DEK pattern also makes pincode rotation a re-wrap operation, not a re-encrypt-all-notes operation.

4. **Sibling write to plaintext (migration mid-edit).** If the user enables encryption while a note is open with unsaved changes, the migration handler flushes the editor's auto-save first, then walks the workspace. Document the moment in the confirm modal as "your unsaved work will be saved first."

#### Phasing

- **Phase 1 — Backend crypto core + markdown-only encryption.**
  - `src/encryption/` module with crypto + keystore + file IO + migration.
  - `Workspace.settings.encrypted` field; KEK + DEK lifecycle hooked into login/logout.
  - All `.md` / `.wnote` / `.whiteboard` / asset reads + writes routed through the encryption layer.
  - PUT `/workspaces/:id` accepts `encrypted: true/false` and runs the migration.
  - 423 Locked responses when DEK isn't cached.
  - Per Decision 1: encrypted workspaces refuse `.hnotesdb` creation; existing `.hnotesdb` files block the encryption toggle.
  - Per Decision 2: per-workspace Tantivy index is in-memory only, rebuilt from decrypted notes at unlock.
  - Frontend: settings toggle, confirm modal, migration progress bar, lock icon in WorkspaceSwitcher, 423 handler routes to unlock UI.
- **Phase 2 — Sidecar coverage.**
  - Encrypt the `.hnotes/tasks.hnotesdb` and `.hnotes/embeddings.db` sidecars (assuming §51 and §53 have shipped by then). Both rebuild lazily on unlock to avoid the SQLCipher question; pre-build full index after unlock with a small progress indicator.
  - The "encrypted workspaces are markdown-only" restriction from Phase 1 stays.
- **Phase 3 — Full encrypted workspaces (revisit Decision 1).**
  - Decision 1 (defer `.hnotesdb`) is re-opened here. At Phase 3 start, decide whether to lift the markdown-only restriction by adopting SQLCipher (option B from the original Q1 framing) or accept (A) permanently. The decision is deferred until then because the right answer depends on actual user demand for databases-in-encrypted-workspaces, which is unknown today.

#### Not in scope (v1)

- True E2E encryption with frontend-side crypto (would require a much larger frontend rebuild).
- Key escrow / recovery / multi-pincode (lost pincode = lost data; document loudly, no recovery).
- Hiding file names, sizes, folder structure (call out as documented leakage; full metadata hiding is a separate feature).
- Per-note encryption with different keys for different notes (workspace-scoped only).
- Hardware key support (YubiKey, TPM-bound keys).
- Mixed-encryption workspaces (a workspace is either fully encrypted or fully plaintext; no partial coverage).
- Encrypted `.hnotesdb` files in v1 (per Decision 1; revisited in Phase 3).
- Encrypted Tantivy on-disk index (in-memory only per Decision 2; if rebuild-on-unlock starts to bite at ~10,000+ notes, that's a Phase 4 problem — add a persisted encrypted snapshot of the index then).
- "Forget pincode but I want my data" — explicitly impossible by design.

### 55. PDF View + Annotation

Make `.pdf` files a first-class kind in the workspace. Click a PDF in the file tree to open it in an in-app viewer. Highlight text passages, drop sticky notes anchored to coordinates, and link annotations to markdown notes via wikilinks. The PDF file itself is never modified — annotations live in sidecar files.

#### Guiding principle: PDFs are immutable; annotations are derived overlays

A `.pdf` byte stream is the user's original document. hnotes never writes to it. All annotations are stored separately and overlaid at render time. Two consequences:

- A user can move the PDF out of hnotes and the file is byte-identical to the original — annotations are left behind.
- Annotations stored in hnotes can be regenerated, re-imported, or version-controlled independently of the PDF.

This trades portability of annotations (they don't travel with the PDF) for cleanliness and reversibility.

#### File kind + where PDFs live

- PDFs can live **anywhere in the workspace tree**, not just under `.assets/`. They're first-class document content, parallel to `.md` notes — a `research/papers/quantum-computing.pdf` next to `research/papers/quantum-notes.md` is the natural shape.
- File tree recognizes `.pdf` extension via a new `FileNode.is_pdf` flag (mirrors `is_database` / `is_whiteboard` / `is_diagram`).
- New file-tree icon (use Lucide `file-text` or `book-open` from the curated allow-list).
- The existing `GET /api/v1/assets/*path` handler already serves arbitrary file bytes from any workspace path — no new backend serving infrastructure needed for the raw PDF bytes.

#### Viewing — PDF.js

- **Library**: `pdfjs-dist` from Mozilla. ~2MB gzipped, bundled into the main JS build per Decision 1. PDF open is instant from first click.
- **Component**: new `PdfViewer.svelte` mounted by `AppShell.svelte` when `activeTab` is a `.pdf` path. Unlike `WhiteboardEditor` / `DiagramEditor` (which dynamic-import their canvas libraries because PDF.js is bundled), `PdfViewer` itself can still be code-split as a Svelte component (`{#await import('./PdfViewer.svelte')}`) since most of its weight is the library it imports.
- **Controls**: page navigation (prev / next / jump-to-page), zoom (fit-width, fit-page, percentage), thumbnail strip (toggleable), keyboard shortcuts (arrow keys = page nav, `+`/`-` = zoom).
- **Page rendering**: PDF.js renders to canvas. Annotation layer is a sibling `<svg>` element absolutely positioned over the canvas — highlights render as semi-transparent colored rects covering text quads, sticky notes as anchored markers.
- **Theme awareness**: PDF.js supports invert / dark-mode filters. Apply via CSS filter on the canvas when `getCurrentMode()` resolves to a dark theme. Annotations stay rendered with their stored colors.

#### Annotation model

Two annotation types in v1:

- **Highlight** — a text-selected span on a page, colored, with an optional comment.
- **Sticky note** — a comment anchored to (page, x, y) coordinates, rendered as a marker icon. Click the marker to view/edit the comment.

Schema (per annotation):

```typescript
{
  id: string;                       // UUID
  type: 'highlight' | 'note';
  page: number;                     // 1-based
  color: string;                    // hex; default per-type
  comment: string;                  // optional, supports markdown + wikilinks
  created_at: number;
  updated_at: number;

  // for highlights:
  text_range?: {
    quads: Array<[number, number, number, number, number, number, number, number]>;
    // PDF text quad coords; one quad per line of the selected text
  };
  selected_text?: string;           // for reference + search

  // for sticky notes:
  position?: { x: number; y: number };  // page-relative, 0..1
}
```

#### Annotation storage — JSON sidecar per PDF

Annotations for `<root>/research/quantum-computing.pdf` live at `<root>/.hnotes/pdf-annotations/research--quantum-computing.pdf.json` — path separators converted to `--` to flatten into a single directory without nested dirs.

File shape:

```json
{
  "schema_version": 1,
  "pdf_path": "research/quantum-computing.pdf",
  "annotations": [
    /* array of annotation objects */
  ]
}
```

Atomic write via the existing `atomic_write_json` helper.

**Why JSON sidecar instead of a SQLite sidecar like §53 tasks / §51 embeddings:** annotations are _original user data_, not derived. A sidecar SQLite database would run into the same incompatibility with §54's encryption that pushed `.hnotesdb` to Decision 1's defer. A JSON file is just a file — it encrypts at rest using §54's standard file-encryption layer with zero special-casing, and a corrupted file affects one PDF's annotations rather than the workspace's entire annotation store. Phase 3 below revisits whether to ALSO expose annotations via a derived read-only `.hnotes/pdf-annotations.hnotesdb` sidecar for `dbquery` consumption — the JSON files would remain the source of truth.

#### Wikilink integration

Extend the existing wikilink format to support PDFs and annotation deep-links. Three new forms (all valid):

| Form                                             | Resolves to                                                  |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `[[research/quantum-computing.pdf]]`             | Opens the PDF in `PdfViewer`                                 |
| `[[research/quantum-computing.pdf#page=5]]`      | Opens the PDF, scrolls to page 5                             |
| `[[research/quantum-computing.pdf#anno=abc123]]` | Opens the PDF, scrolls to and highlights annotation `abc123` |

Implementation touches:

- `WikilinkItemKind` adds `'pdf'`.
- `wikilinkResolver.ts:resolveWikilink` parses the fragment (`#page=N` or `#anno=ID`) and returns it as part of the resolution.
- `router.svelte.ts:navigateToPdf(path, fragment?)` opens the tab with deep-link state.
- The annotation `comment` field is markdown, so annotations can link back to notes via wikilinks (`see [[my-notes-on-this-paper]]`).

This makes PDF passages addressable from notes and notes addressable from annotations — the bidirectional linking that makes a PKM coherent.

#### Slash command

- `/pdf` — opens a file-tree picker scoped to `.pdf` files, inserts the wikilink at the cursor. Same pattern as the existing `/image` command and the `WikilinkMenu` autocomplete.

#### Search integration (Phase 3 — deferred)

PDF text content is not searched in Phase 1 — Tantivy stays markdown-only. Phase 3 considers text extraction via a Rust PDF parser (`pdf-extract` crate or `pdfium-render`) at indexing time, feeding extracted text into the existing search index. Constraints:

- Scanned PDFs (image-only, no embedded text) need OCR — out of scope.
- Encrypted PDFs (password-protected) — surface a clear error, don't try to extract.
- Indexing time grows with PDF size; defer to Phase 3 when there's a concrete user pain point.

Annotations' `selected_text` and `comment` fields ARE indexed in Phase 2, so users find their highlights via search even before full PDF text indexing lands.

#### What changes — code surface

| Layer             | What                                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **New file kind** | `FileNode.is_pdf` flag (`src/storage/types.rs`), tree builder recognizes `.pdf` (`src/storage/tree.rs`).                                |
| **New AppView**   | `'pdf'` added to the union (`src/stores/router.svelte.ts`).                                                                             |
| **New route**     | `/pdfs/<path>` URL pattern; `navigateToPdf`, `getCurrentPdfPath`.                                                                       |
| **New component** | `PdfViewer.svelte` lazy-loaded in `AppShell.svelte` switch.                                                                             |
| **New store**     | `pdfViewer.svelte.ts` — current page, zoom, annotation selection, annotations cache for the active PDF.                                 |
| **New util**      | `pdfAnnotations.ts` — load/save JSON sidecar via the existing assets/file-IO; coordinate conversion helpers.                            |
| **Wikilink kind** | `WikilinkItemKind` += `'pdf'`; fragment parsing in `wikilinkResolver.ts`.                                                               |
| **Slash command** | `/pdf` entry in `SLASH_COMMANDS`.                                                                                                       |
| **Tab kind**      | `tabs.svelte.ts:tabKind` recognizes `.pdf` and returns `'pdf'`.                                                                         |
| **TabBar icon**   | New PDF type-icon in `fileNodeKind()`.                                                                                                  |
| **Dependency**    | `pdfjs-dist` in `frontend/package.json`.                                                                                                |
| **Backend**       | Nothing new — existing `GET /api/v1/assets/*path` serves bytes for any file; existing read/write helpers handle the JSON sidecar files. |
| **Tests**         | `PdfViewer.test.ts`, `pdfAnnotations.test.ts` (logic only — the canvas rendering itself isn't unit-tested).                             |

Notably small backend footprint — the heavy lifting is frontend (PDF.js + annotation overlay).

#### Phasing

- **Phase 1 — View.** PDFs become a first-class file kind. PDF.js viewer with page nav + zoom. Wikilink `[[file.pdf]]` opens the viewer. No annotation surface yet. `pdfViewer.svelte.ts` store + `PdfViewer.svelte` component + AppView/route/tab integration + file-tree icon.
- **Phase 2 — Annotate.** Highlight + sticky note tools, annotation sidebar (left rail listing all annotations on the open PDF), JSON sidecar persistence, `#page=` and `#anno=` wikilink deep-links, `/pdf` slash command, annotations' `comment` field rendered as markdown with wikilinks. Annotation text indexed by Tantivy.
- **Phase 3 — PDF text search + dbquery surfacing.** PDF text extraction at indexing time so the full PDF body is searchable, not just the annotations. Optional derived `.hnotes/pdf-annotations.hnotesdb` SQLite view rebuilt from the JSON sidecars on workspace open so users can `dbquery` across their highlight library ("all my highlights tagged `#claim` from PDFs in `research/`").

#### Interaction with §54 (encryption)

PDFs are file content; the annotation JSON sidecars are file content. Both encrypt at rest via §54's standard file-encryption layer — no special handling needed (this is exactly why the JSON-sidecar choice over SQLite was made). PDF.js loads the decrypted PDF bytes the same way the rest of the app loads any other file. Encrypted workspaces support PDFs in v1 without restriction.

#### Decisions (signed off 2026-06-20)

1. **PDF.js bundle inclusion — Decision: (B) bundle into main JS.** PDF open is instant from the first click, no lazy-load delay. Initial app load grows by ~2MB gzipped. Rationale: PDFs are a first-class file kind, not a rarely-used feature; treating them as bundle-tax-worthy aligns with how they're being positioned. Also avoids the per-PDF-open latency that would otherwise show up on lower-bandwidth connections.

2. **Sticky note styling — Decision: marker icon.** Small floating badge anchored to position; click opens a popover with the comment. Keeps the page chrome-free unless the user engages with the marker. Matches the convention in Apple Preview, Adobe Acrobat, and most other PDF viewers, so muscle memory transfers.

#### Not in scope (v1)

- Modifying the PDF bytes (annotations are sidecar only).
- Freehand drawing / pen annotations.
- Underline, strikethrough, callout shapes — just highlight + sticky in v1.
- EPUB / MOBI / DOCX / other document formats (PDF only).
- OCR for scanned PDFs.
- PDF form filling, signing, redaction.
- Password-protected / encrypted PDFs — surface a clear error, don't try to decrypt.
- Cross-workspace annotation queries.
- Annotation export to a note (Phase 2 has the sidebar; manual copy-paste is the v1 path. Templated export to a markdown note is a nice Phase 3 follow-on).
- Annotation graph view (visualizing annotation-to-note links).
- PDF.js full-text search (its own internal search) — defer to Phase 3's Tantivy integration.

### 56. Web Clipper (Plugin) — ✅ Phase 1 Shipped (v0.28.3)

Ship a web clipper as a hnotes plugin plus a companion browser extension. User clicks the extension icon (or right-clicks a page selection); the extension converts the page to clean Markdown, POSTs it to the hnotes backend with the user's API key; a plugin endpoint receives the payload and writes a note in a configured folder. No new file kind, no new core feature — just a small consumer of the existing plugin runtime and API-key auth.

**Phase 1 status**: shipped as of v0.28.3. See `documentation/web_clipper.md` for the user guide and `goals/archived/56-web-clipper.md` for the implementation summary. Phase 2 (duplicate detection, image handling) and Phase 3 (store distribution, clip-with-preview) remain in the "Out of Scope" list below.

#### Guiding principle: this is a plugin, not a core feature

The web clipper is the first plugin shipped from the hnotes project itself rather than from a third party (the existing `moonraker-sync-plugin/` is project-scoped but vertical to a specific user need). The spec deliberately keeps it as a plugin to:

- Validate the plugin system can host a non-trivial, first-party use case end-to-end.
- Keep web-specific concerns (HTML parsing, browser-side JS, extension distribution) out of the core hnotes codebase.
- Let users disable / uninstall / replace it without touching core (a user who prefers a different web clipper can ship their own plugin).

Core hnotes gets a single piece of new surface area — see "Core changes required" below — and the rest is plugin code + a browser extension.

#### Architecture

Three artifacts, each shipped independently:

```
┌──────────────────┐       ┌────────────────────────┐       ┌───────────────────┐
│ Browser ext      │       │ hnotes backend         │       │ Web Clipper       │
│ (Chrome/Firefox) │──HTTP─▶│ /api/v1/plugins/web-  │──WASM─▶│ plugin (WASM)     │
│ HTML → Markdown  │       │  clipper/clip          │       │ hnotes_write_note │
└──────────────────┘       └────────────────────────┘       └───────────────────┘
   captures + cleans         existing endpoint                 existing host fn
                             dispatch + API key auth           (WriteNotes perm)
```

The HTML→Markdown conversion happens **in the browser extension**, not in the WASM plugin or in the backend. Three reasons:

1. The browser already has the DOM rendered; reaching for it server-side means re-parsing.
2. Mature in-browser libraries exist (`@mozilla/readability` for main-content extraction, `turndown` for HTML→MD).
3. Keeps the plugin's WASM module tiny — it's essentially `read request body → write note`.

#### Component 1 — The browser extension (`web-clipper-extension/`)

New top-level directory at the project root (sibling to `moonraker-sync-plugin/`). Manifest V3 extension, works in Chrome + Firefox + Edge via the WebExtensions API.

- **Popup UI** (action click) — three buttons:
  - "Clip article" — runs Readability against the current tab's DOM, extracts the main article body, converts via Turndown, sends.
  - "Clip selection" — disabled unless there's a text selection; sends just the selected text (still HTML→MD'd, so formatting is preserved).
  - "Clip full page" — sends the entire `<body>` HTML, converted. Last resort; usually article mode is what users want.
- **Context menu** — right-click a selection → "Clip selection to hnotes" (same as the popup button, one click less).
- **Settings page** — three fields:
  - `hnotes endpoint URL` (e.g. `https://hnotes.example.com` or `http://localhost:9080` for self-hosters)
  - `API key` (Bearer token; user creates one in Settings → API Keys with Write permission and pastes here)
  - `Default tags` (comma-separated; applied to every clip)
- **Storage**: extension uses `browser.storage.local` for the settings.
- **Build**: TypeScript + Vite, output to `web-clipper-extension/dist/` as the unpacked extension dir. CI step packages into `.zip` (Chrome) and `.xpi` (Firefox) for release.

#### Component 2 — The plugin (`plugins/web-clipper/`)

Standard hnotes plugin layout (per the existing `src/plugins/manifest.rs` schema). Lives at `plugins/web-clipper/` at the project root.

- **Manifest** (`manifest.json`):
  - `id`: `"web-clipper"`
  - `name`, `version`, `author`
  - `permissions`: `["WriteNotes"]` (only permission needed)
  - `server`: `{ wasm: "web-clipper.wasm", endpoints: ["POST /clip"] }`
  - `settings`: see below
- **Endpoint**: `POST /clip` (resolved at runtime to `/api/v1/plugins/web-clipper/clip`). The dispatch handler accepts `?root=<absolute-path>` (headless) OR `?workspace=<uuid>` (the extension's flow; the backend resolves the UUID via `WorkspaceManager`). Request body shape:
  ```json
  {
    "title": "Article title",
    "url": "https://example.com/article",
    "markdown": "...converted markdown body...",
    "selection": null,
    "clipped_at": "2026-06-20T15:30:00Z",
    "tags": ["research", "ai"],
    "workspace": "Clippings"
  }
  ```
  `workspace` is the folder prefix (set by the extension's "Subfolder" Options field). When empty, the note lands at the workspace root with just the filename. The hnotes workspace itself is resolved by the dispatcher before the WASM module is invoked — the plugin never sees absolute paths.
- **Settings** (per the existing `PluginSettingDef` schema) — 5 settings shipped in Phase 1:
  - `filename_template` (string, default `"{date}-{slug}.md"`) — tokens: `{date}` = YYYY-MM-DD, `{datetime}` = ISO, `{slug}` from title, `{domain}` from URL.
  - `default_tags` (string, comma-separated, default empty) — merged with the request's `tags` list.
  - `add_url_to_frontmatter` (boolean, default `true`).
  - `add_clipped_at_to_frontmatter` (boolean, default `true`).
  - `add_selection_as_quote` (boolean, default `true`) — when `selection` is set, prepend the quoted selection above the body.
  - **Note**: the original `target_folder` setting was dropped during Phase 1 dev. The folder prefix now comes from the request body's `workspace` field, configured in the extension's "Subfolder" Options input. This keeps folder config in one place (the extension), avoiding dual-config drift.
- **Plugin code**: written in Rust, compiled to WASM via the existing plugin SDK pattern (see `moonraker-sync-plugin/server/` for the reference shape). Pseudocode:
  ```
  on POST /clip:
    body = hnotes_get_request_body()
    parsed = serde_json::from_slice(body)
    settings = load_settings()
    note_path = render_filename(settings.filename_template, parsed)
    frontmatter = build_frontmatter(parsed, settings)
    content = frontmatter + (maybe quoted selection) + parsed.markdown
    hnotes_write_note(note_path, content)
    return 201 { "path": note_path }
  ```
- **Duplicate detection (Phase 2)**: if a previously clipped note exists for the same URL (look up via the existing tag/search index for an `url:` frontmatter key match), surface options: append, replace, skip, or create-new-with-suffix. Plugin returns a `409 Conflict` with the existing path so the extension can prompt.

#### Component 3 — Core hnotes changes (minimal)

The plugin runtime + endpoint dispatch + API-key auth already cover most of what's needed. The one core change:

- **CORS for browser extensions.** Phase 1 ships with **option A from Open Question 2**: a dedicated `cors_extension_ids: Vec<String>` config field that auto-builds `chrome-extension://<id>` and `moz-extension://<uuid>` origins and appends them to the CORS allowlist. Self-hosters list their extension IDs in `config.yaml`; the backend does the string construction. Default empty list. Env var `HNOTES_CORS_EXTENSION_IDS` (comma-separated) overrides the config file. Wildcard mode (`cors_origins: ["*"]`) still works and bypasses the per-id logic. The browser extension's Options page can also drive this from a "copy extension ID" button, but the field itself is server-side.

That's it. No new plugin permission, no new host function, no new auth flow. The plugin's `WriteNotes` permission covers it; the API key gates access.

#### Authentication flow

1. User opens hnotes → Settings → API Keys → creates a new key with Write permission, labeled "Web Clipper". Copies the raw key (shown once).
2. User installs the browser extension, opens its settings, pastes the hnotes endpoint URL + the API key.
3. Extension POSTs to `/api/v1/plugins/web-clipper/clip` with `Authorization: Bearer <key>`.
4. The existing `auth_middleware` validates the key, checks permission (Write), invokes the plugin.

If the key is revoked from hnotes, the next clip attempt 401s and the extension surfaces "API key rejected — re-authenticate in extension settings."

#### Distribution

- **Plugin**: shipped in-tree at `plugins/web-clipper/`. Built into a `.zip` by CI alongside the existing moonraker plugin. Users install via Settings → Plugins → upload, same as any other plugin. Eventually published to a plugin registry (future work, not v1).
- **Extension**: built into `.zip` (Chrome) and `.xpi` (Firefox) by CI, attached to GitHub releases. Phase 1 ships only as a sideloaded extension (load unpacked / install from file). Phase 2 publishes to Chrome Web Store + Firefox Add-ons for one-click install — see Open Question 1 below.

#### Phasing

- **Phase 1 — End-to-end clip-to-note.** ✅ **Shipped as of v0.28.3**
  - Plugin: manifest, WASM module, 5 settings (no `target_folder` — folder is the body `workspace` field), `POST /clip` endpoint, basic filename templating, frontmatter injection, workspace routing via `?workspace=<uuid>`.
  - Extension: popup with all three modes (article / selection / full page), context menu for selection, settings page with workspace dropdown + subfolder field, build pipeline. Sideloaded distribution only.
  - Core: `cors_extension_ids` config field + auto CORS origin construction.
  - Categorized `ClipError` for the popup (network / config / server / unknown) with persistent multi-line messages and "Open Options" link.
  - Docs: `documentation/web_clipper.md` getting-started page covering API-key + extension-install dance + CORS + workspace routing.
- **Phase 2 — Polish + duplicate detection.**
  - Plugin: duplicate detection (URL match against existing notes' frontmatter), 409 response shape, settings for default conflict behavior.
  - Extension: shows toast on success/failure, retries on transient errors, surfaces the duplicate-detected dialog with the user's chosen options.
  - Image handling: extension downloads referenced images and includes them as multipart parts; plugin saves them to `.assets/clippings/` and rewrites image URLs in the markdown. (Settings toggle: `download_images` default `true`.)
  - Real Readability + Turndown in the extension via a content-script migration (replace the current `body.innerText` fallback).
- **Phase 3 — Store distribution + nice-to-haves.**
  - Publish to Chrome Web Store + Firefox Add-ons.
  - Add a "Clip with preview" mode — extension opens a popup with the converted markdown shown editable before sending.
  - Optional: PDF clipping for PDF URLs (saves the PDF + creates a stub note linking to it; pairs with §55).

#### Open questions (resolved before Phase 1)

1. **Extension distribution.** ✅ **Resolved (Option A)**: Sideload-only in Phase 1, store in Phase 3. Lower friction to ship — store reviews can take days. Self-hosters already comfortable installing unpacked extensions. Phase 3 publishes for casual users.
2. **CORS DX.** ✅ **Resolved (Option A)**: `cors_extension_ids: []` config field added (see Core changes above). Self-hoster lists Chrome extension IDs and Firefox UUIDs; backend auto-builds the right `chrome-extension://...` / `moz-extension://...` origins. Less footgun-prone than asking users to construct the right origin strings.
3. **Plugin storage of "already clipped URLs" for duplicate detection.** ⏸ **Deferred to Phase 2**. Phase 1 ships without duplicate detection. Phase 2 will implement the frontmatter-walk approach (option A) — `(A) Walk the frontmatter` via the existing tag/search index (`url:` key match). No new plugin state. Slow on huge workspaces.

#### Interaction with §54 (encryption)

Notes the plugin writes are just `.md` files — they encrypt at rest via §54's standard layer with zero plugin-side change. The plugin endpoint runs inside the WASM sandbox, which receives the decrypted note bytes via `hnotes_write_note` host function. The encryption boundary stays in core hnotes; the plugin never sees keys or ciphertext.

If Open Question 3 lands as (B) (SQLite sidecar for duplicate detection), that sidecar inherits the same `.hnotesdb` problem as §54 Decision 1 — would block the web-clipper plugin in encrypted workspaces. Another reason to prefer (A) for v1.

#### Not in scope (v1)

- Plugin marketplace / registry (Phase 3+).
- Mobile browser extension (Safari iOS, Chrome Android).
- Bookmarklet alternative for browsers without extension support.
- Multi-account / multi-workspace clip targeting (extension talks to one hnotes endpoint, one API key, one workspace at a time).
- Highlight-only clipping (clipping a selection AS a highlight on a stored web archive — that's a much bigger feature, basically a web-archive-with-annotations product).
- Offline queue in the extension (if the backend is unreachable, the clip fails — no retry queue).
- Sync of extension settings across browsers (relies on the user setting up each browser independently).
- Web archive snapshots (saving the full HTML + assets as a self-contained archive — out of scope; this is a Markdown-converting clipper).
- AI summarization of the clip on save (would require AI; could be a future plugin layered on top of this one).

### 57. Spaced-Repetition Flashcards (Plugin)

Ship a spaced-repetition (SRS) review system as a hnotes plugin. Users mark passages inside notes as flashcards using inline cloze syntax (`{{c::deletion}}`) or explicit `flashcard` fenced blocks. The plugin extracts cards on note save, schedules them via the SM-2 algorithm, and exposes a review panel via a `/review` slash command. Per-card review state is stored in JSON sidecars per source note. The notes themselves stay authoritative — cards regenerate automatically when the source markdown changes.

#### Guiding principle: notes-first SRS, not a separate flashcard database

Unlike Anki where the flashcard _is_ the unit of content, hnotes SRS treats flashcards as a derived projection of notes. Three consequences:

- The card source lives inside the writing flow — you don't switch apps to author cards, you mark them as you take notes.
- A card's content (front/back text) is _always_ sourced from the note. Edit the note, the card re-extracts.
- Per-card SRS state (interval, ease, due date, repetition count) is sidecar — these change on every review, the source note stays untouched.

This is the second plugin from the project itself (after §56 web clipper), and validates that the plugin system can host a feature with its own non-trivial UI — not just an HTTP endpoint with an external client.

#### Architecture

Three artifacts, all in-tree under `plugins/flashcards/`:

```
┌──────────────────────────┐          ┌─────────────────────────┐
│ Plugin client JS         │──HTTP───▶│ Plugin WASM             │
│ (loaded by hnotes via    │          │ /due, /review, /cards   │
│  the existing            │          │                         │
│  pluginLoader)           │          │ extracts cards from MD, │
│ renders review modal     │          │ runs SM-2, persists     │
│ via the /review slash    │          │ JSON sidecars           │
│ command                  │          │                         │
└──────────────────────────┘          └─────────────────────────┘
```

- **Plugin client JS** — loaded by hnotes's existing `pluginLoader` (`@utils/pluginLoader.ts`). Registers the `/review` slash command. When invoked, it opens a review modal that fetches due cards from the plugin's WASM endpoint, walks the user through them, and POSTs ratings back.
- **Plugin WASM (Rust)** — declares `ReadNotes` + `WriteNotes` permissions. Three endpoints: `GET /due` (today's due cards), `POST /review/:card_id` (submit a rating, update SM-2 state), `GET /cards` (list all cards, for the stats / overview view). Hooks `hnotes_read_note` to pull source markdown for card extraction (lazy — only when a note is opened, not on every endpoint call); `hnotes_list_files` to walk the workspace at startup.

No browser extension, no companion artifact — entirely in-app. The plugin client JS is the UI surface.

#### Card source — two authoring formats

Both supported in v1, both round-trip through `tiptap-markdown` without modification:

##### Inline cloze (Anki-style)

```
The capital of {{c::France}} is {{c::Paris}}.
```

Each `{{c::text}}` becomes one card. The deletion text is the answer; the rest of the surrounding sentence (or paragraph, see _context window_ below) is the front.

For grouped clozes (multiple deletions revealed together as one card), use numbered tags:

```
{{c1::Paris}} is the capital of {{c1::France}}.   (one card with two reveals)
{{c1::Paris}} is the capital of {{c2::France}}.   (two separate cards)
```

##### Explicit Q/A fenced block

````
​```flashcard
Q: What is the capital of France?
A: Paris

Q: Population of France in 2024?
A: ~68 million
​```
````

Multiple Q/A pairs in one fence become multiple cards. Useful when the question doesn't naturally fit inside flowing prose.

##### Context window (cloze only)

For inline clozes, the "front" of the card is the surrounding sentence by default. Settings let users widen this to "paragraph" or narrow to "just the cloze with `...` placeholders." Recommended default: sentence — usually enough context to make the cloze meaningful without showing the whole paragraph.

#### SM-2 algorithm

Classic SM-2 (Anki's foundation pre-FSRS). Each card carries:

- `repetitions` — how many times it's been recalled successfully in a row (resets to 0 on failure).
- `ease_factor` — adjusts how quickly intervals grow. Starts at 2.5, clamped to [1.3, 2.8].
- `interval_days` — number of days between this review and the next.
- `due_date` — when the card is next eligible for review.

Rating buttons in the review UI (Anki convention):

| Button | Rating | SM-2 effect                                                                                              |
| ------ | ------ | -------------------------------------------------------------------------------------------------------- |
| Again  | 1      | Reset `repetitions` to 0, `interval_days` to 1, decrease `ease_factor` by 0.20.                          |
| Hard   | 3      | Increment `repetitions`, `interval_days = previous * 1.2`, decrease `ease_factor` by 0.15.               |
| Good   | 4      | Increment `repetitions`, `interval_days = previous * ease_factor` (standard SM-2 step).                  |
| Easy   | 5      | Increment `repetitions`, `interval_days = previous * ease_factor * 1.3`, increase `ease_factor` by 0.15. |

SM-2 is well-documented (and 30+ years old) — the implementation is ~50 lines of Rust. Not specifying every numerical detail here; the plugin source is the authoritative reference.

#### Per-card storage — JSON sidecar per source note

Card SRS state lives at `<root>/.hnotes/flashcards/<note-path-flattened>.json` — same pattern as §55 PDF annotations.

```json
{
  "schema_version": 1,
  "source_path": "geography/france.md",
  "cards": [
    {
      "id": "f3a8b2c1",
      "source_line": 15,
      "kind": "cloze",
      "cloze_group": "c1",
      "front_hash": "ab12cd34...",
      "interval_days": 7,
      "ease_factor": 2.3,
      "repetitions": 3,
      "due_date": "2026-06-28",
      "created_at": 1719000000,
      "last_reviewed_at": 1719864000
    }
  ]
}
```

Notes:

- `front_hash` is a hash of the rendered front content — used to detect when the source note edits invalidated the card. If the hash changes on re-extraction, the card is treated as edited (interval preserved, but a small `edited_at` is recorded).
- The card's `front` / `back` text is NOT stored in the sidecar — it's always re-rendered from the source note. The sidecar only holds SRS state.
- **Why JSON sidecar, not SQLite**: same reasoning as §55. SRS state is original user data (the only record of "you've reviewed this card 3 times"), not derived. SQLite would inherit §54 Decision 1's encryption issue; JSON files encrypt at rest via §54's standard layer with zero special-casing.

#### Plugin extraction lifecycle

The plugin's WASM module re-extracts cards from a note in two situations:

1. **On note save** — hooked via the existing note-CRUD pipeline (same hook point that the tag index, search index, and §53 tasks would use). On save, the plugin re-parses the note for cloze + flashcard fences, diffs against the existing sidecar, upserts new cards (with fresh SM-2 state), removes cards whose source disappeared, and preserves SM-2 state for unchanged cards (matched by `source_line` + `front_hash`).
2. **On `GET /due`** — when the review panel fetches due cards, the plugin walks all sidecar files, filters to `due_date <= today`, joins with source-note re-rendering for the live `front` / `back` text.

For a workspace of ~1000 notes with sidecars, walking all JSONs is single-digit milliseconds — no perf concern at any realistic scale.

#### Review UI — plugin client JS

The plugin ships a client JS module loaded via the existing pluginLoader. It:

- **Registers the `/review` slash command** with the editor (via the plugin slash command system).
- **Opens a modal** (using hnotes's existing modal infrastructure — the plugin client JS API exposes modal mounting hooks; the modal is a plain DOM render, not a Svelte component, to keep the plugin's bundle small).
- **Review flow**: shows the front, click "Show answer", then the four rating buttons. Submits to `POST /review/:card_id`, advances to the next due card. Closes when the queue is empty.
- **Keyboard shortcuts**: Space = show answer, 1/2/3/4 = rate, Esc = close.
- **Stats view** (Phase 2): a small sidebar in the modal showing today's review count, current streak, total cards, percent due.

The modal is intentionally minimal — no theming choices, no card-styling DSL. The card front and back are rendered markdown (via the same `marked` pipeline `NoteViewer` uses, exposed to plugin client JS as a utility).

#### Settings

Per-workspace settings exposed via the existing plugin settings system:

- `context_window` — `"sentence"` (default) / `"paragraph"` / `"cloze_only"` — controls how much surrounding text accompanies a cloze.
- `daily_review_limit` — int (default 50) — max cards per review session; rest carry over to next day.
- `new_cards_per_day` — int (default 10) — pace at which freshly added cards enter the review queue (rest stay pending).
- `review_order` — `"due_first"` (default) / `"random"` / `"shortest_interval_first"`.

#### Wikilink integration (Phase 2)

After a review session, a wikilink to the source note's section makes "go back to where this card came from" natural:

```
[[geography/france#L15]]    (line-anchored wikilink to a note)
```

Generic — works for any wikilink with a line anchor, not just flashcards. The review modal shows a "Go to source" button on each card that uses this format.

#### Phasing

- **Phase 1 — End-to-end review.**
  - WASM plugin: card extraction (both cloze and fence syntax), SM-2 algorithm, JSON sidecar persistence, `/due` + `/review/:id` endpoints, note-CRUD hook for incremental updates.
  - Plugin client JS: `/review` slash command, modal with show-answer + 4-button rating + keyboard shortcuts.
  - Settings: four core settings above.
- **Phase 2 — Polish + stats.**
  - Stats view in the modal (today's reviews, streak, due count).
  - "Go to source" button using line-anchored wikilinks.
  - Filtering: review only cards from a specific folder or tag (settings + UI dropdown in the review modal).
  - Suspend / bury cards (manual `suspended_until` field; settings to hide from review queue).
- **Phase 3 — Card editor + dataviz.**
  - In-editor preview: hover a cloze in the editor, see "Card preview" tooltip showing the front+back as it would render in review.
  - Dataviz examples: review-history line chart, retention-rate by tag, due-cards-per-day bar chart (using the existing dataviz infrastructure over a derived in-memory view of the sidecars).
  - Optional: SM-2 → FSRS upgrade. FSRS is the modern algorithm Anki shipped. Pure-Rust implementations exist. Spec defers because SM-2 is simpler and adequate for v1.

#### Open questions (need sign-off before Phase 1)

1. **Cloze syntax choice.**
   - **(A) `{{c::text}}` + `{{c1::text}}` Anki-style** (recommend). Matches Anki, which most SRS users have seen. Numbered groups for multi-cloze-per-card.
   - **(B) `==text==` highlight-as-cloze**. Conflicts with markdown's normal highlight semantics (and the existing TipTap Highlight extension); rejected.
   - **(C) `[[?text]]`**. Reuses wikilink shape, but conflates two concepts. Rejected.
2. **Where the review UI surface lives.**
   - **(A) Slash command opens a modal** (recommend). Lightweight, ad-hoc — start a review session from any note. Doesn't need a persistent UI affordance.
   - **(B) Sidebar panel / dedicated tab**. More persistent but cluttered for users who only review occasionally.
   - **(C) Both — slash command for review, sidebar for due-count badge**. Phase 3 nice-to-have.
3. **Card front/back rendering inside the review modal.**
   - **(A) Plain markdown via the existing `marked` pipeline** (recommend). Reuses `NoteViewer`'s renderer. Supports wikilinks, math (if §52 ships), inline images, etc.
   - **(B) Custom minimal renderer**. Smaller plugin bundle but reinvents the wheel.

#### Interaction with §54 (encryption)

JSON sidecars at `.hnotes/flashcards/*.json` are ordinary files — encrypt at rest via §54's standard layer with zero plugin-side change. The plugin runs in the WASM sandbox and receives the decrypted JSON bytes via the host functions. Source notes are also encrypted via the standard layer; `hnotes_read_note` returns decrypted bytes. The encryption boundary stays in core; the plugin never sees keys or ciphertext.

#### Interaction with §53 (task aggregation)

Conceptually parallel — both feature a derived view over markdown content. They don't interact technically, but the design _patterns_ match (sidecar storage, hook into note-CRUD for incremental updates, walk-the-files for query). Worth noting only because the two combined establish the shape future plugins should follow: derived data lives in `.hnotes/`, source-of-truth is the markdown, no rebuilds from scratch on session start (per-note JSON or per-workspace SQLite — the latter only when the data is truly derived, not authoritative).

#### Not in scope (v1)

- FSRS algorithm (SM-2 only; FSRS as a Phase 3+ swap).
- Shared / cross-workspace deck syncing.
- Audio / image-based card faces beyond what markdown's `![]()` syntax already supports.
- Multi-line cloze (cloze across paragraph boundaries — keep clozes within one sentence).
- Card editing inside the review modal (the source note IS the editor; click "Go to source" in Phase 2 to edit).
- Export to Anki `.apkg` format (would require Anki's serialization spec; treat as a future plugin).
- Import from Anki `.apkg` (same — Anki migration as a separate utility).
- Card history charts in v1 (Phase 3 via dataviz).
- LLM-generated cards from notes (future plugin layered on top — requires AI per §51's "AI is optional" principle).
- Tag-based deck construction in v1 (Phase 2 adds filtering).
- "Hard" rating customization (the four ratings + their SM-2 mapping are fixed in v1).

---

## Status Summary

| Phase            | Status         |
| ---------------- | -------------- |
| Phase 1 (MVP)    | ✅ Shipped     |
| Phase 2 (Middle) | ✅ Complete    |
| Phase 3 (Full)   | ✅ Complete    |
| Phase 5          | ✅ Complete    |
| Phase 6 (This)   | 🔄 In Progress |

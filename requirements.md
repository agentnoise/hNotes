# hnotes — Requirements (Phase 6)

> **Historical (frozen 2026-12-20).** These are the original specs for §33–§70, kept for the design reasoning. They are not kept up to date: some status markers are out of date (§62 git, §69 and §70 all shipped later), and nothing after §70 is here. What's shipped and planned lives in the hnotes workspace: `Projects/Active/hnotes/Plan.md` and `Log.md`; the code and `context.md` describe what exists now.

> Phases 1–3 archived in `requirements-archive/requirements-phase1-2-3.md`.
> Phase 5 archived in `requirements-archive/requirements-phase5.md`.

## Phase 6: Dataviz, Mindmap, External API, Plugin System, Pincode Auth

### 33. Dataviz — Chart Embeds for Databases  ✅ Shipped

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

### 34. Workspace Mindmap  ❌ Removed (superseded by §66)

**Removed (frontend v0.47.0).** The radial Svelte-Flow mindmap was retired as
redundant with the §66 Global Graph View, which covers the same "see the shape
of the vault / navigate by structure" need with a richer force-directed graph.
Deleted: `mindmap.svelte.ts` store, `MindmapOverlay`/`MindmapNode` components,
`mindmapLayout` util + tests, the sidebar button, and the `@xyflow/svelte`
dependency (no longer used anywhere). Original spec preserved below for history.

A radial mindmap view of the workspace file tree enriched with backlink cross-links, always available via a toolbar button — not a file type.

- **Toolbar button**: A mindmap icon in the main toolbar opens the mindmap in a modal overlay. Shows the active workspace.
- **Radial layout**: Root node (workspace name) in the center. Top-level folders radiate outward. Files leaf from their parent folder. Backlinks appear as dashed cross-link edges between file nodes.
- **Node content**: Each file/folder node shows the file's custom icon (emoji) and a truncated name. Click a node to open that file. Double-click a folder to expand/collapse its children.
- **Backlink edges**: Files that link to each other via wikilinks have dashed connector edges, derived from the existing backlink index. Drawn in a lighter color to distinguish from tree edges.
- **Svelte Flow rendering**: Uses `@xyflow/svelte` (same as diagram editor). `MindmapLayout` utility computes radial positions. Custom `MindmapNode` component for compact icon+label rendering.
- **Auto-generated**: Derived from file tree + backlink index. No manual editing, no `.mindmap` file. Re-computed on open (or when tree changes while open). Ephemeral state — closed overlay discards it.
- **Interactivity**: Pan and zoom (Svelte Flow defaults). Collapse/expand subtrees. Hover to highlight backlink connections. Double-click to open file.

### 35. External API with Authentication  ✅ Shipped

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

### 36. Plugin System  ✅ Shipped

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

> **Extensions (post-v1):** §69 grows this WASM plugin surface with **richer,
> finer-grained capabilities** (plugin-private storage, scoped file access,
> server-side event hooks, mediated AI/query access, more client extension
> points) — all still host-mediated inside the sandbox, no native-code tier.
> §70 adds a **curated plugin store** for discover/install/update from a signed
> registry.

**Settings UI — PluginsSection.svelte**:

- Registered in Settings sidebar with icon `🧩`, label "Plugins", placed after API Keys.
- **Plugin list**: Each plugin card shows: name, version, description (from manifest), status badge (`Enabled` green / `Disabled` gray / `Error` red), permissions as badges (`read:notes`, `write:databases`, etc.), action buttons (Enable/Disable toggle, Settings gear if manifest declares settings, Remove with ConfirmModal).
- **Install flow**: "Install Plugin" button opens file picker (`.zip` filter). ZIP uploaded to `POST /api/v1/plugins/upload`. Backend validates manifest, extracts WASM + client JS, stores in `.plugins/<id>/`. Plugin appears as "Disabled". User clicks Enable → `PUT /api/v1/plugins/<id>/enable` → WASM loaded, client module dynamically imported and hooks registered.
- **Plugin settings**: If manifest declares `settings`, a gear icon on the card expands an inline settings panel. For v1, settings are key-value pairs persisted via `GET/PUT /api/v1/plugins/<id>/settings`. Client JS hook `registerSettingsPanel(container)` can render custom UI into the settings area.
- **State**: `plugins.svelte.ts` store manages plugin list reactively (fetch, install, enable/disable, remove, settings CRUD).
- **Error states**: Invalid ZIP → toast "Invalid plugin archive". Manifest validation fails → toast with specific error. WASM load failure → plugin shows `Error` badge with expandable error details. Missing client JS → plugin works server-side only, no UI hooks.

### 37. Pincode Authentication  ✅ Shipped
 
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

### 50. Daily Notes  ✅ Shipped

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

### 51. Semantic Search (Opt-in) — ✅ Shipped (v1)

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
  - Per-result `match_type` badge when not `hybrid` (small text label), so users see *why* a result is showing.
  - New `EmbeddingsSection.svelte` (or fold into existing `AiSection.svelte` as a subsection) with the four config fields + reindex button + progress display.
  - Empty-state hint when semantic mode is selected but no embedding model is configured: "Set an embedding model in Settings → AI → Semantic Search."
- **Privacy posture**: If a pincode is set, encrypt `.hnotes_embeddings.db` at rest using the pincode-derived key (existing `security/secret.rs` infrastructure). Decrypt on workspace activation. Embedding requests to Ollama go to a local endpoint by default; no cloud-provider data leakage unless the user explicitly configures a remote Ollama. (Anthropic for embeddings is out of scope for v1.)
- **Phasing**:
  - **Phase 1 — ✅ Shipped (backend).** `src/embeddings/` module (`chunker` /
    `storage` / `search` / `indexer` + `EmbeddingSettings`), `Provider::embed`
    (Ollama `/api/embed`; Anthropic → `ProviderError::Unsupported`),
    `AiManager::embed`, full-walk indexer, flat cosine scan. Search endpoint
    extended with `?mode=lexical|semantic|hybrid` (+ `limit`); hybrid uses RRF
    (brought forward from Phase 2 since it's cheap). New endpoints
    `GET /embeddings/status` and `POST /embeddings/reindex` (202; 409 when
    disabled). Per-result `match_type` + `chunk_snippet`. Strictly gated: OFF
    forces lexical, never errors, and semantic failures degrade to lexical.
    Curl-able; no UI yet. **Not yet wired:** incremental note-CRUD hooks and the
    SSE `/embeddings/progress` stream (both Phase 2), and at-rest encryption of
    the sidecar (privacy posture, later).
  - **Phase 2 — ✅ Shipped (except SSE progress).** Incremental note-CRUD hooks
    (debounced 300ms re-embed on save, remove/rename on delete/move — gated on
    the enabled flag, mirroring §53). Hybrid RRF already landed in Phase 1.
    `SearchPanel` mode chip (Hybrid/Semantic/Lexical, hidden when off) +
    per-result match-type badge. `EmbeddingsSection` settings UI (folded into
    `AiSection`): per-workspace toggle, endpoint/model config, Reindex action,
    index-status readout. **Progress uses status-polling** (completion detected
    via the advancing `last_reindex` timestamp); the SSE `/embeddings/progress`
    stream is **deferred** — not yet needed. End-to-end usable.
  - **Phase 3 — ✅ Shipped.** **Related notes** — `GET /embeddings/related`
    ranks other notes by cosine over the source note's stored-vector centroid
    (no embedding call); `RelatedNotesPanel` shows them as a fixed-position
    collapsible widget in the note view. **RAG chat** — `retrieve_context()`
    embeds the message and returns top-K chunk passages; the chat handler's
    `use_rag` flag folds them into the system prompt; a "Use notes" composer
    toggle drives it. Both gated on `semantic_search_enabled` and invisible
    when off.
- **Not in scope (v1)**: Cross-workspace search, approximate-NN indices (HNSW), cloud embedding providers (OpenAI / Voyage / Anthropic), automatic model upgrade migrations (changing models requires full reindex, surfaced as a confirmation in settings), embedding cache across reindexes.

### 52. KaTeX + Mermaid (replaces the diagram editor) — ✅ Shipped

**Phase 3 (remove the diagram editor) — ✅ done.** The Svelte Flow `.diagram`
surface was deleted wholesale: `src/components/diagram/`, `CreateDiagramModal`,
the diagram/diagramEdit/createDiagramModal stores, `diagramOrientation`/
`nodeEditing` utils, `api/diagrams.ts`, backend `api/diagrams.rs` + the three
`/diagrams/*` routes, the `is_diagram` `FileNode` flag + `.diagram` tree
indexing (`DIAGRAM_EXT`), the `diagram` `AppView`/router (`navigateToDiagram` et
al.), the `diagram` wikilink kind, the `/Diagram` slash command, and all related
tests/docs. **Correction to the spec's removal table:** `@xyflow/svelte` is
**kept** — it's also used by the `MindmapOverlay` (a retained feature), so the
diagram editor had no unique npm dependency to drop. Backend 952 tests + 2726
frontend tests pass; both builds clean.


**Phase 2 (Mermaid) — ✅ shipped.** A ```` ```mermaid ```` fence renders via
`MermaidEmbed.svelte` (dispatched by `CodeBlockNodeView` alongside `query`) —
`@utils/mermaidLoader.ts` lazy-`import('mermaid')`s (verified as its own
~126KB-gz chunk), renders with `securityLevel: 'strict'` (mermaid sanitizes the
SVG), debounced 250ms on edit, and re-renders on theme change (`getCurrentMode`/
`isDarkMode` → `default`/`dark`). `/Mermaid Diagram` slash command seeds a
flowchart. Source stays editable in the code block; the diagram renders below.


**Phase 1 (KaTeX) — ✅ shipped.** Decision: custom extension (not
`@aarkue/...`). `@utils/mathNodes.ts` = `MathInline` (`$…$`, inline atom) +
`MathBlock` (`$$…$$`, block atom), both round-tripping through tiptap-markdown
(markdown-it inline/block rules + `addStorage().markdown.serialize`) with input
rules (`$x$` inline, `$$` opens a block). `MathNodeView.svelte` renders via
`@utils/katexLoader.ts` (lazy `import('katex')` + CSS — verified as a separate
~78KB-gz chunk, not in the main bundle); selected → editable LaTeX field, else →
rendered. `/Math Block` slash command. Registered in `editorConfig`. *Not yet:*
math in the `renderMarkdown` pipeline (transclusion-embedded / exported notes) —
`renderMarkdown` is synchronous so it needs a sync KaTeX path; deferred. **Phase
2 (Mermaid)** and **Phase 3 (remove diagram editor)** remain.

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
  ```mermaid
  graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[Continue]
    B -->|No| D[Stop]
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

| Layer | What |
|---|---|
| Frontend components | `src/components/diagram/` directory — `DiagramEditor.svelte`, `DiagramNodeToolbar.svelte`, `RectNode.svelte`, `CircleNode.svelte`, `TriangleNode.svelte`, `StickyNode.svelte`, `ImageNode.svelte`. Also `CreateDiagramModal.svelte`. |
| Frontend stores | `src/stores/diagram.svelte.ts`, `src/stores/diagramEdit.svelte.ts`, `src/stores/createDiagramModal.svelte.ts`. |
| Frontend utils | `src/utils/diagramOrientation.ts`, `src/utils/nodeEditing.ts` (sole caller is diagram). |
| Frontend api | `src/api/diagrams.ts`. |
| Backend | `src/api/diagrams.rs` handler module; the three `/api/v1/diagrams/*` routes (`POST`, `GET *path`, `PUT *path`) in `api/mod.rs`. |
| Router | `AppView` value `'diagram'`; `/diagrams/<path>` URL pattern; `navigateToDiagram`, `getCurrentDiagramPath`. |
| Wikilinks | `WikilinkItemKind` value `'diagram'`; resolver-side handling. |
| Slash commands | `/Diagram` entry in `SLASH_COMMANDS`. |
| File-tree node-kind | `FileNode.is_diagram` flag (backend `storage/types.rs`) and the `.diagram` extension indexing in `storage/tree.rs`. |
| Dependency | `@xyflow/svelte` from `frontend/package.json`. |
| Tests | `src/components/diagram/*.test.ts`, `src/stores/diagram.test.ts`, related test fixtures. |
| Docs | All `frontend/context.md` and `backend/context.md` references to the diagram surface. |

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

### 53. Task Aggregation (query over markdown tasks) —  ✅ Shipped

**Reframed onto §67:** this spec predates §67, which deleted `dbquery` — tasks
are queried through the unified `query` fence (`from: $tasks` or
`from: .hnotes/tasks`) → `/query` → `query_database`, not a `dbquery` `-- @from`
directive. **Shipped:** `src/tasks/` (`extractor.rs` checkbox parser +
`storage.rs` `TaskIndex` over `<root>/.hnotes/tasks.hnotesdb`) — built via
`databases::sqlite::open_db` so it carries the standard `_hnotesdb_*` tables and
is queryable as a normal (non-editable) database with a fixed `tasks` table on
top. Wired into note create/update/delete/move (`reindex/remove/rename_note_tasks`
in `notes.rs`, best-effort) + a startup full-walk (rebuild if missing or
`last_full_walk` > 7 days). `$tasks` alias resolved in `post_query`. Frontend
`/tasks-open` slash command inserts a starter `query` fence. **Shipped (Phase 2):**
generic "go to source" affordance in `QueryEmbed.svelte` — any `query` result
row carrying a visible `path` column (case-insensitive) or the notes-source
hidden `_path` renders clickable (table/list/board) and calls `openTab(path)`;
when a paired `line_number` is present, `setPendingScroll(path, line)` records a
one-shot target that `NoteEditor` consumes after the doc loads to place the
cursor (pure line→ProseMirror-position mapping in `@utils/lineScroll.ts`).
Plus the `/tasks-*` starter-query family (`/tasks-open`,
`/tasks-done-this-week`, `/tasks-by-tag`, `/tasks-chart`) in
`@utils/slashCommandItems.ts`. **Deferred (Phase 3):** inline metadata
(due/priority/assignee). The `_hnotesdb_columns` table the spec said to omit is
present-but-empty (it's what makes `query_database` read the sidecar
transparently post-§67).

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

| Hook | Action |
|---|---|
| `notes::create_note` | Extract from new content, insert rows. |
| `notes::update_note` | Re-extract, upsert (delete-then-insert). |
| `notes::delete_note` | Remove rows for that path. |
| `notes::move_note` | Update `path` in-place (or remove-and-reinsert for simplicity). |
| `batch::batch_*` | Iterate the per-path hooks. |
| Startup | Full walk per workspace root if `.hnotes/tasks.hnotesdb` is missing or `last_full_walk` is older than some threshold (e.g. 7 days). |

#### `dbquery` integration

`dbquery` already routes via a `-- @from <path>` SQL-comment directive (`parseDbqueryFence` in `@utils/markdown.ts`). Two additions:

1. **Standard path**: `-- @from .hnotes/tasks` — the user references the sidecar like any other `.hnotesdb` file. Backend resolves the relative path, opens RO, runs the query.
2. **System alias**: `-- @from $tasks` (the `$` prefix marks system tables). Backend rewrites this to the actual sidecar path before opening. Same result, less ceremony.

Backend `databases/query.rs`'s `analyze_select` doesn't need to change — the query is still a single `SELECT` against the `tasks` table, the editable-detection logic correctly marks it as **not editable** (because the FROM table is `tasks`, not the bare `data` table the editor pattern expects). The frontend `DbQueryEmbed` already handles non-editable results — they render as a plain table without inline cell editors.

#### Frontend surface

No new editor UI. Existing TipTap `TaskList`/`TaskItem` extensions already render checkboxes and persist `- [ ]` / `- [x]` to markdown — that's the only authoring surface.

> **NOTE (post-§67):** `dbquery` and `DbQueryEmbed` no longer exist — they were
> replaced by the unified `query` fence + `QueryEmbed.svelte` in §67. The
> descriptions below are reframed onto that surface; see the **Phasing** section
> for the concrete, current Phase-2 spec.

What does change:

- **Slash command `/Tasks`** (✅ shipped in Phase 1) — inserts a `query` fence (a `codeBlock` with `attrs.language: 'query'`) whose body is `from: $tasks` + a `sql:` line, e.g.:
  ```query
  from: $tasks
  sql: SELECT text, path, line_number FROM tasks WHERE done = 0 ORDER BY note_modified DESC LIMIT 50
  view: table
  ```
- **"Go to source" affordance** (Phase 2 — see Phasing 2a): when a `query` result includes a `path` (+ optional `line_number`) column, `QueryEmbed.svelte` makes each row clickable → opens the source note via `openTab(path)` and scrolls to the line. Generic — works for any `query` surfacing those columns, not just tasks.
- **Slash-command starter templates** (Phase 2 — see Phasing 2b): a `/tasks-*` family — `/tasks-open`, `/tasks-done-this-week`, `/tasks-by-tag`, plus a `view: chart` completion example. Each is a `query` fence over `from: $tasks`.

#### Inline metadata (Phase 2 — out of scope for v1)

Common task formats include inline metadata: `- [ ] write spec 📅 2026-06-25 #project-X !high @max`. The extractor can be extended to parse these:

- `📅 YYYY-MM-DD` or `due:YYYY-MM-DD` → `due_date` column
- `#tag` inline → adds to the row's `tags` (alongside source-note frontmatter tags)
- `!low|!medium|!high` → `priority` column
- `@username` → `assignee` column

Decision deferred to Phase 2. v1 stores only the four columns above (text/done/path/line_number/tags-from-frontmatter) — simplest possible thing that delivers cross-note task queries.

#### Phasing

- **Phase 1 — ✅ DONE** (see the status block at the top of this section). Backend `src/tasks/`, sidecar SQLite, extractor, CRUD hooks, startup walk, `$tasks` alias in `post_query`, and the original `/Tasks` slash command (since removed in favor of the `/tasks-open` member of the `/tasks-*` family). Tasks are queried via the unified §67 `query` fence (`from: $tasks` or `from: .hnotes/tasks`), not the deleted `dbquery` surface.

- **Phase 2 — ✅ DONE.** Two independent pieces; shipped as separate commits.

  **2a — Generic "go to source" affordance in `QueryEmbed.svelte`.** Make any `query` result row clickable when it carries a source location, then open + scroll to it. Generic — benefits any query that surfaces these columns, not just tasks.
  - File: `frontend/src/components/QueryEmbed.svelte`. It already opens notes for the **notes** source via a hidden `_path` column (`pathIndex`/`openRow`). Generalize: also treat a **visible `path` column** (case-insensitive) as a navigation handle for the **database** source. Add a `lineIndex` derived from a `line_number` column.
  - Behaviour: when a `path` (or `_path`) column exists, render table rows / list items / board cards as clickable (reuse the existing `clickable`/`openRow` pattern). `openRow` → `openTab(pathValue)`. When a `line_number` is present, also place the cursor there.
  - Line scroll: `openTab(path)` (from `@stores/tabs.svelte`) opens the note; the editor (`NoteEditor.svelte`) restores cursor via `router.svelte`'s `getCursorPosition`/`saveCursorPosition` (TipTap document offset, **not** a line number). So line-scroll needs a new path: add a one-shot "pending scroll target" (e.g. a small store `pendingScroll.svelte.ts` holding `{path, line}`), set it in `openRow`, and have `NoteEditor` consume it after the doc loads — map 1-based markdown line → TipTap position (count characters/newlines up to that line, or walk ProseMirror doc nodes). If line-mapping proves fiddly, **ship click-to-open-note first** (a clean, small commit) and do line-scroll as 2a-bis. **(Shipped: click-to-open as commit 2a, line-scroll as commit 2a-bis via `@utils/lineScroll.ts`.)**
  - Tests: extend `QueryEmbed` coverage (or a small unit) asserting a db-source result with `path`/`line_number` columns yields a clickable row that calls `openTab`. Keep the existing notes click-to-open behaviour intact.

  **2b — `/tasks-*` starter-query family** in `frontend/src/utils/slashCommandItems.ts` (mirror the existing `/Tasks` item; bump the `SLASH_COMMANDS.length` assertion + `ids` checks in `slashCommandItems.test.ts` by the number added). Each inserts a `query` codeBlock (`attrs.language: 'query'`) with `from: $tasks` + a `sql:` line:
    - `/tasks-open` — `SELECT text, path, line_number FROM tasks WHERE done = 0 ORDER BY note_modified DESC LIMIT 50` (same as `/Tasks`; optional).
    - `/tasks-done-this-week` — `... WHERE done = 1 AND note_modified >= strftime('%s','now','-7 days')` (note: `note_modified` is the *source note's* mtime, a proxy for completion time — call this out; true completion timestamps need Phase 3).
    - `/tasks-by-tag` — `SELECT text, path, tags FROM tasks WHERE done = 0 ORDER BY tags` (tags is a JSON-string column; filter example: `tags LIKE '%"project-x"%'`).
    - **Chart example** — a `view: chart` query proving the §67 chart path works over the sidecar, e.g. open-vs-done counts: `from: $tasks` / `view: chart` / `chart: pie` / `x: done` / `y: count`. The §67 chart builder emits bracket-quoted logical columns (`[done]`), which SQLite reads as the literal `done` column on the fixed-schema sidecar — verify this renders.
  - Optionally add a "starter queries" section to the Tasks note in hnotes Docs.

- **Phase 3** — inline metadata (due dates, inline `#tags`, priority, assignee) per the *Inline metadata* section above: extend `src/tasks/extractor.rs` to parse `📅 YYYY-MM-DD`/`due:`, `#tag`, `!low|!medium|!high`, `@user` and add `due_date`/`priority`/`assignee` columns to the `tasks` schema in `src/tasks/storage.rs` (bump `SCHEMA_VERSION`; on a version mismatch, drop+rebuild the sidecar via `build_from_workspace_root`). Then a calendar view of upcoming due dates via a `view: chart`/timeline query, and an optional overdue-notification surface.

#### Not in scope (v1)

- Inline metadata parsing (deferred to Phase 3 above).
- Subtask hierarchy (nested `- [ ]` lines are flattened into separate rows; the `text` column doesn't preserve outline structure).
- Recurring tasks (no `- [ ] backup database (weekly)` semantics).
- Project / area groupings beyond the source-note's tags + folder path.
- Editing tasks via `dbquery` — tasks are derived data, source-of-truth is the markdown. To complete a task, the user goes to the source note.
- Cross-workspace task aggregation — same scoping rule as search and tags.
- Task reminders / notifications.
- A dedicated `TasksPanel` UI — the design intent is "tasks are notes" and the `dbquery` surface is the dashboard. If a dedicated panel ever ships, it'd just be `dbquery` under the hood.

### 54. Workspace-Scoped Encryption at Rest — DROPPED

Removed (2026-06). Encryption-at-rest and §62 Git Integration are effectively
mutually exclusive in their useful forms: server-side encryption produces
ciphertext (with a fresh per-file nonce on every write) that git can't diff,
merge, or safely push, while git's value wants plaintext. Having both encrypted
*and* synced-with-history would require E2E-encrypted git objects — explicitly
out of scope. Decision: prioritise **git versioning (§62)** and rely on OS
full-disk encryption (FileVault / BitLocker / LUKS) for the laptop-theft /
other-OS-user threats; backup-leak protection is the only gap FDE doesn't cover,
judged not worth a bespoke crypto layer. The number is kept as a tombstone so
later references don't dangle; the "Interaction with §54" notes in §55/§56/§57
were removed.

---

### 55. PDF View + Annotation — ✅ Shipped (Phases 1–2); Phase 3 (search) spec'd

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
  "annotations": [ /* array of annotation objects */ ]
}
```

Atomic write via the existing `atomic_write_json` helper.

**Why JSON sidecar instead of a SQLite sidecar like §53 tasks / §51 embeddings:** annotations are *original user data*, not derived. A JSON file is just a file — human-readable, trivially versioned by §62 git (a SQLite sidecar would be opaque binary), and a corrupted file affects one PDF's annotations rather than the workspace's entire annotation store. Phase 3 below revisits whether to ALSO expose annotations via a derived read-only `.hnotes/pdf-annotations.hnotesdb` sidecar for `dbquery` consumption — the JSON files would remain the source of truth.

#### Wikilink integration

Extend the existing wikilink format to support PDFs and annotation deep-links. Three new forms (all valid):

| Form | Resolves to |
|---|---|
| `[[research/quantum-computing.pdf]]` | Opens the PDF in `PdfViewer` |
| `[[research/quantum-computing.pdf#page=5]]` | Opens the PDF, scrolls to page 5 |
| `[[research/quantum-computing.pdf#anno=abc123]]` | Opens the PDF, scrolls to and highlights annotation `abc123` |

Implementation touches:
- `WikilinkItemKind` adds `'pdf'`.
- `wikilinkResolver.ts:resolveWikilink` parses the fragment (`#page=N` or `#anno=ID`) and returns it as part of the resolution.
- `router.svelte.ts:navigateToPdf(path, fragment?)` opens the tab with deep-link state.
- The annotation `comment` field is markdown, so annotations can link back to notes via wikilinks (`see [[my-notes-on-this-paper]]`).

This makes PDF passages addressable from notes and notes addressable from annotations — the bidirectional linking that makes a PKM coherent.

#### Slash command

- `/pdf` — opens a file-tree picker scoped to `.pdf` files, inserts the wikilink at the cursor. Same pattern as the existing `/image` command and the `WikilinkMenu` autocomplete.

#### Search integration (Phase 3 — spec)

Two PDF-derived text sources feed the existing Tantivy `SearchIndex`
(`src/search/index.rs`) as new document kinds, so PDF matches appear in the
normal search panel and deep-link into the viewer:

- **(A) Annotation text** — each annotation's `selected_text` + `comment`
  (carried over from Phase 2c; no PDF parser needed — the JSON sidecars we
  already write are the source).
- **(B) PDF body text** — text extracted from each PDF page at index time.

**Search-index changes.** The schema today is `path / title / content / tags /
modified`. Add:
- a `kind` STRING|STORED field — `"note"` (default, back-compat for existing
  docs) | `"pdf"` | `"pdf-annotation"`;
- optional `page` i64|STORED and `anno_id` STRING|STORED for PDF/annotation docs.
- `SearchResult` gains `kind`, optional `page`, optional `anno_id` so the client
  can deep-link. The Tantivy doc id/`path` for a PDF doc is the PDF's workspace
  path (so a hit resolves to the file); annotation/page specifics ride the extra
  fields.
- `build_from_workspace_roots` additionally walks (a) `.hnotes/pdf-annotations/*.json`
  → one doc per annotation, and (b) `.pdf` files → one doc per page of extracted
  body text. Incremental: the annotation `PUT` reindexes that PDF's annotation
  docs; note-CRUD hooks are unchanged. PDF body extraction runs only on the
  background full-walk / explicit reindex (it's expensive), mtime-gated so
  unchanged PDFs are skipped.

**PDF text extraction.** A Rust parser at index time — start with `pdf-extract`
(pure-Rust, no native dependency) for per-page text; `pdfium-render` is the
higher-fidelity fallback if quality is poor (adds a native lib). Runs in a
background `tokio::spawn` like the §51 embeddings walk, never on the request
path. Constraints (unchanged):
- Scanned/image-only PDFs yield no embedded text → skipped (OCR is out of scope).
- Encrypted/password-protected PDFs → skipped with a logged warning, never a
  crash.
- Indexing time grows with PDF size → background + mtime-gated.

**Search endpoint + UI.** The endpoint returns the new fields. The search panel
badges PDF-body and annotation hits and, on click, opens the PDF via the Phase-2c
deep-link machinery — a body hit → `[[pdf#page=N]]`, an annotation hit →
`[[pdf#anno=id]]` (the search store routes through `openTab` + the deep-link
signal, reusing what already works).

**Optional dbquery surface (3c).** A derived, read-only
`.hnotes/pdf-annotations.hnotesdb` SQLite view rebuilt from the JSON sidecars on
workspace open, so users can `query` across their highlight library ("all
highlights in `research/`"). The JSON files stay the source of truth.

**Phasing within Phase 3** (front-loads the cheap, high-value half):
- **3a — Annotation search.** Index the annotation sidecars + search-UI
  deep-linking. No new dependency; reuses Phase-2c infrastructure. This is the
  piece deferred out of Phase 2c.
- **3b — PDF body-text search.** Add the Rust PDF parser + background,
  mtime-gated extraction.
- **3c — (optional) dbquery `.hnotesdb`** derived view over the highlight library.

#### What changes — code surface

| Layer | What |
|---|---|
| **New file kind** | `FileNode.is_pdf` flag (`src/storage/types.rs`), tree builder recognizes `.pdf` (`src/storage/tree.rs`). |
| **New AppView** | `'pdf'` added to the union (`src/stores/router.svelte.ts`). |
| **New route** | `/pdfs/<path>` URL pattern; `navigateToPdf`, `getCurrentPdfPath`. |
| **New component** | `PdfViewer.svelte` lazy-loaded in `AppShell.svelte` switch. |
| **New store** | `pdfViewer.svelte.ts` — current page, zoom, annotation selection, annotations cache for the active PDF. |
| **New util** | `pdfAnnotations.ts` — load/save JSON sidecar via the existing assets/file-IO; coordinate conversion helpers. |
| **Wikilink kind** | `WikilinkItemKind` += `'pdf'`; fragment parsing in `wikilinkResolver.ts`. |
| **Slash command** | `/pdf` entry in `SLASH_COMMANDS`. |
| **Tab kind** | `tabs.svelte.ts:tabKind` recognizes `.pdf` and returns `'pdf'`. |
| **TabBar icon** | New PDF type-icon in `fileNodeKind()`. |
| **Dependency** | `pdfjs-dist` in `frontend/package.json`. |
| **Backend** | Nothing new — existing `GET /api/v1/assets/*path` serves bytes for any file; existing read/write helpers handle the JSON sidecar files. |
| **Tests** | `PdfViewer.test.ts`, `pdfAnnotations.test.ts` (logic only — the canvas rendering itself isn't unit-tested). |

Notably small backend footprint — the heavy lifting is frontend (PDF.js + annotation overlay).

#### Phasing

- **Phase 1 — View. ✅ Shipped.** `.pdf` is a first-class file kind
  (`FileNode.is_pdf`, tree recognizes `.pdf`), `'pdf'` AppView + `/pdfs/<path>`
  route + `navigateToPdf`/`getCurrentPdfPath`, `tabKind`→`'pdf'`, file-tree icon
  (`file` glyph). `PdfViewer.svelte` renders with PDF.js (`pdfjs-dist`):
  single-page canvas render, prev/next/jump nav, fit-width/fit-page/manual
  zoom, keyboard (←/→ pages, +/− zoom), password-protected PDFs surface a clear
  error. Wikilink `[[file.pdf]]` opens the viewer via the existing
  openTab→extension-routing path (no resolver change). Backend footprint: just
  the `is_pdf` flag — the existing `/api/v1/assets/*` serves the bytes.
  **Deviations from spec, deliberate:** (a) `PdfViewer` is **code-split**
  (lazy-loaded on first PDF open) rather than bundled into the main JS — keeps
  the initial bundle lean at the cost of a one-time ~400KB+worker load; matches
  the spec's own "PdfViewer can be code-split" note over Decision 1. (b) Viewer
  state (page/zoom) is **component-local, keyed per PDF path**, not a global
  `pdfViewer.svelte.ts` store — that store is introduced in Phase 2 when
  annotations need shared state. (c) The `/pdf` slash command and the
  `#page=`/`#anno=` wikilink deep-links are Phase 2 (as specced).
- **Phase 2 — Annotate. 🔶 Phase 2a shipped (sticky notes).** Delivered: the
  **annotation data model + JSON sidecar persistence** — dedicated backend
  endpoints `GET|PUT /api/v1/pdf-annotations?root=&pdf=` (`src/api/pdf_annotations.rs`)
  writing `<root>/.hnotes/pdf-annotations/<flattened>.json` via `atomic_write_json`
  (the spec's "no new backend / assets serves bytes" assumption was wrong — the
  assets endpoint is image+pdf read-only, so a real endpoint was needed);
  `pdfViewer.svelte.ts` store (annotations cache, active tool, selection,
  debounced whole-doc save); `pdfAnnotations.ts` API client; **sticky-note tool**
  (click the page to drop a marker at a page-relative 0..1 position), marker
  overlay, an **edit popover** (comment textarea + color swatches + delete), and
  the **annotation sidebar** (left rail listing all annotations, click to jump).
  Fit-page is now the default zoom.
  **Phase 2b shipped (highlights):** a selectable **PDF.js text layer** over the
  canvas (spans get %-positions + `--scale-factor` font sizing), a **highlight
  tool** that turns a text selection into a highlight — stored as page-normalized
  rects `[x0,y0,x1,y1]` (0..1, one per line, zoom-independent) in
  `text_range.rects` — rendered as `mix-blend-mode: multiply` overlay rects,
  clickable to open the same edit popover (comment/color/delete, plus the quoted
  `selected_text`). Layering: canvas → text layer (selectable) → annotation
  layer (`pointer-events:none`, children opt back in; a click-catcher mounts only
  in note mode so text stays selectable otherwise).
  **Phase 2c (partial) shipped:** **wikilink deep-links** — `[[file.pdf#page=N]]`
  and `[[file.pdf#anno=ID]]` resolve (fragment parsed in `wikilinkResolver`) and
  drive a reactive deep-link signal the viewer consumes (jump to page / select
  the annotation, applied once annotations load); a **"copy link" button** on the
  annotation popover writes `[[pdf#anno=id]]` to the clipboard (the creation
  affordance); and annotation **comments render as markdown with clickable
  `[[wikilinks]]`** (read-only preview under the editor, links open in-app).
  Also shipped: the **`/pdf` slash command** — a filterable PDF picker
  (`PdfPickerModal`) that inserts a `[[path]]` wikilink.
  **Still pending (2c):** Tantivy-indexing annotation text (`selected_text` +
  `comment`) so highlights/notes are findable in search — a real search-index
  change (schema + build walk of the annotation sidecars + endpoint + search-UI
  handling to open the PDF at the annotation); best folded into the Phase 3
  search-integration work.
- **Phase 3 — PDF search integration (spec'd, not started).** Make PDF content
  findable in the normal search panel and deep-link hits into the viewer. See
  "Search integration (Phase 3 — spec)" above for the design. Phased:
  **3a** annotation-text search (indexes the JSON sidecars + search-UI
  deep-linking — the piece deferred out of 2c; no new dependency);
  **3b** PDF body-text extraction (`pdf-extract`/`pdfium-render`, background +
  mtime-gated); **3c** optional derived `.hnotes/pdf-annotations.hnotesdb` for
  `query` over the highlight library. Best done as one focused search pass.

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

**Phase 1 status**: shipped as of v0.28.3. See "Web clipper" in hnotes Docs for the user guide and `goals/archived/56-web-clipper.md` for the implementation summary. Phase 2 (duplicate detection, image handling) and Phase 3 (store distribution, clip-with-preview) remain in the "Out of Scope" list below.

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
  `workspace` is the folder prefix (set by the extension's "Subfolder" Options field). When empty, the note lands at the workspace root with just the filename. The hnotes workspace itself is resolved by the dispatcher before the WASM module is invoked -- the plugin never sees absolute paths.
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
  - Docs: "Web clipper" note in hnotes Docs, a getting-started page covering API-key + extension-install dance + CORS + workspace routing.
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
3. **Plugin storage of "already clipped URLs" for duplicate detection.** ⏏ **Deferred to Phase 2**. Phase 1 ships without duplicate detection. Phase 2 will implement the frontmatter-walk approach (option A) — `(A) Walk the frontmatter` via the existing tag/search index (`url:` key match). No new plugin state. Slow on huge workspaces.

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

Ship a spaced-repetition (SRS) review system as a hnotes plugin. Users mark passages inside notes as flashcards using inline cloze syntax (`{{c::deletion}}`) or explicit ```flashcard``` fenced blocks. The plugin extracts cards on note save, schedules them via the SM-2 algorithm, and exposes a review panel via a `/review` slash command. Per-card review state is stored in JSON sidecars per source note. The notes themselves stay authoritative — cards regenerate automatically when the source markdown changes.

#### Guiding principle: notes-first SRS, not a separate flashcard database

Unlike Anki where the flashcard *is* the unit of content, hnotes SRS treats flashcards as a derived projection of notes. Three consequences:

- The card source lives inside the writing flow — you don't switch apps to author cards, you mark them as you take notes.
- A card's content (front/back text) is *always* sourced from the note. Edit the note, the card re-extracts.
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

Each `{{c::text}}` becomes one card. The deletion text is the answer; the rest of the surrounding sentence (or paragraph, see *context window* below) is the front.

For grouped clozes (multiple deletions revealed together as one card), use numbered tags:

```
{{c1::Paris}} is the capital of {{c1::France}}.   (one card with two reveals)
{{c1::Paris}} is the capital of {{c2::France}}.   (two separate cards)
```

##### Explicit Q/A fenced block

```
​```flashcard
Q: What is the capital of France?
A: Paris

Q: Population of France in 2024?
A: ~68 million
​```
```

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

| Button | Rating | SM-2 effect |
|---|---|---|
| Again | 1 | Reset `repetitions` to 0, `interval_days` to 1, decrease `ease_factor` by 0.20. |
| Hard | 3 | Increment `repetitions`, `interval_days = previous * 1.2`, decrease `ease_factor` by 0.15. |
| Good | 4 | Increment `repetitions`, `interval_days = previous * ease_factor` (standard SM-2 step). |
| Easy | 5 | Increment `repetitions`, `interval_days = previous * ease_factor * 1.3`, increase `ease_factor` by 0.15. |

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
- **Why JSON sidecar, not SQLite**: same reasoning as §55. SRS state is original user data (the only record of "you've reviewed this card 3 times"), not derived. JSON files are human-readable and version cleanly under §62 git; an opaque SQLite sidecar would not.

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

#### Decisions (signed off 2026-06-21)

1. **Cloze syntax — Decision: (A) `{{c::text}}` + `{{c1::text}}` Anki-style.** Matches Anki's convention, which most SRS users have already learned; muscle memory transfers. Numbered groups (`{{c1::}}` / `{{c2::}}` / …) handle the multi-cloze-per-card case naturally. Rejected (B) `==text==` because it conflicts with markdown's normal highlight semantics and the existing TipTap Highlight extension; rejected (C) `[[?text]]` because it conflates two unrelated concepts (wikilinks ≠ flashcards).

2. **Review UI surface — Decision: (A) slash command opens a modal.** Lightweight, ad-hoc — start a review session from any note via `/review`. Doesn't require a persistent UI affordance in the sidebar or tab bar. (C) — adding a sidebar due-count badge alongside — stays available as a Phase 3 nice-to-have, but the modal is the v1 surface.

3. **Card rendering — Decision: (A) reuse the existing `marked` pipeline.** Same renderer `NoteViewer` already uses. Wikilinks, math (when §52 ships), inline images, code highlighting — all just work because they already work in `NoteViewer`. Smaller plugin bundle (no new renderer) and free improvements when the core pipeline is upgraded.

#### Interaction with §53 (task aggregation)

Conceptually parallel — both feature a derived view over markdown content. They don't interact technically, but the design *patterns* match (sidecar storage, hook into note-CRUD for incremental updates, walk-the-files for query). Worth noting only because the two combined establish the shape future plugins should follow: derived data lives in `.hnotes/`, source-of-truth is the markdown, no rebuilds from scratch on session start (per-note JSON or per-workspace SQLite — the latter only when the data is truly derived, not authoritative).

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

### 58. Auto Attributes (Opt-in) — ✅ Shipped · 🔁 Expanded (rules + tags)

Decisions: global pref, `{{token}}` layer in v1, daily notes participate.
Implemented in `@utils/autoAttributes.ts` (pure merge + token resolution),
`@stores/editorPrefs.svelte` (prefs), `@stores/autoAttributesSeed.ts` (creation
glue), wired into `createNewNote` / `createItemModal` / `dailyNote`, with the
Settings → Editor key/value editor. Reserved `banner`/`tags` skipped;
folder-overview notes not seeded.

> **Expansion (2026-09): folder/name rules + tags.** The flat "one global
> key/value list" grew into **rules**: each rule matches a new note by a
> **folder glob** and a **name glob** (empty = any) and seeds both frontmatter
> **attributes** and **tags**. Still opt-in, still seed-on-create + non-
> destructive. Details:
> - **Matching** — glob, `/`-aware: `*` within a folder segment, `**` across
>   subfolders, `?` one char; a trailing `/**` also matches the base
>   (`projects/**` matches `projects` and everything beneath). Case-insensitive.
>   `globToRegExp`/`matchesGlob`/`ruleMatches` in `@utils/autoAttributes.ts`.
> - **Combination** — all matching rules apply; for attributes the existing
>   frontmatter wins, then the first rule to set a key wins; tags are the
>   union across matching rules, merged case-insensitively into existing tags.
> - **New token** `{{folder}}` → the parent folder's last segment (e.g. a note
>   in `clients/acme` → `acme`), usable in values and tags.
> - **Data model** — `autoAttributeRules: {id, folder, name, attributes[],
>   tags[]}[]` (localStorage `hnotes-auto-attribute-rules`). A one-time
>   migration wraps any legacy flat `hnotes-auto-attributes` list in a single
>   unconditional match-all rule, so the rule list becomes the source of truth.
> - **Seeding glue** now derives the note's title + parent folder from its
>   **path** (threaded through the three create call sites) and applies
>   `applyAutoAttributeRules`.
> - **UI** — `AutoAttributeRulesEditor.svelte` (a rule card = folder + name
>   inputs, attribute rows, a tags field), replacing the flat editor in
>   `EditorSection`. This closes the §58 v1 non-goal "per-note-type or
>   per-folder attribute sets."

An optional feature that, when enabled, automatically seeds every newly-created
markdown note with a user-defined set of frontmatter attributes (key/value
pairs). The defaults are authored in **Settings → Editor**, alongside the
existing "Freeze masthead" and "Drop cap" toggles. Default **off** — when off,
note creation is unchanged.

This builds directly on the shipped frontmatter attributes work (the masthead
inline attributes editor + `AttributesModal`, §Almanac) and the global
`editorPrefs` store. It's a convenience layer: instead of opening the
attributes editor and typing the same keys on every note (e.g. `status`,
`author`, `created`), the user declares them once and they're written on
create.

#### Guiding principle: seed on create, never mutate later

Auto attributes only ever run **once, at note-creation time**. They are not a
live binding — changing the defaults later does not rewrite existing notes, and
a note's attributes remain fully editable afterward (via the masthead editor /
`/attributes` modal). This keeps the feature predictable and avoids any
"spooky action at a distance" on the user's existing content.

#### Scope

- **Markdown notes only.** Whiteboards, diagrams, databases, and written-notes
  are excluded (they don't carry markdown frontmatter).
- **Global preference** (per the Editor section, which holds global prefs).
  Per-workspace defaults are a possible future extension (see open questions),
  not v1.
- **Non-destructive merge.** Auto attributes only add keys that aren't already
  present. If a note is created from a template (or daily-note template) whose
  frontmatter already sets a key, the template wins — auto attributes fill the
  gaps, they never overwrite.

#### Settings UI (Editor section)

- A new **On/Off** segmented toggle: "Auto attributes" (mirrors the Freeze /
  Drop cap controls).
- When on, an inline **key/value list editor** below the toggle (reuse the
  row pattern from the masthead attributes editor / `AttributesModal`): each
  row is `key` + `value` + remove; a `+ Add attribute` affordance appends a
  row. Empty / keyless rows are ignored. Duplicate keys are de-duplicated
  (last wins).
- `banner` and `tags` are reserved keys and should be rejected / filtered
  (they're owned by the banner picker and tag pills respectively).

#### Value tokens (optional, phase 2)

Static string values cover the basic case. A small, optional templating layer
makes the feature meaningfully more useful for metadata that should vary per
note. Proposed tokens, resolved at creation time:

- `{{date}}` → `YYYY-MM-DD` (today)
- `{{datetime}}` → ISO-8601 timestamp
- `{{title}}` → the new note's name (file name minus extension)
- `{{workspace}}` → active workspace name

Reuse the existing date formatting utilities (`@utils/format`,
`formatDailyNoteName`). v1 may ship static-only with tokens as a fast-follow.

#### Data model + implementation sketch

- **`editorPrefs` store**: add `autoAttributesEnabled: boolean` (default false,
  key `hnotes-auto-attributes-enabled`) and `autoAttributes: {key,value}[]`
  (key `hnotes-auto-attributes`, JSON-serialised). Getters/setters mirror the
  existing prefs; reset in `resetStore`.
- **Creation hook**: in the new-markdown-note path (`CreateItemModal` /
  wherever the initial note content is built), if enabled and the list is
  non-empty, fold the pairs into the new note's frontmatter via the existing
  `setFrontmatterKey` helper (skipping keys already present), after resolving
  any value tokens.
- **Settings**: extend `EditorSection.svelte` with the toggle + list editor.

#### Acceptance

- Toggling on + defining `status: draft` and `created: {{date}}` → a new
  markdown note opens with that frontmatter; the masthead Attributes button
  shows them; the body is otherwise empty.
- A template that already sets `status` → the template's value is kept; other
  auto-attribute keys are still added.
- Toggling off → new notes have no injected frontmatter; existing notes are
  untouched.
- Whiteboards / diagrams / databases created with the feature on → unaffected.

#### Open questions / decisions

1. **Global vs per-workspace defaults?** (Rec: global v1; per-workspace later.)
2. **Static values v1, or ship the `{{token}}` layer in v1?** (Rec: include at
   least `{{date}}` since "created" is the obvious use case.)
3. **Should daily notes participate**, or are they fully template-driven?
   (Rec: non-destructive merge means they can participate safely — template
   frontmatter still wins.)

#### Non-goals (v1)

- Retroactively applying attributes to existing notes.
- Per-note-type or per-folder attribute sets.
- Conditional / computed values beyond the simple token list.

---

### 59. Whiteboard Note Node

**Phase 1 — ✅ shipped.** `NoteNode` custom Fabric object (`kind: 'note'`,
`notePath`; chrome = card + title-bar + title drawn in `_render`; registered via
`registerNoteNode`/`registerNoteNodeProperty` so it round-trips through the `.wb`
JSON). Toolbar "Embed note" button → `NotePickerModal` (fuzzy note picker reusing
the §65 `flattenNotes`/`rankNotes` helpers) drops a node at the viewport center;
**double-click** opens the referenced note in a tab (single click selects).

**Phase 2 — ✅ shipped.** HTML **overlay** live-markdown preview.
`@hooks/useNoteNodeOverlay.ts` mounts a pooled DOM **card** per note node —
border, title bar, and markdown body all in one DOM layer — transform-synced to
each node's screen rect on every `after:render` (pan/zoom/move/resize) via the
pure `computeCardLayout` math. The `NoteNode` object is visually **transparent**
(geometry/interaction only), so the whole card lives on a single layer rather
than splitting canvas chrome from an HTML body — this avoids z-order mismatches
(header-vs-body) and border bleed. The overlay is inserted **between fabric's
lower and upper canvas** so selection handles stay above the cards. Content is
fetched per `notePath` (cached), rendered through the shared `renderMarkdown`
into a `.prose` body with a bottom clamp-fade; a deleted note shows a "Note not
found" state. Live-refresh is wired to the §60 `getNotesRevision()` bump so a
save elsewhere updates previews. Note nodes lock rotation (overlay math is
axis-aligned).

**Card redesign (crispness + links).** The card no longer CSS-`transform:
scale()`s (which magnified a bitmap and blurred text when scaled/zoomed).
Instead `computeCardLayout` sizes the card in **screen pixels** and returns a
`fontScale`; the card's `font-size` is scaled and everything inside is `em`-
based (self-contained `.wb-note-md` markdown styles, kept separate from the
fixed-px `.prose` rules), so text re-renders sharply at any zoom. The header is
a real **link** — the only interactive part of the card (`pointer-events:auto`,
click → `openTab`, with an ↗ affordance); the body stays `pointer-events:none`
so the node keeps its canvas drag/select behavior, and double-click still opens.
`setInteractive(false)` suppresses the header link while the connector tool is
active so it doesn't swallow connector-drag clicks. *Known limitation:* like any
HTML-over-canvas overlay, a card
sits above other canvas objects, so dragging a plain shape over a note node
passes behind the card. **Remaining:** Phase 3 — export rasterization
(composite each visible card into the PNG) + drag-`.md`-from-tree creation.

Add a **note node** to the whiteboard: a node that embeds a workspace markdown
note, **renders the note's actual markdown** as a live preview inside the node,
and **opens the full note when clicked**. This turns the whiteboard into a
spatial index over notes — pin notes onto a board, see their content at a
glance, jump into any of them.

#### Guiding principle: a node is a *reference to* a note, not a copy

The node stores only a **path** to an existing `.md` note. The preview is
derived from that note's current content — edit the note (anywhere), the node's
preview updates. The whiteboard never becomes a second source of truth for note
content. (Mirrors how the SRS spec §57 treats cards as a projection of notes.)

#### Behaviour

- **Create**: drag an `.md` file from the file tree onto the canvas, **or** a
  "Note" tool in the whiteboard toolbar that opens the note picker (pick an
  existing note, or create a new one and drop the node in). Default node size
  ~240×180, resizable.
- **Preview**: the node body renders the note's markdown (title + a clamped
  excerpt of the body — first N blocks / fade-out at the bottom). Read-only.
- **Open**: **double-click** opens the note in a tab via the existing note-open
  flow (same as clicking the file in the tree). A single click only **selects**
  the node, so it stays draggable/resizable on the canvas.
- **Live**: when the underlying note is saved, visible note-node previews
  refresh. Moved/renamed note → the node follows (path update) where the rename
  flow can signal it; deleted note → the node shows a "missing note" state with
  the option to re-link or remove.

#### The hard part: rendering HTML markdown over a Fabric.js canvas

The whiteboard is **Fabric.js** (canvas-rendered, with a rough.js patch). You
can't put real HTML inside a `<canvas>` object, so the note preview needs an
**HTML overlay**: a DOM element (the rendered markdown) absolutely positioned
over the canvas and kept in sync with the node's position under pan/zoom/move/
resize via Fabric's viewport transform. This is the central technical decision
and the bulk of the work. Three options:

1. **HTML overlay (recommended).** A pooled set of absolutely-positioned DOM
   nodes, one per *visible* note node, transformed to match the Fabric object's
   screen rect on every `after:render` / viewport change. Real, live, selectable
   markdown. Cost: overlay/canvas sync (z-order, pan/zoom math, hit-testing,
   export-to-image won't capture the overlay).
2. **Rasterise to a Fabric image.** Render markdown → HTML → snapshot (e.g.
   html2canvas) → `FabricImage`. Stays inside the canvas model (export "just
   works"), but it's heavy, non-live, and blurry on zoom.
3. **Canvas-text approximation.** A Fabric `Textbox` with a plain-text excerpt —
   no real markdown. Cheapest, but fails the "render the actual MD" requirement.

**Decided: (1), the HTML overlay**, for the body preview — with the node's
*frame/chrome* (border, title bar, selection handles, drag/resize) remaining a
real Fabric object so it participates in selection, grouping, frames, and the
existing tooling. I.e. a Fabric object owns geometry + interaction; an overlay
owns the rendered body. **On export**, since the overlay isn't part of the
canvas, each visible note node's body is rasterised (render the overlay HTML to
an image) and composited into the exported PNG so previews appear — see
decision 4.

#### Reuses what we already have

- **`renderMarkdown`** (`@utils/markdown.ts`) — the sanitised markdown→HTML
  pipeline (kept after the NoteViewer removal precisely because it's the
  general-purpose renderer). The overlay sets `{@html renderMarkdown(body)}`.
  Clamp/excerpt before rendering for performance.
- **Custom Fabric object kind** — add `kind: 'note'` with a `notePath` field,
  whitelisted in `canvas.toObject` alongside the existing custom fields, so it
  serialises into the `.wb` JSON like `rect`/`text`/`frame`.
- **Note open flow** + file-tree drag + note picker — reuse existing stores.

#### Data model

- Fabric object: `{ kind: 'note', notePath: string, ...geometry }`.
- No note content is persisted in the whiteboard JSON — only the path. Content
  is fetched/rendered on load (lazily, for visible nodes).

#### Acceptance

- Drop a note onto a board → a node appears rendering that note's markdown
  (headings, lists, etc., not raw text).
- Editing the note elsewhere and saving → the node preview updates.
- Single click selects the node (stays draggable/resizable); **double-click**
  opens the note in a tab.
- Pan / zoom / move / resize → the rendered body stays aligned to the node.
- Deleting the underlying note → node shows a missing-note state, not a crash.
- Reload the board → nodes restore from their stored paths.
- Exporting the board to an image includes each note node's **rasterised**
  rendered body, not just its chrome.

#### Resolved decisions

1. **Body rendering: HTML overlay** — a pooled DOM overlay per *visible* node,
   transformed to match the Fabric object's screen rect (option 1 above). This
   is the architecture for the whole feature.
2. **Reference existing notes only** (v1) — the node stores a `notePath` to an
   existing `.md`; no inline note content. "Create note from node" is a possible
   thin follow-up, not v1.
3. **Double-click to open**; single click selects (keeps nodes manipulable on
   the canvas).
4. **Rasterise on export** — on board image export, each visible note node's
   overlay body is snapshotted to an image and composited into the PNG so the
   rendered markdown appears, not just the node chrome.

#### Non-goals (v1)

- Editing note content inside the node (open the note to edit).
- Embedding non-markdown items (databases/whiteboards/diagrams) as nodes.
- Two-way links / backlink auto-creation from board placement.
- Live collaborative cursors / multi-user board state.

---

### 60. Notes-as-Database Queries (Dataview) — ✅ Shipped (v1); folded into §67

**Superseded by §67 (Unified Query Engine)** — the `notequery` fence becomes
`from: notes` in the unified `query` fence; this section documents the v1 that
§67 refactors into the shared engine.

Decisions: SQLite projection, YAML-ish syntax, read-only. Shipped: backend
`src/notequery/` + `POST /notequery` (on-query in-memory projection of note
frontmatter+metadata into a `notes` table; `json_extract` predicates; validated
read-only SELECT); frontend `@utils/notequeryConfig.ts` (YAML→SQL),
`NoteQueryEmbed.svelte` (table/list/board, click-to-open), `CodeBlockNodeView`
`notequery` dispatch, `/Notes Query` slash command, live refresh via
`notesRevision` on save. v1 simplifications vs the spec below: build-on-query
rather than a persisted incremental index; a purpose-built read-only renderer
rather than reusing `DatabaseTableView`/`KanbanView`; frontmatter compared as
strings (numeric only for implicit `created`/`modified`/`word_count`); no
backlink-count column yet. Phase-2: persisted index, type coercion, builder UI.

Query the **note vault itself** by frontmatter + metadata and render the results
inline as a table / list / board. This is the payoff of §58 Auto Attributes:
once notes carry structured `key: value` frontmatter, you can ask "all notes
where `status = draft`, sorted by `created`" and get a live view. Distinct from
the existing standalone SQLite **databases** — this queries *notes*, not a
separate table.

#### Guiding principle: notes are the rows, frontmatter are the columns

Every markdown note is a row; its frontmatter keys are columns, plus implicit
fields (`path`, `name`, `folder`, `tags`, `created`/`modified`, word count,
backlink count). A query is a live projection — add a note, edit a value, the
view updates. No separate datastore is authored; the vault *is* the table.

#### Authoring + surfaces

- A new fenced block ` ```notequery ` (parallels the existing `dbquery` /
  `dataviz` fences and their `CodeBlockNodeView`). Body is a small query spec:
  a `from` (folder/tag filter), `where` (frontmatter predicates), `sort`,
  `limit`, and `fields` to display, plus a `view: table|list|board|cards`.
- Renders via the **existing database view components** (`DatabaseTableView` /
  `KanbanView` / a list) in read-only mode — reuse, don't rebuild.
- A `/Notes Query` slash command inserts a starter block; a small builder UI
  (dropdowns over known frontmatter keys) is a phase-2 nicety.

#### Architecture

- **Note index (backend).** Maintain a queryable index of every note's
  frontmatter + metadata (built on save, like backlink scanning). Two options:
  (a) project frontmatter into a SQLite table the existing query engine can hit
  (reuses `queryDatabase`), or (b) a purpose-built in-memory index. Rec: (a) —
  it reuses the whole SQL + view stack and makes `notequery` largely a
  thin translation layer to SQL over a `notes` table.
- **Frontmatter typing.** Values are strings in YAML; the index should coerce
  obvious types (number, date, bool, list) for sane `where`/`sort`. Document the
  coercion rules.
- **Live refresh.** Re-run visible queries on note save / create / delete /
  rename (debounced), same trigger surface as backlinks.

#### Acceptance

- A `notequery` for `status: draft` renders a table of matching notes with the
  chosen frontmatter columns; clicking a row opens that note.
- Editing a note's `status` and saving updates the query result.
- `sort`/`limit`/`board` (group-by a frontmatter key) all work.
- Notes with no frontmatter simply don't match attribute predicates (no crash).

#### Open questions / decisions

1. **Index via SQLite projection vs bespoke index?** (Rec: SQLite projection.)
2. **Query syntax**: YAML-ish config (like dataviz) vs a SQL subset vs DQL-style
   DSL? (Rec: YAML-ish config for v1, lower learning curve; SQL escape hatch
   later.)
3. **Editable results?** (Rec: read-only v1 — editing a cell would write the
   source note's frontmatter, powerful but riskier; defer.)

#### Non-goals (v1)

- Editing notes through the query result.
- Joins across notes; computed/rollup columns.
- Querying note *body* content (that's semantic search §51 / full-text).

---

### 61. Transclusion / Block Embeds — ✅ Shipped (v1)

Decisions: sections-only (no `^blockid`), read-only. Shipped: `TransclusionNode`
(`@utils/transclusionNode.ts`) — a block atom mirroring `imageNode.ts`'s
round-trip (markdown-it block rule parses a `![[…]]` line → placeholder div;
`addStorage().markdown.serialize` writes it back; an input rule converts typed
`![[…]]` live). `TransclusionNodeView.svelte` resolves the target
(`resolveWikilink`), fetches it, slices the section (`@utils/sectionSlice.ts`:
`stripFrontmatter` + `extractSection`), and renders sanitized HTML via
`renderMarkdown`; header opens the source; live refresh on `notesRevision`.
**v1 deviations:** the recursion guard is *one-level rendering* — the embedded
body is flat `renderMarkdown` HTML, so nested `![[…]]` render as plain links
(naturally terminating) rather than a tracked embed-stack "cycle stub"; a direct
self-embed is stubbed explicitly. Input is via typing `![[Name]]` / markdown
round-trip (no slash-command or note-picker yet). Markdown export keeps the
`![[…]]` reference; print/PDF of the rendered editor includes the expanded body.

Inline another note (or a section of it) inside the current note with
`![[note]]` or `![[note#heading]]`, rendered live. The in-document complement to
the §59 whiteboard note node — same "reference, don't copy" principle, different
surface.

#### Syntax + behaviour

- `![[note]]` — embed the whole note body (frontmatter stripped).
- `![[note#heading]]` — embed just that heading's section (until the next
  same-or-higher heading).
- `![[note#^blockid]]` — embed a single block (phase 2; needs block IDs).
- Rendered read-only with a subtle "embedded from <note>" affordance + a click
  to open the source. Editing happens in the source note.

#### Architecture

- A **marked extension** + **TipTap node view** mirroring the existing wikilink
  and `dbquery`/`dataviz` embed plumbing. The embed placeholder carries the
  target path + optional anchor; the node view fetches the source and renders it
  with `renderMarkdown` / `getMarkedInstance` (already retained for exactly this
  kind of reuse).
- **Recursion guard** — A embeds B embeds A must terminate; track an embed stack
  / max depth and render a "cycle" stub.
- **Section slicing** — resolve `#heading` to a body slice via the heading list
  (reuse the outline/heading parse).
- **Live refresh** — re-render embeds when the source note saves.

#### Acceptance

- `![[Other Note]]` renders Other Note's content inline; editing Other Note
  updates the embed.
- `![[Other Note#Section]]` renders only that section.
- A → B → A cycle renders a guard stub, not an infinite loop / crash.
- Export/print includes embedded content.

#### Open questions / decisions

1. **Block-level embeds (`^blockid`) in v1, or sections only?** (Rec: sections
   v1; block IDs are their own mini-feature.)
2. **Editable transclusions** (edit-in-place writing back to source)? (Rec:
   read-only v1.)

#### Non-goals (v1)

- Editing the source through the embed.
- Embedding non-markdown (use the existing dbquery/dataviz fences for those).

---

### 62. Git Integration (Versioning / Sync) — Core Feature · 🔶 Phase 1a shipped

> **Decisions (2026-09) + Phase 1a status.** Backend uses **libgit2 (`git2`
> crate, vendored — static, no runtime dep)**, **dual-write `.sql` dumps** for
> databases, and **manual "Commit now"** (no auto-commit). Shipped in Phase 1a:
> `src/git/` (`dump` = deterministic export/import of a `.hnotesdb` → `.sql`;
> `repo` = init/status/commit_all over the workspace root via git2), endpoints
> `GET /git/status` · `POST /git/init` · `POST /git/commit` (`src/api/git.rs`),
> and a Settings → **Sync / Git** panel (`GitSection.svelte`): enable, status
> (dirty/clean + commit count + latest summary), Commit-now. On commit it
> dual-writes a `<db>.hnotesdb.sql` dump beside each *user* database, writes a
> `.gitignore` (ignoring `.hnotes/` derived indexes, `*.hnotesdb` binaries +
> wal/shm, `.hnotes_embeddings.db`), stages honoring ignore, and commits.
> **Not yet (later phases):** per-note history view + diff + **restore**
> (`import_sql_to_db` rebuilds a DB from its dump — already implemented + tested,
> wired on restore), **remote push/pull + credentials**, conflict UX, and
> rebuild-DBs-from-dumps on a fresh clone.

Back the workspace with a git repository: commit note history, optionally push
to a remote, and browse/restore past versions. Notes and canvases are
text/JSON (git-friendly); the open question this spec must answer is **how
SQLite databases coexist with git**, since they're binary.

> **Decision history (2026-09):** briefly respecced as a native plugin (would
> have been the reference implementation for a "native trusted plugin tier"),
> then **reverted to a core feature.** Git needs whole-workspace filesystem
> access, a `git` subprocess, and network credentials — none of which fit the
> WASM sandbox, so "plugin" would have meant a native-code (unsandboxed) tier
> whose only real safeguard is a scary consent prompt. For a self-hostable app
> that isn't worth the risk surface *just to relocate a first-party feature that
> ships in the binary anyway*. Git stays **core**, off by default, behind a
> Settings toggle. The plugin system still grows richer capabilities (§69) and
> gets a store (§70) — but for genuine third-party extensions, not to host git.

#### Guiding principle: text content gets real history; binaries get safe handling

- **Notes (`.md`)** — clean line diffs, real history, mergeable.
- **Canvases (`.diagram`, whiteboards, written notes — JSON)** — diffable but
  noisy; history works, line-merges are unreliable (treat as last-write-wins on
  conflict).
- **Databases (SQLite, binary)** — the crux (below).

#### Behaviour

- **Enable in Settings** (a new "Sync / Git" area): init repo, set remote,
  choose commit cadence — manual ("Commit now"), on-save (debounced), or
  periodic. Optional auto-push.
- **History view** — per-note timeline of commits with a diff + "restore this
  version" (pairs naturally with a general §version-history surface).
- **Status surface** — dirty/ahead/behind indicator; conflict prompt.

#### The SQLite question (the part to get right)

Binary SQLite files don't diff or merge in git. Options, in preference order:

1. **Dual-write a text dump (recommended).** On save, also export each database
   to a deterministic `.sql` dump (schema + `INSERT`s, stable row order) stored
   beside (or instead of) the binary. Git tracks the **dump** → real diffs,
   reviewable history, line-level merge in many cases. The binary `.db` is
   rebuilt from the dump on load and **git-ignored** (or committed but treated as
   a derived artifact). Cost: export/import on save/load; large DBs produce large
   dumps.
2. **Commit the binary, last-write-wins.** Simple, but no diff and conflicts mean
   "pick a whole file." Fine for single-user/single-device.
3. **Git LFS for `.db`.** Keeps the repo light but still no semantic diff/merge.

Recommend **(1)** for databases the user wants versioned, with a per-database
toggle and a sane default (dump on for small DBs, binary/LFS for large). The
`.gitignore` should exclude transient files (sql.js temp, caches) regardless.

#### Architecture

- **Backend git module** — a `src/git/` module owning the git wrapper:
  init/add/commit/log/diff/checkout/push/pull over the workspace dir via a real
  `git` binary (subprocess) or libgit2. The frontend drives it through new
  `*/api/v1/git/*` endpoints (status, history, diff, restore, commit, push,
  pull); no git logic in the browser.
- **Per-workspace** repo (each workspace root is its own repo). Gated behind a
  workspace setting (off by default), same pattern as other opt-in workspace
  features.
- **Credentials** — the push token / SSH passphrase reuses the existing
  encrypted-secret mechanism (the pincode-derived key that already protects the
  AI api_key), not a plaintext config field.
- **Frontend surface** — a "Sync / Git" area in Settings, a per-note History
  panel, and a dirty/ahead/behind status indicator.
- **Conflict policy** — text: present a merge/diff UI; binary DB: choose-a-side
  (or rely on the dump in option 1).

#### Acceptance

- Enable git → workspace becomes a repo; editing + saving a note creates a
  commit (per the chosen cadence).
- A note's history view shows past versions with diffs and restores one.
- A database changes → its `.sql` dump diff is reviewable in history (option 1);
  reload reconstructs the binary from the dump.
- Push to a configured remote succeeds; pull surfaces conflicts safely.

#### Open questions / decisions

1. **SQLite strategy: dual-write dump (rec) vs binary vs LFS** — decide first;
   it shapes the storage layer.
2. **Commit cadence default** — manual vs debounced-on-save? (Rec: manual to
   start, opt-in auto.)
3. **Conflict UX** for JSON canvases — three-way merge attempt or last-write-wins
   with a backup? (Rec: last-write-wins + keep the loser as a `.conflict` file.)
4. **Embedded vs system git** — shell out to a system `git` (simplest, best
   compatibility, honours user hooks/credential helpers) vs bundling libgit2
   (works where `git` is absent, no subprocess). Rec: system `git` first, with a
   clear "git not found" error; libgit2 as a later fallback.
5. **Credential storage** — reuse the existing encrypted-secret mechanism (the
   pincode-derived key that already protects the AI api_key) for the push token /
   SSH passphrase, rather than a plaintext config field. (Rec: yes.)

#### Non-goals (v1)

- In-app branching/merging workflows beyond conflict resolution.
- Real-time multi-user collaboration (git is async versioning, not CRDT sync).
- Per-row database merge (the dump enables line-merge, not semantic row-merge).

---

### 63. AI Note Actions → Custom AI Prompt Buttons — Extensible

> **Corrected goal (2026-07-02).** The original write-up framed this as
> note-mutating "actions" (auto-tag / auto-summarize / auto-link → frontmatter).
> The real intent is **user-set prompts that are stored and surfaced as buttons
> in the AI chat panel** — a library of reusable prompts the user defines, each
> a one-click button that runs against the chat/current note. The editable-prompt
> registry we built is the right foundation; the *surface* should be chat-panel
> buttons, not frontmatter writes. Auto-summarize-to-frontmatter was dropped as
> not useful (inline `/Summarize` was restored); Auto-tag is kept as a handy
> note action.

**Shipped so far.** The editable-prompt framework + Auto-tag.
`@stores/aiActions.svelte.ts` is the registry (built-in `AiActionDef`s resolved
with per-action user overrides — enable/disable + editable prompt — persisted to
localStorage). Built-in: **Auto-tag** (→ frontmatter `tags`).
`@utils/aiActionRunner.ts` runs an action against the note body via the existing
non-streaming `complete()` endpoint and parses the reply (`parseTags`/`mergeTags`,
unit-tested); `applyProposal` merges the tags into frontmatter via
`setTagsInFrontmatter` + `setEditorContent`. `AiActionProposalModal.svelte` is
the consent step (prune tag chips → Apply/Dismiss). Invoked from the command
palette ("AI: …", also bridged into `/` slash commands), gated on `enabled`,
reusing the "AI not configured" toast/redirect. Settings → **AI Actions**
(`AiActionsSection`) toggles each action + edits its prompt with reset-to-default.

**Custom prompt buttons — ✅ shipped.** `@stores/aiPrompts.svelte.ts` is a
user-managed prompt library (`ChatPrompt { id, label, prompt }`, full
create/edit/delete, persisted to localStorage, seeded with Summarize / Improve /
Explain starters). Each usable prompt renders as a **button in the AI chat
panel** (`AiChatPanel.svelte`); clicking it sends the prompt with the **editor
selection** inline (via `@stores/editorSelection.svelte` — fed by a new
`onSelectionChange` callback on `createHnotesEditor`), or, with no selection,
attaches the **current note** as chat context. Starts a conversation if none is
active. Managed in Settings → **AI Actions** (`AiActionsSection`) alongside the
Auto-tag note action. **Remaining (later):** auto-link, per-action model,
plugin-registered prompts/actions.

A small, **extensible framework** of one-shot "AI actions" that read the current
note and propose a change — built-in stubs for **auto-tag**, **auto-summarize**,
and **auto-link** — each driven by an editable prompt, configurable in Settings.
Ships as a *stub*: the framework + a few default actions, designed so more
actions (built-in or plugin) drop in later.

#### Guiding principle: suggestions, applied with consent; prompts are data

- Actions never silently mutate a note. They produce a **proposal** (tags to
  add, a summary block, links to insert) shown for review → apply / dismiss.
- Each action is `{ id, label, prompt, output: tags|frontmatter|section|inline,
  enabled, model? }`. The **prompt is user-editable config**, not hardcoded —
  that's what makes it a stub/extensible.
- Reuses the existing AI provider/config (`aiConfig`, the chat/tool
  infrastructure) — no new provider wiring.

#### Built-in stub actions

- **Auto-tag** — suggest frontmatter `tags` from the note body; apply via the
  existing tag/frontmatter helpers (`setTagsInFrontmatter`).
- **Auto-summarize** — generate a summary; output to a `summary:` frontmatter
  attribute (ties §58) or a "## Summary" section (configurable).
- **Auto-link** — suggest `[[wikilinks]]` to existing notes whose titles/topics
  appear; insert on accept (pairs with §66 graph / unlinked-mentions).

#### Settings (Settings → AI, or a new "AI Actions" subsection)

- Enable/disable per action; **edit each action's prompt** (with a reset-to-
  default); pick the model (defaults to the configured chat model); choose the
  output target where applicable.
- "Add custom action" (phase 2) — id + label + prompt + output type → a new
  action in the menu. The built-ins are just seeded entries in the same registry.

#### Architecture

- **Action registry store** (mirrors the settings-section registry pattern):
  built-ins registered at startup with default prompts; user overrides persisted
  (localStorage or workspace settings).
- **Runner** — builds the request from `prompt` + note context, calls the AI
  provider, parses the structured result (tags list / text / link targets),
  hands it to a **proposal UI** (diff-style for body edits, chip list for tags).
- **Invocation** — a toolbar menu / slash command ("AI: …") listing enabled
  actions; runs on the current note.
- **Plugin extensibility** (phase 2) — plugins can register actions via the
  existing plugin system, so this is also a plugin showcase like §56/§57.

#### Acceptance

- Run "Auto-tag" → proposed tags appear for review; accepting writes them to
  frontmatter.
- Editing the Auto-summarize prompt in Settings changes the output; reset
  restores the default.
- Disabling an action removes it from the menu.
- With no AI configured, actions are disabled with a "configure AI" hint.

#### Open questions / decisions

1. **Prompt storage**: global (localStorage) vs per-workspace? (Rec: global v1.)
2. **Output application**: always review, or an opt-in "apply directly" per
   action? (Rec: always review v1.)
3. **Structured output**: rely on the model returning JSON vs a tool/function
   call? (Rec: tool-call/structured output via the existing tool loop for
   reliability.)

#### Non-goals (v1)

- Background/automatic runs on every save (explicit invocation only).
- Multi-note batch actions (one note at a time v1).
- Custom-action authoring UI (phase 2; built-ins + prompt editing first).

---

### 64. Whiteboard Connectors (between nodes)

**Phase 1 — ✅ shipped.** Straight connectors with an arrowhead, auto
nearest-edge anchoring, live re-routing, and delete-cascade. `connectorMath.ts`
(pure: `borderPoint`/`connectorEndpoints`/`arrowHead`, unit-tested) +
`Connector.ts` (custom Fabric object `kind: 'connector'` storing only
`{ fromId, toId }`; geometry *derived* from the endpoints' bounding rects via
`updateGeometry`; drawn in `_render`; registered so it round-trips through the
`.wb` JSON). Objects gain a stable `hnId` (whitelisted custom prop) assigned
when they become an endpoint. Toolbar **Spline** tool → drag from one object to
another to link them (the source is movement-frozen during the drag). Connectors
re-route on `object:moving`/`object:scaling`; deleting an endpoint object removes
its connectors (guarded against recursion); on load each connector's geometry is
re-derived from the restored endpoints. Works between **any** objects (note
nodes are the headline use).

**Phase 2 (labels) — ✅ shipped.** Connectors carry an optional inline `label`
(stored, serialized, and drawn at the shaft midpoint with a background halo for
legibility). Double-click a connector → `PromptModal` to set/edit/clear the
label; connectors get their own `hnId` so the edit resolves the right one.

**Cleanup — ✅ shipped.** The legacy `arrow` tool (a Group of shaft+head
Triangle) was removed — connectors replace it. The floating property bar now
hides the inapplicable controls (fill, fill-style, sketchy, gradient, pattern)
for a selected connector, leaving stroke color/width/dash + opacity. The
arrowhead no longer overshoots: the shaft stops at the arrowhead base
(`arrowBase`) with a butt line cap. The toolbar icon changed from the (curved)
Spline to a straight `MoveRight` arrow. **Remaining:** optional both-end
arrowheads + orthogonal/curved routing (deferred; would need property-bar UI).

Draw labeled **connectors** (edges) between whiteboard objects — especially the
§59 note nodes — so a board becomes a hand-arranged graph: nodes are notes,
edges are relationships you draw. Builds directly on §59 and the Fabric.js
object model.

#### Behaviour

- A **connector tool**: drag from one object's edge/anchor to another to link
  them. Connectors **re-route** when either endpoint moves/resizes (anchored to
  objects, not absolute points).
- **Endpoints**: snap to object anchor points (sides/corners) or a free point.
- **Style**: straight / orthogonal / curved; optional arrowhead(s); an optional
  inline **label**.
- Deleting a node deletes its connectors; deleting a connector leaves nodes.

#### Architecture

- A custom Fabric object `kind: 'connector'` storing `{ fromId, toId,
  fromAnchor, toAnchor, style, label }`, whitelisted in `canvas.toObject` like
  the other custom kinds. Geometry is **derived** from the referenced objects'
  current rects on every render / object:moving (not stored as absolute coords),
  consistent with §59's "object owns geometry" approach.
- Re-route on `object:moving` / `object:scaling`; recompute the path from the
  two anchor rects (rough.js styling stays available for sketchy edges).
- Labels can be a small Fabric text bound to the path midpoint (or an overlay,
  reusing §59's overlay sync if rich labels are wanted — likely overkill;
  plain text v1).

#### Acceptance

- Draw a connector between two note nodes; move either node → the connector
  follows.
- Add an arrowhead + label; both persist and reload from the `.wb` JSON.
- Delete a node → its connectors are removed.

#### Open questions / decisions

1. **Routing**: straight v1, orthogonal/curved later? (Rec: straight +
   optional arrowhead v1; orthogonal phase 2.)
2. **Anchors**: fixed side anchors vs nearest-point auto-anchor? (Rec: auto
   nearest-edge v1, manual anchors later.)
3. **Connect any object, or note-nodes only?** (Rec: any object — it's the same
   mechanism; note nodes are just the headline use.)

#### Non-goals (v1)

- Auto-layout / graph algorithms (it's hand-arranged).
- Turning connectors into real backlinks in the notes (board-only v1).

---

### 65. Command Palette + Quick Switcher — ✅ Command palette + quick switcher shipped (v1)

Decisions: command palette + registry first; defaults-only keybindings (no
customization UI yet). Shipped: `@stores/commands.svelte.ts` (registry mirroring
the settings-section pattern — `registerCommand({id,title,group,run,keybinding?,
when?})`, `getCommands`, fuzzy `filterCommands`, palette open state) +
`@stores/builtinCommands.ts` (seed set: focus/sidebar/search, day-night +
per-theme, Open Settings + one per registered section, New Note/Folder) +
`CommandPalette.svelte` (⌘/ scrim, ↑/↓/Enter/Esc, fuzzy list) wired via
`useKeyboardShortcuts` + mounted in `App.svelte`.

**Quick switcher — ✅ shipped.** `@stores/quickSwitcher.svelte.ts` (open state +
pure `flattenNotes`/`rankNotes` fuzzy helpers over the already-loaded file tree,
no backend round-trip; empty query lists open tabs as the recent set) +
`QuickSwitcher.svelte` (same scrim/keyboard model as the palette) opened via
**Ctrl/⌘+O** (⌘P collides with browser print, so the free "open" chord is used
instead — decided 2026-07-01). Enter → `openTab(path)`. Also registered as the
`Go to Note…` command in the palette. **Remaining:** a keybinding-customization
UI (originally a v1 non-goal) and modifier-to-open-in-split (the spec's "modifier
opens in a split/new tab" — deferred; single-shot open for v1).

Two keyboard surfaces: a **quick switcher** (⌘P) to fuzzy-jump to any note, and a
**command palette** (⌘/) to run any action by name. Standard power-user
navigation, and a natural home for the growing set of features.

#### Behaviour

- **Quick switcher (⌘P)** — fuzzy search over note paths/titles (reuse the
  existing search index); Enter opens in a tab, modifier opens in a split/new
  tab; recent-notes first when empty.
- **Command palette (⌘/)** — fuzzy search over a **command registry**: every
  registerable action (new note, toggle focus mode, switch theme, open settings
  section, run an AI action §63, insert a notequery §60, etc.) with its name +
  optional keybinding shown.
- Keyboard-first: arrow keys, Enter, Esc; scrim + centered palette (reuse the
  Almanac modal/popover styling).

#### Architecture

- A **command registry store** (mirrors the settings-section registry): `{ id,
  title, group, run(), keybinding?, when?() }`. Features register their commands
  at startup; the palette is just a fuzzy list over the registry. This also
  gives a single place to later surface/edit **keybindings**.
- **Quick switcher** reuses the note search/index already powering ⌘K search.
- A lightweight global **keybinding dispatcher** maps chords → command ids
  (foundation for user-customizable shortcuts later).

#### Acceptance

- ⌘P → type → Enter opens the matching note.
- ⌘/ → "focus" runs Toggle Focus Mode; "theme" lists theme commands.
- New features can register a command in one call and it appears in the palette.
- Esc closes; nothing steals focus from the editor when closed.

#### Open questions / decisions

1. **Relationship to existing ⌘K search** — fold quick-switcher into it, or a
   separate leaner ⌘P? (Rec: separate ⌘P switcher tuned for speed; ⌘K stays
   full search.)
2. **User-customizable keybindings in v1**, or just defaults + the registry
   foundation? (Rec: defaults v1; customization later on the registry.)

#### Non-goals (v1)

- User-editable keybindings UI (foundation only).
- Command arguments / multi-step palettes (single-shot commands v1).

---

### 66. Global Graph View — ✅ Shipped (v1)

Shipped v1 (frontend v0.46.0): a full-screen **canvas** force-directed graph
overlay (`GlobalGraphOverlay.svelte`, opened from the sidebar **Graph** button
or the `Open Global Graph` command / slash command). Nodes = every `.md` note,
sized by link degree; directional wikilink edges with arrowheads. Pan/zoom,
click-a-node-to-open, hover-to-highlight-neighborhood, drag-to-reposition.
Controls: search-highlight, folder + tag filters, hide-orphans toggle,
double-click a node for **local graph** (N-hop, depth slider), and
repulsion/link-distance sliders + a rebuild button. Data comes from
`@utils/globalGraph` (`buildGraphData` over the tree + note contents; the same
per-note scan the mindmap uses) and a pure velocity-Verlet sim (`stepForces`),
both unit-tested. Kept off the Fabric whiteboard — a generated, view-only
surface. (Superseded the §34 Svelte-Flow mindmap, now removed.)

Deferred (phase 2): web-worker layout + Barnes-Hut for very large vaults,
node clustering/folder aggregation at scale, tag/connector edge types.



A force-directed graph of the whole vault: nodes are notes, edges are
`[[wikilinks]]` (from the backlink index). A single surface to see the shape of
your knowledge and navigate by structure. Distinct from the existing **per-note
radial mindmap** (§34) — this is the *global* web.

#### Behaviour

- A graph **tab/surface**: notes as nodes (size by backlink count / degree),
  links as edges (directional). Click a node → open the note; hover → highlight
  neighborhood.
- **Controls**: filter by folder/tag, search-to-highlight, toggle orphans
  (no links), depth-limit around a focused note ("local graph" mode), basic
  force/spacing sliders.
- **Live-ish**: rebuild from the backlink index on demand / on save (debounced);
  large vaults may need a manual "rebuild".

#### Architecture

- **Data** from the existing **backlinks store** (`getBacklinks`, the wikilink
  scan) — extend it (or a sibling) to expose the full edge list (all notes +
  all `[[links]]`), not just one note's incoming links. The scan already walks
  `.md` for `[[wikilink]]`s; this aggregates it vault-wide.
- **Render** with a force-directed layout (a small lib or a custom
  velocity-Verlet sim) onto canvas/SVG; reuse the Almanac canvas idioms. Keep it
  off the Fabric whiteboard — this is a generated view, not an editable board.
- **Performance** — cap rendered nodes, cluster/aggregate folders at scale,
  web-worker the layout for big vaults (phase 2).

#### Acceptance

- Open the graph → notes and their wikilinks render; clicking a node opens it.
- A new `[[link]]` (after save/rebuild) appears as an edge.
- Filter by tag/folder narrows the graph; orphan toggle hides unlinked notes.
- "Local graph" around a note shows only its N-hop neighborhood.

#### Open questions / decisions

1. **Edges**: wikilinks only, or also tags / frontmatter relations / §64
   connectors? (Rec: wikilinks v1; tag-edges as a toggle later.)
2. **Render target**: canvas vs SVG? (Rec: canvas for node counts; SVG only if
   small.)
3. **Live vs manual rebuild** at scale? (Rec: incremental on save for small
   vaults, manual "rebuild" affordance always available.)

#### Non-goals (v1)

- Editing notes/links from the graph (navigation + view only).
- 3D graph; physics tuning beyond a couple of sliders.
- Replacing the per-note mindmap (§34) — they coexist.

---

### 67. Unified Query Engine — ✅ Shipped (v1)

Decisions: one `/query` endpoint, conservative auto-detect coercion, `sql:`
escape hatch in v1. Shipped: backend `POST /query` (`src/api/notequery.rs`)
routes `from` (`notes` → `notequery::run` projection; db path → `query_database`)
to one shape; frontend `@utils/queryConfig.ts` (one parser/SQL builder, source-
aware + `sql:` hatch) + `QueryEmbed.svelte` (table/list/board + chart via the
kept `ChartRenderer`; DB cells editable, notes read-only/click-to-open) +
`/Query` slash command. The `dbquery`/`dataviz`/`notequery` fences, their
embeds, `notequeryConfig`, the old slash commands, and `/notequery` were
deleted. **v1 deviations:** charts use count-only aggregation (`avg/sum/min/max`
emit `AGG(*)`, dataviz parity — only `count` is meaningful), a note `y` is cast
to REAL for non-count axes; single source per query (multi-source dbquery
`@from` globs dropped — a non-goal); `datavizConfig.ts` + `parseDbqueryFence`
stay because the kept `markdown.ts`/`renderMarkdown` pipeline still imports them.

Collapse the three separate query/embed surfaces — **`dbquery`** (SQL over a
database), **`dataviz`** (chart over a database), and **`notequery`** (§60, notes
by frontmatter) — into a **single `query` fence** backed by one config parser,
one backend endpoint with a pluggable **source** resolver, and one renderer with
a `view` selector. Since there are no real users or notes yet, the three legacy
fences are **deleted outright** — no aliases, no migration. This *supersedes
§60* (notequery becomes `from: notes`) and replaces the dbquery/dataviz fences.

#### Guiding principle: one engine — many sources, many views

A query = a **source** (`from`) + a **shape** (`where`/`sort`/`limit`/`fields`) +
a **representation** (`view`). Sources are pluggable (notes today; databases;
tasks §53 / whole-vault later) and views are just render layers over the same
row set. Adding a new source or view never means a new fence type — that's the
"seamless query engine for all workspace data" goal.

#### The `query` fence

```query
from: notes                 # or a database path: from: projects/tasks
where: status = draft       # repeatable; AND-combined
sort: created desc
limit: 50
fields: name, status, created
view: table | list | board | chart
board: status               # required when view: board
chart: bar                  # + x:/y: when view: chart
x: created
y: count
```

Plus a raw-SQL escape hatch (preserves dbquery's power for advanced users):

```query
from: notes
sql: SELECT name, json_extract(fm,'$.status') AS status FROM notes WHERE …
```

When `sql:` is present the shape keys are ignored and the SQL runs directly
against the resolved source's table.

#### Architecture

- **One config parser** (`@utils/queryConfig.ts`) — merges `notequeryConfig` +
  `datavizConfig`: `from` / `where` / `sort` / `limit` / `fields` / `view` /
  `board` / chart params / `sql`. Produces a common query AST and builds the SQL.
- **One backend endpoint** `POST /query` with a **source resolver** on `from`:
  - `notes` → project the workspace's notes into the in-memory `notes` table
    (reuse §60's projection).
  - `<database path>` → open that `.hnotesdb` (reuse the existing database query
    path: `col_id` resolution, multi-source globs, `_row_id`/editability).
  - Run the validated (`analyze_select`) read-only SELECT; return
    `{ columns, rows, editable?, … }`.
- **Column-model reconciliation (the core work).** The config layer speaks
  **logical names**; the backend translates per source:
  - DB source → `resolve_logical_columns` maps `[Status]`/`status` → `col_<id>`.
  - notes source → implicit columns direct; frontmatter keys →
    `json_extract(fm,'$.<key>')`.
  - So `where: status = draft` is identical whether `status` is a DB column or a
    note frontmatter key.
- **One renderer** `QueryEmbed.svelte` — dispatch on `view`: table / list /
  board (from `NoteQueryEmbed`) + **chart** (`ChartRenderer`, from dataviz).
  Row interaction is source-aware (below).
- **Type coercion** (now load-bearing, because you can chart notes): coerce
  frontmatter string values to number / date / bool for `where`/`sort`/chart
  axes. Conservative auto-detect; an explicit `as` hint can come later.
- **Live refresh** — notes source watches `@stores/notesRevision`; DB source
  watches the existing per-database revision. The embed subscribes to whichever
  its `from` resolves to.

#### Editability stays source-aware

DB-source results keep dbquery's editable-cell behavior (writes route through
the existing database row/cell CRUD endpoints — those are **not** removed; they
back the standalone Database viewer too). Notes-source results are read-only
(frontmatter write-back is a separate future step); clicking a note opens it.

#### What gets deleted (no back-compat)

- Fence languages `dbquery` / `dataviz` / `notequery` → one `query`.
- `parseDbqueryFence` / `parseDatavizFence` / `parseNotequeryFence` → `queryConfig`.
- `DbQueryEmbed` / `DatavizEmbed` / `NoteQueryEmbed` → `QueryEmbed`.
- `/Database Query` / `/Data Viz` / `/Notes Query` slash commands → one `/Query`.
- `POST /notequery` → `POST /query`. (The database **CRUD** endpoints remain —
  they serve the Database viewer; only the embed *query* surface unifies.)

#### Sequence

1. **Backend source resolver + one config** (keystone — includes the column
   reconciliation): `POST /query` with `from` resolution; `queryConfig` parser +
   SQL builder + `sql:` escape hatch.
2. **Unified renderer**: `QueryEmbed` with `view: table|list|board|chart`.
3. **Delete** the three legacy fences/parsers/embeds/slash-commands/endpoint.

#### Acceptance

- One `query` fence with `from: notes` reproduces all §60 behaviour
  (table/list/board, live refresh, click-to-open).
- `from: <database path>` runs the same query shape against a database, with
  editable cells preserved where the result is editable.
- `view: chart` renders a chart from either source (notes need coercion to make
  numeric/date axes work).
- The three old fences no longer exist; `/Query` is the only insert command.

#### Open questions / decisions

1. **Full backend unification (one `/query`)** vs a lighter frontend-only
   dispatch over the two existing endpoints? (Rec: one `/query` — the surface
   reduction is the point; it still reuses both code paths behind the resolver.)
2. **Type-coercion aggressiveness** for frontmatter (auto number/date/bool
   detect; explicit `as` hints later)? (Rec: conservative auto-detect v1.)
3. **`sql:` escape hatch in v1** or later? (Rec: v1 — cheap, preserves power.)

#### Non-goals (v1)

- Cross-source queries / joins (a single `from` per query).
- Editable note-source results (frontmatter write-back is separate).
- Replacing the standalone Database viewer/editor (only the fence/embed surface
  unifies; DB CRUD endpoints stay).

---

### 68. Standalone Desktop App — ✅ Shipped (Linux; Win/macOS via CI)

Ship hnotes as a **single downloadable installer** (Linux AppImage/`.deb`/`.rpm`,
Windows `.msi`/NSIS `.exe`, macOS `.dmg`) alongside the existing Podman pod. The
architecture is well-suited: the frontend uses **relative** API paths
(`API_BASE = '/api/v1'`) and the backend is a self-contained Rust binary, so the
nginx layer (static-SPA serving + same-origin API) collapses into the binary.
That fused binary is packaged with **Tauri** (Rust + system-webview, no bundled
Chromium) to emit native installers from one codebase. See
`goals/68-standalone-desktop-app.md` and `documentation/desktop_build.md`.

**Shipped:** Phase 1 — `embed-ui` Cargo feature fuses the SPA into the backend
(serves SPA + API on one loopback port, per-user data dir, CSP headers). Phase 2
— `src-tauri/` Tauri shell runs the fused backend as a sidecar and opens the
window at its announced URL. Phase 3 — `tauri build` produces the installers;
Linux `.deb`/`.rpm`/`.AppImage` built + the AppImage verified running, plus a
`desktop-release` CI matrix for all three OSes. The container/pod deploy is
untouched — all of this is behind the off-by-default `embed-ui` feature.

**Deferred:** Flatpak target (separate manifest; Tauri emits deb/rpm/AppImage
natively), code-signing/notarization, auto-update.

#### Behaviour

- One installer per OS; app runs as a native window (Tauri) over a loopback
  server, notes stored in the OS-standard per-user data dir.
- The container/pod deploy stays a first-class target — installers are additive.

#### Architecture

- **Phase 1 — fuse the SPA into the binary:** serve `frontend/dist/` from axum
  (`rust-embed` for release / `ServeDir` for dev) mounted at `/` with an SPA
  fallback, alongside the `/api/v1` nest. Relative API paths keep working
  same-origin → **no frontend change**. Also: per-user `data_dir` default via the
  `dirs` crate, and move nginx's CSP into a tower layer. Independently useful (a
  single-port container image drops nginx too).
- **Phase 2 — Tauri shell:** window points at `http://127.0.0.1:PORT/` served by
  the fused binary (run as a sidecar), preserving the relative-path origin model.
- **Phase 3 — installer targets + optional CI matrix** for the per-OS bundles.

#### Acceptance

- The single binary serves the whole app on one port with no nginx/proxy.
- `tauri build` produces a runnable native bundle; notes persist in the per-user
  data dir; local/`host.containers.internal` Ollama still reachable.

#### Open questions / decisions

1. **`rust-embed` vs `ServeDir`** for Phase 1? (Rec: `rust-embed` release, dev
   `ServeDir` behind a feature.)
2. **Backend as Tauri sidecar vs embedded thread?** (Rec: sidecar first.)
3. **Chromeless-window-over-local-server (A) vs bundled assets + absolute API
   base (B)?** (Rec: A — least friction, keeps relative paths.)

#### Non-goals (v1)

- Auto-update, code-signing/notarization, multi-user/networked mode, mobile
  targets, and removing the container deploy.

---

### 69. Richer Plugin Capabilities (Sandboxed)  🔁 Respecced (draft)

Grow what a **sandboxed** plugin can do. The §36 system shipped a deliberately
minimal surface — six permissions and a handful of host functions — enough to
prove the architecture, not enough to host genuinely rich features. This spec
widens the host-function surface and the permission vocabulary so plugins can
carry real weight, **without leaving the WASM sandbox**.

> **Respec (2026-09):** an earlier draft of §69 was a "native trusted plugin
> tier" (in-process `cdylib`s) whose purpose was to let git be a plugin. That's
> reverted — git went back to **core (§62)**, and loading arbitrary native code
> guarded only by a consent prompt is the wrong trade for a self-hostable app.
> §69 is now about **more, finer permissions inside the sandbox** — all
> host-mediated. No native code, no "trust me" escape hatch.

#### Guiding principle: more power, still mediated

Every new capability is a **host function the backend implements** plus a
**permission that gates it** (same shape as today's `hnotes_read_note` returning
`-3` when `read_notes` isn't granted). The plugin never touches raw filesystem,
sockets, process, or `AppState`. "More permissions" means **finer-grained and
more numerous**, never "escape the sandbox" — a reviewer (and §70 curation) can
still read a manifest's permission list and know the blast radius. WASM stays
the one and only runtime; portability and safety are the whole point.

#### Capability areas (the concrete gaps)

1. **Plugin-private storage** (`plugin_storage`) — durable per-plugin state,
   namespaced and isolated from other plugins. Today a stateful plugin has to
   abuse the notes/db surface. **Shape decided: a scoped filesystem** under
   `<workspace>/.hnotes/plugins/<plugin-id>/`, exposed via host functions
   `hnotes_file_read` / `hnotes_file_write` / `hnotes_file_list` /
   `hnotes_file_delete` whose paths are **rooted at that dir** — the host prefixes
   the plugin-id root and re-applies the centralized escape guard
   ([[architecture_path_handling]]), so a plugin can never name another plugin's
   dir or reach outside the workspace. Chosen over a KV store because the files
   version cleanly under §62 git, stay human-inspectable, and match the §55/§57
   sidecar pattern. Drivers: §57 flashcards SRS state, §55 PDF annotations, §56
   clipper.
2. **Scoped workspace file access** (`read_files` / `write_files`, distinct from
   `read_notes`/`write_notes`) — read/write non-note workspace files (PDFs,
   images, assets) through a **path-guarded** host fn reusing the centralized
   escape guard ([[architecture_path_handling]]). Drivers: §55 PDF viewer,
   asset-processing plugins.
3. **Server-side event hooks** (`subscribe_events`) — the plugin's WASM export
   is invoked on note create / save / delete / rename (and db change), with a
   defined event payload. This is the hook the tag index, search index, §53
   tasks, and §57 flashcards all want; it makes §36's sketched `transform_note`
   a real, permissioned subscription.
4. **Mediated AI access** (`use_ai`) — **enabled.** `hnotes_ai_complete(prompt,
   opts)` calls the **user's configured** provider; the plugin never holds a key
   or endpoint. The host owns the AI client, enforces the §51 "AI is optional"
   gate (call fails cleanly when AI is off), counts the usage against the user's
   AI-usage surface, and lets the user **revoke AI per-plugin** independently of
   the plugin's other permissions. Sandbox-safe and unlocks a whole class of
   plugins (AI-powered actions, summarizers, taggers) — pairs with §63.
5. **Mediated query / search** (`query`) — `hnotes_query(fence)` over the §67
   unified engine and (when built) §51 semantic search, so plugins consume
   notes-as-data without reimplementing it.
6. **Richer client extension points** (client JS — sandbox-neutral, already runs
   in the main context in v1): register **editor extensions** (TipTap
   nodes/marks/input rules), **file-kind viewers** (open a custom file type
   full-pane — §55 needs this), **fence renderers** (a `​```<lang>​` block, like
   mermaid/katex), **command-palette commands** (§65), **context-menu items**,
   and **status-bar items** — beyond today's settings-panel / toolbar / sidebar
   / slash-command hooks.

#### Permission vocabulary (superset of §36's six)

Existing: `read_notes`, `write_notes`, `read_databases`, `write_databases`,
`http_fetch`, `local_http_fetch`.
New: `plugin_storage`, `read_files`, `write_files`, `subscribe_events`,
`use_ai`, `query`.

Each maps 1:1 to host functions / registration points. Unknown permissions are
**rejected cleanly at install** (a manifest may request one the host doesn't
know; the host refuses with a clear message rather than silently granting).

#### Architecture

- **New host functions** registered in `src/plugins/runtime.rs` beside the
  current ones, each guarded by its permission (mirror the existing
  `hnotes_read_note` permission-check + `-3` convention).
- **Event dispatch** — a fan-out at the existing note-CRUD hook point (the same
  one the tag/search indexes use) to plugins holding `subscribe_events`, invoked
  **async/bounded** so a slow or erroring handler can't block or fail a save.
- **Client extension registry** — extend the client hook API
  (`registerEditorExtension`, `registerFileViewer`, `registerFenceRenderer`,
  `registerCommands`, …). Still v1 main-context; iframe/worker isolation remains
  future work (already flagged in §36).
- **Backwards compatible** — existing plugins (the six permissions, the current
  four hooks) keep working unchanged; every addition is opt-in.

#### Acceptance

- A `plugin_storage` plugin persists and reads back state across restarts,
  isolated to its own namespace, with no access to another plugin's store.
- A `subscribe_events` plugin is invoked on note save with the path + content;
  a slow/erroring handler does **not** block or fail the save.
- A `use_ai` plugin gets a completion from the user's configured provider with
  no key/endpoint in its manifest; with AI disabled, the call fails cleanly
  (respects §51).
- A manifest requesting an **unknown** permission is rejected at install with a
  clear message (no silent grant).
- A `read_files` plugin cannot escape the workspace root (path-guard test); a
  plugin **without** `read_files` gets `-3` from the file host fn.

#### Open questions / decisions

1. ✅ **Storage shape — DECIDED: scoped filesystem** (`hnotes_file_*` under
   `.hnotes/plugins/<id>/`), not KV. Versions under §62 git, human-inspectable,
   matches the §55/§57 sidecar pattern.
2. **Event delivery guarantees** — best-effort fire-and-forget vs at-least-once
   with a queue? (Rec: best-effort v1; a plugin re-derives from a full walk on
   enable, like the existing indexes.)
3. **Observe vs mutate on save** — can a plugin *modify* content on save (a true
   `transform_note`), or only observe? (Rec: observe-only v1; mutating hooks are
   a footgun — revisit.)
4. ✅ **`use_ai` — DECIDED: enabled**, with plugin AI calls counted in the
   user's AI-usage surface and **revocable per-plugin**. Still open: whether to
   also expose model/temperature choice to the plugin or pin host defaults (Rec:
   pin host defaults v1; add opts later).
5. **Client extension isolation + how much editor reach to grant.** Client
   plugin code runs in the **main browser context** (no client sandbox in v1 —
   §36); an editor extension injects directly into the shared TipTap/ProseMirror
   instance and runs inside its transaction pipeline, so a bad one can freeze the
   editor, corrupt the document schema, or make notes **serialize to garbage on
   save** — real data loss, not just a broken panel. Two coupled decisions:
   - **How much reach does an "editor extension" get?** Fork:
     (a) **arbitrary ProseMirror/TipTap extensions** — maximally powerful (custom
     nodes with their own logic, keymaps, input rules, plugins), but unsafe for
     untrusted authors and **first-party-only** until real isolation exists; vs
     (b) a **constrained declarative node/mark API** — the plugin describes
     nodes/marks (schema + render, no arbitrary transaction code) and the host
     builds the TipTap extension, safe enough to open to third parties at the
     cost of capability.
     Rec: ship **(b)** as the third-party-safe surface, allow **(a)** for
     first-party/curated plugins only, both behind a visible "this plugin
     extends the editor" flag on the plugin card.
   - **What isolation architecture** eventually contains even case (a)? A
     `postMessage` bridge to an iframe/worker isolates panels cleanly but does
     **not** fit a ProseMirror extension's synchronous, per-transaction coupling
     — so this needs its own design (the §36 iframe-isolation follow-up may not
     generalize here). Rec: defer; treat (b) as the safe path until solved.

#### Non-goals (v1)

- Native / unsandboxed plugins (explicitly dropped — see the respec note; git is
  core, §62).
- iframe/worker isolation of client plugins (still future, tracked from §36).
- Mutating server-side transform hooks (observe-only for now).

---

### 70. Plugin Store (Curated Registry)  🆕 Spec (draft)

Give users an in-app way to **discover, install, and update** plugins from a
curated index, instead of hand-uploading ZIPs (§36). v1 is a **static,
first-party-curated registry** — a signed JSON manifest hosted on a CDN / GitHub
Pages — with the client doing browse/install/update against it. No central
service, accounts, or open submission in v1.

#### Guiding principle: a signed static index, self-hostable, curation over scale

Matches the project's ethos (self-hostable, no mandatory cloud). The registry is
just files:

- **`registry.json`** — the index: an array of plugin summaries (id, name,
  description, latest version, category, author, icon URL, min-host-version, the
  requested **permission list** so it's visible before install) + a per-version
  **download URL** and **`sha256`**.
- **Plugin packages** — the same WASM plugin ZIPs §36 already installs, hosted
  anywhere the URL resolves (releases, CDN, pages). Portable — no per-OS
  artifacts (a benefit of staying WASM-only; see §69).
- **Signature** — `registry.json` is signed by the **project key**; the client
  ships the public key, verifies the index, and verifies each package's
  `sha256` on download. Signing is for **integrity/authenticity** (this really
  is the plugin the registry vouches for), not a trust *tier* — every plugin is
  the same sandboxed WASM runtime. Everything is static and cacheable; the
  "store backend" is a CDN.

Self-hosters can **point at their own `registry_url`** or **add extra source
URLs** (each with its own trusted public key), so an org can run a private
registry. Multiple sources merge into one browse list, labelled by source.

#### Registry schema (v1)

```json
{
  "schema": 1,
  "updated": "2026-09-07T00:00:00Z",
  "plugins": [
    {
      "id": "com.hnotes.web-clipper",
      "name": "Web Clipper",
      "description": "Clip web pages into notes (§56).",
      "author": "hnotes",
      "category": "capture",
      "icon": "https://registry.hnotes.app/icons/web-clipper.png",
      "permissions": ["write_notes", "write_files", "http_fetch"],
      "latest": "1.0.0",
      "versions": [
        {
          "version": "1.0.0",
          "min_host": "0.33.0",
          "download": "https://.../com.hnotes.web-clipper-1.0.0.zip",
          "sha256": "…"
        }
      ]
    }
  ]
}
```

#### Behaviour

- **Browse** — a "Store" tab in `PluginsSection.svelte`: cards with name,
  description, author, category, the **requested permissions** shown up front
  (same §36 permission badges), and Install/Update.
- **Install** — client fetches the package from `download`, verifies `sha256`,
  hands the ZIP to the existing `POST /api/v1/plugins/upload` → the normal §36
  install (permission prompt, then Enable). No special trust step — every plugin
  is sandboxed WASM.
- **Update** — compare installed versions against `registry.latest`; show an
  "Update available" affordance; update = download+verify+reinstall preserving
  settings. Respect `min_host` (don't offer updates the host can't run).
- **Sources** — Settings lists registry sources (default: the project registry);
  add/remove a source URL + its public key. Fetching is the only network use;
  the index is cached with a TTL and a manual "Refresh".

#### Backend vs client split

Prefer a **thin backend proxy** over direct browser fetches: a
`GET /api/v1/plugin-registry` (and `/plugin-registry/refresh`) that the backend
fetches, signature-verifies, caches, and serves to the client. Reasons: (a)
signature verification and the trusted-key set live server-side, not in JS; (b)
avoids CORS on arbitrary registry hosts; (c) the desktop/embedded build (§68)
and the container build behave identically; (d) `sha256`/signature failures are
enforced where install actually happens. The browser only renders the list and
triggers install/update.

#### Acceptance

- With the default source configured, the Store tab lists the project's plugins
  from a signed `registry.json`; a tampered index (bad signature) is rejected
  with a clear error and nothing is listed from it.
- Installing a plugin from the store downloads, verifies `sha256`, and ends in a
  working install through the normal §36 permission prompt — no manual ZIP
  handling.
- An installed plugin with a newer `latest` shows "Update available"; updating
  preserves its settings; an update needing a higher `min_host` is not offered.
- Adding a second (self-hosted) source with its own key merges its plugins into
  the browse list, labelled by source; removing the source removes them.

#### Open questions / decisions

1. **Third-party listing policy** — v1 lists **first-party (project-authored)
   only**; when do third-party plugins get listed, and through what review?
   (Rec: first-party-only launch; a documented PR-based submission to the
   registry repo as the "curation" mechanism before any hosted submission
   service.)
2. **Signing key management** — one project key for the registry index; rotation
   story? (Rec: one key, documented rotation via a key-history file the client
   trusts.)
3. **Hosting** — GitHub Releases + a Pages `registry.json`, or a dedicated
   bucket/CDN? (Rec: Pages/Releases to start — zero infra, matches self-host
   ethos.)

#### Non-goals (v1)

- A hosted submission service, author accounts, ratings/reviews, download
  counts, or moderation queues (the "open marketplace" — a much larger surface;
  explicitly deferred).
- Paid plugins / licensing.
- Automatic background updates (updates are user-initiated in v1).

---

## Status Summary

| Phase            | Status         |
| ---------------- | -------------- |
| Phase 1 (MVP)    | ✅ Shipped     |
| Phase 2 (Middle) | ✅ Complete    |
| Phase 3 (Full)   | ✅ Complete    |
| Phase 5          | ✅ Complete    |
| Phase 6 (This)   | 🔄 In Progress |

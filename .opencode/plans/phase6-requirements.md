# Phase 6 Requirements Draft

> This will become the official requirements.md when plan mode ends.

# hnotes — Requirements (Phase 6)

> Phases 1–3 archived in `requirements-archive/requirements-phase1-2-3.md`.
> Phase 5 archived in `requirements-archive/requirements-phase5.md`.

## Phase 6: Dataviz, Mindmap, External API, Plugin System

### 33. Dataviz — Chart Embeds for Databases

Inline chart visualization embedded in notes, querying `.hnotesdb` databases and rendering results as charts.

- **Fenced code block syntax**: A `dataviz` language tag in a code block specifies a chart configuration. Example:
  ````markdown
  ```dataviz
  -- @from projects/tracker
  chart: bar
  x: Status
  y: Count
  ```
  ````
- **`-- @from <path>` directive**: Identical to `dbquery` — specifies which database to query. Configuration lines after `@from` use YAML-like key-value pairs (not SQL).
- **Chart types**: `bar`, `line`, `pie`, `scatter`, `area`, `table`, `heatmap`, `treemap`
- **Auto-SQL generation**: The frontend generates a SQL `SELECT` from the chart config and sends it to the existing `POST /api/v1/databases/:path/query` endpoint. For `y: Count`, the SQL includes `GROUP BY`. For `table`, it renders raw data (equivalent to a simple `dbquery`).
- **Rendering**: Each chart type renders as an interactive SVG/Canvas in the embed area. Charts are read-only — no cell editing (use `dbquery` for editing).
- **TipTap integration**: A `DatavizAwareCodeBlock` extension detects `language === 'dataviz'` and renders a `<DatavizEmbed>` below the editable code. `parseDatavizFence()` extracts path and config.
- **NoteViewer hydration**: `dataviz` blocks produce `<div data-dataviz-embed data-dataviz-path="..." data-dataviz-config="...">` placeholders, hydrated by `hydrateDatavizEmbeds()`.
- **Revision tracking**: Dataviz embeds subscribe to `dbRevisions[path]` and re-fetch data when the underlying database changes.
- **Error states**: Missing `@from`, invalid chart type, query errors, and empty results all display inline error messages.

### 34. Workspace Mindmap

A radial mindmap view of the workspace file tree enriched with backlink cross-links, always available via a toolbar button — not a file type.

- **Toolbar button**: A mindmap icon in the main toolbar opens the mindmap in a modal overlay.
- **Radial layout**: Root node (workspace name) in the center. Top-level folders radiate outward. Files leaf from their parent folder. Backlinks appear as dashed cross-link edges between file nodes.
- **Node content**: Each file/folder node shows the file's custom icon (emoji) and a truncated name. Click a node to open that file. Double-click a folder node to expand/collapse its children.
- **Backlink edges**: Files that link to each other via wikilinks have dashed connector edges, derived from the existing backlink index. Drawn in a lighter color to distinguish from tree edges.
- **Svelte Flow rendering**: Uses `@xyflow/svelte` (same as diagram editor). A `MindmapLayout` utility computes radial positions. Custom `MindmapNode` component for compact icon+label rendering.
- **Auto-generated**: Derived from file tree + backlink index — no manual editing or saving. Re-computed on open (or when the tree changes while the mindmap is open). State is ephemeral; no `.mindmap` file is created.
- **Interactivity**: Pan and zoom. Collapse/expand subtrees. Hover to highlight backlink connections. Double-click to open file.

### 35. External API with Authentication

Expose the existing hnotes API with optional API key authentication for third-party integrations.

- **API key authentication**: New middleware validates `Authorization: Bearer <key>`. If present and valid, request proceeds with attached permissions. If absent, request proceeds as unauthenticated (current local behavior preserved).
- **API key storage**: `<data_dir>/.api_keys.json`. Each key has `id`, `label`, `key_hash` (SHA-256), `permissions` (array of scopes: `read`, `write`, `admin`), `created_at`, `expires_at` (optional). Raw key shown only once at creation.
- **Key management endpoints** (require localhost or admin key):
  - `GET /api/v1/api-keys` — list keys (masked)
  - `POST /api/v1/api-keys` — create key (returns full key once)
  - `DELETE /api/v1/api-keys/:id` — revoke key
- **Middleware behavior**: No header → proceed normal. Valid key → attach permissions. Invalid key → `401 Unauthorized`.
- **Permission enforcement**: Route guards check permissions from the key. `read` permits GET. `write` permits POST/PUT/DELETE. `admin` permits all + key management.
- **CORS interaction**: `Authorization` header already whitelisted in CORS config. When CORS is `*`, credentials are not sent (browser limitation) — third-party browser integrations must configure explicit origins.
- **Configuration**: `config.yaml` gains `api_keys_enabled: bool` (default: `true`). When `false`, auth middleware is no-op.
- **Not in scope for v1**: Rate limiting, OAuth2, JWT tokens.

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
- **Permission model**: Declared in manifest, prompted on install. Pattern: `<action>:<resource>` (e.g. `read:notes`, `write:databases`). Enforced by the WASM runtime host functions.
- **Server-side (WASM)**:
  - `.wasm` binary runs in Wasmtime sandbox (no filesystem/network access except through host functions).
  - **Host functions**: `hnotes_read_note`, `hnotes_write_note`, `hnotes_query_database`, `hnotes_list_files`, `hnotes_http_fetch` (opt-in).
  - **Custom endpoints**: `GET|POST|PUT|DELETE /api/v1/plugins/<plugin-id>/<path>` routes to plugin's `handle_request` WASM export.
  - **Data transforms**: `transform_note` and `transform_dbquery_result` hooks for processing content on read/write.
- **Client-side (JS modules)**:
  - ES module (`client/index.js`) exports hook functions:
    - `registerSettingsPanel(container)` — add a section to Settings modal
    - `registerEditorToolbar(buttons)` — add buttons to note editor toolbar
    - `registerSidebarPanel(panel)` — add a sidebar panel
  - Runs in main browser context (v1 simplicity; iframe sandboxing is future work).
  - Accesses data through the hnotes API (potentially with API key auth).
- **Plugin endpoints**:
  - `POST /api/v1/plugins/upload` — upload ZIP, install plugin
  - `GET /api/v1/plugins` — list installed plugins with status
  - `PUT /api/v1/plugins/<id>/enable` — enable plugin (loads WASM + client)
  - `PUT /api/v1/plugins/<id>/disable` — disable plugin (unloads, keeps files)
  - `DELETE /api/v1/plugins/<id>` — remove plugin
  - `GET/PUT /api/v1/plugins/<id>/settings` — read/update plugin settings
- **V1 scope**: Plugin loader, manifest format, WASM runtime scaffolding, host function surface, client-side hook registration points, custom endpoint routing. Real-world plugins and an iframe sandbox are future work.

---

## Status Summary

| Phase            | Status      |
| ---------------- | ----------- |
| Phase 1 (MVP)    | ✅ Shipped  |
| Phase 2 (Middle) | ✅ Complete |
| Phase 3 (Full)   | ✅ Complete |
| Phase 5          | ✅ Complete |
| Phase 6 (This)   | 📋 Planning |

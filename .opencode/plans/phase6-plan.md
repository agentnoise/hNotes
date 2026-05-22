# Phase 6 Plan: Dataviz, Mindmap, External API, Plugin System

**Created**: 2026-05-19
**Status**: Planning

---

## Reference

Full requirements are in `requirements.md`.

---

## Goal Breakdown

### §33 Dataviz — Chart Embeds for Databases

- New TipTap extension `DatavizAwareCodeBlock` (mirrors `DbqueryAwareCodeBlock` pattern)
- New component `DatavizEmbed.svelte` — renders Chart.js charts from dbquery results
- New utility `parseDatavizFence()` — extracts `@from` path and YAML config from fence body
- New utility `generateDatavizSQL()` — converts chart config to SQL SELECT statement
- NoteViewer hydration: `hydrateDatavizEmbeds()` for read-only rendering
- Chart.js + `chartjs-chart-matrix` (heatmap) + `chartjs-chart-treemap` (treemap) as dependencies
- No backend changes — reuses existing `POST /api/v1/databases/:path/query`

### §34 Workspace Mindmap — ✅ Implemented (frontend v0.23.22)

- New component `MindmapOverlay.svelte` — full-screen overlay with Svelte Flow canvas (Background/Controls/MiniMap), Escape/backdrop close, hover-highlight of backlink edges
- New component `MindmapNode.svelte` — compact node with icon + truncated name; folders toggle collapse on double-click (Svelte Flow has no node-dblclick event, so handled in the node)
- New utility `mindmapLayout.ts` — wedge-based radial layout + graph builders (`buildMindmapGraph`, `buildBacklinkEdges`, `computeRadialLayout`, `nodeIconFor`); 18 unit tests
- New store `mindmap.svelte.ts` — open/close, ephemeral collapsed set, async backlink scan (loads each note once — no global index exists), hovered-node tracking
- Toolbar button (🧠 Mindmap) in the sidebar-bottom; overlay lazy-loaded
- Single-click a note opens it via `openTab()` (routes DBs/whiteboards/diagrams correctly) and closes the overlay
- No backend changes — uses existing file tree + per-note wikilink resolution

### §35 External API with Authentication

- New crate dependency: `ring` (SHA-256 hashing, constant-time comparison, secure random)
- New module `src/api/auth.rs` — API key middleware, bearer token extraction, permission guard
- New module `src/api/api_keys.rs` — CRUD handlers for key management
- New module `src/auth/` — key storage, hashing, validation logic
- New frontend store `apiKeys.svelte.ts`
- New frontend component `ApiKeysSection.svelte` — Settings section with key list, create, revoke
- Register in Settings sidebar after Icon Packs
- `config.yaml` gains `api_keys_enabled: bool` field
- One-time key reveal modal with copy-to-clipboard

### §36 Plugin System

- New crate dependency: `wasmtime` (WASM runtime)
- New module `src/plugins/` — manifest parsing, WASM loading, host functions, endpoint routing
- New module `src/api/plugins.rs` — upload, enable/disable, remove, settings CRUD
- New frontend store `plugins.svelte.ts`
- New frontend component `PluginsSection.svelte` — Settings section with install, enable/disable, remove, settings
- New frontend utility `pluginLoader.ts` — dynamic import of client JS modules, hook registration
- `slashCommandItems.ts` gains `registerPluginSlashCommands()` / `unregisterPluginSlashCommands()` for plugin command injection
- Client hooks: `registerSettingsPanel`, `registerEditorToolbar`, `registerSidebarPanel`, `registerSlashCommands`
- Plugin slash commands get `plugin:<plugin-id>:` ID prefix

---

## Technology Decisions

| Area             | Choice                                                              | Rationale                                                                                               |
| ---------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chart rendering  | Chart.js (MIT)                                                      | Covers all 8 chart types natively + plugins for heatmap/treemap. ~70KB gzipped. Svelte-friendly.        |
| Chart.js plugins | `chartjs-chart-matrix` (heatmap), `chartjs-chart-treemap` (treemap) | Official ecosystem plugins, MIT licensed                                                                |
| API key crypto   | `ring` crate                                                        | SHA-256 hashing + constant-time comparison + secure random. Standard Rust crypto. No JWT/argon2 needed. |
| Key IDs          | `uuid::Uuid::new_v4()` (already a dependency)                       | No new dependency needed                                                                                |
| WASM runtime     | `wasmtime`                                                          | Standard Rust WASM runtime. Sandboxed, no filesystem/network by default.                                |
| Auth middleware  | `axum::middleware::from_fn_with_state`                              | Axum-native pattern. Stateless, no sessions.                                                            |

---

## Implementation Order

1. **§35 External API + Auth** — foundational; other API-consuming features (plugins) depend on it
2. **§33 Dataviz** — no backend changes, pure frontend addition; can parallel with §35
3. **§34 Mindmap** — no backend changes, reuses Svelte Flow; can parallel with §35
4. **§36 Plugin System** — depends on §35 for auth; most complex, needs WASM infrastructure; build last

Within each goal: backend first (if needed), then frontend store, then frontend components, then tests.

---

## Dependencies

- §33 has no backend changes and no dependency on §35 or §36
- §34 has no backend changes and no dependency on §35 or §36
- §35 is independent — can be built in parallel with §33/§34
- §36 depends on §35 (auth layer for plugin API endpoints)
- §36 client slash command hooks are independent of §33/§34

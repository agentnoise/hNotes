# Goal 36: Plugin System

**Section:** §36
**Depends on:** §35 (auth layer for plugin API endpoints)
**Blocks:** None

## Objective

Build a hybrid plugin system with server-side WASM sandboxing for custom endpoints and data processing, and client-side JS modules for UI extension hooks including custom slash commands.

## Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| WASM runtime | `wasmtime` crate | Sandboxed plugin execution |
| Host functions | Wasmtime imports | Controlled API surface for plugins |
| Plugin storage | `<data_dir>/.plugins/<id>/` | Manifest + WASM + client JS |
| Client modules | ES dynamic `import()` | Load plugin JS at runtime |
| Settings UI | `PluginsSection.svelte` | Install, enable/disable, configure |
| Slash commands | `registerPluginSlashCommands()` | Plugin-injected editor commands |

## Sub-Goals

### 36A: Plugin manifest + storage
- [x] Add `wasmtime` dependency to `Cargo.toml`
- [x] Create `src/plugins/mod.rs`
  - `PluginManifest` struct: `id`, `name`, `version`, `description`, `permissions`, `server?`, `client?`, `settings?`
  - `PluginSettingDef` struct: `key`, `label`, `type`, `required?`
  - `InstalledPlugin` struct: `manifest`, `enabled`, `status` (enabled/disabled/error)
  - `validate_manifest(json) -> Result<PluginManifest>` — validate required fields, id format, permission format
- [x] Create `src/plugins/storage.rs`
  - `list_plugins(root) -> Vec<InstalledPlugin>`
  - `install_plugin(root, zip_bytes) -> Result<InstalledPlugin>` — extract ZIP, validate manifest, store
  - `remove_plugin(root, plugin_id)` — delete directory
  - `load_plugin_settings(root, plugin_id) -> HashMap<String, String>`
  - `save_plugin_settings(root, plugin_id, settings)` — atomic JSON write
- [x] Create `src/plugins/manifest.rs` tests — manifest validation, bad manifest, missing fields (13 tests)

### 36B: WASM runtime + host functions
- [x] Create `src/plugins/runtime.rs`
  - `PluginRuntime` struct wrapping Wasmtime `Engine` + `Store`
  - `load_plugin()` — compile + instantiate WASM module with fuel metering
  - Host function registration:
    - `hnotes_read_note(path, len) -> i32` — requires `ReadNotes`
    - `hnotes_write_note(path, len, content, len) -> i32` — requires `WriteNotes`
    - `hnotes_list_files(prefix, len) -> i32` — requires `ReadNotes`
    - `hnotes_query_database(path, len, sql, len) -> i32` — requires `ReadDatabases`
    - `hnotes_http_fetch(url, len, method, len, headers, len, body, len) -> i32` — requires `HttpFetch`
  - Permission checks before each host function call
  - Instance lifecycle: `load_plugin()`, `unload_plugin()`, `call_handle_request()`, `is_loaded()`
- [x] Create `src/plugins/runtime.rs` tests — runtime creation, error display, permission checks, load/unload (6 tests)
- [x] Wire runtime into AppState and enable/disable plugin API handlers

### 36C: Plugin API endpoints
- [x] Create `src/api/plugins.rs`
  - `POST /api/v1/plugins` — upload ZIP (multipart), install plugin
  - `GET /api/v1/plugins` — list installed plugins with status
  - `GET /api/v1/plugins/:id` — get plugin detail including settings
  - `PUT /api/v1/plugins/:id/enable` — enable plugin (load WASM if present, store enabled flag)
  - `PUT /api/v1/plugins/:id/disable` — disable plugin (unload WASM, store disabled flag)
  - `DELETE /api/v1/plugins/:id` — remove plugin (delete files)
  - `GET /api/v1/plugins/:id/settings` — read plugin settings
  - `PUT /api/v1/plugins/:id/settings` — update plugin settings
- [x] Register routes in `src/api/mod.rs`

### 36D: Frontend — Plugins store
- [x] Create `frontend/src/stores/plugins.svelte.ts`
  - `loadPlugins()` — fetch `GET /api/v1/plugins`
  - `getPlugins()` — reactive list
  - `installPlugin(zipFile)` — upload ZIP
  - `enablePlugin(id)` / `disablePlugin(id)` — toggle
  - `removePlugin(id)` — delete
  - `loadPluginSettings(id)` / `savePluginSettings(id, settings)` — CRUD
  - `resetPluginsStore()` — clear state
- [x] Add `PluginSummary`, `ListPluginsResponse`, `PluginDetailResponse` types to `frontend/src/types/index.ts`
- [x] Add plugin API functions to `frontend/src/api/client.ts`

### 36E: Frontend — PluginsSection Settings UI
- [x] Create `frontend/src/components/PluginsSection.svelte`
  - Plugin table: name, version, status badge, server/client indicators, action buttons
  - "Install Plugin" button → file picker (`.zip` filter) → upload
  - Enable/Disable toggle per plugin
  - Remove → ConfirmModal → DELETE
  - Error states: install failure message
- [x] Register section in Settings: `registerSection({ id: 'plugins', label: 'Plugins', icon: '🧩', component: ... })`
  - Place after API Keys in `FileTree.svelte`

### 36F: Client-side plugin loader + hooks
- [x] Create `frontend/src/utils/pluginLoader.ts`
  - `loadPluginClient(pluginId, clientJsPath)` — dynamic `import()` of client module
  - `unloadPluginClient(pluginId)` — cleanup registered hooks
  - `syncPluginClients()` — sync loaded plugins with enabled state
  - `isPluginLoaded(pluginId)` — check if loaded
  - Hook registration dispatch for `registerSlashCommands`, `registerSettingsPanel`, `cleanup`
- [x] Update `frontend/src/utils/slashCommandItems.ts`
  - Add `registerPluginSlashCommands(pluginId, commands)` — prefix IDs with `plugin:<pluginId>:`, append to commands
  - Add `unregisterPluginSlashCommands(pluginId)` — remove commands matching plugin prefix
  - Add `getPluginSlashCommands()` — return all registered plugin commands
  - Updated `filterSlashCommands()` to include plugin commands
- [x] Create `frontend/src/utils/pluginLoader.test.ts` — client module loading, state tests (3 tests)
- [x] Create `frontend/src/utils/slashCommandItems.plugin.test.ts` — registration, unregistration, filtering (8 tests)

### 36G: Tests
- [x] `src/plugins/manifest.rs` tests — manifest validation (13 tests)
- [x] `src/plugins/storage.rs` tests — install, list, remove, settings CRUD (8 tests)
- [x] `src/plugins/runtime.rs` tests — runtime creation, error display, permission checks, load/unload (6 tests)
- [x] `src/api/plugins.rs` integration tests — list empty, upload, get detail, enable/disable, settings CRUD, delete, duplicate, nonexistent, invalid ID (9 tests)
- [x] `frontend/src/utils/pluginLoader.test.ts` (3 tests)
- [x] `frontend/src/utils/slashCommandItems.plugin.test.ts` (8 tests)
- [x] Verify `cargo test --all` passes — 704 tests
- [x] Verify `cargo clippy -- -D warnings` passes
- [x] Verify `npx svelte-check --threshold error` passes — 0 errors
- [x] Verify `npx vitest run` passes — 2279 tests

## Verification
- [x] Backend: 704 tests pass, clippy clean
- [x] Frontend: 2279 tests pass, svelte-check 0 errors
- [ ] Manual: Create a test plugin ZIP and verify install/enable/disable/remove flow

## Shipped Notes

**Backend v0.23.0**, **Frontend v0.23.0**, branch `goal-36-plugin-system`

- 36A: Plugin manifest types (`PluginManifest`, `PluginPermission`, `PluginServerConfig`, `PluginClientConfig`, `PluginSettingDef`, `SlashCommandDef`, `InstalledPlugin`, `PluginStatus`) with full validation — 13 unit tests
- 36A: Plugin storage (list, install from ZIP, remove, get, settings CRUD, get WASM bytes, get client JS path) — 8 storage tests
- 36B: WASM runtime (`PluginRuntime` with wasmtime 44, fuel metering, host function registration with permission checks, instance lifecycle) — 6 runtime tests
- 36C: Plugin API endpoints (8 routes: list, upload, get detail, enable, disable, delete, get settings, update settings) — 9 integration tests
- 36D: Frontend plugins store + TypeScript types + API client functions
- 36E: `PluginsSection.svelte` Settings UI with install, enable/disable, remove
- 36F: `pluginLoader.ts` client-side loader with slash command registration — 3 + 8 tests
- 36G: Full test coverage for manifest, storage, runtime, and API integration

## Version Target
- Backend: v0.23.0 ✓
- Frontend: v0.23.0 ✓
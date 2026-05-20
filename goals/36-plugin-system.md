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
- [ ] Add `wasmtime` dependency to `Cargo.toml`
- [ ] Create `src/plugins/mod.rs`
  - `PluginManifest` struct: `id`, `name`, `version`, `description`, `permissions`, `server?`, `client?`, `settings?`
  - `PluginSettingDef` struct: `key`, `label`, `type`, `required?`
  - `InstalledPlugin` struct: `manifest`, `enabled`, `status` (enabled/disabled/error)
  - `validate_manifest(json) -> Result<PluginManifest>` — validate required fields, id format, permission format
- [ ] Create `src/plugins/storage.rs`
  - `list_plugins(root) -> Vec<InstalledPlugin>`
  - `install_plugin(root, zip_bytes) -> Result<InstalledPlugin>` — extract ZIP, validate manifest, store
  - `remove_plugin(root, plugin_id)` — delete directory
  - `load_plugin_settings(root, plugin_id) -> HashMap<String, String>`
  - `save_plugin_settings(root, plugin_id, settings)` — atomic JSON write
- [ ] Create `src/plugins/mod.rs` tests — manifest validation, bad manifest, missing fields

### 36B: WASM runtime + host functions
- [ ] Create `src/plugins/runtime.rs`
  - `PluginRuntime` struct wrapping Wasmtime `Engine` + `Store`
  - `load_wasm(wasm_bytes) -> Result<PluginInstance>` — compile + instantiate WASM module
  - Host function registration:
    - `hnotes_read_note(path) -> String` — requires `read:notes`
    - `hnotes_write_note(path, content)` — requires `write:notes`
    - `hnotes_query_database(path, sql) -> String` (JSON) — requires `read:databases`
    - `hnotes_list_files(prefix?) -> String` (JSON) — requires `read:files`
    - `hnotes_http_fetch(url, method, headers, body?) -> String` (JSON) — requires `http:fetch`
  - Permission checks before each host function call
  - Instance lifecycle: `instantiate()`, `call_handle_request()`, `call_transform()`, `drop()`
- [ ] Create `src/plugins/runtime.rs` tests — load guest module, call host function, permission denied

### 36C: Plugin API endpoints
- [ ] Create `src/api/plugins.rs`
  - `POST /api/v1/plugins/upload` — upload ZIP, install plugin
  - `GET /api/v1/plugins` — list installed plugins with status
  - `PUT /api/v1/plugins/:id/enable` — enable plugin (load WASM, store enabled flag)
  - `PUT /api/v1/plugins/:id/disable` — disable plugin (unload WASM, store disabled flag)
  - `DELETE /api/v1/plugins/:id` — remove plugin (unload + delete files)
  - `GET /api/v1/plugins/:id/settings` — read plugin settings
  - `PUT /api/v1/plugins/:id/settings` — update plugin settings
  - Custom endpoint catch-all: `ANY /api/v1/plugins/:id/*path` — route to WASM `handle_request`
- [ ] Register routes in `src/api/mod.rs`

### 36D: Frontend — Plugins store
- [ ] Create `frontend/src/stores/plugins.svelte.ts`
  - `loadPlugins()` — fetch `GET /api/v1/plugins`
  - `getPlugins()` — reactive list
  - `installPlugin(zipFile)` — upload ZIP
  - `enablePlugin(id)` / `disablePlugin(id)` — toggle
  - `removePlugin(id)` — delete
  - `getPluginSettings(id)` / `updatePluginSettings(id, settings)` — CRUD
  - `InstalledPlugin` type, `PluginManifest` type

### 36E: Frontend — PluginsSection Settings UI
- [ ] Create `frontend/src/components/PluginsSection.svelte`
  - Plugin card list: name, version, description, status badge, permissions badges, action buttons
  - "Install Plugin" button → file picker (`.zip` filter) → upload
  - Enable/Disable toggle per plugin
  - Settings gear → inline settings panel (key-value form + custom UI from plugin hook)
  - Remove → ConfirmModal → DELETE
  - Error states: invalid ZIP, manifest validation, WASM load failure (Error badge)
- [ ] Register section in Settings: `registerSection({ id: 'plugins', label: 'Plugins', icon: '🧩', component: ... })`
  - Place after API Keys in `FileTree.svelte`
- [ ] Create `frontend/src/components/PluginsSection.test.ts`
  - List rendering, install flow, enable/disable, remove, settings

### 36F: Client-side plugin loader + hooks
- [ ] Create `frontend/src/utils/pluginLoader.ts`
  - `loadPluginClient(pluginId, clientJsPath)` — dynamic `import()` of client module
  - `unloadPluginClient(pluginId)` — cleanup registered hooks
  - Hook registration dispatch:
    - `registerSettingsPanel(container)` → mount into plugin settings area
    - `registerEditorToolbar(buttons)` → append to editor toolbar
    - `registerSidebarPanel(panel)` → append to sidebar
    - `registerSlashCommands()` → append to slash command list
- [ ] Update `frontend/src/utils/slashCommandItems.ts`
  - Add `registerPluginSlashCommands(pluginId, commands)` — prefix IDs with `plugin:<pluginId>:`, append to `SLASH_COMMANDS`
  - Add `unregisterPluginSlashCommands(pluginId)` — remove commands matching prefix
  - Export for use by `pluginLoader.ts`

### 36G: Tests
- [ ] `src/plugins/mod.rs` tests — manifest validation
- [ ] `src/plugins/storage.rs` tests — install, list, remove, settings CRUD
- [ ] `src/plugins/runtime.rs` tests — WASM load, host function calls, permission denied
- [ ] `src/api/plugins.rs` integration tests — upload, enable, disable, custom endpoint, settings
- [ ] `frontend/src/components/PluginsSection.test.ts` (covered in 36E)
- [ ] `frontend/src/utils/pluginLoader.test.ts` — client module loading, hook registration, slash command injection
- [ ] Verify `cargo test --all` passes
- [ ] Verify `cargo clippy -- -D warnings` passes
- [ ] Verify `npx svelte-check --threshold error` passes
- [ ] Verify `npx vitest run` passes

## Verification
- [ ] Create a test plugin ZIP with manifest + minimal WASM + client JS
- [ ] Install via Settings → Plugins section
- [ ] Enable plugin → verify WASM loads, client hooks register
- [ ] Verify custom slash command appears in editor `/` menu
- [ ] Call custom endpoint: `curl http://localhost:9080/api/v1/plugins/test-plugin/hello` → plugin response
- [ ] Disable plugin → slash command removed, endpoint returns 404
- [ ] Remove plugin → files cleaned up

## Version Target
- Backend: v0.23.0 (new feature, minor bump)
- Frontend: v0.23.0 (new feature, minor bump)
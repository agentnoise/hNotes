# Code Review — Section 4: Plugins (WASM, lifecycle, dispatch)

**Reviewed:** 2026-06-02
**Scope:** `src/plugins/{mod,manifest,runtime,storage}.rs` (2,594 LOC) + `src/api/plugins.rs` (555 LOC) + `src/api/state.rs` (plugin runtime wiring)
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The plugin system is well-architected: Wasmtime with fuel-based resource limits, SSRF guard in HTTP fetch, explicit permission model enforced at host-function level, JSON manifest validation, atomic settings/state writes. The threat model is clear (plugins are user-installed third-party code; the sandbox is the defense-in-depth, but the explicit permissions narrow the blast radius if a plugin misbehaves).

The biggest issues are:
1. **P1: `hnotes_write_note` is NOT atomic** — uses `std::fs::write` directly, can leave partial files on crash (line 658 of `runtime.rs`)
2. **P1: Plugins are not reloaded on server startup** — AppState wires the runtime but never calls `load_plugin` for enabled plugins, so restart silently disables all plugins
3. **P1: `install_plugin` reads zip bytes twice and creates dir before second pass** — if the second pass fails the plugin is left in a half-installed state with no manifest

---

## Findings

### Security

#### [P1-001] `hnotes_write_note` uses `std::fs::write` (non-atomic)
**Status:** Open
**File:** `src/plugins/runtime.rs:658`
**Issue:** `if std::fs::write(&safe, content.as_bytes()).is_err() { return RC_ERR_GENERIC; }` — direct write without temp-file-then-rename. If the host crashes mid-write, the target file is left truncated or partial. The plugin wrote valid bytes from its perspective but the user sees a corrupted note on next load. Section 2 flagged this pattern in `write_note_at`, `save_trash_metadata`, etc.; this is the same anti-pattern in the plugin path.
**Fix:** Use the same `atomic_write_json` pattern (or a generic `atomic_write_bytes`):
```rust
let tmp = safe.with_extension("md.tmp");
std::fs::write(&tmp, content.as_bytes())?;
std::fs::rename(&tmp, &safe)?;
```

#### [P1-002] Plugins not reloaded on server startup
**Status:** Open
**Files:** `src/api/state.rs` (no startup-time load), `src/api/plugins.rs:205-278` (only loads on `enable_plugin` HTTP call)
**Issue:** A user who enables a plugin, restarts the server, then makes an HTTP call to the plugin endpoint gets `409 CONFLICT — Plugin is not enabled` (from `dispatch_plugin_endpoint:489-495`), even though the plugin's `state.json` says `enabled=true`. The first call to a plugin endpoint will continue to fail until the user manually re-enables via the API. The plugin_runtime is wired in `AppState::new` but never rehydrated.
**Fix:** Add a startup hook in `AppState::new` (or `main`):
```rust
for plugin in plugins::list_plugins(&storage.root_dir())? {
    if plugin.enabled && plugin.manifest.server.is_some() {
        let bytes = plugins::get_plugin_wasm_bytes(&storage.root_dir(), &plugin.manifest.id)?;
        runtime.load_plugin(&plugin.manifest.id, &bytes, server_cfg, &perms, plugins_root).await?;
    }
}
```
This is the kind of "works in dev, breaks in prod" bug that only surfaces on restart.

#### [P1-003] `install_plugin` reads ZIP twice and creates dir before second pass
**Status:** Open
**File:** `src/plugins/storage.rs:105-201`
**Issue:** Lines 113-134 iterate the ZIP to find and validate the manifest. Lines 150-183 iterate *again* to extract all files. The plugin directory is created on line 148 (`fs::create_dir_all(&plugin_dir)`), but this happens AFTER manifest validation. If the second pass fails partway (corrupt zip, I/O error), the plugin directory is left in a half-extracted state with no manifest, so subsequent `list_plugins` will skip it (line 37: `if !manifest_path.exists() { continue; }`) but it's not cleaned up. An orphaned `plugin_dir/wasm_files_only/` is confusing for the user.
**Fix:** Extract to a staging directory first (e.g., `.plugins/.staging/{uuid}/`), then atomic-rename to `.plugins/{plugin_id}/` on success. If extraction fails, just delete the staging dir. This is the same pattern as the atomic write.

#### [P2-001] `walk_dir` (plugin host function) can be DOSed via huge tree
**Status:** Open
**File:** `src/plugins/runtime.rs:716-744`
**Issue:** The 5000-entry cap is good, but `walk_dir` is called from `hnotes_list_files` with no rate limiting. A plugin with `ReadNotes` permission can call it in a loop, each invocation reading up to 5000 file entries from disk. This is a CPU/IO DoS vector.
**Fix:** Add per-plugin rate limit on host function calls (e.g., 100 calls/second/permission). Or: cap the *plugin's total CPU* via the fuel limit (already in place, 1B fuel per call) — but `walk_dir` is host-side, not WASM-side, so fuel doesn't apply. Host function rate limiting is the answer.

#### [P2-002] `hnotes_read_note` can be used to read arbitrary-sized files
**Status:** Open
**File:** `src/plugins/runtime.rs:608-616`
**Issue:** `let content = match std::fs::read(&safe) { ... }` reads the entire file into host memory. A plugin could call `hnotes_read_note("bigfile.md")` on a 1GB+ file, allocate 1GB in the host process. The `sanitize_path` ensures the file is in the workspace, but doesn't enforce a size cap.
**Fix:** Add a max file size constant (e.g., 50MB) and return `RC_ERR_GENERIC` if exceeded. Or: stream the file in chunks (would require ABI change).

#### [P2-003] `hnotes_http_fetch` follows redirects blindly
**Status:** Open
**File:** `src/plugins/runtime.rs:1024-1031`
**Issue:** `req_builder.send()` follows redirects by default. The SSRF guard only checks the *initial* URL; a redirect to `http://127.0.0.1:80/` would bypass the guard. An attacker (or malicious plugin) could craft an external URL that 302s to a private IP, and the host's HTTP client would fetch it.
**Fix:** Disable auto-redirect, or re-validate the URL after each redirect. `reqwest::blocking::Client::builder().redirect(Policy::none())` and re-run `is_url_allowed_with_perms` on `Location` headers.

#### [P2-004] Plugin HTTP fetch body is lossily decoded UTF-8 (already documented, but worth flagging)
**Status:** Open (already documented in `dispatch_plugin_endpoint:507-509`)
**File:** `src/api/plugins.rs:510`
**Issue:** `String::from_utf8_lossy(&body).to_string()` replaces invalid UTF-8 with U+FFFD. If a plugin needs binary I/O (e.g., a 3D model file), this corrupts the data. The current ABI is text-only.
**Fix:** Add `hnotes_http_fetch_binary` host function that takes an `out_ptr` for raw bytes (with `out_cap` cap). Or document the limitation in the plugin author guide and accept the trade-off for MVP.

#### [P2-005] Plugin SSRF guard is `#[allow(dead_code)]` despite being called
**Status:** Open (false positive)
**File:** `src/plugins/runtime.rs:1057`
**Issue:** The function `is_url_allowed_with_perms` is used at line 979. The `#[allow(dead_code)]` annotation is unnecessary and adds noise.
**Fix:** Remove the `#[allow(dead_code)]` annotation.

#### [P2-006] No host-side cap on `out_cap` parameter from plugin
**Status:** Open
**File:** `src/plugins/runtime.rs:577-583` (and 9 other host functions)
**Issue:** `out_cap: i32` is passed by the plugin. A malicious plugin could pass `i32::MAX` (2GB). The host would attempt `data[start..end].copy_from_slice(bytes)` if `bytes.len() < 2GB`. The plugin's linear memory is its own concern, but the host's *read buffer* (e.g., `let content = std::fs::read(&safe)`) could be up to 2GB. Each host function should enforce a max output size (e.g., 64MB) before calling `write_bytes`.
**Fix:** `const MAX_PLUGIN_OUTPUT: usize = 64 * 1024 * 1024;` and check at the start of each read-style host function:
```rust
if out_cap as usize > MAX_PLUGIN_OUTPUT { return RC_ERR_BUFFER_TOO_SMALL; }
```

#### [P2-007] `permissions: format!("{:?}", p)` is wrong (also P2-014 in API review)
**Status:** Open (cross-section)
**File:** `src/api/plugins.rs:134`
**Issue:** `plugin.manifest.permissions.iter().map(|p| format!("{:?}", p).to_lowercase()).collect()` — `format!("{:?}", p)` produces `ReadNotes` not `read_notes`. The `.to_lowercase()` is applied AFTER `{:?}` so `ReadNotes` becomes `readnotes`, not `read_notes`. The frontend probably expects `read_notes` (snake_case, as declared in the JSON manifest).
**Fix:** Match the existing serde rename convention:
```rust
permissions: plugin.manifest.permissions.iter().map(|p| match p {
    PluginPermission::ReadNotes => "read_notes",
    PluginPermission::WriteNotes => "write_notes",
    // ...
    }.to_string()).collect(),
```

#### [P3-001] `hnotes_query_database` has no row count limit
**Status:** Open
**File:** `src/plugins/runtime.rs:746-791`
**Issue:** A plugin with `ReadDatabases` can run a SELECT that returns 1M rows. The whole result is serialized to JSON and written to plugin memory. DoS vector.
**Fix:** Add a max row count (e.g., 10,000) and truncate the response with a `truncated: true` flag.

#### [P3-002] `hnotes_get_request_body` is registered but the body is always empty for HTTP dispatches
**Status:** Open (likely intentional)
**File:** `src/plugins/runtime.rs:572-583`
**Issue:** The body is set in `execute_handle_request:492` to `body.as_bytes().to_vec()` (which is the request body), so it's NOT empty for HTTP dispatches. But for scheduler ticks, the body is the plugin's settings JSON. The host function just returns it verbatim. The plugin author could be confused about when the body is settings vs the actual HTTP body. Worth a comment.
**Fix:** Add a comment in the host function explaining the body source per invocation type.

---

### DRY (Don't Repeat Yourself)

#### [P2-008] Plugin storage load/save pattern duplicated 4×
**Status:** ✅ Closed (Sprint 4, Pattern 12 — `load_or_default<T>` + `load_or_default_lossy<T>` extracted to `storage::helpers`; all 4 plugin storage call sites migrated alongside auth)
**File:** `src/plugins/storage.rs:328-346` (`load_plugin_state`/`save_plugin_state`) + `load_plugin_settings`/`save_plugin_settings` (lines 252-290)
**Issue:** Same `if !path.exists() { return default; }` + `fs::read_to_string` + `serde_json::from_str` pattern in 4 functions. The auth module has the same duplication (Section 3 P2-013). This is now a project-wide pattern.

#### [P2-009] `validate_plugin_id` called in every storage function
**Status:** ✅ Closed (sprint8-plugin-internals, 2026-06-08)
**File:** `src/plugins/storage.rs:72, 204, 222, 253, 278`
**Issue:** Same `validate_plugin_id(plugin_id).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?` in 5 functions. The pattern is identical.
**Resolution:** Extracted `fn plugin_dir(root: &Path, plugin_id: &str) -> io::Result<PathBuf>` in `storage.rs` combining the validate + `root.join(PLUGINS_DIR).join(plugin_id)` step. Five callers (`get_plugin`, `remove_plugin`, `set_plugin_enabled`, `load_plugin_settings`, `save_plugin_settings`) each lose 2 lines of boilerplate. Did NOT remove storage-layer validation in favor of API-layer pre-validation — the storage functions are also called transitively from the WASM runtime (`reload_enabled_plugins` → `list_plugins`; `get_plugin_wasm_bytes` from `enable_plugin`) where API-layer pre-validation isn't the contract. Storage owns its own input safety. The helper does NOT verify directory existence — each caller keeps its own contract (`get_plugin` returns `Ok(None)`, the others return `Err(NotFound)`). Net **-10 LOC**; 977/977 backend tests pass.

#### [P2-010] `blocking()` triple-match pattern duplicated 6× in `api/plugins.rs`
**Status:** ✅ Closed 2026-06-06 (Pattern 7 — all 6 `api/plugins.rs` triple-matches migrated to `Result<_, AppError>` + `??` propagation; per-file helpers folded into AppError's stock mapping)
**File:** `src/api/plugins.rs:60-68, 115-153, 178-202, 222-277, 296-305, 316-325, 336-345, 363-372, 391-438`
**Issue:** Same `match blocking(...).await { Ok(Ok(x)) => ..., Ok(Err(e)) => AppError::new(e).into_response(), Err(e) => e.into_response() }` pattern in 9 places. Section 1 flagged this as a project-wide pattern.

#### [P2-011] `PluginSummary::from` rebuilds the status string
**Status:** ✅ Closed (sprint8-plugin-internals, 2026-06-08)
**File:** `src/api/plugins.rs:29-46`
**Issue:** The `status` field is converted to a string in `From<&InstalledPlugin>`. The same conversion is also done inline in `get_plugin_detail:136-140` and `dispatch_plugin_endpoint:138`. Three places convert `PluginStatus` to display string.
**Resolution:** Audit found 2 sites in the current code (the dispatch_plugin_endpoint inline match was removed during prior P2-010 cleanup). Added `impl std::fmt::Display for PluginStatus` in `src/plugins/manifest.rs` matching the existing wire strings (`"enabled"`, `"disabled"`, `"error: <msg>"`). Replaced both 4-line match blocks in `api/plugins.rs` with `p.status.to_string()`. Added drift-guard unit test `test_plugin_status_display_matches_wire_strings` pinning the exact strings — `PluginStatus` has `#[serde(rename_all = "snake_case")]` but the enum is never directly serialized; Display owns the wire format, so the test asserts Display output rather than serde. Note: PluginStatus's wire format is INTENTIONALLY different from `PluginPermission`'s (§01 P2-011 case) — Permission uses serde-snake-case, Status uses Display because the `Error(String)` variant needs a non-serde encoding. Both now have drift-guard tests pinning their respective contracts. Net **-6 LOC**; 977/977 backend tests pass.

#### [P2-012] Server config reconstruction in `enable_plugin` is fragile
**Status:** ✅ Closed (sprint8-plugin-internals, 2026-06-08)
**File:** `src/api/plugins.rs:248-253`
**Issue:** `runtime.load_plugin(&pid, &wasm_bytes, &PluginServerConfig { wasm: String::new(), endpoints, schedule }, &perms, &root_path)` — the `wasm` field is set to empty string because it's not used by the runtime (it just needs to be present for the struct). This is a code smell — the runtime should accept only the fields it needs.
**Resolution:** Audit found 2 production reconstruction sites (the cr called out `api/plugins.rs::enable_plugin`; also `runtime::reload_enabled_plugins` at startup), plus 6 test sites building the same placeholder. Changed `PluginRuntime::load_plugin` signature from `&PluginServerConfig` to `endpoints: &[String], schedule: Option<&PluginScheduleConfig>` — the two fields the function actually reads. Both production sites now pass `&server_config.endpoints, server_config.schedule.as_ref()` directly. 6 test sites drop their `PluginServerConfig { wasm: "m.wasm".to_string(), ... }` placeholders in favor of a plain `endpoints` vec + optional `schedule` — tests read more honestly now (they always built the `wasm:` field as a fake dummy because the runtime ignored it). Doc comment on `load_plugin` records that `endpoints` is used only to count permitted endpoints for the startup log line; there is no per-endpoint registration at the WASM layer. The `PluginServerConfig` struct itself is unchanged (still used by manifest parsing and HTTP responses). Net **-26 LOC** across runtime.rs + api/plugins.rs; 977/977 backend tests pass including the 6 migrated WASM tests.

---

### Efficiency

#### [P2-013] `enable_plugin` reads WASM bytes via blocking task
**Status:** Open
**File:** `src/api/plugins.rs:235-238`
**Issue:** `blocking(move || { plugins::get_plugin_wasm_bytes(root, &plugin_id_for_wasm) }).await` — reads the WASM file (potentially MB) via a blocking task. Then the runtime loads it (also blocking, also via spawn_blocking inside `call_handle_request`). The first call is unnecessary because `get_plugin` already loaded the manifest; we could pass the bytes through.
**Fix:** Load the WASM file once at install time, store in `state.json` (or a separate `wasm.bin` cache). The enable path just calls `runtime.load_plugin` with the cached bytes.

#### [P2-014] `list_plugins` re-reads every manifest on every call
**Status:** Open
**File:** `src/plugins/storage.rs:20-69`
**Issue:** `list_plugins` reads the directory, then for each plugin reads the manifest from disk. There's no in-memory cache. Every `GET /api/v1/plugins` call hits the filesystem.
**Fix:** Cache the parsed `Vec<InstalledPlugin>` in `AppState` with a TTL of 5-10 seconds. Invalidate on install/remove/enable.

#### [P2-015] `walk_dir` allocates 5000 strings even when called with empty result
**Status:** Open (negligible)
**File:** `src/plugins/runtime.rs:716-744`
**Issue:** Pre-allocates `Vec::new()` then grows up to 5000. For a 1-file tree, no waste. For a 5000-file tree, the allocation is necessary. P3.

#### [P2-016] `read_str` and `write_bytes` check `data.len()` on every call
**Status:** Open (negligible per-call)
**File:** `src/plugins/runtime.rs:288-323`
**Issue:** `let data = memory.data(&*caller);` is called on every host function invocation. `Memory::data` acquires a borrow on the store. For high-frequency host calls, this is a contention point. The borrow is released when `data` goes out of scope, so it's not a deadlock, but it's an unnecessary round-trip.
**Fix:** Pass `&mut [u8]` directly through a helper. Or use `wasmtime::Memory::data_ptr` for zero-copy access (Wasmtime 14+).

#### [P3-003] `is_url_allowed_with_perms` does not cache DNS resolution
**Status:** Open
**File:** `src/plugins/runtime.rs:1057-1096`
**Issue:** Each call re-parses the URL. For a plugin that makes many requests to the same host, this is redundant. Negligible per-call but worth noting.

---

### Extensibility

#### [P2-017] No plugin SDK or versioned ABI
**Status:** Open
**File:** `src/plugins/manifest.rs:10-100`
**Issue:** Plugin authors targeting this runtime must hand-write WASM modules. There's no Rust crate or template that exports the right `handle_request` symbol and imports the right `hnotes_*` functions. Adding a new host function requires updating every existing plugin to support the new export shape (because the parameter list is positional, not named).
**Fix:** Create a `hnotes-plugin-sdk` crate (could be a workspace member) that re-exports the host function signatures and provides a `#[hnotes_plugin]` macro. Versioned via the manifest's `version` field.

#### [P2-018] Plugin permissions are an enum, not a bitmap
**Status:** Open
**File:** `src/plugins/manifest.rs:27-35`
**Issue:** Adding a new permission requires:
- Adding a variant to `PluginPermission`
- Updating the manifest validate test
- Updating the host function that checks it
- The serde rename convention is `snake_case` so the JSON side is fine, but the Rust side has 6+ call sites to update

With 6 permissions it's fine, but with 20+ this becomes a maintenance burden.
**Fix:** Use `bitflags` for permissions, or store as `Vec<String>` and validate against a known list. Compare to Section 3 P2-019 (same issue with `Permission` in API keys).

#### [P2-019] No plugin dependency declaration
**Status:** Open
**File:** `src/plugins/manifest.rs`
**Issue:** A plugin can't declare that it depends on another plugin (e.g., a "Twitter reader" plugin that builds on a "credential store" plugin). The runtime doesn't track this.
**Fix:** Add `requires: Vec<String>` to `PluginManifest`. Validate that all required plugins are installed before enabling.

#### [P2-020] `PluginSettingType` is limited to 4 variants
**Status:** Open
**File:** `src/plugins/manifest.rs:71-78`
**Issue:** No `Color`, `File`, `MultiSelect`, `Json`, or `List` types. Plugins that need a color picker or file selector must use `String` and parse it themselves. This is a UX gap, not a security one.
**Fix:** Add more variants as the frontend supports them.

#### [P2-021] Plugin HTTP client has no retry/backoff
**Status:** Open
**File:** `src/api/state.rs:22-49`
**Issue:** `plugin_http_client` is a fresh `reqwest::blocking::Client` with just a 15s timeout. No retry, no exponential backoff, no rate limiting per host.
**Fix:** Add a middleware that retries transient failures (5xx, connection errors) with exponential backoff. Or document the lack of retries and let plugins implement their own.

#### [P2-022] No plugin metrics / observability
**Status:** Open
**File:** (none — no metrics module)
**Issue:** Plugin dispatch is logged with `tracing::info!` / `tracing::warn!`, but there's no metrics on:
- Per-plugin call count
- Per-plugin call duration
- Per-plugin error rate
- Fuel consumption

For an "external API" plugin (goal 35), operators will want to monitor plugin health. The current state is "logs only".
**Fix:** Add a `PluginMetrics` struct in AppState, expose via `/api/v1/plugins/:id/metrics` endpoint.

---

### Theme Compliance

N/A — backend has no UI.

---

## Cross-Section Patterns

- **Atomic write pattern is missing in plugin path** (Section 2 P2-005 also flagged this). The runtime's `hnotes_write_note` uses non-atomic `std::fs::write`. Should reuse the same `atomic_write_json` (or a sibling `atomic_write_bytes`).
- **`blocking()` triple-match pattern** (Section 1 P2-001) appears 9× in `api/plugins.rs` alone.
- **`validate_*_id` called in every storage function** mirrors the auth module's redundant validation (Section 3).
- **The plugin storage module is the only place using the `JsonConfigFile` pattern** (settings.json, state.json) and it does it manually. Should consolidate with the proposal in Section 3.

## Recommended Fix Order

1. **P1-001**: Make `hnotes_write_note` atomic. One-line fix using existing `atomic_write_bytes` helper.
2. **P1-002**: Reload enabled plugins on startup. The "works in dev, breaks in prod" trap.
3. **P1-003**: Two-pass install → staging dir + atomic rename. This is the same pattern as Section 2 P2-005.
4. **P2-009**: Remove redundant `validate_plugin_id` from storage layer (API layer already validates).
5. **P2-010**: Extract `blocking_handler` macro.
6. **P2-014**: Cache `list_plugins` in AppState.
7. **P2-003**: Disable HTTP auto-redirect to prevent SSRF via redirect chains.
8. **P2-013**: Cache WASM bytes at install time.
9. **P2-018**: Use bitflags for permissions (also fixes Section 3 P2-019).

## Notes for Future Sections

- Section 5 (Dataviz/Diagram/Mindmap) will reference `hnotes_query_database` (already covered in P3-001) and the database storage module.
- Section 6 (Tags/Themes/etc.) doesn't directly interact with plugins but uses the same JsonConfigFile pattern.
- The frontend `pluginLoader` (Section 8) imports the JS modules from `serve_plugin_client` (api/plugins.rs:381). Any change to that endpoint affects the frontend contract.
- Plugin permission enum vs API key permission enum: Section 3 has `Permission::Read/Write/Admin`, Section 4 has `PluginPermission::ReadNotes/WriteNotes/.../LocalHttpFetch`. These are deliberately separate (admin vs plugin) but the duplication should be noted.
- The scheduler tick interval is floored at 30s in production but tests use 50ms. This is the right pattern (constructor injection) and should be preserved.

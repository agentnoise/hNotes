---
goal_id: backend-web-clipper
phase: Full
priority: P2
status: shipped
owner_skill: hnotes-backend-dev
depends_on: []
requirements_refs:
  - requirements.md#56-web-clipper-plugin
---

# Goal 56: Web Clipper (Plugin) — Phase 1 (Shipped)

## Objective

Ship a web clipper as a hnotes plugin + companion Manifest V3 browser extension, plus a minimal core hnotes change. User clicks the extension icon → page is converted to Markdown in the browser → POSTs to a plugin endpoint with an API key → plugin writes a note in a configured folder.

Phase 1 = end-to-end clip-to-note with sideloaded distribution only. No duplicate detection, no image downloading, no store publishing (those are Phase 2/3).

## User decisions (resolved during spec)

- **Q1 Distribution**: Sideload-only in Phase 1. Chrome `.zip` (load unpacked) and Firefox `.xpi` (install from file). No store publishing in v1.
- **Q2 CORS DX**: Add `cors_extension_ids: Vec<String>` config field. Backend auto-builds `chrome-extension://<id>` and `moz-extension://<uuid>` origins and appends to the CORS allowlist. Self-hosters list their extension IDs in `config.yaml`.
- **Q3 Duplicate detection**: Defer to Phase 2. Phase 2 will walk the existing tag/search index to match `url:` frontmatter keys.
- **Phase 1 scope**: Full Phase 1 — plugin, extension, core change, docs.

## Tasks

1. **Core change** — `cors_extension_ids` config field — DONE
   - `src/config.rs`: added `pub cors_extension_ids: Vec<String>`. Default `[]`. Env var `HNOTES_CORS_EXTENSION_IDS` (comma-separated).
   - `src/main.rs`: after parsing `cors_origins`, iterate `cors_extension_ids` and append `chrome-extension://<id>` and `moz-extension://<id>` to the CORS allowlist. Failed parses are logged at warn and skipped.
   - Wildcard mode (`cors_origins` is `["*"]` or empty) is unchanged — it already allows everything.
   - Static helper `Settings::build_cors_origins(cors_origins, cors_extension_ids) -> Vec<HeaderValue>` for testability.

2. **Plugin crate** — `web-clipper-plugin/` — DONE
   - Sibling to `moonraker-sync-plugin/`. Mirrored structure: `manifest.json`, `build.py`, `server/`.
   - `server/Cargo.toml`: standalone workspace, cdylib, deps `serde` + `serde_json` only, release profile with lto/z.
   - `manifest.json`: id `web-clipper`, permissions `["write_notes"]`, `server.endpoints: ["clip"]`, **5** settings (see note below).
   - `client`: omitted (server-only plugin).
   - `build.py`: cargo build → copy wasm → zip.

3. **WASM module** — `web-clipper-plugin/server/src/lib.rs` — DONE
   - `#[no_main]`, host imports for `hnotes_get_request_body` + `hnotes_write_note`, `handle_request` entry point, `write_response` to static 4 KB buffer, `read_body` from 64 KB buffer, `Response`/`Settings`/`Request` deserialized from JSON.
   - Pure functions: `slugify`, `domain_from_url`, `format_date`, `chrono_parse`, `civil_from_days`, `render_filename`, `build_frontmatter`, `parse_tags_csv`, `merge_tags`, `build_body`, `build_path`.
   - **Setting change during dev**: dropped `target_folder` from plugin settings. The folder prefix now comes from `request.workspace` (set by the extension's subfolder field) — single source of truth.
   - **44 unit tests** for all pure helpers (slugify, domain, date, filename, frontmatter, parse_tags, merge_tags, build_body, build_path, civil_from_days, workspace variants).

4. **Build + load test** — DONE
   - `python3 web-clipper-plugin/build.py` produces `web-clipper-plugin/web-clipper.zip` (52 KB, gzip). The `web_clipper_plugin.wasm` is 101 KB before zipping.
   - The zip is **gitignored** (matches `moonraker-sync-plugin/` pattern). Build on demand.

5. **Backend integration test** — `src/api/tests.rs` — DONE
   - `test_web_clipper_plugin_dispatch`: uploads zip, enables plugin, POSTs `/api/v1/plugins/web-clipper/clip`, asserts 200 + path `Clippings/2026-06-20-hello-world.md`, reads note back, verifies frontmatter (`url:`, `clipped_at:`, merged/deduped `tags: ["research", "ai"]`), selection blockquote, body. Skips if zip not built.
   - `test_web_clipper_plugin_dispatch_via_workspace_id`: creates a workspace, clips with `?workspace=<uuid>` query param, verifies file lands in workspace's `root_path` (not the global data dir), checks 404 for unknown workspace id.

6. **Browser extension** — `web-clipper-extension/` — DONE
   - TypeScript + Vite. MV3 manifest. `web-clipper-extension/dist/` is sideloadable in Chrome (developer mode) and Firefox (about:debugging).
   - `src/types.ts`: shared types, `loadSettings`/`saveSettings`. `Settings` has `endpoint`, `apiKey`, `workspaceId`, `workspaceSubfolder`.
   - `src/convert.ts`: Readability + Turndown wrappers (kept for Phase 3 content-script migration; Phase 1 falls back to `body.innerText` since the chrome.scripting sandbox can't ship Readability/Turndown into the page context).
   - `src/api.ts`: `sendClip` + categorized `ClipError` (`network` | `config` | `server` | `unknown`).
   - `src/popup.ts`: 3-button UI, validates config before clip, persistent multi-line error messages, "Open Options" link for config errors.
   - `src/options.ts`: fetches `GET /api/v1/workspaces` and shows workspace as a dropdown. Sends `?workspace=<uuid>` on clip.
   - `src/background.ts`: context-menu "Clip selection to hnotes" registration + handler.
   - `src/manifest.json`: MV3. Permissions `activeTab`, `storage`, `contextMenus`, `scripting`. `host_permissions: ["<all_urls>"]`. `background.service_worker` + `background.scripts` fallback for Firefox builds with service workers disabled. `options_ui.page: "options.html"`.
   - `vite.config.ts`: `root: 'src'`, `publicDir: 'public'`, `base: './'` for relative asset paths in the sideloaded extension.

7. **Documentation** — `documentation/web_clipper.md` — DONE
   - Getting-started guide: API key creation, sideloading in Chrome/Firefox, CORS configuration (`cors_extension_ids`), three clip modes, where notes land, what's not in v1, troubleshooting.

8. **Version bumps** — DONE
   - `Cargo.toml` 0.28.0 → 0.28.3 (three bumps during §56 development: 0.28.1 for CORS, 0.28.2 for workspace routing, 0.28.3 for plugin refactor + error handling).

9. **Documentation sync** — DONE
   - `requirements.md#56-web-clipper-plugin` updated to mark Phase 1 shipped.
   - `backend/context.md` updated: new `cors_extension_ids` config field, web-clipper plugin entry.
   - `documentation/api.md` updated: new Plugin Endpoints section.
   - `documentation/web_clipper.md` written.

10. **Tests** — DONE
    - Backend: 962 passing (was 957 before §56; +5 for §56-specific tests).
    - Plugin: 44 unit tests passing.
    - Extension: `tsc --noEmit` clean, `vite build` produces valid sideload bundle.

## Acceptance Criteria

- [x] `src/config.rs` `Settings` has a `cors_extension_ids: Vec<String>` field, defaulting to `[]`, overridable via `HNOTES_CORS_EXTENSION_IDS`.
- [x] `src/main.rs` CORS layer appends `chrome-extension://<id>` and `moz-extension://<id>` origins for every entry in `cors_extension_ids`.
- [x] `web-clipper-plugin/manifest.json` passes `validate_manifest`: id `web-clipper`, permissions `["write_notes"]`, `server.endpoints: ["clip"]`, 5 settings declared with correct types (target_folder removed in favor of body-level `workspace`).
- [x] `web-clipper-plugin/server/src/lib.rs` exports `handle_request` that reads the request body, parses `{settings, title, url, markdown, selection, clipped_at, tags, workspace}`, builds frontmatter per settings toggles, renders filename from template, calls `hnotes_write_note` with the full path, returns `{"path": "..."}`.
- [x] Filename template supports all four tokens: `{date}` (YYYY-MM-DD), `{datetime}` (ISO), `{slug}` (from title), `{domain}` (URL hostname). Slug is lowercased, non-alphanumeric → `-`, collapsed, max 80 chars.
- [x] Frontmatter includes `url:` when `add_url_to_frontmatter` is true. Includes `clipped_at:` when `add_clipped_at_to_frontmatter` is true. Merges `default_tags` (plugin setting, comma-separated) with request `tags`, deduped, in `tags:` list.
- [x] When `selection` is set and `add_selection_as_quote` is true, the rendered note body starts with a `> ` blockquote line containing the selection text, then a blank line, then the markdown body.
- [x] When `selection` is set and `add_selection_as_quote` is false, the selection is dropped (not written to the note).
- [x] `web-clipper.zip` builds via `python3 web-clipper-plugin/build.py`. The artifact is gitignored (matches `moonraker-sync-plugin/` pattern).
- [x] `cargo test` includes two integration tests covering plugin dispatch (basic + workspace-id routing) that upload the plugin, enable it, POST a sample clip, assert 200 + a valid path, assert the file exists at the expected path with the expected frontmatter + body.
- [x] `web-clipper-extension/` directory contains the full TypeScript + Vite project, MV3 manifest, popup/options/background sources, build script that produces `dist/`.
- [x] `web-clipper-extension/public/manifest.json` is MV3-compliant.
- [x] Extension's `popup.ts` has 3 buttons. Selection button is disabled when no text is selected. Each button converts the relevant page content and POSTs to the backend.
- [x] Extension's `background.ts` registers a context menu item for selection that triggers the same clip flow.
- [x] Extension's `options.ts` has a workspace dropdown populated from `GET /api/v1/workspaces`, plus endpoint + API key + subfolder fields. Persists to `browser.storage.local`.
- [x] `documentation/web_clipper.md` exists and covers API key creation, sideloading, CORS, modes, troubleshooting.
- [x] `cargo test` passes 100% — 962 passing, no regressions.
- [x] `backend/context.md` lists the new config field, the new plugin, the new endpoint path.
- [x] `documentation/api.md` documents the plugin dispatch endpoint + `?workspace=` query param.
- [x] `Cargo.toml` version is bumped to 0.28.3.

## Out of Scope (deferred to Phase 2+)

- **Duplicate detection** (Phase 2) — `url:` frontmatter lookup via the existing tag/search index. 409 response shape, settings for default conflict behavior.
- **Image handling** (Phase 2) — extension downloads referenced images; plugin saves them to `.assets/clippings/` and rewrites URLs.
- **Store distribution** (Phase 3) — Chrome Web Store + Firefox Add-ons publishing.
- **Clip with preview** (Phase 3) — extension opens editable preview before sending.
- **PDF clipping** (Phase 3) — pairs with §55.
- **Offline queue in extension** (not in scope at all per spec).
- **AI summarization of clip** (future plugin layered on top).
- **Real Readability + Turndown in the popup** (Phase 3 content-script migration) — Phase 1 uses `body.innerText` for plain-text extraction since the chrome.scripting sandbox can't ship the libraries.
- **Plugin marketplace / registry** (future).

## Notes

- **Single source of truth for tags and folders**: Both `default_tags` and the folder prefix live in exactly one place. Tags: plugin's `default_tags` setting. Folder: extension's `workspaceSubfolder` field. This avoided the dual-config trap from earlier iterations.
- **Workspace routing via UUID**: The extension doesn't see absolute paths. It stores the workspace's UUID and sends `?workspace=<uuid>` on each clip. The backend's plugin dispatcher resolves the UUID to `root_path` via `WorkspaceManager`. This prevents the silent-failure mode where clips wrote to the global data dir instead of the user's workspace.
- **Firefox MV3 service worker**: Firefox builds where MV3 service workers are disabled still load the extension because the manifest declares both `service_worker` and `scripts`. Chrome uses the SW, Firefox uses the scripts fallback.
- **Error surfacing**: Categorized `ClipError` (`network` | `config` | `server` | `unknown`) with per-category hints shown in the popup. Errors persist until next action; success messages auto-dismiss after 4s. The popup shows an "Open Options" link for config errors.
- **Plugin is server-only** — no `client` block. No slash commands, no settings panel from the plugin side. The existing `PluginsSection.svelte` displays the 5 settings from the manifest and persists via the existing `updatePluginSettings` endpoint.
- **Frontend did not need a version bump** for this goal — the hnotes app's frontend (`frontend/`) is unchanged. The web-clipper is a separate repo subtree (`web-clipper-extension/`) tracked in this repo but with its own `package.json` version (1.0.0).
- **We do not check in** `web-clipper-extension/node_modules/` (gitignored), `web-clipper-extension/dist/` (built locally), `web-clipper-plugin/server/target/` or `web-clipper-plugin/web-clipper.zip` (built on demand).

## Shipped

- **Backend version**: 0.28.3
- **Plugin version**: 1.0.0 (`web-clipper-plugin/manifest.json`)
- **Extension version**: 1.0.0 (`web-clipper-extension/package.json`)
- **Branch**: `feat-web-clipper-phase1` (merged to master)
- **Backend tests**: 962 passing
- **Plugin unit tests**: 44 passing
- **Extension typecheck**: 0 errors
- **New files**:
  - `web-clipper-plugin/` (gitignored except source + manifest + build script)
  - `web-clipper-extension/` (tracked)
  - `documentation/web_clipper.md`
- **New tests**:
  - `src/api/tests.rs::test_web_clipper_plugin_dispatch`
  - `src/api/tests.rs::test_web_clipper_plugin_dispatch_via_workspace_id`
  - 4 new plugin config tests in `src/config.rs` (CORS resolution cases)
  - 8 new plugin unit tests (workspace variants)
- **API changes**:
  - `src/config.rs`: new `cors_extension_ids` field, new `build_cors_origins` helper
  - `src/main.rs`: CORS layer uses helper
  - `src/api/plugins.rs`: `PluginDispatchQuery` accepts `?workspace=<uuid>` in addition to `?root=<absolute-path>`

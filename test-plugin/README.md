# hnotes Test Plugin

A test plugin that exercises every declared surface of the §36 plugin
system. Upload the built ZIP via **Settings → Plugins → Install plugin**
to confirm install / enable / disable / settings / delete all work
end-to-end.

## What the plugin declares

| Surface                       | What's in the manifest                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| All 4 permissions             | `read_notes`, `write_notes`, `read_databases`, `http_fetch`                                      |
| Server WASM                   | `server/index.wasm` — minimal valid module exporting `memory` + `handle_request`                 |
| Server endpoints              | `ping`, `echo` (declared so they appear in the loaded manifest; see "What doesn't work yet")     |
| Client JS                     | `client/index.js` — implements `registerSlashCommands`, `registerSettingsPanel`, `cleanup`       |
| 3 slash commands              | `stamp` (insert ISO timestamp), `uuid` (insert random UUID), `duck` (insert a 🦆-family emoji)  |
| Settings of every type        | `string` (greeting), `number` (count), `boolean` (enabled), `select` (mode: plain/bold/italic)   |

## Build

```
cd test-plugin
python3 build.py
```

Produces `test-plugin/server/index.wasm` and `test-plugin/hnotes-test-plugin.zip`.
The script has no dependencies — Python stdlib only.

## Install & test in the app

1. Open hnotes → Settings → Plugins.
2. Click **Install Plugin** and pick `hnotes-test-plugin.zip`.
3. The plugin appears as **Disabled**. Confirm:
   - Name `hnotes Test Plugin`, version `1.0.0`, description visible.
   - 4 permission badges shown.
4. Click **Enable**. Backend logs `Plugin 'hnotes-test-plugin' WASM loaded with 2 permitted endpoints`. Status flips to **Enabled**.
5. Open the **gear** icon (settings) on the card. The custom
   `registerSettingsPanel(container)` UI renders:
   - Greeting (string), Stamp count (number), Use exclamation marks
     (boolean), Output mode (select). Default values come from
     `manifest.settings[].default`.
   - **Save** writes via `PUT /api/v1/plugins/hnotes-test-plugin/settings`.
     Reload-from-server confirms persistence.
6. Click **Disable** → WASM unloads, status flips back to **Disabled**.
7. Click **Remove** → the plugin folder under `<data_dir>/.plugins/` is
   deleted.

## What works end-to-end vs. what's a stub

The plugin system has two halves implemented today and two halves stubbed:

| ✅ Working                                                          | ⚠️ Stubbed / not wired                                                                                                                       |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Install / list / get / delete via `/api/v1/plugins[/...]`           | The plugin's **custom endpoints** (`/api/v1/plugins/<id>/<path>`) — no route is mounted in `src/api/mod.rs`. The WASM `handle_request` is loaded but unreachable from HTTP. |
| Enable / disable + WASM compile via Wasmtime                        | Host functions (`hnotes_read_note`, `hnotes_write_note`, `hnotes_list_files`, `hnotes_query_database`, `hnotes_http_fetch`) currently only check permissions and return 0/-1; no real I/O. |
| Settings GET/PUT round-trip; values persist in `.plugins/<id>/settings.json` | The **client JS fetch route** (`/api/v1/plugins/<id>/client/...`) used by `frontend/src/utils/pluginLoader.ts` is also not mounted, so the slash commands declared in this plugin won't actually load in the UI until that route exists. |
| Manifest validation, ZIP processing, permission-badge rendering     |                                                                                                                                              |

So this plugin is comprehensive against the **manifest**, **install
lifecycle**, **settings**, and **WASM compile** parts of the system —
everything in §36 that has a route in `mod.rs`. Once the two missing
routes are added, the slash commands and `ping`/`echo` endpoints
declared here will start working without any further plugin changes.

## File layout inside the ZIP

```
manifest.json
client/index.js
server/index.wasm
```

The installer enforces `manifest.json` at the archive root (or inside a
single wrapper folder); other files are extracted verbatim under
`<data_dir>/.plugins/hnotes-test-plugin/`.

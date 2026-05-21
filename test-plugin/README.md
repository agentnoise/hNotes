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

As of backend v0.24.9, **every part of §36 is wired** end-to-end:
install / list / enable / disable / delete, settings GET+PUT, client-JS
serving, WASM endpoint dispatch via `handle_request`, and all five host
functions under the `hnotes` namespace.

### Host function ABI

All host functions read and write UTF-8 byte slices in the plugin's
linear memory. The plugin allocates buffers; the host never calls back
into a plugin-exported `alloc`.

Return-code convention:

- **Write ops** (`hnotes_write_note`): `0` on success, `-1` on error,
  `-3` if permission denied.
- **Read ops** (`hnotes_read_note`, `hnotes_list_files`,
  `hnotes_query_database`, `hnotes_http_fetch`): bytes written to the
  result buffer (`>= 0`); `-1` on error; `-2` if the buffer was too
  small; `-3` if permission denied.

Signatures (all params `i32`, all results `i32`):

```
hnotes_read_note     (path_ptr, path_len, out_ptr, out_cap)
hnotes_write_note    (path_ptr, path_len, content_ptr, content_len)
hnotes_list_files    (prefix_ptr, prefix_len, out_ptr, out_cap)
hnotes_query_database(path_ptr, path_len, sql_ptr, sql_len, out_ptr, out_cap)
hnotes_http_fetch    (url_ptr, url_len, method_ptr, method_len,
                      headers_ptr, headers_len, body_ptr, body_len,
                      out_ptr, out_cap)
```

`hnotes_http_fetch` refuses loopback / RFC 1918 / `.localhost` /
`.local` URLs and non-http(s) schemes — built-in SSRF guard.

## File layout inside the ZIP

```
manifest.json
client/index.js
server/index.wasm
```

The installer enforces `manifest.json` at the archive root (or inside a
single wrapper folder); other files are extracted verbatim under
`<data_dir>/.plugins/hnotes-test-plugin/`.

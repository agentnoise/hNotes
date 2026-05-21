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
# From the repo root, compile WAT → WASM:
cargo run --example build_test_plugin_wasm

# Then zip the plugin:
cd test-plugin && python3 build.py
```

Produces `test-plugin/hnotes-test-plugin.zip`. To modify what the plugin
does on the server side, edit `test-plugin/server/index.wat` and rerun
`cargo run --example build_test_plugin_wasm`.

## Install & smoke-test in the app

1. Open hnotes → Settings → Plugins.
2. Click **Install Plugin** and pick `hnotes-test-plugin.zip`.
3. The plugin appears as **Disabled**. Confirm: name `hnotes Test
   Plugin`, version `1.0.0`, description visible, 4 permission badges.
4. Click **Enable**. Backend logs
   `Plugin 'hnotes-test-plugin' WASM loaded with 2 permitted endpoints`.
   Status flips to **Enabled**.
5. Reload the app so `syncPluginClients()` runs on mount.

### Slash commands (client JS hooks)

Open any note, type `/`. Three new entries should appear with the
`plugin:hnotes-test-plugin:*` id prefix:

- 🧪 **Test: stamp** — inserts `[hnotes-test-plugin <ISO timestamp>]`
- 🆔 **Test: UUID** — inserts a random UUID
- 🦆 **Test: duck** — inserts a 🦆 / 🐤 / 🐣 / 🐥 emoji

### Settings panel (custom UI hook)

Click the ⚙️ gear on the plugin card. The custom
`registerSettingsPanel(container)` UI renders: Greeting (string),
Stamp count (number), Use exclamation marks (boolean), Output mode
(select). Edit + Save → `PUT /api/v1/plugins/hnotes-test-plugin/settings`.
Click "Reload from server" → values round-trip from disk.

### Server host functions (WASM I/O)

`handle_request` calls **`hnotes_write_note`**, **`hnotes_read_note`**,
and **`hnotes_list_files`** in sequence on every dispatch.

> **Important: pass `?root=<your-workspace-path>`.** The host file
> functions resolve paths against the workspace root you give them via
> the `?root=` query param — exactly like `/api/v1/files` and
> `/api/v1/notes`. Without `?root=`, they fall back to the backend's
> `data_dir` (where `.plugins/`, `themes.json`, etc. live), so the
> files would be created there and **not** appear in your note tree.
> Use the absolute path of your active workspace, e.g.
> `/home/max/Documents/MyNotes`.

From the browser DevTools console (or curl, see below):

```js
const root = encodeURIComponent('/home/max/Documents/MyNotes'); // ← your workspace path
const resp = await fetch(`/api/v1/plugins/hnotes-test-plugin/ping?root=${root}`, { method: 'POST' });
const body = await resp.text();
console.log(resp.status, body.split('\n').length, 'paths');
```

Expectations:

- `resp.status` → **200**
- `body` → newline-separated list of workspace files, e.g.
  ```
  README.md
  projects/Trinity 6.2/Task.hnotesdb
  …
  ```
- After the call, **two new files appear in your workspace root**:
  - `plugin-marker.md` — content `hnotes-test-plugin marker`
    (proves `hnotes_write_note` worked)
  - `plugin-readback.md` — same content as `plugin-marker.md`
    (proves `hnotes_read_note` returned the right bytes — the plugin
    reads the marker back, then writes those bytes to the readback file)

If you call the endpoint with the plugin **disabled** you'll get **409**
(plugin not loaded). If you remove a permission from the manifest and
re-install, the corresponding host fn returns `-3` and that side-effect
file simply doesn't appear.

#### Equivalent curl (with a session cookie)

```bash
# Grab the cookie from your browser's DevTools (Application → Cookies),
# or via /auth/login first:
COOKIE='hnotes_session=<your-token>'
ROOT=$(python3 -c "import urllib.parse;print(urllib.parse.quote('/home/max/Documents/MyNotes'))")
curl -s -X POST -b "$COOKIE" \
  "http://localhost:9080/api/v1/plugins/hnotes-test-plugin/ping?root=$ROOT"
# → newline-separated workspace file paths
```

Then confirm the side-effects (in your workspace root):
```bash
ls ~/Documents/MyNotes/plugin-marker.md ~/Documents/MyNotes/plugin-readback.md
diff ~/Documents/MyNotes/plugin-marker.md ~/Documents/MyNotes/plugin-readback.md
# → no output (files identical) means read_note returned exactly what
#   write_note wrote.
```

### What's still demoed only by automated tests

Two host functions don't fit in the live plugin without external
fixtures, so they're covered by the backend test suite instead:

- **`hnotes_query_database`** — needs a known `.hnotesdb` path and SQL
  to be portable. See `runtime.rs` for the implementation; it reuses
  the same SELECT analyzer + read-only authorizer as the
  `/databases/:path/query` REST endpoint.
- **`hnotes_http_fetch`** — would need a known public URL to demo.
  The SSRF guard (`is_url_allowed`) is unit-tested with 12 URLs
  covering loopback, RFC 1918, link-local, `.local`/`.localhost`,
  non-http(s) schemes, and the public-OK path.

Click **Disable** → WASM unloads, status flips back to **Disabled**.
Click **Remove** → the plugin folder under `<data_dir>/.plugins/` is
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

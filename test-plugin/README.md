# hnotes Test Plugin

A test plugin that exercises every declared surface of the §36 plugin
system. Upload the built ZIP via **Settings → Plugins → Install plugin**
to confirm install / enable / disable / settings / delete all work
end-to-end.

## What the plugin declares

| Surface                       | What's in the manifest                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| 4 permissions                 | `read_notes`, `write_notes`, `read_databases`, `http_fetch`                                      |
| Server WASM                   | `server/index.wasm` (from `server/index.wat`), host interface 1: exports `memory`, `hnotes_alloc`, `hnotes_handle` |
| Server endpoints              | `ping`, `echo` (the marker/list exercise below), `command`, `fence`, `view` (§81 replies)         |
| Slash command                 | 🧪 **Test: stamp** → `command`                                                                    |
| Palette command               | **Test plugin: stamp** → `command`                                                               |
| Endpoint fence                | ```` ```testfence ```` → `fence`, which replies with an SVG badge                                |
| View fence                    | ```` ```testview ```` → `views/fence.html` in a sandboxed frame                                  |
| Settings view                 | `views/settings.html` in a sandboxed frame, below the form                                       |
| Settings of every type        | `string`, `number`, `boolean`, `select`, and a `list` (Tokens) with a secret field               |

Plugins don't run JavaScript in the hnotes page (§81, client model A): the
manifest declares what the plugin adds, hnotes runs it, and views are
single HTML files in a locked-down frame. See "Plugins" in hnotes Docs.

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
3. The plugin appears as **Disabled**, version `2.0.0`, 4 permission badges.
4. Click **Enable**. Its commands and fences are registered straight away.

### Commands

The WAT server can't parse JSON, so it tells requests apart by the body:
hnotes sends `{"kind":"…", …}` with `kind` first, and the letter after it
picks a fixed reply (`c`/`s` command, `f` fence, `v` view). Bodies over
4 KB fall through to the marker exercise.

- Type `/` in a note and pick 🧪 **Test: stamp**: `[hnotes-test-plugin stamp]`
  is inserted and a "Test plugin: stamped" toast shows.
- ⌘/ → **Test plugin: stamp** does the same in the note focused last.

### Fences

- A ```` ```testfence ```` block shows a blue "hnotes test fence" SVG badge
  (from the `fence` endpoint, cleaned by hnotes).
- A ```` ```testview ```` block shows the sandboxed view: the fence text, a
  word count that follows your typing, and **Ping the plugin's server**
  (a `call` to `view` → `{"pong":true,…}`).

### Settings

Click the ⚙️ gear: the form (all five types, including the Tokens list
with a secret Token field per item), and below it the sandboxed settings
view, which reads the settings (secret values never reach it) and can
save a new greeting.

### Server host functions (WASM I/O)

The plugin is written by hand in WAT against host interface v1 (see
`documentation/plugin_guide.md`, "Without Rust: the raw interface"). It
reads the endpoint from the request envelope's `path`: `command`, `fence`
and `view` answer the app as above. Any other endpoint (`ping`, `echo`)
calls **`file_write`**, **`file_read`** and **`file_list`** in turn.

> **Important: pass `?root=<your-workspace-path>`** (or `?workspace=<uuid>`).
> The call runs in that workspace, and the plugin must be enabled there.

```bash
ROOT=$(python3 -c "import urllib.parse;print(urllib.parse.quote('/home/max/Documents/MyNotes'))")
curl -s -X POST -H "Authorization: Bearer hn_…" \
  "http://localhost:9080/api/v1/plugins/hnotes-test-plugin/ping?root=$ROOT"
# → a JSON array of the workspace's notes
```

Expectations:

- Status **200**, body a JSON array of note paths, e.g. `["README.md", "plugin-marker.md", …]`.
- Two files appear in the workspace root:
  - `plugin-marker.md` — `hnotes-test-plugin marker` (`file_write` worked)
  - `plugin-readback.md` — the same text, read back with `file_read` and
    written again.

Disabled in that workspace, the call is **409**. Without `write_notes`,
`file_write` returns `-3` and the files don't appear.

Database, query, HTTP, AI and event host functions are covered by the
backend tests in `src/plugins/runtime.rs` rather than this plugin.

Click **Disable** → the plugin stops answering in that workspace.
Click **Remove** → the plugin is deleted from the server.

## File layout inside the ZIP

```
manifest.json
server/index.wasm
views/fence.html
views/settings.html
```

The installer enforces `manifest.json` at the archive root (or inside a
single wrapper folder); other files are extracted verbatim under
`<data_dir>/.plugins/hnotes-test-plugin/`.

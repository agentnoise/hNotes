# Web Clipper (Phase 1)

The hnotes Web Clipper is a Manifest V3 browser extension (Chrome + Firefox) that turns web pages into Markdown notes in your hnotes workspace. The extension ships as a sideloaded unpacked extension — no store install in Phase 1. It works by:

1. The user clicks the extension icon (or right-clicks a text selection).
2. The extension converts the current page (or selection) to Markdown in the browser.
3. The extension POSTs the converted content + a `?workspace=<uuid>` query to `https://your-hnotes/api/v1/plugins/web-clipper/clip` with a Bearer API key.
4. The hnotes backend dispatches the request to the `web-clipper` plugin's WASM module.
5. The plugin writes a note into the active workspace under a folder prefix.

The plugin is a regular hnotes plugin (lives at `web-clipper-plugin/`); the extension is a separate TypeScript project (lives at `web-clipper-extension/`, sideloadable from `dist/`). The browser extension never sees absolute filesystem paths — it stores the workspace's UUID and the backend resolves it server-side.

## Prerequisites

- A running hnotes instance (Phase 6 or later) with API keys enabled.
- Chrome 88+ or Firefox 78+ (MV3 support). Firefox ESR with service workers disabled is supported — the manifest declares both `service_worker` and `scripts` and Firefox picks `scripts` automatically.
- An API key with **Write** permission. Create one in hnotes: **Settings → API Keys → Create new key**, label it "Web Clipper", select Write permission, copy the raw key (shown once).

## Install the plugin

1. Build the plugin zip:
   ```bash
   python3 web-clipper-plugin/build.py
   ```
   Output: `web-clipper-plugin/web-clipper.zip` (~52 KB).
2. In hnotes: **Settings → Plugins → Install plugin → Upload `.zip`**, pick the zip.
3. Click **Enable** on the Web Clipper row in the installed-plugins list. The WASM module loads into the runtime.

The plugin manifest declares 5 settings. Defaults are fine for most users. If you want to change the filename template, default tags, or frontmatter toggles, edit them on the plugin's settings panel. See [Plugin settings](#plugin-settings) below.

## Install the extension

### Build

```bash
cd web-clipper-extension
npm install      # one-time, ~30s
npm run build    # outputs to dist/
```

The `dist/` directory is the sideloadable extension. It contains:

```
dist/
├── manifest.json
├── popup.html
├── options.html
├── background.js
├── assets/   (popup.js, options.js, types.js, api.js, polyfill.js)
└── icons/    (empty in Phase 1 — browser uses default)
```

### Chrome

1. Open `chrome://extensions`.
2. Toggle **Developer mode** (top right).
3. Click **Load unpacked** → pick the `web-clipper-extension/dist/` directory.
4. The extension's icon appears in the toolbar. Note the **ID** under the extension name (looks like `abcdefghijklmnopqrstuvwxyzabcdef`).

### Firefox

1. Open `about:debugging`.
2. Click **This Firefox** in the left sidebar.
3. Click **Load Temporary Add-on...** → pick `web-clipper-extension/dist/manifest.json`.
4. The extension is loaded for the current Firefox session only. To pin it, Firefox requires signing (see Phase 3 store distribution).

### Copy the extension ID

You'll need the extension ID for the server's CORS config below. In Chrome, copy it from `chrome://extensions`. In Firefox, open `about:debugging` → the extension's row → the UUID is visible under the entry.

## Configure the server's CORS allowlist

If your hnotes server uses the default `cors_origins: ["*"]`, no CORS configuration is needed. Self-hosters with a restrictive allowlist need to add the extension:

```yaml
# config.yaml
cors_extension_ids:
  - "abcdefghijklmnopqrstuvwxyzabcdef" # Chrome extension ID
  # Firefox UUIDs from about:debugging
```

The backend auto-builds both `chrome-extension://<id>` and `moz-extension://<uuid>` for each entry. Restart the server after editing `config.yaml`.

Override via env var:

```bash
HNOTES_CORS_EXTENSION_IDS="id1,id2" hnotes-backend
```

## Configure the extension

1. Click the extension's toolbar icon → **Options** (or right-click the icon → **Options**).
2. Fill in three fields:
   - **hnotes endpoint URL** — your server's base URL (e.g. `https://hnotes.example.com` or `http://localhost:9080` for local dev). Must start with `http://` or `https://`.
   - **API key** — paste the `hn_...` key from **Settings → API Keys**. Stored in `browser.storage.local`.
   - **Workspace** — dropdown, populated from your hnotes workspaces. Pick the one you want clips to land in. Click **Refresh** after adding new workspaces on the server.
3. Optional: **Subfolder within the workspace** — a single folder name (no slashes) that clips land under. Default empty = clip into the workspace root. Examples: `Clippings`, `Research/AI`, `Inbox/Articles`.
4. Click **Save**.

The **Open Options** link is also available from the popup when a config error is shown (e.g. wrong endpoint, missing key, unknown workspace).

## Clip a page

Three modes, available from the popup:

- **Clip article** — converts the current page's `<body>` to Markdown. Phase 1 uses `document.body.innerText` for plain-text extraction (no DOM cleanup). For most pages this works fine; for paginated articles you may want to copy the relevant section first and use **Clip selection** instead.
- **Clip selection** — enabled when text is selected on the page. Clips just the selection, formatted as a Markdown blockquote at the top of the note.
- **Clip full page** — same as "Clip article" but tries to capture more of the body. Use as a fallback when article mode produces a poor result.

Right-click any text selection → **Clip selection to hnotes** for a one-click flow that doesn't require the popup.

The popup shows a status line:

- **OK (green)**: `Clipped to <subfolder>/<filename>` — auto-dismisses after 4 seconds.
- **Error (red)**: categorized hint about what went wrong. Persists until the next action. Click **Open Options** if the hint points to a config problem.

## Where notes land

By default: `<active workspace>/<subfolder>/YYYY-MM-DD-<slug>.md`.

Example with workspace `Work`, subfolder `Clippings`, title "Hello World", today 2026-06-20:

```
Work/Clippings/2026-06-20-hello-world.md
```

The note's frontmatter (configurable in the plugin's settings) is:

```yaml
---
url: https://example.com/article
clipped_at: 2026-06-20T15:30:00.000Z
tags: ["research", "ai"]
---
```

If the source page had a text selection, it's prepended to the body as a blockquote:

```markdown
> the chosen phrase

# Article title

Body text in Markdown...
```

## Plugin settings

Five settings, configured in **Settings → Plugins → web-clipper** in the hnotes app:

| Setting                         | Default            | Description                                                                                         |
| ------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------- |
| `filename_template`             | `{date}-{slug}.md` | Tokens: `{date}` (YYYY-MM-DD), `{datetime}` (ISO), `{slug}` (from title), `{domain}` (URL hostname) |
| `default_tags`                  | _(empty)_          | Comma-separated tags merged with any per-clip tags                                                  |
| `add_url_to_frontmatter`        | `true`             | Include `url: <source url>` in frontmatter                                                          |
| `add_clipped_at_to_frontmatter` | `true`             | Include `clipped_at: <ISO timestamp>` in frontmatter                                                |
| `add_selection_as_quote`        | `true`             | When the page had a selection, prepend it as a `> ` blockquote                                      |

Changes take effect on the next clip (no need to disable/re-enable the plugin).

## Troubleshooting

**"Set endpoint and API key in Options"** — The popup loads with this message when the extension has no endpoint or no API key configured. Open Options and fill in both fields.

**"Could not reach server: ..."** — Network/CORS error. Check:

- The endpoint URL in Options starts with `http://` or `https://` and resolves in your browser.
- The hnotes server is running and reachable from the browser's network context.
- The server's `cors_extension_ids` includes your extension's ID (Chrome) or UUID (Firefox). See the **Configure the server's CORS allowlist** section above.
- If using `cors_origins: ["*"]` on the server, that should already allow all origins.

**"Server responded 401."** — The API key is missing or doesn't have Write permission. Create a new key in **Settings → API Keys** with Write permission, paste it into the extension Options, and retry.

**"Server responded 404."** — Either the plugin isn't enabled, the workspace doesn't exist, or the endpoint path is wrong. Verify **Settings → Plugins** shows the Web Clipper row as **Enabled**, and the workspace you picked in Options is listed in **Settings → Workspaces**.

**"Server returned 200 but no clip path in the response."** — The plugin's WASM module responded without a `path` field. The plugin may be misconfigured or have crashed. Check the hnotes server logs.

**"Workspace '<uuid>' not found"** — The extension cached a workspace ID that no longer exists. Open Options, click **Refresh**, pick a different workspace, save, and retry.

**The note lands in the workspace but the folder is wrong / empty** — The subfolder field in Options is the only place this is configured. Check the **Subfolder within the workspace** field. Empty = no folder prefix (note lands at the workspace root).

**Notes write to the global data dir instead of the workspace** — The extension is missing the `?workspace=<uuid>` query string. This happens if you cloned the extension's storage from an older Phase 1 build that pre-dates the workspace routing fix. Open Options, re-pick the workspace from the dropdown, save.

**Chrome: `background.service_worker is currently disabled`** — Your Chrome build has service workers disabled (rare; usually a flag). The manifest declares `background.scripts` as a fallback; reload the extension.

## What's not in Phase 1

- **Duplicate detection** — Clipping the same URL twice creates two notes. Phase 2 will check the existing tag/search index for `url:` matches and prompt the user.
- **Image downloading** — Inline images are kept as remote URLs. Phase 2 will download and rewrite them to `.assets/clippings/`.
- **Store distribution** — Chrome Web Store and Firefox Add-ons publishing. Phase 3.
- **Clip with preview** — Edit the converted Markdown in a popup before sending. Phase 3.
- **PDF clipping** — Pair with the §55 PDF feature. Phase 3.
- **Real Readability + Turndown in the popup** — Phase 1 uses plain-text extraction via `body.innerText` because the chrome.scripting sandbox can't ship the Readability + Turndown libraries. Phase 3 will ship a content-script migration that does proper article cleanup.

## Building from source

### Plugin

```bash
python3 web-clipper-plugin/build.py
```

Requires `cargo` and `wasm32-unknown-unknown` target:

```bash
rustup target add wasm32-unknown-unknown
```

Output: `web-clipper-plugin/web-clipper.zip`.

The plugin's WASM is 101 KB unzipped, 52 KB zipped. The plugin is gitignored (along with `web-clipper-plugin/server/target/`) — build on demand, same as `moonraker-sync-plugin/`.

### Extension

```bash
cd web-clipper-extension
npm install
npm run build
```

Output: `web-clipper-extension/dist/`. `dist/` and `node_modules/` are gitignored.

Typecheck only:

```bash
cd web-clipper-extension
npm run typecheck
```

## Development workflow

When iterating on the extension:

1. Make your changes in `web-clipper-extension/src/`.
2. `npm run build`.
3. In Chrome: `chrome://extensions` → click the **reload** icon on the Web Clipper row.
4. In Firefox: `about:debugging` → click **Reload** on the Web Clipper row.

When iterating on the plugin:

1. Make your changes in `web-clipper-plugin/server/src/lib.rs`.
2. `python3 web-clipper-plugin/build.py`.
3. In hnotes: **Settings → Plugins → Web Clipper → Remove**, then **Install plugin** with the new zip, then **Enable**.

The backend integration tests (`cargo test --bin hnotes-backend test_web_clipper`) cover the full plugin dispatch path including workspace routing. The plugin unit tests (`cd web-clipper-plugin/server && cargo test`) cover the pure helpers (slugify, filename, frontmatter, etc.).

## See also

- `requirements.md#56-web-clipper-plugin` — full spec including Phases 2 and 3 scope.
- `goals/archived/56-web-clipper.md` — Phase 1 implementation summary.
- `documentation/api.md#plugin-endpoints` — generic plugin dispatch API.
- `backend/context.md#built-in-plugins` — the plugin dispatch contract.

# Web Clipper

The hnotes Web Clipper is a Manifest V3 browser extension (Chrome + Firefox) that turns web pages into Markdown notes in your hnotes workspace. The clipping itself is built into hnotes (since backend 0.55.0; before that it was a plugin you had to install). The extension is sideloaded as an unpacked extension. It works like this:

1. You click the extension icon (or right-click a text selection).
2. The extension converts the current page (or selection) to Markdown in the browser.
3. The extension sends it to `https://your-hnotes/api/v1/clip?workspace=<id>` with a Bearer API key.
4. hnotes writes a note into that workspace, named and tagged as set in **Settings → Web Clipper**.

The extension lives at `web-clipper-extension/` in the repo (sideloadable from `dist/`). It never sees file system paths: it stores the workspace's id, and hnotes looks it up.

## Upgrading from the plugin

- Nothing to install in hnotes any more. If the old **Web Clipper** plugin is listed under Settings → Plugins, remove it.
- Settings you'd saved for the plugin are copied into **Settings → Web Clipper** the first time hnotes starts after the update. Before this, those plugin settings were never actually used (the extension always sent its own defaults), so check that the file name and tags are what you want.
- Extensions built before 1.1.0 keep working: hnotes answers the old plugin address too. Rebuild and reload the extension when convenient.

## Prerequisites

- A running hnotes instance (Phase 6 or later) with API keys enabled.
- Chrome 88+ or Firefox 78+ (MV3 support). Firefox ESR with service workers disabled is supported — the manifest declares both `service_worker` and `scripts` and Firefox picks `scripts` automatically.
- An API key with **Write** permission. Create one in hnotes: **Settings → API Keys → Create new key**, label it "Web Clipper", select Write permission, copy the raw key (shown once).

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
3. Optional: **Subfolder within the workspace**, a single folder name (no slashes) such as `Clippings`. When empty, clips go to the folder set in hnotes under **Settings → Web Clipper** (the workspace root if that's empty too).
4. Click **Save**.

**Settings → Web Clipper** in hnotes shows the server address to copy and which workspace to pick.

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

By default: `<workspace>/<folder>/YYYY-MM-DD-<slug>.md`, where the folder is the extension's subfolder, or else the Web Clipper folder in hnotes.

Example with workspace `Work`, subfolder `Clippings`, title "Hello World", clipped 2026-06-20:

```
Work/Clippings/2026-06-20-hello-world.md
```

If that name is taken, the clip is saved as `2026-06-20-hello-world-2.md` (then `-3`, …). An existing note is never replaced.

The note's frontmatter (see the settings below) is:

```yaml
---
url: "https://example.com/article"
clipped_at: "2026-06-20T15:30:00.000Z"
tags: ["research", "ai"]
---
```

If you had text selected on the page, it goes above the page as a quote (every line of it):

```markdown
> the chosen phrase

# Article title

Body text in Markdown...
```

Clipped notes are indexed straight away, so they show up in search, tags and task lists.

## Settings

In hnotes: **Settings → Web Clipper**. They're saved per workspace (`.hnotes/config/web-clipper.json`, in git with the rest of the workspace) and apply to the next clip.

| Setting | Default | What it does |
|---|---|---|
| Folder | _(workspace root)_ | Where clips go when the extension names no subfolder |
| File name | `{date}-{slug}` | Tokens: `{date}` (YYYY-MM-DD), `{datetime}` (ISO), `{slug}` (from the title), `{domain}` (the site). `.md` is added; `/`, `:` and other characters that can't be in a file name become `-` |
| Tags | _(none)_ | Added to every clip, as well as any tags sent with the clip |
| Add the page's address | on | `url:` in the frontmatter |
| Add when it was clipped | on | `clipped_at:` in the frontmatter |
| Put selected text as a quote | on | The selection, as a `>` quote above the page |

## Troubleshooting

**"Set endpoint and API key in Options"** — The popup loads with this message when the extension has no endpoint or no API key configured. Open Options and fill in both fields.

**"Could not reach server: ..."** — Network/CORS error. Check:

- The endpoint URL in Options starts with `http://` or `https://` and resolves in your browser.
- The hnotes server is running and reachable from the browser's network context.
- The server's `cors_extension_ids` includes your extension's ID (Chrome) or UUID (Firefox). See the **Configure the server's CORS allowlist** section above.
- If using `cors_origins: ["*"]` on the server, that should already allow all origins.

**"Server responded 401."** — The API key is missing or doesn't have Write permission. Create a new key in **Settings → API Keys** with Write permission, paste it into the extension Options, and retry.

**"Server responded 404."**: the workspace you picked no longer exists, or the server is an hnotes older than 0.55 (which needed the plugin). Re-pick the workspace in Options and check the server address.

**"The server answered but didn't say where the note was saved."**: the server address probably isn't hnotes. Check it in Options.

**"title is required" / "markdown is required"**: the page gave the extension nothing to save. Try another clip mode.

**"Workspace '<uuid>' not found"** — The extension cached a workspace ID that no longer exists. Open Options, click **Refresh**, pick a different workspace, save, and retry.

**The note lands in the workspace but the folder is wrong**: the extension's **Subfolder within the workspace** wins when it's set; otherwise the folder in **Settings → Web Clipper** is used.

**Notes write to the global data dir instead of the workspace** — The extension is missing the `?workspace=<uuid>` query string. This happens if you cloned the extension's storage from an older Phase 1 build that pre-dates the workspace routing fix. Open Options, re-pick the workspace from the dropdown, save.

**Chrome: `background.service_worker is currently disabled`** — Your Chrome build has service workers disabled (rare; usually a flag). The manifest declares `background.scripts` as a fallback; reload the extension.

## Not done yet

- **Duplicate detection** — Clipping the same URL twice creates two notes (the second gets a `-2` name). A later version could check for an existing note with the same `url:` and ask.
- **Image downloading** — Inline images are kept as remote URLs. Phase 2 will download and rewrite them to `.assets/clippings/`.
- **Store distribution** — Chrome Web Store and Firefox Add-ons publishing. Phase 3.
- **Clip with preview** — Edit the converted Markdown in a popup before sending. Phase 3.
- **PDF clipping** — Pair with the §55 PDF feature. Phase 3.
- **Real Readability + Turndown in the popup** — Phase 1 uses plain-text extraction via `body.innerText` because the chrome.scripting sandbox can't ship the Readability + Turndown libraries. Phase 3 will ship a content-script migration that does proper article cleanup.

## Building from source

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

The server side is `src/clipper.rs` (naming, frontmatter) and `src/api/clip.rs` (the endpoint). Tests: `cargo test --bin hnotes-backend clip`.

## See also

- `documentation/api.md`, "Web Clipper": the `POST /api/v1/clip` endpoint.

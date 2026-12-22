# hnotes — Project Context

## What Is hnotes

Self-hostable, container-oriented WYSIWYG markdown notes application. Notes stored as pure `.md` files in a hierarchical directory structure. **Current Version**: backend **0.62.1** / frontend **0.86.2** (plugin SDK `hnotes-plugin` 1.5.0). Phases 1, 2, 3, and 5 complete; Phase 6 in progress. The live development plan and log are notes in the hnotes workspace: `Projects/Active/hnotes/Plan.md` and `Log.md`.

**Shipped (Phase 1 & 2):** In-app modals, theme system (5 built-in themes: light/dark/peaches/midnight-mint/ancient-bronze + custom themes), URL-based routing, trash management with undo toast, wikilink/backlink navigation, slash commands, tagging system with TagsPanel (frontmatter-only tags), workspace management (CRUD, switcher, settings section, absolute-path support with `?root=` scoping, multi-root tag index), folder overviews, multi-select file tree with batch operations, banner images, batch trash/move API, dot file/folder hiding, attributes modal.

**Shipped (Phase 3):** Full-text search (Tantivy), import/export (markdown/ZIP, SiYuan converter), drag-and-drop enhancements, custom icons + emoji sets, templates, creation slash commands, in-note databases (per-file SQLite `.hnotesdb` with `dbquery` embeds), AI integration (Ollama provider, streaming chat, multi-step tool loop, tag/attribute tools), **whiteboard** (freeform Fabric.js canvas, `.whiteboard`), **diagram** (Svelte Flow node/edge editor with custom nodes — rect, circle, triangle, sticky, image — inline editing, shape toolbar, color palette, image nodes via asset picker, `.diagram`) — note: this diagram surface was later removed wholesale in §52.

**Shipped (Phase 5):** Enhanced diagram editor (§28; later removed in §52), theme scope — global vs. per-workspace (§29), custom icon pack import with file/URL import, custom pack tabs, pack management in Settings, import validation with ID conflict checks (§30A–30D), expanded default emoji set — ~425 emojis in 11 groups (§30E), editor tabs (§31 — Goal 31 tab system, not icon system), collapsible file tree sidebar (§32).

**Shipped (Phase 6):** Dataviz chart embeds (§33), external API auth (§35), plugin system foundation (§36), pincode authentication (§37), deprecated frontend deps cleanup (§38), plugin runtime extensions — LAN fetch, DB writes, scheduling (§39), Moonraker print-history sync plugin (§40), whiteboard enhancements — diamond/arrow/line shapes + property editor (§41), whiteboard hatching fills (§42), whiteboard frames (§43), whiteboard pen enhancements (§44), whiteboard rough.js integration (§45), whiteboard pan/zoom (§46), rate-limit wiring + frontend (§47/§48), app shell refactor (§49), daily notes (§50), KaTeX math + Mermaid diagrams (§52 — markdown-native, **replaced and removed the Svelte Flow diagram editor**), task aggregation (§53 — sidecar SQLite over `- [ ]`/`- [x]` lines, queried via the unified `query` fence + `/tasks-*` starter queries), web clipper (§56, a plugin until §83 moved it into core), auto attributes (§58), whiteboard note nodes (§59 — embed a live markdown preview of a note on a board), notes-as-database queries (§60, folded into §67), transclusion / block embeds (§61 — `![[note#heading]]`), AI note actions + custom chat-prompt buttons (§63), whiteboard connectors (§64 — rigid labeled arrows between objects), command palette + quick switcher (§65 — ⌘/ and ⌘O), global graph view (§66 — canvas force-directed vault graph), unified query engine (§67 — one `query` fence over notes or databases), live folder overview pages, callouts (`> [!type]`), Today home page (daily note editable inline, pins, active projects, open tasks incl. task-database rows, §71). In-note images shipped (ImageNode + ImagePaste + ImageDrop TipTap extensions + `/Image` slash command + `ImagePicker`/`ImageNodeView` components).

**Shipped (Phase 6, continued):** semantic search (§51 — opt-in embeddings via Ollama, search mode chip, related notes, RAG chat), PDF view + annotations (§55 Phases 1–2), git integration (§62 — commit/history/restore, HTTPS remote with an encrypted token, push/fetch/pull with last-writer-wins merge), standalone desktop app (§68, Tauri, `src-tauri/`), richer sandboxed plugin capabilities (§69 — plugin storage, AI, events, file read/write, query; slash/palette commands, fence renderers, settings panels), plugin store (§70 — signed static registry, install/update; the registry is its own public repo, `agentnoise/hnotes-plugins`, see "Plugin Store Repo" below), plugin file viewers (manifest `client.viewers`: `.stl` etc. listed in the tree and opened as a page at `/files/<path>`), tick database tasks from Today (§71), MCP server (§72 — read tools, plus write tools for read+write keys), starter folders (§73), project templates (§74), daily notes by date + tidy (§75), log to project (§76), Sources (§77), databases stored as text twins (§78), per-workspace plugins (§79), plugin hardening (§80), client model A — plugin UI in sandboxed iframes (§81), plugin host interface v1 + Rust SDK (§82), web clipper in core (§83), default plugins (§84 — feeds, calendar, cut list, 3D model viewer).

**Removed:** Svelte Flow `.diagram` editor (§28/enhanced diagram editor — replaced by §52 Mermaid); workspace mindmap (§34 — radial file-tree + backlink overlay, retired in favour of the §66 Global Graph, taking the `@xyflow/svelte` dependency with it).

**Future work (not yet implemented):** PDF search (§55 Phase 3); spaced-repetition flashcards (§57 — plugin, cloze + Q/A fences, SM-2); git SSH remotes and re-encrypting the remote token when the PIN changes (§62 polish); file-tree right-click entries declared by plugins (when one needs them); opening the plugin store for submissions (§70); MCP over the internet. See `Projects/Active/hnotes/Plan.md` in the hnotes workspace for the current list. Workspace-scoped encryption at rest (§54) was **dropped**. AI integration also supports an **Anthropic provider** alongside Ollama (api_key config field, container-runtime host whitelist for in-container LLM access).

## Tech Stack

| Layer     | Technology                                                                                                                                                                                                                                                                    | Version                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Backend   | Rust (axum 0.7, tokio 1, tower-http 0.5, serde, chrono, uuid, config) + Tantivy 0.22 (search) + rusqlite 0.39 (`.hnotesdb`) + reqwest 0.12 blocking+async (AI: Ollama/Anthropic, plugin LAN fetch) + wasmtime 44 (plugin sandbox) + git2 0.20 (versioning) + Tag Index (in-memory HashMap, multi-root, snapshotted) | edition 2021                                |
| Frontend  | Svelte + TypeScript (Vite); Fabric.js 7 (whiteboard canvas); global graph renders to a plain `<canvas>` (no graph lib)                                                                                                                                                          | Svelte 5, Vite 6, Vitest 3                  |
| Storage   | Local filesystem (pure `.md` files, workspaces support arbitrary absolute paths)                                                                                                                                                                                              | —                                           |
| Container | Podman (rootless), multi-stage build; images on ghcr.io (`hnotes-backend`, `hnotes-frontend`); quadlet units in `deploy/quadlet/`                                                                                                                                               | rust:1.92-bookworm → debian:bookworm-slim; node:22 → nginx-unprivileged 1.27 |

## Plugin Store Repo

The plugin store is a separate public repo, `agentnoise/hnotes-plugins`, checked out beside this one as `../hnotes_plugins`. It is the only home of the default plugins (calendar, cutlist, feeds, model-viewer, moonraker-sync): change them there, in `plugins/<id>/`, and raise their version. `tools/registry.py` validates, builds (reproducibly), indexes and signs; CI checks pull requests and publishes merges to GitHub Releases and Pages. Its README has the commands and the one-time setup.

- **Default store**: hnotes uses this store unless told otherwise (`DEFAULT_REGISTRY_URL` and `DEFAULT_REGISTRY_PUBLIC_KEY` in `src/config.rs`; first published 2026-12-22). Existing servers trust only that key, so it must not change without a plan for them.
- **SDK**: the main copy is `plugin-sdk/` here, because it changes with the host interface. The store repo builds against its own copy in `sdk/`. After changing `plugin-sdk/`, copy it over (`rsync -a --delete --exclude target --exclude .gitignore plugin-sdk/ ../hnotes_plugins/sdk/`), run `cargo update -p hnotes-plugin --offline` in each plugin's `server/`, and commit there.
- **`check-plugin`**: the store's CI runs `hnotes-backend check-plugin` from the published `hnotes-backend:latest` image, so a plugin that needs a new host function can only pass once that backend image is pushed.
- **Plugin guide**: the main copy is `documentation/plugin_guide.md` here, and the store repo has an identical `plugin_guide.md`. After changing it, copy it over (`cp documentation/plugin_guide.md ../hnotes_plugins/plugin_guide.md`). Write it for plugin authors who only have the store repo open.
- **Both repos are public** (this one since 2026-12-22), so nothing private goes into either.

## Repo Layout

```
project_1/
├── src/                  # Rust backend source (module table in backend/context.md)
│   ├── api/              # HTTP handlers, state, routes, helpers; auth/ and databases/ are subfolders
│   ├── auth/ security/   # Pincode, sessions, API keys; URL checks and encrypted secrets
│   ├── storage/          # Storage engine: notes, folders, trash, workspace config
│   ├── databases/        # In-note databases (.hnotesdb / SQLite), query engine, text twins
│   ├── notequery/        # Unified `query` engine over notes / tasks / databases
│   ├── search/ tags/     # Tantivy full-text index; tag extraction and index
│   ├── tasks/            # Task sidecar (`- [ ]` lines from every note)
│   ├── embeddings/       # Opt-in semantic search index
│   ├── ai/               # AI providers, manager, tool loop, tools
│   ├── plugins/          # WASM plugin runtime, host interface v1, registry
│   ├── git/              # Workspace git integration and remote credentials
│   ├── daily/ sources/ mdtext/ # Daily notes, Sources, markdown text edits
│   ├── icons/ templates/ themes/ workspaces/ frontmatter/
│   └── main.rs, config.rs, logging.rs, indexing.rs, clipper.rs
├── backend/              # Backend context documentation
├── frontend/             # Svelte frontend (separate package.json)
├── src-tauri/            # §68 desktop app (Tauri); root package.json holds only the Tauri CLI
├── documentation/        # Developer docs: API references, deployment, builds, modules, security
│                         #   (feature guides live in the hnotes workspace, folder "hnotes Docs");
│                         #   plugin_guide.md = how to write a plugin (host interface v1)
├── plugin-sdk/           # `hnotes-plugin` Rust crate: helper library for plugins (host interface v1, §82)
├── test-plugin/          # Hand-written WAT plugin exercising every plugin surface (API tests use its wasm)
├── web-clipper-extension/ # Browser extension for the web clipper (posts to /api/v1/clip)
├── examples/             # build_test_plugin_wasm.rs (WAT → test-plugin wasm)
├── deploy/quadlet/       # Podman quadlet units for the self-hosted pod
├── README.md, LICENSE    # Public front page (screenshots in documentation/images/); MIT
├── .github/              # workflows/desktop-release.yml: Linux + Windows installers, attached to a
│                         #   draft release on a `vX.Y.Z` tag; release-notes.md = its text
├── goals/                # Development goal files per phase (active + archived/)
├── critique/             # Code review outputs (active + archive/)
├── requirements.md       # Historical: original specs for §33–§70, frozen 2026-12-20
├── requirements-archive/ # Specs for phases 1–3 and 5
├── data/                 # Runtime data directory (gitignored, volume-mounted)
├── config.yaml           # Backend runtime config
├── docker-compose.yml    # Compose file (carries the backend VERSION build arg)
├── Cargo.toml            # Backend manifest
├── Containerfile         # Multi-stage container build (frontend has its own)
└── .gitignore            # Git exclusions
```

## Specialized Context Files

| File                  | Read When                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`           | All code changes — project rules, import paths, CSS theming rules, Svelte 5 patterns, backend architecture boundaries |
| `backend/context.md`  | Modifying Rust backend (routes, storage, config, errors)                                                              |
| `frontend/context.md` | Modifying Svelte/TS frontend (components, stores, API client, tests)                                                  |
| `requirements.md`     | Historical: the original specs for §33–§70, for design reasoning. What's shipped and planned is in the hnotes workspace (`Projects/Active/hnotes/Plan.md`) |

## Do Not Read These Files Unless Modifying Them

Config files are summarized in the context files above. Do not re-read them for orientation:

- `/Cargo.toml` — backend manifest and dependencies
- `/Cargo.lock` — locked dependency versions
- `/config.yaml` — runtime defaults (port, data_dir, log_level, log_format)
- `/Containerfile` — multi-stage container build
- `/frontend/package.json` — frontend manifest, scripts, deps
- `/frontend/vite.config.ts` — Vite aliases, dev server, proxy
- `/frontend/vitest.config.ts` — test environment, include globs
- `/frontend/tsconfig.json` — TypeScript options, path aliases
- `/frontend/eslint.config.js` — ESLint flat config
- `/frontend/.prettierrc` — Prettier formatting rules
- `/frontend/svelte.config.js` — Svelte preprocessor
- `/frontend/index.html` — Vite entry HTML
- `/frontend/src/types/tiptap-markdown.d.ts` — tiptap-markdown ambient type declaration
- `/frontend/src/types/tippy.js.d.ts` — tippy.js ambient type declaration
- `/frontend/.gitignore` — frontend git exclusions
- `/.dockerignore` — build context exclusions
- `/.gitignore` — git exclusions

---

_Last updated: 2026-12-20. If you find this file stale, flag it to the user — do not silently work around it._

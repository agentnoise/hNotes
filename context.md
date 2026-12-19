# hnotes — Project Context

## What Is hnotes

Self-hostable, container-oriented WYSIWYG markdown notes application. Notes stored as pure `.md` files in a hierarchical directory structure. Currently at **v0.53.0** (backend) / **v0.78.0** (frontend). Phases 1, 2, 3, and 5 complete; Phase 6 in progress.

**Shipped (Phase 1 & 2):** In-app modals, theme system (5 built-in themes: light/dark/peaches/midnight-mint/ancient-bronze + custom themes), URL-based routing, trash management with undo toast, wikilink/backlink navigation, slash commands, tagging system with TagsPanel (frontmatter-only tags), workspace management (CRUD, switcher, settings section, absolute-path support with `?root=` scoping, multi-root tag index), folder overviews, multi-select file tree with batch operations, banner images, batch trash/move API, dot file/folder hiding, attributes modal.

**Shipped (Phase 3):** Full-text search (Tantivy), import/export (markdown/ZIP, SiYuan converter), drag-and-drop enhancements, custom icons + emoji sets, templates, creation slash commands, in-note databases (per-file SQLite `.hnotesdb` with `dbquery` embeds), AI integration (Ollama provider, streaming chat, multi-step tool loop, tag/attribute tools), **whiteboard** (freeform Fabric.js canvas, `.whiteboard`), **diagram** (Svelte Flow node/edge editor with custom nodes — rect, circle, triangle, sticky, image — inline editing, shape toolbar, color palette, image nodes via asset picker, `.diagram`) — note: this diagram surface was later removed wholesale in §52.

**Shipped (Phase 5):** Enhanced diagram editor (§28; later removed in §52), theme scope — global vs. per-workspace (§29), custom icon pack import with file/URL import, custom pack tabs, pack management in Settings, import validation with ID conflict checks (§30A–30D), expanded default emoji set — ~425 emojis in 11 groups (§30E), editor tabs (§31 — Goal 31 tab system, not icon system), collapsible file tree sidebar (§32).

**Shipped (Phase 6):** Dataviz chart embeds (§33), external API auth (§35), plugin system foundation (§36), pincode authentication (§37), deprecated frontend deps cleanup (§38), plugin runtime extensions — LAN fetch, DB writes, scheduling (§39), Moonraker print-history sync plugin (§40), whiteboard enhancements — diamond/arrow/line shapes + property editor (§41), whiteboard hatching fills (§42), whiteboard frames (§43), whiteboard pen enhancements (§44), whiteboard rough.js integration (§45), whiteboard pan/zoom (§46), rate-limit wiring + frontend (§47/§48), app shell refactor (§49), daily notes (§50), KaTeX math + Mermaid diagrams (§52 — markdown-native, **replaced and removed the Svelte Flow diagram editor**), task aggregation (§53 — sidecar SQLite over `- [ ]`/`- [x]` lines, queried via the unified `query` fence + `/tasks-*` starter queries), web clipper (§56, a plugin until §83 moved it into core), auto attributes (§58), whiteboard note nodes (§59 — embed a live markdown preview of a note on a board), notes-as-database queries (§60, folded into §67), transclusion / block embeds (§61 — `![[note#heading]]`), AI note actions + custom chat-prompt buttons (§63), whiteboard connectors (§64 — rigid labeled arrows between objects), command palette + quick switcher (§65 — ⌘/ and ⌘O), global graph view (§66 — canvas force-directed vault graph), unified query engine (§67 — one `query` fence over notes or databases), live folder overview pages, callouts (`> [!type]`), Today home page (daily note editable inline, pins, active projects, open tasks incl. task-database rows, §71). In-note images shipped (ImageNode + ImagePaste + ImageDrop TipTap extensions + `/Image` slash command + `ImagePicker`/`ImageNodeView` components).

**Removed:** Svelte Flow `.diagram` editor (§28/enhanced diagram editor — replaced by §52 Mermaid); workspace mindmap (§34 — radial file-tree + backlink overlay, retired in favour of the §66 Global Graph, taking the `@xyflow/svelte` dependency with it).

**Future work (not yet implemented):** Plugin iframe sandboxing (plugins currently run in the main browser context); persisted tag index (currently rebuilt on each server restart); semantic search (§51 — opt-in vector search alongside Tantivy lexical, requires AI/embedding provider, off by default); PDF view + annotation (§55 — PDFs as a first-class file kind via PDF.js, highlight + sticky-note annotations stored as JSON sidecars, wikilink deep-links to pages/annotations); spaced-repetition flashcards (§57 — plugin, in-app review modal via plugin client JS, cloze + Q/A fence syntax extracted from notes, SM-2 algorithm, per-note JSON sidecars for SRS state); git integration / versioning (§62 — back the workspace with a git repo; open question is how binary SQLite databases coexist with git). Workspace-scoped encryption at rest (§54) was **dropped**. AI integration also supports an **Anthropic provider** alongside Ollama (api_key config field, container-runtime host whitelist for in-container LLM access).

## Tech Stack

| Layer     | Technology                                                                                                                                                                                                                                                                    | Version                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Backend   | Rust (axum 0.7, tokio 1, tower-http 0.5, serde, chrono, uuid, config) + Tantivy 0.22 (search) + rusqlite 0.39 (`.hnotesdb`) + reqwest 0.12 blocking+async (AI: Ollama/Anthropic, plugin LAN fetch) + wasmtime 44 (plugin sandbox) + Tag Index (in-memory HashMap, multi-root) | edition 2021                                |
| Frontend  | Svelte + TypeScript (Vite); Fabric.js 7 (whiteboard canvas); global graph renders to a plain `<canvas>` (no graph lib)                                                                                                                                                          | Svelte 5, Vite 6, Vitest 3                  |
| Storage   | Local filesystem (pure `.md` files, workspaces support arbitrary absolute paths)                                                                                                                                                                                              | —                                           |
| Container | Podman (rootless), multi-stage build                                                                                                                                                                                                                                          | rust:1.85.0-bookworm → debian:bookworm-slim |

## Repo Layout

```
/a0/usr/projects/project_1/
├── src/                  # Rust backend source
│   ├── api/              # API handlers, state, routes, helpers (incl. canvas_files, whiteboards)
│   ├── storage/          # Storage engine, types, helpers
│   ├── databases/        # In-note database (.hnotesdb / SQLite) types, storage, query
│   ├── search/           # Tantivy full-text search index
│   ├── ai/               # AI providers, manager, tool loop, tools
│   ├── icons/            # Custom icons + emoji sets
│   ├── templates/        # Note/database/folder templates
│   ├── tags/             # Tag extraction and indexing
│   ├── themes/           # Theme manager and handlers
│   ├── workspaces/       # Workspace manager and handlers
│   └── frontmatter/      # YAML frontmatter parser + raw key/tag helpers
├── backend/              # Backend context documentation
├── frontend/             # Svelte frontend (separate package.json)
│   ├── src/              # Source code (components, stores, utils, styles, types)
│   ├── data/             # Test fixture data (empty)
│   └── public/           # Static assets
├── data/                 # Runtime data directory (gitignored, volume-mounted)
├── documentation/        # Developer docs: API references, deployment, builds, modules, security
│                         #   (feature guides live in the hnotes workspace, folder "hnotes Docs");
│                         #   plugin_guide.md = how to write a plugin (host interface v1)
├── goals/                # Development goal files per phase (active + archived/)
├── critique/             # Code review outputs (active + archived/)
├── moonraker-sync-plugin/ # Bundled hnotes plugin (§40): Moonraker → .hnotesdb sync
├── test-plugin/          # Hand-written WAT plugin exercising every plugin surface (API tests use its wasm)
├── plugin-sdk/           # `hnotes-plugin` Rust crate: helper library for plugins (host interface v1, §82)
├── feeds-plugin/         # Default plugin (§84): RSS/Atom feeds → Sources database
├── calendar-plugin/      # Default plugin (§84): `calendar` code block from ICS subscription links
├── cutlist-plugin/       # Default plugin (§84): `cutlist` code block, cutting layouts as SVG
├── model-viewer-plugin/  # Default plugin (§84): `model` code block, STL/3MF in a WebGL view
├── screenshots/          # UI screenshots for review
├── config.yaml           # Backend runtime config
├── Cargo.toml            # Backend manifest
├── Containerfile         # Multi-stage container build
├── .dockerignore         # Docker build exclusions
└── .gitignore            # Git exclusions (target/)
```

## Specialized Context Files

| File                  | Read When                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`           | All code changes — project rules, import paths, CSS theming rules, Svelte 5 patterns, backend architecture boundaries |
| `backend/context.md`  | Modifying Rust backend (routes, storage, config, errors)                                                              |
| `frontend/context.md` | Modifying Svelte/TS frontend (components, stores, API client, tests)                                                  |
| `requirements.md`     | Understanding what is planned and what is shipped per phase                                                           |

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

_Last updated: 2026-07-06. If you find this file stale, flag it to the user — do not silently work around it._

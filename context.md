# hnotes — Project Context

## What Is hnotes

Self-hostable, container-oriented WYSIWYG markdown notes application. Notes stored as pure `.md` files in a hierarchical directory structure. Currently at **v0.26.1** (backend) / **v0.25.1** (frontend). Phases 1, 2, 3, and 5 complete; Phase 6 in progress.

**Shipped (Phase 1 & 2):** In-app modals, theme system (5 built-in themes: light/dark/peaches/midnight-mint/ancient-bronze + custom themes), URL-based routing, trash management with undo toast, wikilink/backlink navigation, slash commands, tagging system with TagsPanel (frontmatter-only tags), workspace management (CRUD, switcher, settings section, absolute-path support with `?root=` scoping, multi-root tag index), folder overviews, multi-select file tree with batch operations, banner images, batch trash/move API, dot file/folder hiding, attributes modal.

**Shipped (Phase 3):** Full-text search (Tantivy), import/export (markdown/ZIP, SiYuan converter), drag-and-drop enhancements, custom icons + emoji sets, templates, creation slash commands, in-note databases (per-file SQLite `.hnotesdb` with `dbquery` embeds), AI integration (Ollama provider, streaming chat, multi-step tool loop, tag/attribute tools), **whiteboard** (freeform Fabric.js canvas, `.whiteboard`), **diagram** (Svelte Flow node/edge editor with custom nodes — rect, circle, triangle, sticky, image — inline editing, shape toolbar, color palette, image nodes via asset picker, `.diagram`).

**Shipped (Phase 5):** Enhanced diagram editor (§28), theme scope — global vs. per-workspace (§29), custom icon pack import with file/URL import, custom pack tabs, pack management in Settings, import validation with ID conflict checks (§30A–30D), expanded default emoji set — ~425 emojis in 11 groups (§30E), editor tabs (§31 — Goal 31 tab system, not icon system), collapsible file tree sidebar (§32).

**Not yet implemented:** In-note images (planned); mindmap mode (§34, planned); whiteboard enhancements (§41, planned); deprecated frontend deps cleanup (§38, planned).

**Phase 6 status:** Dataviz charts (§33, ✅ shipped); External API auth (§35, ✅ shipped); Plugin system foundation (§36, ✅ shipped); Pincode authentication (§37, ✅ shipped); Plugin runtime extensions — LAN fetch, DB writes, scheduling (§39, ✅ shipped); Moonraker print-history sync plugin (§40, ✅ shipped). AI integration also extended with an **Anthropic provider** alongside Ollama (api_key config field, container-runtime host whitelist for in-container LLM access).

## Tech Stack

| Layer     | Technology                                                                                                                                                                                                   | Version                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Backend   | Rust (axum 0.7, tokio 1, tower-http 0.5, serde, chrono, uuid, config, rfd 0.15) + Tantivy 0.22 (search) + rusqlite 0.39 (`.hnotesdb`) + reqwest 0.12 blocking+async (AI: Ollama/Anthropic, plugin LAN fetch) + wasmtime 44 (plugin sandbox) + Tag Index (in-memory HashMap, multi-root) | edition 2021                                |
| Frontend  | Svelte + TypeScript (Vite); Fabric.js 7 (whiteboard canvas), @xyflow/svelte 1 (diagram editor)                                                                                                               | Svelte 5, Vite 6, Vitest 3                  |
| Storage   | Local filesystem (pure `.md` files, workspaces support arbitrary absolute paths)                                                                                                                             | —                                           |
| Container | Podman (rootless), multi-stage build                                                                                                                                                                         | rust:1.85.0-bookworm → debian:bookworm-slim |

## Repo Layout

```
/a0/usr/projects/project_1/
├── src/                  # Rust backend source
│   ├── api/              # API handlers, state, routes, helpers (incl. canvas_files, whiteboards, diagrams)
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
├── documentation/        # Feature/API docs (shipped features)
├── goals/                # Development goal files per phase (active + archived/)
├── critique/             # Code review outputs (active + archived/)
├── moonraker-sync-plugin/ # Bundled hnotes plugin (§40): Moonraker → .hnotesdb sync
├── test-plugin/          # Minimal hnotes plugin used by runtime tests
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

_Last updated: 2026-05-31. If you find this file stale, flag it to the user — do not silently work around it._

# hnotes — Project Context

## What Is hnotes

Self-hostable, container-oriented WYSIWYG markdown notes application. Notes stored as pure `.md` files in a hierarchical directory structure. Currently at **v0.7.0** (backend) / **v0.7.32** (frontend). Phase 1 MVP complete; Phase 2 in progress. Implemented: in-app modals, theme system, URL-based routing, trash management with undo toast, wikilink/backlink navigation, slash commands, tagging system with TagsPanel, workspace management API. Not yet implemented: search, custom theme editor, settings modal.

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Backend | Rust (axum 0.7, tokio 1, tower-http 0.5, serde, chrono, uuid, config) + Tag Index (in-memory HashMap) | edition 2021, axum 0.7 |
| Frontend | Svelte + TypeScript (Vite) | Svelte 5, Vite 6, Vitest 3 |
| Storage | Local filesystem (pure `.md` files) | — |
| Container | Podman (rootless), multi-stage build | rust:1.85.0-bookworm → debian:bookworm-slim |

## Repo Layout
```

/a0/usr/projects/project_1/
├── src/                  # Rust backend source
│   ├── api/              # API handlers, state, routes
│   ├── storage/          # Storage engine, types, helpers
│   ├── tags/             # Tag extraction and indexing
│   ├── themes/           # Theme manager and handlers
│   ├── workspaces/       # Workspace manager and handlers
├── backend/              # Backend context documentation
├── frontend/             # Svelte frontend (separate package.json)
│   ├── src/              # Source code (components, stores, utils, styles, types)
│   ├── data/             # Test fixture data (empty)
│   └── public/             # Static assets
├── context/              # Cross-cutting context docs (conventions, workflows)
├── data/                 # Runtime data directory (gitignored, volume-mounted)
├── documentation/        # Feature/API docs
├── goals/                # Development goal files per phase
├── critique/             # Code review outputs
├── config.yaml           # Backend runtime config
├── Cargo.toml            # Backend manifest
├── Containerfile         # Multi-stage container build
├── .dockerignore         # Docker build exclusions
└── .gitignore            # Git exclusions (target/)
```

## Specialized Context Files

| File | Read When |
|------|----------|
| `/backend/context.md` | Modifying Rust backend (routes, storage, config, errors) |
| `/frontend/context.md` | Modifying Svelte/TS frontend (components, stores, API client, tests) |
| `/context/conventions.md` | Writing or editing any code (naming, formatting, imports) |
| `/context/workflows.md` | Building, testing, linting, deploying, or running locally |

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
*Last updated: 2026-04-24. If you find this file stale, flag it to the user — do not silently work around it.*

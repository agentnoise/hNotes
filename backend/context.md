# hnotes Backend Context

## Rust Edition & Build

- **Edition**: 2021
- **Package**: `hnotes-backend` v0.6.9
- **Binary**: `hnotes-backend` (single binary, no workspace)
- **Build**: `cargo build --release` → `target/release/hnotes-backend`

## Key Crates

| Crate | Version | Role |
|-------|---------|------|
| axum | 0.7 | HTTP framework, routing, extractors |
| tokio | 1 (full) | Async runtime |
| tower-http | 0.5 | TraceLayer, CorsLayer middleware |
| serde / serde_json | 1.0 / 1.0 | Serialization |
| serde_yaml | 0.9 | YAML config parsing |
| tracing | 0.1 | Structured logging |
| tracing-subscriber | 0.3 | Log output (env-filter, json) |
| config | 0.14 | Layered config (file + env) |
| uuid | 1.0 (v4) | Trash entry IDs |
| chrono | 0.4 (serde) | Timestamps (ISO 8601) |
| nix | 0.29 (user) | Rootless UID check |
| tokio-util | 0.7 (io) | StreamReader for streaming notes |

### Dev Dependencies

| Crate | Role |
|-------|------|
| tokio-test | Async test helpers |
| tempfile | Temporary dirs in tests |
| tower | Service test utilities |
| http-body-util / http | Body inspection in API tests |

## Module Layout (`src/`)

| Module | Purpose |
|--------|---------|
| `main.rs` | Entry point, CLI flag handling (`--health-check`), config loading, server startup, tag index build |
| `config.rs` | `Settings` struct: loads from `config.yaml` + `HNOTES_*` env vars |
| `logging.rs` | `init()` fn: sets up tracing subscriber (pretty or JSON format) |
| `api/mod.rs` | Router construction, route definitions, health handler |
| `api/state.rs` | `AppState` struct: holds `Arc<StorageEngine>` and `Arc<RwLock<TagIndex>>`, shared state |
| `api/error.rs` | `AppError(io::Error)` → `IntoResponse`, maps io errors to HTTP status |
| `api/files.rs` | `GET /api/v1/files` handler |
| `api/notes.rs` | CRUD + move handlers for `/api/v1/notes/*`, tag index updates on create/update/delete/move |
| `api/trash.rs` | Trash list/restore/empty handlers for `/api/v1/trash/*` |
| `api/tags.rs` | `GET /api/v1/tags` and `GET /api/v1/tags/:tag` handlers |
| `api/tests.rs` | Integration tests for all API endpoints including tag API |
| `tags/mod.rs` | Module declaration, re-exports (`extract_tags`, `TagIndex`, `TagCount`, `NoteInfo`) |
| `tags/extractor.rs` | Tag extraction from markdown content (excludes code blocks, headings, frontmatter) |
| `tags/index.rs` | `TagIndex` with build/lookup/update/remove methods, `TagCount` and `NoteInfo` structs |
| `storage/mod.rs` | `StorageEngine` struct (root_dir, metadata_lock), re-exports |
| `storage/types.rs` | `FileNode`, `TrashEntry` structs, constants (`TRASH_DIR_NAME`, etc.) |
| `storage/path_util.rs` | `PathUtil` struct: path sanitization, traversal prevention |
| `storage/helpers.rs` | `rename_with_fallback`, `rename_exclusive`, `copy_dir_recursive`, `is_write_conflict`, `cleanup_empty_parents` |
| `storage/tree.rs` | `build_tree` recursive, `get_file_tree` impl |
| `storage/crud.rs` | `create_note`, `create_folder`, `open_note` (returns File + SystemTime + u64 size), `move_or_rename`, `write_note` |
| `storage/trash.rs` | `move_to_trash`, `restore_from_trash`, `empty_trash`, `reconcile_trash` |
| `storage/tests.rs` | Unit tests for storage module |

## Storage

- **Engine**: `StorageEngine` — filesystem-backed, no database.
- **Root**: configurable via `data_dir` (default `./data`).
- **Trash**: `.trash` hidden directory + `.trash_metadata.json` for tracking.
- **Concurrency**: `Mutex<()>` on `metadata_lock` for trash metadata operations.
- **Optimistic concurrency**: `rename_exclusive` uses `O_EXCL` / write-conflict detection; `X-Modified-Time` header for note updates.
- **No migrations** — pure filesystem, no schema files.

## Tag Index

- **In-memory**: `TagIndex` uses `HashMap<String, HashSet<String>>` mapping tag names to note paths.
- **Async-safe**: Wrapped in `Arc<tokio::sync::RwLock<TagIndex>>` in `AppState`.
- **Startup**: Built from scratch by scanning all `.md` files in the data directory.
- **Incremental**: Updated on note create, update, delete, and move operations.
- **Lifecycle**: Rebuilt on each server restart; persistence planned for Phase 3.

## API Surface

Routes defined in `api/mod.rs` under `/api/v1/`. Legacy `/api/...` paths redirect with 307.

| Method | Path | Handler |
|--------|------|--------|
| GET | `/api/v1/health` | `health` |
| GET | `/api/v1/files` | `files::get_file_tree` |
| GET | `/api/v1/tags` | `tags::list_tags` |
| GET | `/api/v1/tags/:tag` | `tags::get_notes_for_tag` |
| POST | `/api/v1/notes` | `notes::create_note` |
| GET | `/api/v1/notes/*path` | `notes::get_note` |
| PUT | `/api/v1/notes/*path` | `notes::update_note` |
| DELETE | `/api/v1/notes/*path` | `notes::delete_note` |
| PUT | `/api/v1/notes/move` | `notes::move_note` |
| GET | `/api/v1/trash` | `trash::list_trash` |
| POST | `/api/v1/trash/restore` | `trash::restore_trash` |
| DELETE | `/api/v1/trash/empty` | `trash::empty_trash` |

**Auth model**: None (not yet implemented).

## Error Handling

- `AppError(io::Error)` wraps all handler errors.
- `impl IntoResponse` maps `io::ErrorKind` → HTTP status:
  - `NotFound` → 404, `PermissionDenied` → 403, `AlreadyExists` → 409,
    `InvalidData`/`InvalidInput` → 400, write conflict → 409, else → 500.
- 4xx responses use sanitized messages (no filesystem paths leaked).
- 5xx errors are logged at `tracing::error!` level.
- Response body: `{ "error": "<message>" }`

## Logging / Tracing

- `logging::init(level, format)` called from `main.rs` after config load.
- Formats: `pretty` (human-readable) or `json` (structured).
- Level controlled by `HNOTES_LOG_LEVEL` or `config.yaml` `log_level`.
- Container default: `RUST_LOG=hnotes_backend=info`.
- HTTP request/response tracing via `tower_http::TraceLayer`.

## Build Artifacts

| Path | Description |
|------|------------|
| `target/release/hnotes-backend` | Release binary |
| `target/debug/hnotes-backend` | Debug binary |
| `target/debug/deps/` | Incremental compilation cache |

---
*Last updated: 2026-04-22. If you find this file stale, flag it to the user — do not silently work around it.*

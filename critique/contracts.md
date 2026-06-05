# Cross-Section Contracts

**Last updated:** 2026-06-05
**Scope:** Implicit contracts between modules — things that aren't
enforced by the type system but that *will* break behavior or open
holes if you change one side without the other.

Each entry follows the same shape:
- **Where** — the authoritative file(s).
- **Depends on it** — the call sites that assume the contract holds.
- **The rule** — what must remain true.
- **What breaks** — how violations manifest.
- **Test** — what would catch a regression.

If you add a new contract, document it here. If you change a
contract, search for *Depends on it* and update every site.

---

## C1. Theme tokens (`theme.css` ↔ all UI components)

- **Where:** `frontend/src/styles/theme.css`
- **Depends on it:** every `.svelte` component that uses
  `var(--color-*)` or `var(--shadow-*)`; backend has no view here.
- **The rule:** every token defined in `:root` must have an override
  in each of the four built-in `[data-theme="..."]` blocks (`dark`,
  `peaches`, `midnight-mint`, `ancient-bronze`). Light themes must
  have a light `--color-surface-primary` (L > 0.5); dark themes a
  dark one (L < 0.2). Primary text on the primary surface must meet
  WCAG AA (4.5:1); secondary text 3:1.
- **What breaks:** missing overrides → token falls back to the
  light value under the dark theme (visible as a wrong-colored
  patch). Failing the contrast floor → unreadable text. Adding a
  new component with hardcoded hex → bypasses theming entirely.
- **Test:** `frontend/src/styles/theme.test.ts` — structural parity
  (override completeness, fallback drift), semantic parity (WCAG
  contrast + luminance classification), component-side lint (no
  hardcoded hex in `<style>` blocks).

## C2. User-supplied path validation (`validate_user_path`)

- **Where:** `src/storage/path_util.rs::validate_user_path`
- **Depends on it:** every CRUD endpoint that accepts a path from
  the client — `api/notes.rs` (create/update/delete/move/get),
  `api/import.rs::import_notes`, `api/batch.rs`, `templates/storage.rs`,
  `databases/storage.rs`.
- **The rule:** any user-supplied relative path is rejected if it
  contains: `..` segments (either separator), backslashes, null
  bytes, or is absolute (leading `/` or `<letter>:` drive-letter
  prefix). Empty paths are rejected unless `allow_empty: true` (used
  for folder paths where empty = "root").
- **What breaks:** a missed rule → arbitrary write outside the
  workspace via `Path::join`'s absolute-replaces-base semantics
  (see Sprint 6 P1-W in cr_summary.md for the historical case).
- **Test:** `src/storage/path_util.rs::tests` (per-rule unit tests)
  + `api/tests.rs::test_import_absolute_path_rejected` +
  `test_import_drive_letter_path_rejected` +
  `test_import_path_traversal_rejected` (end-to-end through the
  import handler).

## C3. Tag + search index update pair

- **Where:** every mutation of note content/path on the backend.
- **Depends on it:** `api/notes.rs` (create, update, delete, move),
  `api/batch.rs`, `api/trash.rs`.
- **The rule:** every successful note CRUD operation must update
  *both* indexes in lock-step:
  - Create / update → `tag_index.update_note(path, content)` AND
    `search_index.update_note(path, content)`.
  - Delete a file → `tag_index.remove_path(path)` AND
    `search_index.remove_path(path)`.
  - Delete a directory → `tag_index.remove_prefix(prefix)` AND
    `search_index.remove_prefix(prefix)`.
- **What breaks:** drift between indexes and reality. Stale entries
  in either index return ghost results to the API
  (`GET /api/v1/tags`, `GET /api/v1/search`). The on-disk snapshots
  (Sprint 5) magnify the problem because the stale state survives
  restart.
- **Test:** the existing integration tests in `api/tests.rs` that
  search/tag after a CRUD op. There is no central enforcement —
  reviewers must check.

## C4. Tag/search index on-disk schema versions

- **Where:**
  - `src/tags/index.rs::SNAPSHOT_SCHEMA_VERSION` for the tag index
    JSON snapshot.
  - The Tantivy `Schema` returned by
    `src/search/index.rs::build_schema()` for the search index.
- **Depends on it:** startup at `src/main.rs` — both indexes load
  from disk when present and skip the full workspace rescan.
- **The rule:** bump the tag-index `SNAPSHOT_SCHEMA_VERSION`
  constant any time you change the extractor output shape, the
  per-tag set type, or the indexed-path computation. For the
  search index, any change to `build_schema()` (new field,
  changed field type, changed tokenizer) is incompatible with
  prior on-disk indexes.
- **What breaks:**
  - Tag side: stale schema is ignored silently
    (`with_snapshot_path` falls back to empty + workspace rescan).
    *If* you forget to bump the version, the loader will surface
    incoherent data with no error.
  - Search side: `Index::open` either fails (caught — wipes and
    recreates the dir) or succeeds with a mismatched schema
    (caught by the explicit `idx.schema() == schema` check, then
    wipes and recreates).
- **Test:**
  `src/tags/index.rs::tests::test_snapshot_wrong_schema_version_starts_empty`
  and
  `src/search/index.rs::tests::test_with_persistence_dir_recreates_on_corrupt_data`.

## C5. Atomic-write contract

- **Where:** `src/storage/helpers.rs::atomic_write_bytes` and
  `atomic_write_json`.
- **Depends on it:** every component that persists structured
  state — `WorkspaceManager`, `ThemeManager`, `AiManager`,
  plugin settings/state, theme config, the new
  `TagIndex` snapshot.
- **The rule:** never `std::fs::write` user-facing state files
  directly. Write to a sibling temp file, fsync, then rename. This
  is what guarantees no half-written state survives a crash.
- **What breaks:** partial writes on power loss / crash → corrupt
  JSON / SQLite preludes / theme files on next start. Pre-Sprint-1
  this caused real incidents (cr_section_06 P1-004).
- **Test:** no dedicated atomicity test (would need a crash
  injector). Enforced by code review.

## C6. Workspace settings cache

- **Where:** `frontend/src/stores/workspaceStore.svelte.ts`
- **Depends on it:** anything that writes per-workspace settings
  *outside* the active workspace flow (e.g. settings for an inactive
  workspace via the settings modal, the workspace switcher
  pre-loading another workspace's theme).
- **The rule:** if you write per-workspace settings out-of-band,
  call `syncActiveWorkspaceSettings()` afterwards. The active
  workspace's settings are mirrored into reactive state on load —
  the mirror is not auto-invalidated by a write to the same file
  from elsewhere.
- **What breaks:** the UI shows stale settings for the active
  workspace until a manual workspace switch refreshes the mirror.
  Historical incidents: sidebar width, tab list (see the
  `workspace_settings_cache` memory note).
- **Test:** none — covered by manual QA. Sidebar and tab list
  almost certainly still have the latent bug.

## C7. File-tree cache invalidation

- **Where:** `frontend/src/stores/fileTree.svelte.ts` (Sprint 5).
- **Depends on it:** any CRUD operation that changes the tree —
  `createNewNote`, `createNewFolder`, `deleteNode`, `moveNode`,
  multi-select bulk ops, import flow.
- **The rule:** **always invalidate the tree cache after a CRUD
  op.** The canonical way is to call `refreshTree()`, which is
  `loadTree(currentRootPath, { force: true })`. *Don't* call
  `loadTree` without `{ force: true }` after mutations — that
  would re-read the stale cache. There is also
  `invalidateTreeCache(rootPath?)` for explicit drops.
- **What breaks:** the tree shows the pre-mutation state for up
  to 5 seconds. Reproduces as "I made a file but it didn't appear
  in the tree."
- **Test:** `fileTree.test.ts::tree cache::refreshTree always
  bypasses the cache`.

## C8. Transient-failure retry classification

- **Where:** `frontend/src/api/client.ts` — `isTransientStatus`
  and `isTransientError`.
- **Depends on it:** every `request*` caller that passes
  `retries > 0` in `RequestOptions`.
- **The rule:** only these failures are transient and worth
  retrying:
  - HTTP **502, 503, 504** (server-side reverse-proxy + overload
    conditions).
  - Network **`TypeError`** from `fetch` (connection refused,
    DNS, abrupt close).
- **Not transient — never retry:**
  - HTTP 500 — probably a deterministic bug, replays cost the
    user latency without changing the outcome.
  - Any 4xx — request-shape problem, no amount of retrying
    changes it. Includes 429 (the server is the right authority
    for backoff timing if it wants it; we don't second-guess).
  - `AbortError` — the user (or a higher-level timeout) chose
    to abort; retrying defeats the abort.
- **What breaks:** retrying 4xx wastes the user's quota / burns
  tokens. Retrying AbortError ignores an explicit cancellation.
  Skipping 503 surfaces a transient blip as a hard failure to
  the UI.
- **Test:** `client.test.ts::request retry on transient failure`
  (the no-retry-on-4xx, no-retry-on-500, no-retry-on-AbortError
  cases pin the rules).

## C9. Per-asset CSP

- **Where:** `src/api/assets.rs::get_asset` lines around 156-160.
- **Depends on it:** any future endpoint that serves
  user-uploaded content with an active MIME type
  (`image/svg+xml`, `text/html`, `application/pdf`, ...).
- **The rule:** the response must include
  `Content-Security-Policy: default-src 'none'; style-src
  'unsafe-inline'` (or stricter). This prevents script execution
  in directly-navigated assets even when the MIME type is
  script-capable. Inline `<style>` in SVG is allowed for
  rendering, scripts are not.
- **What breaks:** an SVG with `<script>` rendered via `<img>`
  is safe (browsers don't run scripts in `<img>`), but a user
  who *navigates* to `/api/v1/assets/foo.svg` would otherwise
  execute the script in same-origin context.
- **Test:** none specific to this header. The site-wide CSP
  drift-guard test (P1-U) covers the `nginx.conf` CSP but not
  per-endpoint headers.

## C10. AI config: on-disk vs in-memory shape

- **Where:** `src/ai/manager.rs`.
- **Depends on it:** the AI manager only — but P1-G
  (encryption-at-rest) and the Pattern-2 manager extraction were
  both deliberately *not* applied here.
- **The rule:** there are two distinct types: `OnDiskAiConfig`
  (what's written to `ai.json`, includes the encrypted API key
  blob) and `AiConfig` (the runtime form held in memory, has the
  decrypted key). Don't conflate them. Don't try to deserialize
  the on-disk shape with `AiConfig` or serialize `AiConfig`
  directly.
- **What breaks:** plaintext keys leaking to disk; failure to
  load existing config because the decoder rejects the
  encryption-bound fields.
- **Test:** `api::tests::test_ai_manager_*` round-trips.

## C11. SSRF guard for AI endpoint URLs

- **Where:** `src/ai/manager.rs::validate_endpoint_url` (also
  the DNS-resolving variant).
- **Depends on it:** AI request sending — the only place the
  server makes outbound HTTP based on user-supplied URLs.
- **The rule:** before sending to any user-configured AI
  endpoint, validate the URL parses to a non-private,
  non-link-local IP after DNS resolution. The validator is
  async because it does live `tokio::net::lookup_host` calls
  with a 5s timeout. Rejects if *any* resolved IP is in the
  blocklist.
- **What breaks:** SSRF — a user (possibly via a leaked or
  shared config) could make the server probe internal
  networks (`169.254.169.254`, `10.0.0.0/8`, etc.).
- **Test:** `src/ai/manager.rs` tests covering local IPs, DNS
  rebinding (resolved-IP check), and unresolvable hosts
  (fail-closed).

## C12. Path-validation entry points

- **Where:** `src/api/notes.rs::validate_path` and
  `src/storage/path_util.rs::validate_root_path`.
- **Depends on it:** all CRUD endpoints (`validate_path` for
  the per-file relative path) and the workspace switch flow
  (`validate_root_path` for the `?root=` query parameter).
- **The rule:** every endpoint that takes a user path *must*
  call `validate_path` before passing it to storage. Every
  endpoint that takes a workspace root *must* call
  `validate_root_path`. Neither is automatic — it's an
  axum-handler-level discipline.
- **What breaks:** see C2 (and the historical P1-W). New
  endpoints that forget to validate inherit the full attack
  surface.
- **Test:** the integration tests for individual endpoints
  cover the happy paths; the path-validation unit tests
  cover the rejection rules. No global "every endpoint
  validates" test.

## C13. NamedItem manager pattern

- **Where:** `src/storage/managed.rs` — `NamedItem` trait,
  `ensure_name_unique`, `persist_json_async`,
  `load_or_default_lossy_async`.
- **Depends on it:** `WorkspaceManager`, `ThemeManager`
  (Sprint 4 Pattern 2 extraction). `AiManager` deliberately
  excluded (see C10).
- **The rule:** managers for collections of named items
  (`Vec<T>` where `T: NamedItem`) should:
  1. Hold `Arc<RwLock<Config>>` for the in-memory mirror.
  2. Persist via `persist_json_async` (atomic + tokio
     blocking).
  3. On `create_*` / `update_*`, call `ensure_name_unique`
     under the write lock — case-insensitive,
     trim-aware. The check + insert must be atomic against
     concurrent writers.
- **What breaks:** TOCTOU duplicate-name bugs (two clients
  both pass the unique check before either inserts).
  Inconsistent trim/case handling between create vs update
  (the bug that motivated the extraction — see commit
  `179b555`).
- **Test:** `src/storage/managed.rs::tests` for the helpers;
  per-manager tests for the wired-in behavior.

## C14. ZIP entry path filtering (client side)

- **Where:** `frontend/src/utils/zipExtractor.ts::isUnsafeImportPath`.
- **Depends on it:** `extractAllFilesInternal`,
  `extractMarkdownFiles`, `listZipEntries`. Called from
  `FileTree.svelte` and `FileTreeNode.svelte` for ZIP imports
  and SiYuan exports.
- **The rule:** mirrors backend C2. Reject any ZIP entry
  whose path is empty, contains null bytes, contains
  backslashes, starts with `/`, has a drive-letter prefix,
  or contains a `..` segment. The server remains the
  security boundary — the client filter is for UX and
  defense in depth.
- **What breaks:** if the client filter regresses, malicious
  entries reach the backend, which rejects them — the user
  sees a "failed" import row rather than the entry being
  silently skipped. The same fix in only one of C2 or C14 is
  still safe; both diverging is the cleanup tax.
- **Test:** `zipExtractor.test.ts::isUnsafeImportPath` and
  `extractor filters unsafe paths`.

## C15. Pincode length

- **Where:** `frontend/src/utils/pincodeInput.ts` and any
  backend pincode handler.
- **Depends on it:** the `PincodeSetup` component, the
  `LockScreen`, the backend auth flow.
- **The rule:** the pincode length is fixed by an explicit
  rule in `AGENTS.md`. If you change it, update both sides
  *and* update AGENTS.md so the next agent doesn't reset it.
- **What breaks:** UI accepts a different length than the
  backend stores → existing pincodes stop unlocking;
  newly-created pincodes can't be verified.
- **Test:** `pincodeInput.test.ts` and the backend pincode
  hashing tests pin the length.

---

## How this list stays honest

The contracts above are the load-bearing ones I know about as of
Sprint 6. If you discover a new contract while working, add it
here. If you change a contract, search the *Depends on it* list
for that entry and update every call site in the same PR.

A contract isn't real until it's either typed (compile-time
enforced) or tested. Where the *Test* row says "none" or "manual
QA," that's a known gap — a hostile refactor will break it
silently.

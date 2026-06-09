# Code Review — Cross-Section Pattern Summary

**Reviewed:** 2026-06-02
**Last updated:** 2026-06-05 (all sprints 1-6 closed)
**Scope:** All 12 review sections combined
**Author:** Final roll-up

---

## TL;DR — current standings (as of 2026-06-05)

> Every top-level P1 from the original 2026-06-02 review has been
> addressed except the two lowest-priority items, both in Section 12:
>
> All 23 headline P1s are now closed. P1-V (`theme.test.ts` visual
> parity) and P1-W (import handler audit) closed in Sprint 6:
>
> - **P1-V** — semantic contrast + luminance assertions, no
>   screenshot testing
> - **P1-W** — `validate_user_path` was rejecting `..` but
>   accepting absolute paths, letting a malicious ZIP entry
>   like `/etc/passwd` escape the workspace via `Path::join`'s
>   absolute-replaces semantics. Fixed in backend + client.
>
> All four god-component refactors (App.svelte / WhiteboardEditor /
> DatabaseViewer / NoteEditor + EditorToolbar) shipped across §49 +
> P1-P + P1-S + P1-Q + P1-R. The full security cluster (rate limiting,
> CSP, SSRF guard, DNS-resolving endpoint validator, encrypted
> at-rest AI key, workspace-path consent token, isAuthEndpoint
> tightening, CellEditorUrl XSS, URL-safety helpers) landed.
>
> All 18 patterns are now closed, accepted, documented, or
> classified as watch-only/observational.
> Pattern 1 (atomic write) closed via P1-B; Pattern 4 (SSRF guard) via
> the dedicated extraction; Patterns 2, 5, 12 closed in Sprint 4;
> Patterns 6, 9, 11, 13, 14 closed in Sprint 6 P3 polish; Pattern 7
> closed 2026-06-06 (scope corrected and 9 simple sites migrated to
> `Result<_, AppError>` + `??` propagation; auth.rs's 7 sites and
> import.rs's 1 site documented as intentional); Pattern 17 accepted
> 2026-06-06 (3 `as T` casts in `request<T>()` are the trust contract
> — Zod-at-the-boundary not worth the cost); Pattern 8 frontend
> `api/client.ts` (1,151 LOC) split 2026-06-06 into a 126 LOC barrel
> plus 13 per-domain modules; Pattern 15 sub-4 audit closed 2026-06-06
> (frontend already notifies backend on every theme mutation; the
> residual out-of-band-edit gap is subsumed by the workspace-settings-
> cache latent issue); Pattern 8 backend `auth.rs` (707 LOC) split
> 2026-06-06 into 7 per-concern modules (handlers/middleware/
> rate_limit/types/responses/cookies/utils) + barrel; Pattern 8
> backend `databases.rs` (990 LOC) split 2026-06-07 into 5
> per-concern modules + barrel, with the two real god-functions
> (`handle_update_database` 130-line mutation gauntlet,
> `post_database_subpath` 147-line body-parse-and-dispatch)
> decomposed into named helpers. Pattern 8 backend `notes.rs`
> documented as NOT a real god file (475 LOC of tidy small
> functions). Patterns 10 and 18 are watch-only/observational
> (storage-helper-usage contract; test/production LOC ratio
> observation — neither actionable as refactor items).
>
> Sprint 5 (P2 UX/performance) and Sprint 6 (P3 polish) both closed.
> Sprint 6 added the semantic theme parity test, fixed the
> absolute-path import bug, parameterized the datavizConfig enum
> sweeps, and produced [`contracts.md`](contracts.md) — the
> cross-section contracts inventory.
>
> 2026-06-08: §12 DRY subsection audit reclassified 11 of 12
> entries (P2-005, P2-006, P2-008..P2-016) into a new
> **File Layout & Splitting** subsection — they describe file-size,
> directory-shape, testing-ratio, or extensibility concerns, not
> code duplication. Only P2-007 (`aiSlashCommands` vs
> `slashCommandItems`) remains a real DRY entry in §12. P2 totals
> are unchanged (entries moved, not closed); cross-section
> real-open DRY count drops from ~56 to ~45.
>
> See the closure tables below for resolving-commit references and
> the per-item summaries.

---

## Section Index

| # | Section | File | Severity Counts |
|---|---------|------|-----------------|
| 1 | API handlers & routing | `critique/cr_section_01_api.md` | 2 P1, 13 P2, 3 P3 |
| 2 | Storage layer & file I/O | `critique/cr_section_02_storage.md` | 0 P1, 14 P2, 4 P3 |
| 3 | Auth & API keys | `critique/cr_section_03_auth.md` | 3 P1, 14 P2, 2 P3 |
| 4 | Plugins (WASM, lifecycle, dispatch) | `critique/cr_section_04_plugins.md` | 3 P1, 12 P2, 2 P3 |
| 5 | Dataviz/Diagram/Mindmap storage | `critique/cr_section_05_dataviz.md` | 3 P1, 12 P2, 2 P3 |
| 6 | Tags/Themes/Workspaces/Search/AI | `critique/cr_section_06_misc.md` | 4 P1, 12 P2, 3 P3 |
| 7 | Frontend Shell/Routing | `critique/cr_section_07_shell.md` | 3 P1, 18 P2, 2 P3 |
| 8 | Frontend API client + Types | `critique/cr_section_08_api_client.md` | 4 P1, 13 P2, 3 P3 |
| 9 | Frontend Stores | `critique/cr_section_09_stores.md` | 1 P1, 15 P2, 5 P3 |
| 10 | Frontend Editors (Editor, Tabs, Whiteboard) | `critique/cr_section_10_editors.md` | 9 P1, 15 P2, 2 P3 |
| 11 | Frontend Diagram/Dataviz/Mindmap | `critique/cr_section_11_dataviz_frontend.md` | 8 P1, 13 P2, 4 P3 |
| 12 | Frontend Utils/Styling/Plugins | `critique/cr_section_12_utils_styling.md` | 10 P1, 12 P2, 5 P3 |
| **Total** | | | **50 P1, 163 P2, 37 P3** |

*Note: Some P1s are the same finding re-cited in multiple sections (e.g., the rate-limiter-not-wired issue appears in Sections 1, 3, and 9). The 50 P1 count is unique-issues-ish, but the per-section breakdown is the source of truth.*

### Closed since review (2026-06-02)

The review was committed at 08:05–08:27 on 2026-06-02. Goals 47, 48, and 49 shipped the same afternoon and resolved several headline findings. The P1 table below records the resolving commit per item.

| ID | Resolving commit | Goal |
|----|------------------|------|
| P1-A — Rate limiter not wired | `06c03e8` (`src/api/auth.rs:205, 291, 375`) | 47 |
| P1-O — `setRateLimitedUntil` unused | `b5ee465` (LockScreen + PincodeSetup) | 48 |
| P1-J — No error boundary for lazy editors | `02fa496` (AppRouter Retry buttons) | 49 |
| P1-K — `App.svelte` 756 LOC god component | `02fa496` (App.svelte 756 → 212 LOC, +AppShell/AppRouter/AuthOverlay) | 49 |
| §7 P1-003 — hardcoded color fallbacks in App.svelte | `02fa496` (moved to `theme.css`) | 49 |
| §7 P2-021 — `initTheme` FOUC | `02fa496` (top-level await in `main.ts`) | 49 |
| §7 P2-004 — `startResize` / `startChatResize` duplication | `02fa496` (`hooks/useResize.ts`) | 49 |

**Regression introduced and fixed post-review:** the §49 refactor dropped the `navigateToDatabase` / `navigateToWhiteboard` / `navigateToDiagram` / `navigateToTrash` calls from the activeTab `$effect`. AppRouter dispatches on router-store paths, so opening DB/whiteboard/diagram tabs silently rendered the empty state. Restored in `frontend/src/App.svelte:152-187`. Not caught by the round-3 §49 review; consider a "diff against pre-refactor effect body" step in future round verifies.

### Sprint 1 quick wins shipped (2026-06-02 PM)

| ID | Resolving change | Notes |
|----|------------------|-------|
| P1-B — Non-atomic `hnotes_write_note` | New `storage::atomic_write_bytes(path, data)` helper; plugin host fn switched to it. `atomic_write_json` delegates to the same primitive. | Matches Pattern 1 refactor recommendation. |
| P1-E — `slug_from_name` duplicated with divergent behavior | Canonical impl lives in `storage::helpers`; `api/canvas_files` and `databases/mod` re-export. | Behavior change for `databases`: inputs like `Special@#Chars!` now slug to `special-chars` (was `specialchars`). Existing files keep their old names. |
| P1-N — `?root=` and split-map-join encoding duplicated 30+ times | New `frontend/src/api/url.ts` exporting `rootQuery(root?)` and `encodePathSegments(path)`. Applied across `client.ts`; `ai.ts` now imports the shared `rootQuery`. | client.ts shrank ~80 LOC. |
| P1-T — XSS audit of `CellEditorNoteLink` + `DbQueryEmbed` | Both safe (Svelte auto-escaping, `/notes/`-fixed href prefix). **Real XSS found in `CellEditorUrl`** — `new URL()` alone accepted `javascript:` / `data:` schemes, then rendered them into `href={displayValue}`. Replaced `isValidUrl` with `isSafeUrl` (allowlist: http/https/mailto/tel/ftp); unsafe schemes fall through to plain-text display. | Real CVE-class fix surfaced by the P1-T audit. |

### Goal 50 — workspace marker (2026-06-03)

| ID | Resolving change | Notes |
|----|------------------|-------|
| P1-I — `Workspace.root_path` not validated | `.hnotes-workspace` sidecar consent token. Any directory can be a workspace via `initialize: true` from the UI (the choose-folder + name + create flow IS the consent ceremony). API clients that bypass the UI get `400 { code: "MARKER_MISSING" }` for unmarked dirs. Existing workspaces auto-get markers on startup. `AppError` extended with `with_code()` for structured 4xx disambiguation. | Pattern: maximum path flexibility (`/mnt`, `/opt`, anywhere) with a fingerprint that catches `/etc` typos and API-key abuse. Generalizes for future marker-required endpoints. |

### Sprint 2 closures (2026-06-03)

| ID | Resolving change | Notes |
|----|------------------|-------|
| P1-M — `isAuthEndpoint` substring match | `frontend/src/api/client.ts:97` — swapped `url.includes('/api/v1/auth/')` for `url.startsWith(AUTH_PREFIX)`. Exported for unit testing. | 7 unit tests cover real auth endpoints, `/authors/` non-matches, query-string mentions of `/auth/`, and the bare `/api/v1/auth` edge case. |
| P1-H — DNS-TOCTOU in AI endpoint validator | `validate_endpoint_url` is now async and resolves via `tokio::net::lookup_host` with a 5s timeout. Rejects if ANY resolved IP is private/reserved (DNS-rebinding defense). Unresolvable hostnames fail closed. | Pattern 4 extraction deferred at the time; landed shortly after. |
| P1-U — No CSP | `frontend/nginx.conf` ships a strict `Content-Security-Policy` (script-src with SHA-256 hash for the inline FOUC IIFE + `'wasm-unsafe-eval'` for sql.js) plus X-Content-Type-Options, Referrer-Policy, X-Frame-Options, Permissions-Policy. | `frontend/src/utils/cspHash.test.ts` re-hashes the inline script on every test run and asserts it matches a `sha256-*` token in nginx.conf — catches "edited FOUC, forgot to update CSP" before deploy. |
| P1-C — Plugins not reloaded on startup | New `PluginRuntime::reload_enabled_plugins(root)` called from `main.rs` after runtime init. Walks `.plugins/`, compiles + registers every plugin with `enabled: true` AND a server section. | Per-plugin failures logged, never block startup. 5 new integration tests. |
| P1-D — `install_plugin` half-installed state | Stage-and-rename: extract into `.plugins/.staging-<uuid>/`, atomic `fs::rename` on success, `remove_dir_all` on any failure. `list_plugins` filters dot-prefixed dirs as defense in depth. | 4 new tests; existing 10 plugin storage tests untouched. |
| P1-F — `walk_for_databases` serial open | New `.hnotesdb.meta` sidecar carries the display name; written on create + on every `write_database_atomic`. `list_databases` reads sidecar first with lazy SQLite fallback that populates the sidecar on miss. | Return shape now `{entries, skipped: [{path, reason}]}` so corrupt files surface instead of silently dropping. 11 new tests. |
| Pattern 4 — SSRF guard duplication | New `src/security/url.rs` with `OutboundPolicy` + `check_url_static` (sync) + `check_url` (async, DNS-resolving). AI's `validate_endpoint_url` and plugin's `is_url_allowed_with_perms` collapsed to thin wrappers. | -257 LOC at the call sites; +200 LOC of centralised tests. Plugin policy tightened to also block `.internal` suffix. |
| P1-G — AI api_key plaintext on disk | `src/security/secret.rs` (Argon2id + ChaCha20-Poly1305 via `ring::aead`). `AiManager::unlock(pin)` decrypts on login/setup; `rotate(old, new)` re-encrypts on `change_pincode`. Legacy plaintext field is migrated on first unlock and dropped from disk. | 14 new tests (8 secret + 6 AI flow). Locked manager refuses to persist `api_key` in plaintext. |
| P1-L — `lastLoadedPath` dead-defense guard | Removed from `App.svelte`. The pre-existing `previousActiveTab` early-return already handled the only legitimate short-circuit case; `loadNote`'s reactive writes aren't read by the effect, so they can't re-fire it. | Comment replaced with the actual reasoning so a future maintainer doesn't re-add it. -8 LOC. |

### Sprint 3 closures (2026-06-03 / 2026-06-04)

| ID | Resolving change | Notes |
|----|------------------|-------|
| P1-P — WhiteboardEditor 1,249 LOC | 3 passes: extracted 2 subcomponents (`WhiteboardToolbar`, `WhiteboardPropertyBar`) and 5 hooks (`useWhiteboardPrefs`, `useWhiteboardViewport`, `useFrameMembership`, `useSketchyHelpers`, `useFrameDraw`). Editor 1,249 → 812 LOC (-35%). | +73 unit tests across the hook files. Canvas mount + fabric event registration remain in the editor as the irreducible orchestrator surface. |
| P1-S — DatabaseViewer 1,246 LOC | 2 passes: extracted 5 subcomponents (`DatabaseToolbar`, `DatabaseFilterChips`, `DatabaseTableView`, `DatabaseColumnContextMenu`, `DatabaseAddColumnDropdown`) and 1 hook (`useDatabaseSortFilter`). Editor 1,246 → 582 LOC (-53%). | +25 unit tests on the sort/filter pipeline. The remaining 582 LOC is the store-flow orchestrator + popup state machine. |
| P1-Q — NoteEditor banner-modal state | `useNoteBannerModals` hook owns the 6-handler state machine. NoteEditor 763 → 736 LOC. | +7 unit tests cover the full open → submit → re-open → remove → confirm flow. |
| P1-R — EditorToolbar link-popover concerns | `EditorLinkDialog.svelte` lifts the link popover out (input + Apply/Cancel + Enter/Escape + safety check). `@utils/urlSafety.ts` exports `isSafeLinkUrl` (relative-friendly) and `isSafeHrefUrl` (strict allowlist) shared between the editor link dialog and CellEditorUrl. EditorToolbar 458 → 366 LOC. | CellEditorUrl's inline `isSafeUrl` (from the P1-T XSS fix) collapsed to an import. +30 unit tests on the URL safety helpers. |

---

## Cross-Cutting Patterns

### Pattern 1: Atomic write — ✅ CLOSED
- **Status**: Closed (Sprint 1, P1-B). Verified 2026-06-05:
  `src/plugins/runtime.rs:729` uses `crate::storage::atomic_write_bytes`.
  All historical non-atomic call sites converted. The helper at
  `src/storage/helpers.rs::atomic_write_bytes` / `atomic_write_json`
  is the canonical primitive — see contracts.md C5.

### Pattern 2: Manager with `Arc<RwLock<T>>` + atomic disk + duplicate-name check — ✅ EXTRACTED
- **Status**: Closed (Sprint 4). New `src/storage/managed.rs` exports
  `NamedItem` trait + `ensure_name_unique` + `persist_json_async` +
  `load_or_default_lossy_async`. `ThemeManager` and `WorkspaceManager`
  both migrated.
- **Scope correction at extraction time**: the original 6-instance list
  conflated two patterns. Only the three *actual* managers fit:
  `ThemeManager`, `WorkspaceManager`, `AiManager`. The "configs"
  (`PincodeConfig`, `SessionsConfig`, `ApiKeysConfig`) were stateless
  file-backed load/save fns with no `Arc<RwLock<T>>` — those were
  Pattern 12 territory and closed there.
- **AiManager NOT migrated**: its load path parses `OnDiskAiConfig` (not
  the in-memory shape) and its persist path is encryption-bound via P1-G.
  The name dedup helper would still apply but there are no named
  collections inside AI config.
- **Result**: −43 LOC across the two managers; +196 LOC in the new module
  (~80 production + ~116 tests). The case-insensitive trim-aware dup-name
  check now has a single implementation (previously copy-pasted twice
  per manager with a subtle trim inconsistency between create vs update).

### Pattern 3: TOCTOU in unique-path generation — ✅ EFFECTIVELY CLOSED
- **Status**: 2 of 3 closed; the remaining instance is documented-as-acceptable.
  Verified 2026-06-05:
  1. `unique_canvas_path` — ✅ uses `create_new(true)`
     at `src/api/canvas_files.rs:66`.
  2. `find_available_filename` in databases — accepted TOCTOU window,
     documented in `src/databases/storage.rs:260-269`: the caller opens
     via `rusqlite::Connection::open()` and SQLite's own file lock surfaces
     `AlreadyExists` on collision. Not a real hole.
  3. Plugin install — ✅ closed (P1-D, stage-and-rename).

### Pattern 4: SSRF guard — ✅ EXTRACTED
- **Status**: Closed. Shared module at `src/security/url.rs` exports `OutboundPolicy` + `check_url_static` (sync) + `check_url` (async, DNS-resolving). The two call sites became thin wrappers:
  - AI `validate_endpoint_url` uses `OutboundPolicy::ai_endpoint()` (allow loopback + container-runtime hosts, block LAN, resolve DNS).
  - Plugin `is_url_allowed_with_perms` uses `OutboundPolicy::plugin_default()` or `plugin_local_http_fetch()` based on the permission set.
- **Result**: -257 LOC across the two call sites (collapsed to ~5 lines each); +453 LOC in the new module (~200 are tests). 16 unit tests on `check_url_*`, plus the existing AI/plugin integration tests stay green. Plugin policy now also blocks the `.internal` suffix (tightening, not loosening).

### Pattern 5: Walk-the-workspace — ✅ EXTRACTED
- **Status**: Closed (Sprint 4). New `walk_workspace<F>` in
  `storage/helpers.rs` owns the recurse-into-non-dot, skip-dot-entries
  behavior they all share. `ControlFlow::Break` from the callback gives
  the plugin walker its 5000-entry cap without a custom loop.
- **Per-call-site concerns stayed at the call site**:
  - `walk_md_files` now wraps `walk_workspace` + `.md` extension filter +
    forwards `Option<Metadata>` to preserve its existing signature so
    `tags/index.rs`, `search/index.rs`, `storage/crud.rs` need no
    changes.
  - `walk_for_databases` (databases/storage.rs) filters by `.hnotesdb`
    and accumulates into `ListDatabasesResult` in the callback.
  - Plugin `walk_dir` (plugins/runtime.rs) caps at 5000 via `Break`,
    normalizes path separators in the callback, swallows the
    `io::Result` to preserve partial-result-on-error semantics.
- **Result**: −67 LOC at the call sites; +127 LOC in the new primitive
  (~60 production + ~67 tests). 5 new unit tests cover dot-skip,
  recursion, `DirEntry` access, early break, missing-dir error.

### Pattern 6: `slug_from_name` — ✅ CONSOLIDATED
- **Status**: Closed (Sprint 1, P1-E). The patterns section had not been
  updated; verified 2026-06-05 — single canonical implementation lives
  at `src/storage/helpers.rs:214` (`is_alphanumeric` keep, all other
  chars become a hyphen; runs collapse; leading/trailing hyphens
  trimmed). Three re-export sites: `src/storage/mod.rs:22`,
  `src/databases/mod.rs:166`, `src/api/canvas_files.rs:12`. Direct call
  sites — `databases/storage.rs:153`, `api/whiteboards.rs:89`,
  `api/diagrams.rs:90` — all hit the same function.
- **Not a slug**: `src/api/assets.rs::sanitize_filename` is a different
  primitive (preserves the user's original case + spaces; only replaces
  unsafe chars with `_`). Deliberately distinct: uploaded files keep
  their human filename; user-named whiteboards/databases get a URL-safe
  slug.

### Pattern 7: `blocking()` triple-match — ✅ CLOSED 2026-06-06
- **Original claim**: "30+ instances" of
  ```rust
  match blocking(move || ...).await {
      Ok(Ok(x)) => { /* success */ }
      Ok(Err(e)) => AppError::new(e).into_response(),
      Err(e) => e.into_response(),
  }
  ```
  with a proposed `blocking_handler!` macro fix.
- **Reality on inspection**: only **17** literal triple-match sites; the
  other ~73 `blocking()` uses are already `blocking(...).await??` propagation
  in handlers that return `Result<_, AppError>` (notes.rs, databases.rs,
  whiteboards.rs, etc.). Those needed no work. The macro fix proposed in
  the original doc was the wrong tool — `??` propagation in
  `Result<_, AppError>` handlers already removes the boilerplate.
- **Fix shipped**: migrated the 9 simple sites in `api_keys.rs` (3) and
  `plugins.rs` (6) to return `Result<_, AppError>` and use `??`. Added
  `AppError::unauthorized(msg)` constructor + a `status: Option<StatusCode>`
  override field on `AppError` for cases where `io::ErrorKind` has no
  matching variant (currently only 401). Replaced the per-file
  `bad_request_json` / `forbidden_json` / `unauthorized_json` / `not_found_json`
  helpers with `AppError::user(...)` / `AppError::unauthorized(...)` calls
  that flow through the existing `IntoResponse` mapping. Net: ~150 LOC
  removed across api_keys.rs + plugins.rs, behavior preserved (status
  codes verified by tests; "Plugin call failed: {e}" inner-error leak in
  dispatch_plugin_endpoint replaced with the standard generic 500 message
  — strictly safer).
- **Not migrated** (intentionally):
  - `auth.rs` (7 sites): custom per-`io::ErrorKind` mapping, nested
    blocking, side effects (rate-limiter reset, AI manager unlock,
    cookie set, custom JSON error shapes) that don't fit `AppError`'s
    stock mapping. Touching these risks the auth flow; leave as-is.
  - `import.rs` (1 site): the triple-match is a deliberate per-file
    outcome accumulator inside the bulk-import loop — `Ok(Err)` pushes
    to the `failed` array rather than short-circuiting. Not boilerplate.

### Pattern 8: God components — ✅ FULLY CLOSED 2026-06-07
- **Backend (✅ closed)**: With Pattern 7's premise corrected —
  notes.rs and databases.rs were not dominated by triple-match
  boilerplate; they already use `??` propagation — the file-size
  argument for splitting `notes.rs` (475 LOC), `databases.rs` (990
  LOC), and `auth.rs` (707 LOC) was evaluated on its own merits.
  - ✅ **auth.rs split 2026-06-06**: 707 LOC monolith → 7 modules
    + 33 LOC barrel. handlers.rs (353), middleware.rs (149),
    rate_limit.rs (83), types.rs (53), responses.rs (51),
    cookies.rs (36), utils.rs (20). External imports
    (`crate::api::auth::AuthInfo`, `RateLimiter`,
    `require_permission`, each handler) preserved via mod.rs
    re-exports. Pure structural — no behavior change; the auth
    handlers' Pattern 7 outlier status (custom per-ErrorKind
    mapping + side effects) is unchanged.
  - ⚠️ **notes.rs (475 LOC) audit**: handlers are 44–95 LOC each,
    helpers are ≤15 LOC. No monster functions, no boilerplate
    domination. The "god file" label was a size count that didn't
    survive inspection — splitting it would be busy work without
    a real navigability win. Documented as NOT a Pattern 8 target.
  - ✅ **databases.rs split + god-function decomposition
    2026-06-07**: 990 LOC monolith → 5 per-concern modules +
    barrel. types.rs (215), path.rs (289), crud.rs (147),
    update.rs (270), subpath.rs (169), mod.rs (38). The real
    win was inside the file — two god-functions decomposed:
    - `handle_update_database` (was 130-line `mut db` mutation
      gauntlet for name/add/rename/remove/reorder/update_columns/
      view/sort/filters/row_updates) → 13-line orchestrator
      delegating to 10 `apply_*` helpers, each owning its own
      validation. Adding a new optional mutation field is now
      one new helper + one orchestrator line.
    - `post_database_subpath` (was 147-line body-parse-and-
      dispatch for /rows, /reorder, /query with nested arms)
      → 12-line match → `handle_create_row` / `handle_reorder` /
      `handle_query`, with body parsing extracted to a generic
      `read_body_as<T>(body, label)` helper. Multi-source query
      split out as its own `handle_multi_source_query`.
  - Backend tests 953/953 after both splits.
- **Frontend (✅ closed)**: All 5 god components + the API client
  shipped refactors between Goal 49 and Sprint 6:
  - `App.svelte` 756 → 212 LOC (Goal 49)
  - `WhiteboardEditor.svelte` 1,249 → 812 LOC (P1-P, 3 passes)
  - `DatabaseViewer.svelte` 1,246 → 582 LOC (P1-S, 2 passes)
  - `NoteEditor.svelte` 763 → 736 LOC (P1-Q)
  - `EditorToolbar.svelte` 458 → 366 LOC (P1-R)
  - `api/client.ts` 1,151 → 126 LOC barrel + 13 per-domain modules
    (http/system/notes/assets/search/importExport/databases/whiteboards/
    diagrams/templates/icons/apiKeys/authClient/plugins). Avg domain
    module ~76 LOC, largest is `http.ts` at 254 LOC. The barrel
    re-export preserves the `@api/client` import path used by ~50
    callers and the colocated `client.test.ts` integration suite
    (1,757 LOC) without modification. Zero behavior change.

### Pattern 9: `untrack()` overuse — ✅ AUDITED 2026-06-05; CURRENT SITES ACCEPTED
- **Status**: Audit complete. Real count: **12** actual `untrack(()` call
  sites (earlier counts of 14/17 included import lines + a comment).
  - `App.svelte` (7) — all inside the activeTab→navigation dispatch
    `$effect`. Used to insulate each tab-kind branch's navigation +
    clear calls from the dep graph (defensive but cheap insurance
    against a future call adding a transitive `getActiveTab()` read).
  - `NoteEditor.svelte` (4) — editor-lifecycle effects:
    save-cursor-then-switch on path change (2 mirrored branches),
    destroy-on-path-change cleanup, and a comment-documented "track
    `hasEditor` as a dep, untrack the rest" creation path.
  - `AttributesModal.svelte` (1) — `loadEntries()` on modal-open,
    explicitly justified by comment ("does NOT create a reactive
    dependency on editorContent").
- **Verdict**: each site uses `untrack` as a deliberate tool, not as
  paranoia. The "growth" signal from the earlier sweep was misleading
  — the new uses are in components with genuinely complex
  lifecycles, and they're applied correctly.
- **One structural smell** (not buggy): `NoteEditor.svelte:197` uses
  the `selectedPath;` statement-expression pattern to register a dep
  before an `untrack` body. Works, but reads as a subscription
  cosplaying as a reactive effect. Worth restructuring next time
  that file is touched — not on its own.
- **Rule for next time**: before adding a NEW `$effect` that wants
  `untrack`, ask whether the work is reactive or imperative. If
  imperative (subscribe-and-do), prefer an explicit subscribe pattern
  or `$effect.pre`. Reach for `untrack` only when there's a real
  multi-state effect and you need to express *which* reads are deps.

### Pattern 10: `localStorage` direct usage — NONE IN STORES (GOOD)
- **Audited in Section 9**: All stores use `safeSetItem`/`safeGetItem` from `utils/storage.ts`. AGENTS.md rule is followed.
- **Watch for**: New code must use the helpers.

### Pattern 11: `validate_user_path` / `sanitize_path` / `validate_path` — ✅ DOCUMENTED
- **Status**: Closed via documentation. The wrappers are intentional
  (naming clarity per module). The entry-point discipline is now
  contract **C2** in [`contracts.md`](contracts.md) (the rule itself),
  and contract **C12** (every endpoint must call `validate_path` /
  `validate_root_path` — no automatic enforcement). Sprint 6 P1-W
  tightened `validate_user_path` to reject absolute paths and
  drive-letter prefixes.

### Pattern 12: `load_*` / `save_*` boilerplate — ✅ EXTRACTED
- **Status**: Closed (Sprint 4). New `storage::helpers` exports
  `load_or_default<T>` (default on missing, surface parse errors),
  `load_required<T>` (NotFound on missing — for pincode), and
  `load_or_default_lossy<T>` (default on missing OR malformed — for
  plugin state). Save side already used `atomic_write_json` via P1-B.
- **5 sites migrated**: `auth/{pincode,session,keys}`,
  `plugins/storage` (settings + state).
- **AI manager NOT migrated**: load parses `OnDiskAiConfig` (different
  shape from the in-memory `AiConfig`) and persist is encryption-bound
  via P1-G's `persist_locked` / `persist_metadata_only`.
- **Result**: ~45 LOC saved at the call sites; +144 LOC in the new
  helpers (~50 production + ~94 tests). 9 new unit tests covering
  missing, malformed, roundtrip across all three variants.

### Pattern 13: Hardcoded "P1-001" / "P2-007" comments in code — ✅ CLOSED
- **Status**: Closed 2026-06-05. Mechanical sweep removed ID
  parentheticals from 17 sites across 9 files (api/export, api/state,
  App.svelte, api/client.ts, NoteEditor.svelte, PincodeSetup.svelte,
  noteEditor.svelte.ts, noteViewer.svelte.ts, wikilinkMark.ts). The
  initial 7-site count missed the `P1-038` cluster in
  `noteEditor.svelte.ts` and the `Goal 47/48/5` comments — the wider
  grep caught them.
- **Lesson**: the cleanest defense is not to write the IDs in the
  first place. If the comment needs a reason, write the reason; if it
  doesn't, omit the comment entirely.

### Pattern 14: Theme tokens vs hardcoded colors — ✅ CLOSED
- **Status**: Closed 2026-06-05. Bulk strip of 1093 inline color/shadow
  fallbacks across 73 .svelte files (mechanical Python pass that handles
  nested parens — rgba, nested `var()`). Only `--color-*` and
  `--shadow-*` tokens stripped; non-color design tokens
  (`--border-radius-*`, `--z-index-*`, `--font-*`, `--modal-padding`,
  `--modal-max-width`, ~32 sites) keep their defaults because they're
  not theme-owned and a stable fallback is useful while those families
  are in flux.
- **theme.test.ts**: replaced the fallback-drift check with a stricter
  "no inline color/shadow fallbacks in components" rule. Any future
  `var(--color-x, ...)` in a `.svelte` file fails CI. Unused helpers
  (`extractThemePropertyValues`, `normalizeCssValue`) removed.

### Pattern 15: Plugin hot-reload / state sync — ✅ CLOSED 2026-06-06
- **Status**: All 4 sub-items closed.
  1. ✅ Plugin enabled/disabled: `PluginsSection.svelte` (lines 21, 30, 91)
     calls `syncPluginClients()` on install / uninstall / toggle —
     refresh is no longer required.
  2. ✅ `?root=` workspace changes: `workspaceStore.svelte.ts:106` calls
     `loadTree(rootPath)` when the active workspace changes.
  3. ✅ `active_workspace` change & tree cache: the Sprint 5 file-tree
     cache keys by `rootPath`, so each workspace has its own cache entry
     and they don't collide.
  4. ✅ Theme change → backend (audit closed 2026-06-06). The original
     entry was misdescribed:
     - Audit found the frontend already calls backend on every theme
       mutation: `createTheme`/`updateTheme`/`deleteTheme` →
       `/themes` CRUD; `selectTheme` → PUT `/themes/active`;
       `setScope` → PUT `/themes/active/scope`;
       `persistThemeToWorkspace` → PUT `/workspaces/:id`. The named
       gap doesn't exist.
     - The residual "per-workspace theme overrides held on disk aren't
       refreshed if edited out of band" is the same bug class as the
       documented workspace-settings-cache latent issue (sidebar/tabs).
       Tracking it under both Pattern 15 sub-4 and the workspace-
       settings-cache note is redundant — keep the latter as the
       single source of truth. There's no file watcher anywhere in
       the app (deliberate design choice); broadening that to theme
       files specifically would be a new feature, not a closure.

### Pattern 16: Query parameter validation — ⚠️ NOT A SECURITY GAP IN CURRENT MODEL
- **Status**: `?root=` does not validate against the user's workspace
  list — `resolve_effective_root` checks path syntax, absoluteness,
  existence, is_dir, and canonicalization-containment, but accepts any
  absolute path that exists. In the single-user threat model this is
  by design (the server runs as the user; any path the user can read
  on disk is fair game). For a future multi-tenant deployment this
  would be a hole; for the current model it's defense-in-depth.
- `?every_seconds` (plugin schedule) — closed (manifest validation
  enforces a floor).
- `?page=` / `?limit=` — no pagination in current API.

### Pattern 17: TypeScript `as T` casts — ✅ ACCEPTED 2026-06-06
- **Locations** (verified 2026-06-05): 3 sites in `api/client.ts:257-266`
  — `undefined as T` twice (204 No Content + empty body) and
  `JSON.parse(text) as T` once. All inside the generic `request<T>()`
  wrapper where the caller specifies the response shape.
- **Decision**: accept as the trust contract. Each caller of
  `request<T>()` declares `T` from the API contract and is responsible
  for that being correct. The alternative — Zod at the boundary —
  duplicates type declarations into runtime schemas across ~80
  endpoints, introduces a runtime dependency, and makes the boundary
  noisier without catching anything the existing TS types don't
  already encode. The attack surface for "backend returns the wrong
  shape" is internal-only (no third-party API ingestion), so the
  runtime check buys little.
- **Watch for**: a 4th `as T` in `request<T>()` would indicate the
  generic is being used outside its narrow "null-body or JSON-body"
  shape — flag and rework. The 3 existing casts are bounded; new
  ones are the smell.

### Pattern 18: Test/production LOC ratio — HIGH
- **Production**: ~10,000 LOC stores
- **Test**: ~8,500 LOC stores tests
- **Ratio**: ~1:1
- **Implication**: Either good coverage, or over-testing. Some tests may be testing trivial mapping logic.

---

## Top P1 Findings (consolidated, deduplicated)

These are the P1s that recur across sections or are most impactful:

| ID | Finding | Sections | Effort | Status |
|----|---------|----------|--------|--------|
| P1-A | Rate limiter not wired (login/setup/change-pincode) | 1, 3, 9 | M | ✅ Closed (Goal 47, `06c03e8`) |
| P1-B | `hnotes_write_note` plugin host uses non-atomic `std::fs::write` | 4 | S | ✅ Closed (Sprint 1) |
| P1-C | Plugins not reloaded on server startup | 4 | M | ✅ Closed — `PluginRuntime::reload_enabled_plugins(root)` called from main.rs after runtime init; walks `.plugins/`, compiles + registers every plugin with `enabled: true` AND a server section. Per-plugin failures logged, never block startup. |
| P1-D | `install_plugin` two-pass with half-installed state | 4 | S | ✅ Closed — stage-and-rename: extract into `.plugins/.staging-<uuid>/`, atomic `fs::rename` on success, `remove_dir_all` on any failure. `list_plugins` also filters dot-prefixed dirs so a partial staging dir from a crash never appears as a phantom plugin. |
| P1-E | `slug_from_name` 3 implementations with different behavior | 1, 5 | S | ✅ Closed (Sprint 1) |
| P1-F | `walk_for_databases` serial SQLite open, no cache, no `skipped` reporting | 5 | M | ✅ Closed — new `.hnotesdb.meta` sidecar carries the display name; written on create + on every `write_database_atomic`. `list_databases` reads sidecar first with lazy SQLite fallback that populates the sidecar on miss. Return shape now `{entries, skipped: [{path, reason}]}` so corrupt files are surfaced rather than silently dropped. |
| P1-G | AI `api_key` stored plaintext on disk | 6 | M | ✅ Closed — encrypt-at-rest with a key derived from the user's pincode. New `src/security/secret.rs` (Argon2id + ChaCha20-Poly1305 via `ring::aead`). `AiManager::unlock(pin)` decrypts on login/setup; `rotate(old, new)` re-encrypts on `change_pincode`. Legacy plaintext `api_key` field is migrated on first unlock and dropped from disk. Locked manager refuses to persist api_key in plaintext. |
| P1-H | `validate_endpoint_url` doesn't resolve DNS (TOCTOU via DNS) | 6 | M | ✅ Closed — async + `tokio::net::lookup_host` with 5s timeout; rejects if any resolved IP is private/reserved; rejects unresolvable hostnames (fail-closed). Pattern 4 extraction deferred. |
| P1-I | `Workspace.root_path` not validated (allows `/etc`) | 6 | S | ✅ Closed (Goal 50 — `.hnotes-workspace` sidecar consent token) |
| P1-J | No error boundary for lazy-loaded editors | 7 | S | ✅ Closed (Goal 49, `02fa496`) |
| P1-K | `App.svelte` 756 LOC god component | 7 | L | ✅ Closed (Goal 49, `02fa496` — 756 → 212 LOC) |
| P1-L | `lastLoadedPath` workaround for Svelte 5 effect infinite loop | 7 | S | ✅ Closed — guard was dead defense. Svelte 5 only re-fires effects on writes to states the effect READS; `loadNote`'s reactive writes (loading/content/banner/modified) aren't read by App.svelte's activeTab effect. The existing `previousActiveTab` early-return already handles the "tab didn't change" case. Removed the guard + replaced the comment with the actual reasoning. |
| P1-M | `handleErrorResponse` triggers lock screen on 401 — side effect in generic wrapper | 8 | S | ✅ Closed — `isAuthEndpoint` switched from `includes` to path-prefix `startsWith(AUTH_PREFIX)` |
| P1-N | `?root=` and path-segment encoding duplicated 15+ times | 8 | S | ✅ Closed (Sprint 1) |
| P1-O | `setRateLimitedUntil` exists but unused | 9 | S | ✅ Closed (Goal 48, `b5ee465`) |
| P1-P | `WhiteboardEditor.svelte` 1,249 LOC, 51 functions | 10 | L | ✅ Closed (3 passes) — extracted WhiteboardToolbar (180) + WhiteboardPropertyBar (365) + 5 hooks: useWhiteboardPrefs (90), useWhiteboardViewport (235), useFrameMembership (120), useSketchyHelpers (103), useFrameDraw (199). Editor 1,249 → 812 LOC (-437, -35%). +73 unit tests across the hook files. Canvas-mount + fabric event registration remain in the editor as the irreducible orchestrator surface. |
| P1-Q | `NoteEditor.svelte` 26-module imports | 10 | M | ✅ Closed — extracted `useNoteBannerModals` hook (94 LOC + 7 tests) covering the banner picker / remove-confirm state machine. NoteEditor 763 → 736 LOC. |
| P1-R | `EditorToolbar.svelte` 458 LOC, mixes concerns | 10 | M | ✅ Closed — extracted `EditorLinkDialog.svelte` (152 LOC) for the link popover + `@utils/urlSafety.ts` with `isSafeLinkUrl` / `isSafeHrefUrl` shared between EditorToolbar and CellEditorUrl (53 LOC + 30 tests). EditorToolbar 458 → 366 LOC. |
| P1-S | `DatabaseViewer.svelte` 1,246 LOC, 13 state vars | 11 | L | ✅ Closed (2 passes) — extracted DatabaseToolbar (179) + DatabaseFilterChips (98) + DatabaseTableView (348) + DatabaseColumnContextMenu (139) + DatabaseAddColumnDropdown (112) + useDatabaseSortFilter hook (183 + 180 tests). Editor 1,246 → 582 LOC (-664, -53.3%). |
| P1-T | `CellEditorNoteLink` and `DbQueryEmbed` may have XSS via cell values | 11 | S | ✅ Closed (Sprint 1) — real XSS found in `CellEditorUrl`, scheme allowlist added |
| P1-U | No CSP header on the frontend | 11 | M | ✅ Closed — strict `Content-Security-Policy` in `frontend/nginx.conf` with SHA-256 hash for the inline FOUC script + `'wasm-unsafe-eval'` for sql.js; companion headers (X-Content-Type-Options, Referrer-Policy, X-Frame-Options, Permissions-Policy). Drift guard test prevents the hash from going stale. |
| P1-V | `theme.test.ts` doesn't check visual parity | 12 | M | ✅ Closed (Sprint 6) — added semantic value assertions: per-theme contrast checks (WCAG AA 4.5:1 for primary text, 3:1 for secondary; semi-transparent values flattened over the surface), light/dark luminance classification, and a meaningfully-distinct check across all theme pairs. Helpers (parseColor / luminance / contrastRatio / flattenAlpha) live in the test file with their own +16 unit tests. No screenshot testing — value assertions only. |
| P1-W | Image/ZIP/SiYuan/emoji import handlers need XSS/traversal audit | 12 | M | ✅ Closed (Sprint 6) — root finding: `validate_user_path` rejected `..` segments but accepted absolute paths and Windows drive-letter prefixes, so a ZIP entry `/etc/passwd` passed validation and `target_abs.join("/etc/passwd")` resolved to `/etc/passwd` (absolute wins). Fixed in `src/storage/path_util.rs` with two new rejection rules; defended in depth client-side via `isUnsafeImportPath` in `frontend/src/utils/zipExtractor.ts` (filters every ZIP entry). SVG XSS already mitigated by the per-asset CSP in `src/api/assets.rs:156-160`. `emojiPackImport.ts` is JSON, not ZIP (critique framing was wrong); its existing `id` validator rejects `/`, `\`, `..`, null bytes and reserves `default`. SiYuan importers route uploads through the same `import_notes` handler, so the path-traversal fix covers them too. +28 tests across backend (15 path_util + 2 e2e) and frontend (11 zipExtractor). |

**Effort scale**: S = < 1 day, M = 1-3 days, L = > 3 days.

---

## Recommended Fix Order (consolidated)

### Sprint 1: P1 quick wins (1-2 days) — ✅ Complete
- ~~**P1-A**: Wire rate limiter (unblocks P1-O and the LockScreen UX)~~ — closed (Goal 47)
- ~~**P1-B**: Make `hnotes_write_note` atomic~~ — closed (Sprint 1)
- ~~**P1-E**: Consolidate `slug_from_name`~~ — closed (Sprint 1)
- ~~**P1-J**: Add error boundary for lazy-loaded editors~~ — closed (Goal 49)
- ~~**P1-N**: Extract `rootQuery()` and `encodePathSegments()` helpers~~ — closed (Sprint 1)
- ~~**P1-O**: Wire `setRateLimitedUntil` in LockScreen~~ — closed (Goal 48)
- ~~**P1-T**: Audit XSS in cell editor and dbquery embed~~ — closed (Sprint 1); real XSS found and fixed in `CellEditorUrl`

### Sprint 2: P1 medium effort (1-2 weeks) — ✅ Complete
- ~~**P1-C**: Reload enabled plugins on startup~~ — closed
- ~~**P1-D**: Stage-and-rename plugin install~~ — closed
- ~~**P1-F**: Fix `walk_for_databases` (cache + skipped)~~ — closed
- ~~**P1-G**: Encrypt/hide AI API key~~ — closed (pincode-derived encryption-at-rest)
- ~~**P1-H**: Add DNS resolution to `validate_endpoint_url`~~ — closed
- ~~**P1-I**: Validate `Workspace.root_path`~~ — closed (Goal 50 — sidecar marker)
- ~~**P1-L**: Investigate `lastLoadedPath` workaround~~ — closed (was dead defense; removed)
- ~~**P1-M**: Tighten `isAuthEndpoint` check~~ — closed (startsWith path-prefix)
- ~~**P1-U**: Add CSP header~~ — closed (nginx CSP + companion headers; drift guard)

### Sprint 3: God component refactors (2-3 weeks) — ✅ Complete
- ~~**P1-K**: Split `App.svelte`~~ — closed (Goal 49 — pilot)
- ~~**P1-P**: Split `WhiteboardEditor.svelte`~~ — closed (3 passes: 1,249 → 812 LOC, 5 hooks + 2 subcomponents)
- ~~**P1-S**: Split `DatabaseViewer.svelte`~~ — closed (2 passes: 1,246 → 582 LOC, 5 subcomponents + 1 hook)
- ~~**P1-Q + P1-R**: Split `NoteEditor.svelte` and `EditorToolbar.svelte`~~ — closed (link dialog + banner-modal hook + URL safety helpers)

### Sprint 4: P2 systematic refactors (2-3 weeks) — ✅ Complete
- ~~Extract `JsonConfigManager<T>` (consolidates 6 instances)~~ — closed
  (Pattern 2; scope corrected to 2 actual managers, AI excluded)
- ~~Extract `atomic_write_bytes` (consolidates 4+ implementations)~~ —
  closed earlier in P1-B (Sprint 1)
- ~~Extract SSRF guard helper~~ — closed earlier in the Pattern 4
  extraction (Sprint 2)
- ~~Extract workspace walker~~ — closed (Pattern 5)
- ~~Extract manager-style "Arc<RwLock<T>> + atomic disk" pattern~~ —
  same as Pattern 2 above (the cr_summary listed it twice)
- Bonus: ~~Extract `JsonConfigFile<T>` load/save (Pattern 12)~~ — closed
  ahead of schedule as the foundation for Pattern 2

### Sprint 4 closures (2026-06-04)

| ID | Resolving change | Notes |
|----|------------------|-------|
| Pattern 12 — load/save boilerplate | New `storage::helpers::{load_or_default, load_required, load_or_default_lossy}`. 5 sites migrated (auth × 3, plugins × 2). | AI manager out of scope (encryption-bound). +9 tests. |
| Pattern 2 — manager dup-name + persist | New `src/storage/managed.rs` with `NamedItem` trait + `ensure_name_unique` + `persist_json_async` + `load_or_default_lossy_async`. ThemeManager + WorkspaceManager migrated. | AI manager out of scope (no named collections in AI config). Fixed copy-paste trim inconsistency between create vs update dup-name check. +10 tests. |
| Pattern 5 — workspace walker | New `walk_workspace<F>` in `storage/helpers.rs` with `ControlFlow`-based early termination. 3 call sites migrated. | `walk_md_files` retained as a thin wrapper to keep its public signature stable for 3 callers. +5 tests. |

### Sprint 5: P2 UX/performance — closed 2026-06-05
- ~~Persist `SearchIndex` and `TagIndex` to disk~~ — closed 2026-06-05
  (§6 P2-013; versioned JSON snapshot for tags, Tantivy on-disk dir
  for search, both with corrupt-fallback recovery)
- ~~Cache `getFileTree` in the tree store~~ — closed 2026-06-05
  (§9 P2-013; 5s TTL per rootPath, `refreshTree` force-bypasses)
- ~~Add per-request timeout override~~ — closed 2026-06-05
  (RequestOptions on `request`/`requestText`/`requestStream` in `frontend/src/api/client.ts`)
- ~~Add request retry~~ — closed 2026-06-05
  (`fetchWithRetry` with exponential backoff; retries 502/503/504
  + network `TypeError`; deterministic 500/4xx and AbortError not retried)
- ~~Move theme init to `main.ts` (no FOUC)~~ — closed earlier
  (§7 P2-021, Goal 49)

### Sprint 5 closures (2026-06-05)

| ID | Resolving change | Notes |
|----|------------------|-------|
| Per-request timeout override | `RequestOptions { timeoutMs, retries, retryDelayMs }` parameter added to `request`/`requestText`/`requestStream`. Default 30s preserved when unset. | +2 timeout-override tests. |
| Request retry on transient failure | `fetchWithRetry` wraps `fetchWithTimeout` with exponential backoff. Retries 502/503/504 + network `TypeError`. Does NOT retry 500 (deterministic), 4xx, or `AbortError`. Discarded response bodies are cancelled to avoid leaking connections. | +7 retry tests; full frontend suite 2623/2623 pass. |
| Cache `getFileTree` in tree store | `loadTree(rootPath)` now serves a 5-second per-rootPath cache; `refreshTree` always force-bypasses, preserving CRUD-driven invalidation. New `invalidateTreeCache(rootPath?)` for explicit drops; `resetStore` clears the cache. Failed loads are NOT cached. | +8 cache tests; full frontend suite 2631/2631 pass. |
| Persist `TagIndex` to disk | New `TagIndex::with_snapshot_path(path)` reads a versioned JSON snapshot on construction and rewrites it after every mutation via `atomic_write_json`. Missing / corrupt / wrong-version snapshots fall back to empty silently. Main wires it to `data_dir/.tag-index.json`. | +7 tests. |
| Persist `SearchIndex` to disk | New `SearchIndex::with_persistence_dir(dir)` opens or creates a Tantivy on-disk index at `data_dir/.search-index/`. Schema-mismatch / corrupt directories are wiped and rebuilt. Existing `update_note`/`remove_path`/`remove_prefix` already commit, so persistence is automatic from there. | +6 tests; full backend suite 936/936 pass. |

### Sprint 6: P3 polish — closed 2026-06-05
- ~~Visual parity tests for themes~~ — closed 2026-06-05
  (§12 P1-V; per-theme WCAG AA contrast + luminance classification
  + meaningfully-distinct check across theme pairs; no screenshots)
- ~~Import handler XSS/traversal audit~~ — closed 2026-06-05
  (§12 P1-W; `validate_user_path` now rejects absolute paths and
  drive-letter prefixes; defense-in-depth in `zipExtractor.ts`)
- ~~Linter for theme tokens in components~~ — already covered
  by existing `theme.test.ts` (undefined `var(--*)` refs in
  components rejected, hardcoded hex in `<style>` blocks rejected,
  fallback-value drift caught). No new lint added.
- ~~Documentation of cross-section contracts~~ — closed 2026-06-05;
  see [`contracts.md`](contracts.md) for 15 documented contracts
  covering theme tokens, path validation, index update pair,
  schema versions, atomic write, cache invalidation, retry
  classification, asset CSP, AI config split shape, SSRF guard,
  NamedItem pattern, ZIP filter, pincode length.
- ~~Test refactor (identify over-tested code)~~ — closed 2026-06-05;
  `directoryTree.test.ts` audited and confirmed not over-tested
  (11 distinct branches, verbose ProseMirror JSON assertions);
  `datavizConfig.test.ts` had two enum sweeps consolidated via
  `it.each` (-32 LOC, same coverage).

### Sprint 8: P2 DRY sweep + P1 stale audit — closed 2026-06-09

The final sweep across all open P2 DRY entries plus a wholesale
stale-audit of the headline P1 backlog. Two main findings:

1. **The P2 DRY backlog effectively reached zero across §01-§08.**
   Real DRY items closed: §01 P2-008/009/010/011 (validate_path
   relocate, WorkspaceQuery unify, plugin response cleanup);
   §02 P2-005/008/009 (atomic write helpers, walk_md_files variants,
   extension constants); §03 P2-014 (critique-only); §04 P2-009/011/012
   (plugin path helper + impl Display + load_plugin signature);
   §05 P2-005/008/010 (project_row helper, ColumnType impl methods,
   prepare_db_query helper); §06 P2-008/010 (ConfigCollection trait,
   walk-and-scan critique-only close); §07 P2-004 (already closed via
   Goal 49); §08 P1-003/004 P2-006/009/011 (rootQuery+
   encodePathSegments+ai.ts complete() collapse); §09 P2-011/012/032
   (canvas store factory + parseLoadError helper); §10 P2-004..010
   (bulk audit close); §11 P2-006 (ColumnEditor snippet).
2. **80% audit-corrects-cr rate held across sections.** Of ~24 DRY
   audits, 21 produced critique corrections (mis-framed entries,
   already-fixed items, premature abstractions). The pattern was
   load-bearing — the cr review consistently identified "something
   structural here" but rarely proposed the right fix. The audit-
   before-refactor workflow is the durable lesson from this work.

### Sprint 8 closures (2026-06-09)

- ~~§09 P2-011 (canvas store factory)~~ — closed; whiteboard and
  diagram stores collapsed from 200+193 LOC to 38+37 LOC via
  `createCanvasStore<TData, TCreateResponse>` factory.
- ~~§08 P1-003 (?root= sprawl)~~ — closed as stale; `rootQuery()`
  already existed in `frontend/src/api/url.ts:12`.
- ~~§08 P1-004 (path-encode duplication)~~ — closed; 6 outlier
  callsites migrated to `encodePathSegments` helper. ai.ts gap
  closed in follow-up §08 P2-006 sweep.
- ~~§08 P2-006 (ai.ts/themes.ts/workspace.ts)~~ — closed as
  mis-classified (file organization, not DRY); ai.ts cleanup
  surfaced 4 missed `rootQuery` sites + `complete()` 33→6 LOC
  collapse via `request<T>({ timeoutMs: 300_000 })` delegation.
- ~~§05 P2-008 (ColumnType pattern-match drift)~~ — closed via
  impl-methods refactor (not the cr's tuple shape).
  `ColumnType::storage_name()` + `ColumnType::sqlite_affinity()`
  + closed test gap (sqlite_affinity test 4 of 8 → 8 of 8 variants).
- ~~§05 P2-005 (read_rows + read_single_row duplication)~~ —
  closed; extracted `fn project_row(row, names, col_type_map)`.
  cr's third site (`query_database`) closed as mis-classified
  (different output shape, positional arrays vs DatabaseRow struct).
- ~~§05 P2-010 (query_database / query_databases_multi prelude)~~ —
  closed; extracted `fn prepare_db_query(root, db_path, sql) ->
  (Connection, HashMap<String, ColumnDef>, String)`. cr's proposed
  `columns: Vec<ColumnDef>` return-shape refined to `col_lookup`
  directly (both callers built the lookup immediately).
- ~~§06 P2-010 (SearchIndex + TagIndex walk pattern)~~ — closed
  as stale (Pattern 5 / Sprint 4 already extracted walk_md_files;
  cr's own fix text acknowledged the helper existed).

**Stale-sweep of P1 headlines (2026-06-09):** 18 stale P1 entries
closed with audit notes across §01 (×2), §03 (×1), §04 (×3),
§05 (×3), §06 (×2), §07 (×1), §08 (×1), §10 (×2), §11 (×4).
The "DatabaseViewer is 1,246 LOC" / "App.svelte is 756 LOC" /
"DbQueryEmbed renders SQL as HTML" classes of headline P1
were all already-resolved at audit time. Closure had simply
been missed during the multi-sprint splits and security work.

### Sprint 8 sweep deltas

- ~~All §01 DRY closed.~~
- ~~All §08 DRY closed.~~ ai.ts cleanup included as P2-006
  audit by-product.
- ~~§05 DRY effectively closed.~~ Remaining open P2s in §05 are
  Efficiency (connection pool, list caching, walk parallelism)
  or Extensibility (ColumnType migrations, view concepts).
- ~~§06 DRY closed for the workspace/theme manager unification
  (ConfigCollection trait) + walk-and-scan stale close.~~
  P2-009 (AiManager) documented as deliberate outlier
  (encrypted lifecycle, doesn't fit ConfigCollection shape).

### Residual after Sprint 8

The cr review is effectively complete. Remaining open items
split into:

- **Accepted-by-design:** §03 P1-002 (4-digit pincode policy
  — mitigated by rate limit), §06 P1-002 (validate_endpoint_url
  allows localhost — required for Ollama), §08 P1-001
  (handleErrorResponse 401 lock-screen side effect — chosen
  architecture for SPA session expiry).
- **Efficiency** (need profiling before action): §05 P1-002
  (list_databases serial walk), §11 P1-006/007 (DatabaseViewer
  re-render, DbQueryEmbed debounce); §03 P2-017 (session re-parse),
  §06 P2-013/014 (index rebuild on startup, no caching).
- **Code organization** (polish): §07 P1-001 (lazy-load error
  boundary), §07 P1-003 (App.svelte color fallbacks), §10
  P1-004..009 (NoteEditor/WhiteboardEditor still large),
  §11 P1-005 (defaultCellValue contract drift).
- **Multi-user-prep** (defer until concern is active): §03
  P1-003 (change_pincode session invalidation), §06 P1-004
  (AiManager update_config write-without-lock window), §09
  P1-001 (setRateLimitedUntil prod gap), §10 P1-001
  (wikilink user-controlled target), §10 P1-003 (banner
  arbitrary path).
- **Investigation notes** (§12 P1-001..P1-006 marked "purpose
  unclear" by the reviewer): out of scope for an audit sweep;
  not actual P1 bugs.

The cr docs are being archived in `critique/archive/` as part
of this closure. Open in archive for historical reference;
new findings get fresh entries, not appended to the archive.

---

## Architecture-Level Observations

### What's good
1. **Atomic write for settings/state files**: All auth config, theme, workspace, AI config, plugin settings use atomic writes. The pattern is consistent.
2. **Defense in depth for SQL**: `sqlparser` AST validation + parameterized queries + read-only SQLite connection + authorizer function allowlist. Four layers prevent SQL injection in dbquery embeds.
3. **Permission model is explicit**: Both API keys (Section 3) and plugins (Section 4) have explicit `Permission` enums. The "ask for forgiveness" pattern is not used.
4. **Workspace-per-data**: `WorkspaceManager` and `ThemeManager` use `Arc<RwLock<T>>` with atomic disk persistence and in-memory revert on disk failure. This is the right pattern (Section 6 has the positive example, Section 6 P1-004 is the negative).
5. **Wasmtime with fuel + SSRF guard + permissions**: Plugin isolation is well-designed (Section 4).
6. **Test coverage is high**: 1:1 test:production ratio in stores and utils.
7. **Theme system has 5 built-in themes** with a `theme.test.ts` that asserts structural parity.

### What's bad

*This list reflected the state AT review time. Most P1 items have been
closed since — see the closure tables above. Remaining concerns:*

1. ~~**God components / god files**~~ — frontend god components closed
   (P1-K App.svelte, P1-P WhiteboardEditor, P1-S DatabaseViewer,
   P1-Q NoteEditor, P1-R EditorToolbar). Backend god files in
   `api/notes.rs`, `api/databases.rs`, `api/auth.rs` (~30+ LOC of the
   `blocking()` triple-match each) still open — tracked as Pattern 7.
2. **No caching of expensive operations**: SQLite opens were partially
   addressed for `list_databases` (P1-F sidecar). File tree walks,
   tag/search index builds are still re-done on every call.
3. ~~**No rate limiting on auth endpoints**~~ — closed (Goal 47 / P1-A;
   wired to `/auth/login`, `/auth/setup`, `/auth/change-pincode`).
4. **No CSRF protection** (Section 9 P2-004) — still open.
5. ~~**No CSP**~~ — closed (P1-U; nginx CSP + companion headers +
   drift-guard test).
6. ~~**Plugin host function is non-atomic** for writes~~ — closed
   (P1-B; `atomic_write_bytes` helper).
7. ~~**Workspace.root_path not validated** — escalation risk~~ — closed
   (P1-I / Goal 50; `.hnotes-workspace` sidecar consent token).
8. ~~**AI API key stored plaintext** — Section 6 P1-001~~ — closed
   (P1-G; pincode-derived encryption-at-rest).

### What's missing

1. **CI checks for theme compliance** (no linter for raw colors in
   components) — still open.
2. **CI checks for new code patterns** (e.g., atomic write, safe
   localStorage) — partial (CSP hash drift test exists; broader
   pattern lints not added).
3. **Visual regression tests** for the 5 built-in themes (P1-V) —
   still open.
4. ~~**CSP** on the frontend~~ — closed (P1-U).
5. **CSRF tokens** for state-mutating requests — still open.
6. **Backup / restore** for user data — still open.
7. **Audit log** for sensitive operations (auth, plugin install,
   AI config change) — still open.
8. **Import-handler XSS / traversal audit** (P1-W; image, ZIP,
   SiYuan, emoji import) — still open.

---

## Files That Should Not Exist (or Be Replaced)

*The original 11-item list has been substantially reduced. Closed items
struck through; remaining concerns kept for future contributors.*

1. ~~`src/api/canvas_files.rs::slug_from_name`~~ — closed (P1-E; canonical
   impl now in `storage::helpers`, both former duplicates re-export it).
2. ~~`src/databases/mod.rs::slug_from_name`~~ — closed (P1-E).
3. ~~`src/plugins/runtime.rs::hnotes_write_note`~~ — closed (P1-B;
   atomic_write_bytes).
4. ~~`src/plugins/storage.rs::install_plugin` two-pass extraction~~ —
   closed (P1-D; stage-and-rename).
5. `src/databases/storage.rs::find_available_filename` — TOCTOU race
   still open (Pattern 3); the comment claims safety but
   `Connection::open` doesn't use `create_new(true)`.
6. `src/ai/manager.rs::update_config` — still non-transactional for
   the in-memory/disk write pair, but the api_key encryption work
   (P1-G) restructured the disk side; the AiConfig update is
   now `persist_locked` which is atomic *within* the disk write.
7. ~~`frontend/src/App.svelte` (756 LOC) — god component~~ — closed
   (Goal 49; 756 → 212 LOC).
8. ~~`frontend/src/components/NoteEditor.svelte` (763 LOC) — god component~~
   — closed (P1-Q; 763 → 736 LOC + `useNoteBannerModals` hook).
9. ~~`frontend/src/components/whiteboard/WhiteboardEditor.svelte` (1,249 LOC)~~
   — closed (P1-P; 1,249 → 812 LOC + 5 hooks + 2 subcomponents).
10. ~~`frontend/src/components/database/DatabaseViewer.svelte` (1,246 LOC)~~
    — closed (P1-S; 1,246 → 582 LOC + 5 subcomponents + 1 hook).
11. `frontend/src/api/client.ts` (1,136 LOC) — god API client. Pattern 8
    refactor (split by domain — notes.ts, databases.ts, whiteboards.ts,
    etc.) is still open. P1-N (rootQuery / encodePathSegments helpers)
    closed ~80 LOC inside it; the domain split is what would meaningfully
    shrink the file.

---

## Acknowledgments

This review covered:
- **Backend**: ~25,000 LOC Rust (estimated from the 6 sections, including dependencies)
- **Frontend**: ~50,000 LOC TypeScript/Svelte (estimated from the 6 sections)
- **Total**: ~75,000 LOC across 363 source files
- **Critique output**: ~3,500 lines across 13 files (12 sections + this summary)

### Sweep deltas (2026-06-02 → 2026-06-05)

- **23 of 23 headline P1s closed** (P1-V structural contrast tests and P1-W absolute-path import bug closed Sprint 6).
- **God-component refactors**: 4 of 4 shipped. Cumulative reduction across
  the four files: `App.svelte` 756 → 212 (-72%); `WhiteboardEditor` 1,249
  → 812 (-35%); `DatabaseViewer` 1,246 → 582 (-53%); `NoteEditor` 763 →
  736; `EditorToolbar` 458 → 366.
- **New extractions**: ~12 hooks (`useResize`, `useKeyboardShortcuts`,
  `useWhiteboardPrefs`, `useWhiteboardViewport`, `useFrameMembership`,
  `useSketchyHelpers`, `useFrameDraw`, `useDatabaseSortFilter`,
  `useNoteBannerModals`) + ~14 subcomponents across the four editors.
- **New security primitives**: `src/security/url.rs` (Pattern 4 extraction)
  and `src/security/secret.rs` (Argon2id + ChaCha20-Poly1305 helpers
  backing P1-G). `@utils/urlSafety.ts` on the frontend.
- **New tests**: ~280 unit tests across the new hook + utility files.
- **Backend version**: now `0.28.0`. The minor bump corresponds to the
  P1-G AI api_key encryption-at-rest work (schema change on disk via
  the legacy plaintext → encrypted migration).
- **Frontend version**: now `0.27.11`.

### Strongest / weakest areas

The codebase's strongest areas remain: the storage layer (atomic writes,
sandboxed plugins, defense-in-depth SQL), the workspace/theme/AI managers
(correct `Arc<RwLock<T>>` pattern), the test coverage, and the theme
system (5 themes with structural parity test). All of these are now
backed by the post-sweep security and lifecycle improvements.

The remaining weak areas: **no caching of expensive read paths** (file
tree walks, tag/search index builds still re-done on every call —
only the `list_databases` sidecar landed); **no CSRF protection**;
**no audit log** for sensitive operations; **no backup/restore**;
**backend god files** (`api/notes.rs`, `api/databases.rs`,
`api/auth.rs`) and the **client.ts god API client** (Pattern 8) still
open as future refactors.

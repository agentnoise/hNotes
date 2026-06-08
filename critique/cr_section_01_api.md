# Code Review — Section 1: API Handlers & Routing

**Reviewed:** 2026-06-02
**Scope:** `src/api/*.rs` — all API endpoint handlers, routing, middleware, state
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The API layer is functional, security-conscious at the path level, and well-organized into per-domain handler files. Auth middleware (§37) is solid with proper permission gating. However, the layer has accumulated **considerable duplication** of error-handling patterns (~27 `Json(serde_json::json!({"error": ...}))` patterns, three separate `bad_request_json` / `unauthorized_json` / `forbidden_json` helper functions across files), **inconsistent return-type conventions** (some handlers return `Result<T, AppError>`, others manually build `axum::response::Response` with explicit match arms), and **several latent security issues** around the `RateLimiter` (which is defined but never wired into login/setup/change-pincode) and the legacy `/api/` redirect surface (60+ lines of `Router::new().route(...).route(...)` boilerplate that duplicates v1).

Backend v0.26.1, 363 files total. Routes well-organized in `mod.rs`. Storage layer properly validated via `PathUtil::sanitize_path` consistently. `auth_middleware` and `permission_guard` correctly handle session cookies and Bearer tokens with the localhost bypass removed (a prior P1 fix).

The biggest risks are:
1. **P1: Login endpoint is unthrottled** — `RateLimiter` is built but never called.
2. **P1: Inconsistent error handling** allows handcrafted `into_response()` paths to leak internal error strings.
3. **P2: 60+ lines of legacy `/api/...` → `/api/v1/...` redirect boilerplate** should be data-driven.
4. **P2: Duplicate error helper functions** across `auth.rs`, `api_keys.rs`, `plugins.rs`.

---

## Findings

### Security

#### [P1-001] Login endpoint has no rate limiting despite RateLimiter being implemented
**Status:** Open
**File:** `src/api/auth.rs:241-302` (`login` handler)
**Issue:** `RateLimiter` is constructed in `AppState::new()` (line 89-93) with configurable `max_attempts` and `lockout_secs` from `config.yaml`. The rate limiter exposes `check_and_incr(ip)` and `reset(ip)` methods. However, the `login` handler never calls `check_and_incr` on failed attempts. An attacker can brute-force the 4–32 digit pincode without throttling. The same applies to `setup_pincode` (line 170) and `change_pincode` (line 316).
**Fix:** Before `auth::verify_pincode`, extract the client IP from the request (e.g., via a `ConnectInfo<SocketAddr>` extractor on the State, or `axum::extract::ConnectInfo`) and call `state.rate_limiter.check_and_incr(ip)`. Return 429 with `Retry-After` header on lockout. Call `reset(ip)` on successful login.

#### [P1-002] Pincode never reset on successful login
**Status:** Open
**File:** `src/api/auth.rs:241-302`
**Issue:** Related to P1-001. After successful login, the failed-attempt counter must be reset. The `RateLimiter::reset()` method exists but is never called.
**Fix:** In the `Ok(Ok(true))` branch of the `login` handler, after session creation, call `state.rate_limiter.reset(&ip)`.

#### [P2-001] `into_response` paths can leak `e.to_string()` of internal io::Error
**Status:** Open
**Files:** `src/api/auth.rs:180-237` (setup_pincode), `src/api/auth.rs:316-377` (change_pincode), `src/api/api_keys.rs:193-200`, `src/api/plugins.rs:195-202`, `src/api/plugins.rs:533-538`
**Issue:** Many handlers construct responses via `Json(serde_json::json!({ "error": e.to_string() }))` when an `io::Error` bubbles up. For example:
- `auth.rs:180`: `io::Error::new(io::ErrorKind::AlreadyExists, "Pincode already set")` then `e.to_string()` returned to the client
- `auth.rs:367-368`: `format!("Failed to canonicalize workspace root: {}", e)` — the io::Error `.to_string()` includes the OS error message which can leak filesystem paths (e.g., `"/home/user/.config/hnotes: Permission denied (os error 13)"`)
- `notes.rs:466`: `format!("root='{}' exists but is not a directory", root)` is a hand-crafted message — safer, but the pattern of `format!("...{}", e)` for io errors is pervasive

**Fix:** The existing `AppError::into_response` (error.rs:70) already sanitizes — 5xx gets "Internal server error", 4xx uses `self.message.unwrap_or_else(|| "...")`. The ad-hoc `into_response` branches bypass this. Refactor: route all error responses through `AppError` and stop building `Json(serde_json::json!({"error": e.to_string()}))` directly. For pincode setup: `AppError::user(io::Error::new(AlreadyExists, "Pincode already set"), "Pincode already set")` is the canonical pattern.

#### [P2-002] `appsettings_validation_skip` for `?root=` parameter validates in 2+ places
**Status:** Partially addressed
**Files:** `src/api/notes.rs:132-137`, `src/api/databases.rs:80-86`, `src/api/import.rs:91-96`, `src/api/export.rs:104-110`
**Issue:** Many handlers do:
```rust
if let Some(ref root) = query.root {
    let root_trimmed = root.trim();
    if !root_trimmed.is_empty() {
        validate_root_path(root_trimmed)?;
    }
}
```
before calling `resolve_effective_root` (which also calls `validate_root_path` internally — see `helpers.rs:42`). This is both DRY duplication and a defense-in-depth check.
**Fix:** Remove the explicit `validate_root_path` call from each handler; rely on `resolve_effective_root` to do it. Or add a `?root=` validation middleware.

#### [P2-003] Plugin endpoint dispatch lacks per-plugin allowlist depth check
**Status:** Open
**File:** `src/api/plugins.rs:500-505` (`dispatch_plugin_endpoint`)
**Issue:** The endpoint allowlist check uses `server.endpoints.iter().any(|e| e == &endpoint_path)` which is correct, but the `endpoint_path` from the axum `Path` extractor includes a leading `/` (e.g., `/api/migrate`), while manifest endpoints may or may not. There's no normalization. The match will silently fail for endpoints declared without leading slash.
**Fix:** Normalize: strip leading `/` from `endpoint_path` before comparison, and require manifests to declare paths without leading slash (or always add it on both sides).

#### [P2-004] Plugin file serving canonicalizes but the declared file is not normalized
**Status:** Open
**File:** `src/api/plugins.rs:407-413` (`serve_plugin_client`)
**Issue:** The plugin manifest's `client.js` field and the URL `filename` parameter are compared with strict equality (`if declarado != filename`). A manifest declaring `client.js: "client/main.js"` and a request for `/plugins/foo/client/main.js` would match, but if the manifest uses `./main.js` or has a leading slash, the match fails. Also, the file is then loaded with `PathUtil::sanitize_path` but the filename hasn't been validated against path traversal first (it's checked against the manifest declaration but the manifest could contain `../` which would then be sanitized — race condition).
**Fix:** Strip leading slashes and `./` from manifest declarations at install time, and reject any manifest field containing `..`.

#### [P2-005] `connect-info` IP extraction is not implemented despite auth comments referencing it
**Status:** Open
**File:** `src/api/auth.rs:508-511`
**Issue:** The comment in `auth_middleware` (lines 503-511) describes the localhost bypass as removed, with text "ConnectInfo is unused." However, to implement P1-001 (rate limiting), the client IP is needed. The `AppState` doesn't have a `ConnectInfo` extractor wired in. Adding this would require modifying the router to use `into_make_service_with_connect_info::<SocketAddr>()`.
**Fix:** Update `src/main.rs` (or wherever the server is started) to add `ConnectInfo<SocketAddr>` to the router, then add it to `AppState` or extract via a middleware. This is prerequisite infrastructure for P1-001.

---

### DRY (Don't Repeat Yourself)

#### [P2-006] Three near-identical `unauthorized_json` / `forbidden_json` / `bad_request_json` / `not_found_json` helpers
**Status:** ✅ Closed (Pattern 7, 2026-06-06) — partial
**Files:** `src/api/auth.rs:549-568`, `src/api/api_keys.rs:47-69`, `src/api/plugins.rs:541-555`
**Issue:** The same JSON error response builders are reimplemented in 3+ files. The auth.rs versions have `WWW_AUTHENTICATE` header, api_keys.rs is bare, plugins.rs has its own `bad_request_json` and `not_found_json`. Total: 4 functions across 3 files that do the same thing.
**Resolution:** Pattern 7 replaced the api_keys.rs and plugins.rs helpers entirely — both files now use `AppError::user(...)` / `AppError::unauthorized(...)` calls that flow through the existing `IntoResponse` mapping, with no per-file response builders. The auth.rs helpers were intentionally kept and live in `src/api/auth/responses.rs` (Pattern 8 backend split, 2026-06-06) because they carry wire-format details — `WWW-Authenticate` header on 401s and the frontend-contract `retry_after_seconds` JSON field on 429s — that `AppError`'s stock mapping doesn't emit. Documented as intentional outliers.

#### [P2-007] `Ok(Ok(...)) / Ok(Err(...)) / Err(...)` triple-match pattern repeated 20+ times
**Status:** ✅ Closed (Pattern 7, 2026-06-06)
**Files:** `src/api/auth.rs:188-238` (setup), `src/api/auth.rs:251-302` (login), `src/api/auth.rs:323-377` (change), `src/api/api_keys.rs:94-117`, `src/api/api_keys.rs:140-168`, `src/api/api_keys.rs:183-203`, `src/api/plugins.rs:56-69`, `src/api/plugins.rs:117-154`, `src/api/plugins.rs:178-203`, `src/api/plugins.rs:226-278`, `src/api/plugins.rs:296-306`, `src/api/plugins.rs:316-326`, `src/api/plugins.rs:336-346`, `src/api/plugins.rs:363-373`, `src/api/plugins.rs:391-439`, etc.
**Issue:** Every handler that calls `blocking()` has to match `Result<Result<T, io::Error>, JoinError>` and construct the response.
**Resolution:** Pattern 7 audited the actual count and found 17 literal triple-matches (not 20+). Migrated 9 sites in api_keys.rs (3) + plugins.rs (6) to `Result<_, AppError>` returns using `??` propagation — the same pattern notes.rs/databases.rs/whiteboards.rs already used. Auth.rs (7 sites) and import.rs (1 site) intentionally left as-is: auth has custom per-`io::ErrorKind` mapping + side effects (rate-limiter reset, AI manager unlock/rotate, cookie set, custom JSON shapes); import.rs's triple-match is a deliberate per-file outcome accumulator inside the bulk-import loop. Both documented as intentional outliers.

#### [P2-008] `validate_path` is reimplemented in notes.rs instead of calling `helpers::validate_root_path` or `PathUtil::validate_user_path`
**Status:** ✅ Closed (sprint8-validate-path-relocate, 2026-06-08)
**File:** `src/api/notes.rs:73-76`
**Issue:** The function wraps `path_util::validate_user_path` with a generic error message. Other files (`helpers.rs:19-24`, `mod.rs:38`) re-export the same function. Three slightly different entry points for path validation.
**Resolution:** Audit corrected the framing — `notes::validate_path` was NOT a duplicate. `helpers::validate_root_path` validates `?root=` query parameters (different rules — allows absolute paths starting with `/`, rejects relative roots), and `path_util::validate_user_path` returns `io::Result<()>` rather than `Result<_, AppError>`. `notes::validate_path` was the canonical `AppError`-returning wrapper for note/asset paths, used by `batch`, `icons`, `import`, `export`, `ai`, and `notes` itself. The real cleanup: **moved** the function from `notes.rs` (where it was tucked alongside private content validators) to `helpers.rs` (alongside `validate_root_path`, where it belongs). Added to the `pub use helpers::{...}` re-export in `mod.rs`. Updated 6 caller imports (batch, icons, import, export, ai, notes itself) to `super::helpers::validate_path`. Updated the doc-comment in `ai/tools.rs:335` that referenced the old location. Added 4 tests covering accepts-relative / rejects-traversal / rejects-absolute / rejects-empty-and-null. Wire behavior unchanged.

#### [P2-009] `?root=` query struct is defined in 6+ files with slightly different fields
**Status:** ✅ Closed (sprint8-workspace-query-unify, 2026-06-08)
**Files:** `src/api/notes.rs:111-114` (NoteQuery), `src/api/databases.rs:48-51` (DatabaseQuery), `src/api/whiteboards.rs:67-70` (WhiteboardQuery), `src/api/diagrams.rs` (implied), `src/api/import.rs` (WorkspaceQuery), `src/api/export.rs` (WorkspaceQuery), `src/api/plugins.rs:454` (uses `super::notes::NoteQuery`)
**Issue:** Each file defines its own `{ root: Option<String> }` query struct. The plugins handler even imports `notes::NoteQuery` to avoid the duplication. Six files doing the same thing.
**Resolution:** Audit found **11** per-file copies of `{ root: Option<String> }`: NoteQuery, FilesQuery, TagsQuery, TrashQuery, AssetsQuery, TemplatesQuery, CanvasQuery, AiQuery, BatchQuery, IconsQuery, DatabaseQuery. Defined a single canonical `WorkspaceQuery { root: Option<String> }` in `src/api/helpers.rs` with `Debug + Deserialize + Default + Clone` and re-exported it from `api::`. Replaced all 11 per-file structs (definition + every `Query<XxxQuery>` extraction site) with `Query<WorkspaceQuery>`. Cross-module imports cleaned up: `import.rs` and `plugins.rs` no longer reach into `notes::NoteQuery`; `whiteboards.rs` / `diagrams.rs` no longer re-export from `canvas_files`. 14 files modified; 396 api tests pass. SearchQuery (q+root) and ExportQuery (format+root+path) kept their typed multi-field shapes — they're not pure root-only queries. Wire format unchanged on every endpoint.

#### [P2-010] `PluginSummary` exists but a similar ad-hoc summary is built in 2 other places
**Status:** ✅ Closed (sprint8-plugin-response-cleanup, 2026-06-08)
**Files:** `src/api/plugins.rs:17-46` (PluginSummary struct + From impl), `src/api/plugins.rs:184-191` (ad-hoc `serde_json::json!` summary in `upload_plugin` response)
**Issue:** `PluginSummary` is a typed struct with a `From<InstalledPlugin>` impl. The `upload_plugin` handler bypasses it and returns a raw `serde_json::json!` object with the same fields. The enable_plugin response also uses `PluginSummary::from(&plugin)` correctly, so this is inconsistent within the same file.
**Resolution:** Hidden contract violation — the frontend's `uploadPlugin()` is typed as `Promise<PluginSummary>` (8 fields), but the backend was returning only `{id, name, version, enabled}` (4 fields). The `as PluginSummary` cast in `frontend/src/api/plugins.ts:38` was masking the runtime mismatch. Switched `upload_plugin` to return `Json<PluginSummary>` via `PluginSummary::from(&plugin)`, matching `enable_plugin` and `disable_plugin`. Added regression test `test_upload_plugin_returns_full_plugin_summary` asserting all 8 fields are present in the wire response.

#### [P2-011] `permissions: Vec<Permission>` debug-formatted and lowercased in plugin response
**Status:** ✅ Closed (sprint8-plugin-response-cleanup, 2026-06-08)
**File:** `src/api/plugins.rs:134`
**Issue:** `plugin.manifest.permissions.iter().map(|p| format!("{:?}", p).to_lowercase()).collect()` — relying on `Debug` for serialization is fragile. If a new variant is added to `Permission`, the output format could change. Use serde or an explicit display impl.
**Resolution:** Audit found this was not just fragile — it was a real user-visible bug. `PluginPermission` has `#[serde(rename_all = "snake_case")]`, so the wire contract is `"read_notes"`, `"write_notes"`, `"http_fetch"`, etc. But `format!("{:?}", PluginPermission::ReadNotes).to_lowercase()` produced `"readnotes"` (underscores stripped). The frontend's `permissionDescription(perm)` switch in `PluginsSection.svelte:217-229` matches snake_case — every plugin permission was falling through to the default arm and showing the raw permission string instead of the friendly description. Fix: added `impl std::fmt::Display for PluginPermission` (exhaustive match) and changed the call site to `p.to_string()`. Drift-guard test `test_plugin_permission_display_matches_serde` asserts `Display` output matches serde JSON for every variant, so a future variant must wire both. Regression test `test_get_plugin_detail_permissions_use_snake_case` exercises the full HTTP round-trip and pins the snake_case wire format with explicit negative assertions against the broken `"readnotes"` form.

---

### Efficiency

#### [P2-012] `tag_index` is acquired for every CRUD operation even when content is empty
**Status:** Open
**Files:** `src/api/notes.rs:260-266`, `src/api/notes.rs:312-319`, `src/api/notes.rs:454-458`
**Issue:** In `create_note`:
```rust
if !content_for_tag.is_empty() {
    let mut index = tag_index.write().await;
    index.update_note(&path_for_tag, &content_for_tag);
}
if !content_for_tag.is_empty() {
    state.search_index.update_note(&path_for_tag, &content_for_tag);
}
```
The same `is_empty()` check is duplicated. The two update calls acquire the tag_index write lock twice. Additionally, `update_note` is called for every note even if the content didn't change from the previous index entry. There's no diff detection.
**Fix:** Single block: `if !content_for_tag.is_empty() { index.update_note(...); search_index.update_note(...); }`. Add a `content_hash` field to the index entry to skip unchanged updates.

#### [P3-001] `format_http_date` re-parses via chrono on every note read
**Status:** Open
**File:** `src/api/notes.rs:97-107`
**Issue:** `chrono::DateTime::from_timestamp(secs, 0)` and `.format()` are called for every GET on a note. The note content is read in a single `blocking` call (good), but the `Last-Modified` header formatting happens outside the blocking call, so the file's mtime is already known. Could move the formatting inside the blocking closure to avoid a second syscall on the file's mtime? No — the blocking call already returns the SystemTime, so the format is just a computation. Low-priority optimization.
**Fix:** Not urgent. Cache the chrono formatter or use a static `HTTP_DATE_FORMAT` reference.

#### [P3-002] `rebuildMemberIndex` for the diagram mindmap is called on every note mutation
**Status:** Open (potential)
**File:** `src/api/notes.rs:264`, `src/api/notes.rs:316`, `src/api/notes.rs:454`
**Issue:** `index.update_note(path, content)` rebuilds the index for that single note. For large notes (10K+ chars with many tags), this is O(n) per update. If a user saves rapidly, multiple index rebuilds are queued. The index doesn't have a batched write API.
**Fix:** Batch updates: `index.update_notes(vec![(path, content), ...])`. Or debounce: coalesce rapid updates to the same path.

---

### Extensibility

#### [P2-013] Legacy redirect routes are hardcoded in mod.rs (60+ lines)
**Status:** Open
**File:** `src/api/mod.rs:166-267`
**Issue:** The `legacy` router block manually lists every legacy path. Adding a new endpoint requires editing mod.rs in 3 places (v1 route, legacy redirect, route registration). As the API grows, this will become unmaintainable.
**Fix:** Either (a) use `axum::middleware::from_fn` to do a path-prefix redirect at the router level, or (b) generate the legacy router from the v1 router via a macro or a `Vec<(Method, &str, &str)>` table.

#### [P2-014] `axum::extract::Path<String>` is used in 15+ handlers without a typed path wrapper
**Status:** Open
**Files:** `src/api/notes.rs`, `src/api/databases.rs`, `src/api/diagrams.rs`, `src/api/whiteboards.rs`, `src/api/icons.rs`, etc.
**Issue:** Every handler takes `Path(path): Path<String>` and calls `validate_path(&path)`. A typed `Path` deserializer with validation baked in would prevent missed validations.
**Fix:** Custom deserializer:
```rust
struct ValidatedPath(String);
impl<'de> Deserialize<'de> for ValidatedPath { ... }
```
Then `Path(ValidatedPath)` everywhere.

#### [P2-015] No OpenAPI / type-safe route definitions
**Status:** Open (aspirational)
**File:** `src/api/mod.rs`
**Issue:** Routes are defined imperatively as strings. The frontend client (`frontend/src/api/client.ts`) duplicates the route paths. A type-safe approach (e.g., `aide`, `utoipa`, or `axum-openapi-validator`) would keep both sides in sync.
**Fix:** Add `utoipa` annotations to each handler, generate an OpenAPI spec, and have the frontend client consume it. Significant investment; lower priority.

#### [P3-003] `Canvas` and `Diagram` handlers duplicate the create/get/update logic
**Status:** ✅ Closed 2026-06-07 (sprint7-canvas-diagram-dry; tracked with §02 P2-017)
**Files:** `src/api/whiteboards.rs:74-193`, `src/api/diagrams.rs:74-211`
**Issue:** Both files implement `create_*`, `get_*`, `update_*` with the same flow: validate path, resolve root, sanitize, atomic write, validate JSON. The only differences are the file extension, the `kind` discriminator, and the empty template string.
**Fix:** `canvas_files.rs` owns a `CanvasSpec` struct (ext + kind + friendly + default_name + empty_template) and three shared generic handlers — `handle_create`, `handle_get`, `handle_update` — that take a `&'static CanvasSpec` and template the differences. `whiteboards.rs` and `diagrams.rs` are now 82 LOC each (spec + 3 delegating shells); the shared logic landed in `canvas_files.rs`. Wire format unchanged.

---

### Theme Compliance

N/A — the backend has no UI. No findings.

---

## Cross-Section Patterns

- **Auth helper duplication** spans `auth.rs`, `api_keys.rs`, `plugins.rs`. The `into_response()` + match pattern is repeated 20+ times.
- **`?root=` query parameter handling** has 6+ duplicate struct definitions and inconsistent validation depth.
- **`blocking()` triple-match pattern** is the single most repeated boilerplate. A `blocking_json` helper would eliminate ~150 lines.
- **JSON error response construction** is inconsistent — some handlers use `AppError`, some use `Json(serde_json::json!({"error": ...}))` directly. The latter can leak internal error strings.

## Recommended Fix Order

1. **P1-001, P1-002, P2-005**: Wire up rate limiting on login. Requires:
   - Add `ConnectInfo<SocketAddr>` to router in `main.rs`
   - Call `check_and_incr` / `reset` in login handler
   - Also wire setup_pincode and change_pincode
2. **P2-001, P2-006, P2-007**: Centralize error response construction. Create `src/api/responses.rs` with `error_response(status, msg)`, `not_found_json`, `unauthorized_json`, `forbidden_json`, `bad_request_json`, and a `blocking_json<T: Serialize>` helper. Refactor 20+ handlers to use them.
3. **P2-009**: Consolidate `WorkspaceQuery` struct.
4. **P2-013**: Replace hardcoded legacy redirects with a path-prefix middleware.
5. **P3-003**: Extract `canvas_files` creation logic into a generic helper.

## Notes for Future Sections

- Section 2 (Storage) will likely share many of these concerns — `PathUtil::sanitize_path` is good, but `storage::crud.rs` probably has more `into_response` patterns.
- Section 3 (Auth) is a deep dive into `auth_middleware`, pincode flow, session storage. P1-001/P1-002/P2-005 belong there as well — they'll be re-reviewed.
- Section 4 (Plugins) will have security findings around the WASM sandbox, plugin lifecycle, and dispatch surface.

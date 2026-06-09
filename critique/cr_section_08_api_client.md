# Code Review — Section 8: Frontend API client + Types

**Reviewed:** 2026-06-02
**Scope:** `frontend/src/api/{client,themes,workspace,ai}.ts` (1,502 LOC) + `frontend/src/types/index.ts` (884 LOC). Total: 2,386 LOC.
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The API client is well-architected: a single `request<T>()` wrapper that handles JSON, errors, timeouts, and the 401-triggers-lock-screen side effect. TypeScript types are centralized in `types/index.ts` and consumed by the client. Per-domain modules (`themes.ts`, `workspace.ts`, `ai.ts`) wrap the generic client with domain-specific calls.

The biggest issues are:
1. **P1: `?root=${encodeURIComponent(root)}` and `path.split('/').map(encodeURIComponent).join('/')` are duplicated 15+ times** — AGENTS.md explicitly calls this out as the wrong pattern
2. **P1: `handleErrorResponse` triggers lock screen on 401** — this is a side effect inside a generic HTTP wrapper; couples the client to the auth store
3. **P2: No retry on transient failures** — single 503 fails the user-facing operation

---

## Findings

### Security

#### [P1-001] `handleErrorResponse` triggers lock screen on 401 — side effect in generic wrapper
**Status:** Open
**File:** `frontend/src/api/client.ts:100-114`
**Issue:** Any 401 from a non-`/auth/*` endpoint calls `triggerLockScreen()`. This couples the API client to the auth store. The `isAuthEndpoint` check (line 96) is a fragile string match (`url.includes('/auth/')`) that would false-positive on a hypothetical `/authors/` endpoint.
**Fix:** Use a more specific check (`url.startsWith(API_BASE + '/auth/')`), and document the side effect in the function's JSDoc. Alternative: return the 401 to the caller and let the caller decide. But the current pattern is reasonable for an SPA where 401 always means "session expired".

#### [P1-002] `credentials: 'same-origin'` is correct, but URL is hardcoded
**Status:** ✅ Closed as not-a-bug 2026-06-09 — entry was self-resolved at write time
**File:** `frontend/src/api/url.ts:1` (post-Pattern-8 split; was `frontend/src/api/client.ts:77, 126`)
**Audit 2026-06-09:** The entry's own body acknowledges "This is a deployment constraint, not a code bug." Same-origin coupling is the chosen architecture, not a defect. Misfiled as a P1; should have been Closed at write time. The proposed fix ("Document the deployment requirement in a README") is documentation work, not code.

#### [P2-001] `cache: 'no-store'` is set in `request` but not `requestText` or raw `fetch`
**Status:** Open
**File:** `frontend/src/api/client.ts:144-149, 175-181, 191-194`
**Issue:** `request` (line 145) sets `cache: 'no-store'` in the options. But `requestText` (line 175) and `requestStream` (line 191) don't. They rely on the caller's options. The comment on line 145 says "no-store to prevent stale data" — so the policy is intentional for `request`, but for `requestText` (used by `healthCheck`), cache might be wanted.
**Fix:** Set `cache: 'no-store'` explicitly in `requestText` and `requestStream` for consistency, OR document the difference.

#### [P2-002] `?root=${encodeURIComponent(root)}` allows workspace path injection
**Status:** Open
**File:** `frontend/src/api/client.ts:264, 274, 288, 298, 310, 324, ...` (15+ sites)
**Issue:** `encodeURIComponent` is applied, so URL injection is prevented. But the backend treats the root as a filesystem path (Section 1 P2-007 noted this). A user with API access can send any path. The frontend encodes correctly, but the backend should validate the root is one of the user's workspaces, not an arbitrary path.
**Fix:** Backend should validate the root is in the user's workspace list (Section 6 P2-005).

#### [P2-003] Plugin client URL is not validated
**Status:** Open
**File:** `frontend/src/api/client.ts` (no plugin client functions visible)
**Issue:** The plugin system (Section 4) allows arbitrary URLs via `serve_plugin_client`. The frontend probably fetches `/api/v1/plugins/:id/client/:filename`. If a plugin name contains `../`, the URL traversal is caught by the backend's `serve_plugin_client` (which requires the filename to match the manifest). But the frontend should also validate.
**Fix:** Add a check on the frontend before fetching.

#### [P2-004] `localStorage` use in API client (none currently, but `safeSetItem` rule applies)
**Status:** Open
**File:** (no localStorage use in client.ts currently)
**Issue:** The client doesn't use localStorage. Good. But the rule should apply to all files.

#### [P3-001] `ApiRequestError` exposes the entire response body
**Status:** Open
**File:** `frontend/src/api/client.ts:81-91`
**Issue:** `body: ApiError | null` — the error body is exposed to callers. The `ApiError` type may contain sensitive info (e.g., a detailed filesystem error from the backend). If a malicious user can see the raw error, they can probe the filesystem.
**Fix:** Sanitize the error body before exposing to the UI. The backend's `AppError::into_response` already does this (Section 1), so this is defense-in-depth.

---

### DRY (Don't Repeat Yourself)

#### [P1-003] `?root=${encodeURIComponent(root)}` duplicated 15+ times
**Status:** ✅ Closed as stale 2026-06-08 — already addressed
**File:** `frontend/src/api/client.ts:264, 274, 288, 298, 310, 324, 357, 366, 375, 383, ...`
**Issue:** Every function with an optional `root` parameter has the same pattern:
```ts
const query = root ? `?root=${encodeURIComponent(root)}` : '';
```
The pattern is also used in `ai.ts`, `themes.ts`, `workspace.ts`.
**Audit 2026-06-08:** Already addressed (and missed in the cr_summary). The `rootQuery()` helper was extracted to `frontend/src/api/url.ts:12` during the Pattern 8 frontend split — exact signature the entry proposed:
```ts
export function rootQuery(root?: string): string {
  return root ? `?root=${encodeURIComponent(root)}` : '';
}
```
Sanity grep across `frontend/src/api/` returns **zero** direct `?root=${encodeURIComponent` occurrences — every per-domain module imports `rootQuery` and uses it consistently. Headline P1 cleared from audit.

#### [P1-004] `path.split('/').map(encodeURIComponent).join('/')` duplicated 4+ times
**Status:** ✅ Closed (sprint8-section08-bundle, 2026-06-08)
**File:** `frontend/src/api/client.ts:265, 289, 299`
**Issue:** AGENTS.md rule: "Path parameters use split-map-join encoding: split on `/`, encode each segment individually with `encodeURIComponent`, rejoin. This preserves `/` separators." The rule is followed, but the implementation is duplicated.
**Resolution:** The `encodePathSegments()` helper was already in place at `frontend/src/api/url.ts:17` (extracted during the Pattern 8 frontend split, alongside `rootQuery`). The 14 per-domain `api/*` modules were already using it. But audit found **6 outlier sites** still inlining `path.split('/').map(encodeURIComponent).join('/')` outside `api/*`:
- `stores/router.svelte.ts` (4 sites: 1 `pathToUrl()` wrapper + 3 direct inline calls)
- `components/database/CellEditorNoteLink.svelte` (1 — local `encodedPath()` wrapper)
- `utils/assetUrls.ts` (1 — inline in `getAssetUrl`)
- `utils/wikilinkMark.ts` (1 — exported `encodeWikilinkPath()` wrapper)
- `components/database/DatabaseViewer.test.ts` (1 — test-local copy mirroring production)

Migrated:
- **`router.svelte.ts`**: `pathToUrl()` body → `encodePathSegments(path)`; 3 direct inline calls → `pathToUrl(...)` (consistent with the existing 2 sites using the wrapper). `pathToUrl` kept as the public router-internal name because 14+ existing tests reference it.
- **`wikilinkMark.ts`**: `encodeWikilinkPath()` body → `encodePathSegments(target)`. Kept the wrapper because its dedicated regression tests (`wikilinkMark.test.ts`) document path-based wikilinks independently.
- **`CellEditorNoteLink.svelte`**: deleted the local `encodedPath()` wrapper; href now uses `encodePathSegments(displayValue)` directly.
- **`assetUrls.ts::getAssetUrl`**: now uses `encodePathSegments(path)` AND `rootQuery(root)` — drops both inline patterns at once. Function body collapses from 6 lines to 1.
- **`DatabaseViewer.test.ts`**: the inline test wrapper deleted; assertions call `encodePathSegments` directly to keep the test in lockstep with production.

Sanity grep across `frontend/src/` confirms only `url.ts:18` (the canonical helper definition) contains the inline pattern. 2694/2694 frontend tests pass.

#### [P2-005] 1136-line client.ts is itself a god file
**Status:** ✅ Closed (Pattern 8 frontend, sprint6-pattern8-client-split 2026-06-06)
**File:** `frontend/src/api/client.ts`
**Issue:** The single file contains: generic `request`/`requestText`/`requestStream`, health, system, file tree, notes CRUD, move/rename, trash, batch ops, databases, whiteboards, diagrams, search, import, assets, icons, API keys, themes, auth, plugins. This is the API client version of the `App.svelte` god component problem.
**Resolution:** Pattern 8 frontend split (sprint6). The 1,151-LOC monolith became a 126-LOC barrel re-export plus 13 per-domain modules: http.ts (254), system.ts (34), notes.ts (138), assets.ts (44), search.ts (19), importExport.ts (97), databases.ts (146), whiteboards.ts (51), diagrams.ts (51), templates.ts (54), icons.ts (84), apiKeys.ts (34), authClient.ts (59), plugins.ts (82). The `@api/client` import path is preserved via the barrel so ~50 caller files and the 1,757-LOC client.test.ts integration suite compile unchanged.

#### [P2-006] `ai.ts`, `themes.ts`, `workspace.ts` re-implement similar patterns
**Status:** ✅ Closed as mis-classified 2026-06-09 — file-organization concern, not DRY (real DRY items extracted + fixed in same commit)
**Files:** `frontend/src/api/ai.ts` (236→208 LOC), `frontend/src/api/themes.ts` (67 LOC), `frontend/src/api/workspace.ts` (66 LOC)
**Issue:** Each module has its own `request` calls. The pattern is consistent, but each file re-imports `request` and constructs URLs. Could be grouped better.
**Audit 2026-06-09:** The entry's framing — "each file re-imports `request` and constructs URLs" — describes the module system working as intended. Single-line shared imports are not duplication, and per-domain URL paths (`/themes`, `/workspaces`, `/ai/...`) are inherently different strings. The entry's own evidence ("the pattern is consistent") is the abstraction. The proposed fix (`api/<domain>/<entity>.ts` index files re-exporting) is a file-organization preference, not DRY removal — it would add nesting without eliminating duplication. `themes.ts` and `workspace.ts` audited clean: both already use `request<T>` correctly with no inlined patterns.
**Real DRY uncovered while auditing (fixed in same commit):**
  - `ai.ts` had 4 inlined `?root=${encodeURIComponent(root)}` sites (lines 70, 79, 91, 118) — direct misses from the P1-004 `rootQuery` sweep. The file already imported `rootQuery` and used it on 2 sites, so the inconsistency was internal to the file. Migrated all 4 to `rootQuery(root)`.
  - `ai.ts` `complete()` (lines 205-237, 33 LOC) reimplemented the full `request<T>` flow (AbortController + timeout + ApiError parsing + throw) only because it needed a 5-minute timeout instead of the default 10s. Post-Pattern-8 `request<T>` accepts `{ timeoutMs }` config — so `complete()` collapsed to 6 LOC by delegating: `request<CompletionResponseApi>(path, options, { timeoutMs: 300_000 })`. `streamChat()` left standalone (SSE generator + caller-controlled abort genuinely can't share `fetchOk`'s buffered response path).
**Resolution:** ai.ts: -28 LOC (236→208) via 4 rootQuery migrations + complete() collapse. themes.ts/workspace.ts unchanged (no real DRY found there). 2694/2694 frontend tests pass.

#### [P2-007] Type imports in client.ts span 60 types
**Status:** ✅ Closed-by-subsumption (Pattern 8 frontend split, 2026-06-06)
**File:** `frontend/src/api/client.ts:14-75`
**Issue:** 60 type imports from `@app-types/index` in a single file.
**Resolution:** Subsumed by P2-005's client.ts split. The 60 type imports were redistributed across the 13 per-domain modules — each module imports only the types it needs (e.g., notes.ts imports the notes-related types, databases.ts imports the database types). The current barrel client.ts (126 LOC) has no type imports of its own; it just re-exports the public surface. The cr_section's recommended follow-up (splitting `types/index.ts` itself into per-domain type files) wasn't done — but it's a separate concern, no longer about client.ts being burdened with 60 imports. If you want that follow-up, file it as a new entry against §12 or types/index.ts.

#### [P2-008] The `ApiError` type is referenced but not defined in this file
**Status:** ✅ Closed as accepted-by-design at review time
**File:** `frontend/src/api/client.ts:25, 83`
**Issue:** `body: ApiError | null` — `ApiError` is imported from `@app-types/index`. Good practice, but the type is centralized.
**Resolution:** The entry's own Fix line was "None needed; this is correct." Marking closed-as-accepted to clear it from the open backlog. The reviewer flagged it as visible cross-file reference but concluded it was correct cross-file reference. `ApiError` still lives in `@app-types/index` and is imported from `http.ts` (post-split) — the contract that types are centralized was never in dispute.

#### [P2-009] `DEFAULT_TIMEOUT_MS = 10_000` is hardcoded
**Status:** ✅ Closed as not-DRY 2026-06-08 — mis-classified
**File:** `frontend/src/api/client.ts:78`
**Issue:** All requests have a 10s timeout. AI streaming requests can take minutes (especially with thinking). File uploads for large banners can take longer.
**Audit 2026-06-08:** Mis-classified under DRY. This is a single magic-number / per-call-override concern, not duplication — there's exactly one `DEFAULT_TIMEOUT_MS` constant declared at one site. The cr's own fix acknowledges the override mechanism already exists (`fetchWithTimeout(url, options, timeoutMs)`), so the real concern is "audit callers that take long enough to need higher timeouts" — an Efficiency/per-callsite tuning concern, not DRY. Closed under DRY; if a long-form AI/upload timeout audit is warranted, file it under Efficiency.

#### [P2-010] `request` and `requestText` have 90% identical error handling
**Status:** ✅ Closed (sprint8-http-request-unify, 2026-06-08)
**File:** `frontend/src/api/client.ts:138-168, 170-182` (now `frontend/src/api/http.ts` after the Pattern 8 frontend split)
**Issue:** Both:
- Build URL with `${API_BASE}${path}`
- Call `fetchWithTimeout`
- Call `handleErrorResponse` on !ok
- Return different body parsers

The only difference is the body parser (JSON.parse vs response.text()).
**Resolution:** Extracted an internal `fetchOk(path, options, config)` helper in `http.ts` that owns the shared prelude — URL build, retry-aware fetch, throw-on-!ok via `handleErrorResponse` (preserving the auth-aware lock-screen side effect). The three public wrappers (`request<T>`, `requestText`, `requestStream`) now delegate to `fetchOk` and contribute only their own response parser plus their wrapper-specific request mutations (e.g. `request<T>` still adds `cache: 'no-store'` + auto JSON Content-Type; `requestStream` still adds `cache: 'no-store'` to defeat the OCC-409 cache bug). Public signatures unchanged, so the 14 per-domain modules consuming `request`/`requestText` need no changes. Considered the proposed `request<T>(path, options, parser)` shape but kept three named wrappers — `request<T>`'s JSON-body Content-Type injection is meaningfully different from the text/stream ones, so collapsing them under one signature would mean leaking those defaults to every caller. 2689/2689 frontend tests pass (including 161 in client.test.ts that exercise the public surface).

#### [P2-011] `requestStream` has a comment "P2-001" referring to an issue — but no longer relevant
**Status:** ✅ Closed as stale 2026-06-08 — comments already removed
**File:** `frontend/src/api/client.ts:203, 209`
**Issue:** The comments `// P2-001: Guard against NaN from non-numeric header values` and `// Guard: treat empty/whitespace-only banner headers as null (P1-001)` reference internal issue IDs. These are useful for the original review but become noise in production.
**Audit 2026-06-08:** Already cleaned. Sanity grep for "P2-001" / "P1-001" in `frontend/src/api/http.ts` (the current home of `requestStream` post-split) returns zero matches. The comments were stripped during the Pattern 8 frontend split or one of the subsequent passes. Closure missed in the cr_summary.
**Fix:** Either rename the issues to public-facing names or strip the IDs in a follow-up cleanup.

---

### Efficiency

#### [P2-012] No request deduplication or caching
**Status:** Open
**File:** `frontend/src/api/client.ts`
**Issue:** Every call to `getFileTree(rootPath)` re-fetches the tree. A user navigating tabs causes many `getFileTree` calls. No client-side cache.
**Fix:** Add a per-key cache with TTL (e.g., 5s for tree, 30s for plugin list).

#### [P2-013] `request` always reads the response as text first
**Status:** Open
**File:** `frontend/src/api/client.ts:162-167`
**Issue:** `const text = await response.text(); if (!text.trim()) { return undefined as T; } return JSON.parse(text) as T;` — for a 10MB response, this allocates the entire body twice (text + parsed JSON). For a streaming response, the body is fully buffered.
**Fix:** Use `response.json()` directly. For empty bodies, wrap in try/catch.

#### [P2-014] `requestStream` reads entire body as text
**Status:** Open
**File:** `frontend/src/api/client.ts:200`
**Issue:** `const content = await response.text();` — for a 10MB note, this is fine. For a 1GB note (shouldn't happen but possible), this blocks the main thread.
**Fix:** Cap response size with a streaming parser, OR enforce a max-size at the API layer (not currently enforced).

#### [P2-015] `fetchWithTimeout` doesn't support cancellation by caller
**Status:** Open
**File:** `frontend/src/api/client.ts:117-136`
**Issue:** The AbortController is created internally with a timeout. A caller can't pass their own AbortController to cancel the request early (e.g., when the user navigates away).
**Fix:** Accept an `AbortSignal` parameter:
```ts
async function fetchWithTimeout(url, options, timeoutMs, externalSignal?) { ... }
```

#### [P2-016] `request` doesn't return timing info
**Status:** Open
**File:** `frontend/src/api/client.ts:138-168`
**Issue:** For observability, knowing how long each request took is useful. Currently no way to time a request.
**Fix:** Wrap in `performance.now()` and log slow requests.

#### [P2-017] No retry on transient failures
**Status:** Open
**File:** `frontend/src/api/client.ts`
**Issue:** A single 503 or network blip fails the user operation. No exponential backoff. For idempotent GETs, retrying is safe.
**Fix:** Add retry logic with `Retry-After` header support, max 3 attempts.

#### [P3-002] `JSON.parse` without try/catch
**Status:** Open
**File:** `frontend/src/api/client.ts:167`
**Issue:** `return JSON.parse(text) as T;` — if the backend returns invalid JSON, this throws a `SyntaxError`. The `as T` cast hides type errors.
**Fix:** Wrap in try/catch and throw `ApiRequestError` with a "Invalid JSON response" message.

#### [P3-003] Type assertions `as T` are unchecked
**Status:** Open
**File:** `frontend/src/api/client.ts:158, 165, 167, 205`
**Issue:** `return undefined as T;` and `return JSON.parse(text) as T;` — the type system trusts the backend. If the backend returns a different shape, the frontend code will access undefined properties at runtime.
**Fix:** Use Zod or a runtime validator. Or document the trust contract.

---

### Extensibility

#### [P2-018] No API versioning strategy
**Status:** Open
**File:** `frontend/src/api/client.ts:77`
**Issue:** `const API_BASE = '/api/v1';` is hardcoded. When v2 is released, the entire file must be updated. The pattern is correct (version in URL) but the code doesn't support running against v2.
**Fix:** Make `API_BASE` configurable via env or build-time replacement. Or accept multiple base URLs.

#### [P2-019] Adding a new endpoint requires: client function, type, backend handler, route
**Status:** Open (project-wide pattern)
**Issue:** The full-stack type chain is: `types/index.ts` (TS type) → `api/client.ts` (TS client function) → `src/api/handler.rs` (Rust handler) → `src/api/mod.rs` (route). Four files to touch for one endpoint.
**Fix:** Consider an OpenAPI-generated client. Or accept the manual chain as the trade-off for full type safety.

#### [P2-020] No request correlation ID
**Status:** Open
**File:** `frontend/src/api/client.ts`
**Issue:** A request from the frontend has no ID, so server logs can't trace a specific user action. Useful for debugging.
**Fix:** Add a `X-Request-ID` header with a UUID. Backend logs it.

#### [P2-021] `safeSetItem` not used in client.ts (correct — no localStorage here)
**Status:** Open
**Issue:** The API client doesn't use localStorage. Good. But the rule applies to all files.

#### [P2-022] `types/index.ts` is 884 lines
**Status:** Open
**File:** `frontend/src/types/index.ts`
**Issue:** 60+ types in a single file. Hard to navigate.
**Fix:** Split by domain (notes.ts, databases.ts, auth.ts, etc.) with barrel re-exports.

#### [P2-023] Types are structural but no runtime validation
**Status:** Open
**File:** `frontend/src/types/index.ts`
**Issue:** TypeScript types are erased at runtime. The backend could change a type and the frontend would silently misbehave.
**Fix:** Use Zod or similar to validate at the API boundary.

#### [P2-024] Plugin detail type is `unknown` in some places
**Status:** Open
**File:** `frontend/src/api/client.ts:69-70`
**Issue:** `PluginSummary` and `PluginDetailResponse` are imported but their definitions may use `any` for some fields.
**Fix:** Audit the types in `index.ts` for `any` usage.

#### [P2-025] No type for streaming responses (AI)
**Status:** Open
**File:** `frontend/src/api/ai.ts`
**Issue:** Streaming AI responses (SSE) are parsed ad-hoc. The `ChatChunk` type is in `types/index.ts` but the streaming parser doesn't enforce the type.
**Fix:** Add runtime validation for SSE chunks.

---

### Theme Compliance

N/A — API client and types have no UI.

---

## Cross-Section Patterns

- **`encodeURIComponent` on path segments** (AGENTS.md rule) is followed but duplicated 15+ times. Should be a helper.
- **`?root=` query string** is the workspace scoping pattern. Backend supports it (Section 1); frontend uses it; no validation that the root is in the user's workspace list (security gap).
- **`ApiRequestError` with `body: ApiError`** is the standard error pattern. The `ApiError` type matches the backend's `AppError` shape (Section 1).
- **TypeScript types are structural, no runtime validation** — the frontend trusts the backend. This is fine for an SPA where the backend is co-deployed, but it's a contract that should be documented.
- **`request<T>()` is a good wrapper pattern** — could be used as the model for other generic wrappers (Section 7's `useResize` etc.).

## Recommended Fix Order

1. **P1-003 + P1-004**: Extract `rootQuery()` and `encodePathSegments()` helpers. Used 15+ times; saves lines and reduces bugs.
2. **P1-001**: Tighten `isAuthEndpoint` check; document the lock-screen side effect.
3. **P2-005**: Split `client.ts` into per-domain files.
4. **P2-009**: Per-function timeout override.
5. **P2-015**: Accept external AbortSignal.
6. **P2-017**: Retry on transient failures.
7. **P2-020**: Request correlation ID.
8. **P2-022**: Split `types/index.ts`.

## Notes for Future Sections

- The `request<T>()` wrapper is the model for any new HTTP code. Stores (Section 9) that need to fetch should use it.
- The `ApiError` type matches the backend's response shape. Any change to the backend's error format (Section 1) must be reflected here.
- The `?root=` parameter is the workspace scoping contract. Any new endpoint that takes a path should also accept `?root=`.
- The types in `index.ts` are the contract for the API. The backend's Rust structs (Section 1-6) are the source of truth; the frontend types should be derived.
- The `requestText` and `requestStream` functions are special cases (non-JSON responses). New endpoints that return raw text or SSE should use these wrappers.
- The lock-screen-on-401 side effect is intentional, but it's a coupling between the client and the auth store. The lock screen handler is in `auth.svelte.ts`; the trigger is in `client.ts`. This is fine as long as the trigger stays consistent.
- The plugin client URL (`/api/v1/plugins/:id/client/:filename`) is the contract for the plugin loader (Section 11/12).

# Goal 35: External API with Authentication

**Section:** §35
**Depends on:** None (foundational)
**Blocks:** §36 (plugin system uses auth layer)
**Status:** ✅ Shipped (backend v0.22.0, frontend v0.22.0)

## Objective

Add API key authentication to the existing hnotes API, enabling third-party integrations. Current unauthenticated behavior is preserved — auth is opt-in via the `Authorization: Bearer <key>` header.

## Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Key hashing | `ring` crate | SHA-256 + constant-time comparison |
| Key generation | `ring::rand::SecureRandom` | 32-byte random keys |
| Key IDs | `uuid::Uuid::new_v4` (existing) | Key identifiers |
| Auth middleware | `axum::middleware::from_fn_with_state` | Bearer token extraction + validation |
| Permission guard | `axum::middleware::from_fn` | Method-based permission enforcement |
| Key storage | `<data_dir>/.api_keys.json` | Persisted key hashes + metadata |
| Config | `config.yaml` | `api_keys_enabled` toggle |

## Sub-Goals

### 35A: Auth module — key storage + hashing
- [x] Add `ring` dependency to `Cargo.toml`
- [x] Create `src/auth/mod.rs` + `src/auth/keys.rs`
  - `ApiKey` struct: `id`, `label`, `key_hash`, `key_prefix`, `permissions`, `created_at`, `expires_at`
  - `ApiKeysConfig` struct: `keys: Vec<ApiKey>`
  - `generate_api_key() -> (raw_key, key_hash, key_prefix)` — 32 bytes hex via `ring::rand`
  - `hash_key(raw_key) -> key_hash` — SHA-256 via `ring::digest`
  - `verify_key(raw_key, stored_hash) -> bool` — constant-time via `ring::constant_time`
  - `load_api_keys(root) -> ApiKeysConfig`
  - `save_api_keys(root, config)` — atomic JSON write
  - `is_key_expired(key) -> bool`
  - `Permission` enum: Read, Write, Admin (Copy)
  - Helper functions: `find_key_by_hash`, `find_key_by_id`, `validate_key_id`, `validate_label`, `validate_permissions`
- [x] Tests: 15 auth unit tests (generate+hash+verify, expired, load/save roundtrip, validation)

### 35B: Auth middleware
- [x] Create `src/api/auth.rs`
  - `api_key_middleware` — Axum middleware fn via `from_fn_with_state`
    - No header → proceed (unauthenticated)
    - Valid key → set `AuthInfo` in request extensions
    - Invalid/expired → return `401 Unauthorized` with `WWW-Authenticate: Bearer`
  - `permission_guard` — Method-based permission enforcement
    - GET → requires Read, POST/PUT/DELETE → requires Write
    - Admin permission bypasses all guards
    - No auth (unauthenticated) → no permission check (backward compatible)
  - `AuthInfo` struct: `key_id`, `permissions: Vec<Permission>`
  - When `api_keys_enabled: false` in config → middleware is no-op
- [x] Add `api_keys_enabled: bool` to `Settings` struct in `src/config.rs` (default: `true`)
- [x] Register both middlewares in `src/api/mod.rs` router

### 35C: API key management endpoints
- [x] Create `src/api/api_keys.rs`
  - `GET /api/v1/api-keys` — list keys (masked). Requires admin permission.
  - `POST /api/v1/api-keys` — create key. Request: `{ label, permissions, expires_at? }`. Response: `{ id, key }` (raw key shown once).
  - `DELETE /api/v1/api-keys/:id` — revoke key. Requires admin permission.
- [x] Register routes in `src/api/mod.rs`
- [x] Integration tests: disabled rejection, admin requirement, create+list, delete, nonexistent delete

### 35D: Frontend — API keys store
- [x] Create `frontend/src/stores/apiKeys.svelte.ts`
  - `loadApiKeys()`, `getApiKeys()`, `createNewApiKey()`, `revokeApiKey()`, `isApiKeysLoaded()`
- [x] Add types to `frontend/src/types/index.ts`: `ApiKeyPermission`, `ApiKeySummary`, `ListApiKeysResponse`, `CreateApiKeyRequest`, `CreateApiKeyResponse`
- [x] Add API functions to `frontend/src/api/client.ts`: `listApiKeys`, `createApiKey`, `deleteApiKey`

### 35E: Frontend — ApiKeysSection Settings UI
- [x] Create `frontend/src/components/ApiKeysSection.svelte`
  - Key list table: Label, Key (masked), Permissions (badges), Created, Expires, Revoke button
  - "Create API Key" button → inline form (Label, Permission checkboxes, Expiration)
  - On create → one-time reveal modal with full key + copy-to-clipboard + warning
  - Revoke → ConfirmModal → DELETE
- [x] Register section in Settings: `registerSection({ id: 'api-keys', label: 'API Keys', icon: '🔑' })`
  - Placed after Icon Packs in `FileTree.svelte`

### 35F: Permission enforcement
- [x] `permission_guard` middleware checks method-based permissions
  - `read`: all GET endpoints
  - `write`: all POST/PUT/DELETE endpoints
  - `admin`: api-keys management (in handler code)
  - No permission required when unauthenticated (backward compatible)
- [x] Update backend context docs

### 35G: Tests
- [x] `src/auth/keys.rs` tests: 15 tests
- [x] `src/api/tests.rs` integration tests: 10 tests (middleware, CRUD, permission guard)
- [x] Verify `cargo test --all` passes: 668 tests
- [x] Verify `cargo clippy -- -D warnings` passes: 0 errors
- [x] Verify `npx svelte-check --threshold error` passes: 0 errors
- [x] Verify `npx vitest run` passes: 2268 tests

## Version
- Backend: v0.21.1 → v0.22.0
- Frontend: v0.22.0 (already bumped by Goal 33)
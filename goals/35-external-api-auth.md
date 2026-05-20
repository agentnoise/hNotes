# Goal 35: External API with Authentication

**Section:** §35
**Depends on:** None (foundational)
**Blocks:** §36 (plugin system uses auth layer)

## Objective

Add API key authentication to the existing hnotes API, enabling third-party integrations. Current unauthenticated behavior is preserved — auth is opt-in via the `Authorization: Bearer <key>` header.

## Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Key hashing | `ring` crate | SHA-256 + constant-time comparison |
| Key generation | `ring::rand::SecureRandom` | 32-byte random keys |
| Key IDs | `uuid::Uuid::new_v4` (existing) | Key identifiers |
| Auth middleware | `axum::middleware::from_fn_with_state` | Bearer token extraction + validation |
| Key storage | `<data_dir>/.api_keys.json` | Persisted key hashes + metadata |
| Config | `config.yaml` | `api_keys_enabled` toggle |

## Sub-Goals

### 35A: Auth module — key storage + hashing
- [ ] Add `ring` dependency to `Cargo.toml`
- [ ] Create `src/auth/mod.rs`
  - `ApiKey` struct: `id`, `label`, `key_hash`, `key_prefix`, `permissions`, `created_at`, `expires_at`
  - `ApiKeysConfig` struct: `keys: Vec<ApiKey>`
  - `generate_api_key() -> (raw_key, key_hash, key_prefix)` — 32 bytes hex via `ring::rand`
  - `hash_key(raw_key) -> key_hash` — SHA-256 via `ring::digest`
  - `verify_key(raw_key, stored_hash) -> bool` — constant-time via `ring::constant_time`
  - `load_api_keys(root) -> ApiKeysConfig`
  - `save_api_keys(root, config)` — atomic JSON write
  - `is_key_expired(key) -> bool`
- [ ] Create `src/auth/mod.rs` tests
  - Generate + hash + verify round-trip
  - Expired key detection
  - Constant-time comparison

### 35B: Auth middleware
- [ ] Create `src/api/auth.rs`
  - `AuthPayload` extractor — reads `Authorization: Bearer <key>`
  - `ApiKeyMiddleware` — Axum middleware fn via `from_fn_with_state`
    - No header → proceed (unauthenticated)
    - Valid key → set `permissions` in request extensions
    - Invalid/expired → return `401 Unauthorized` with `WWW-Authenticate: Bearer`
  - `RequirePermission` extractor — guard that checks permissions from extensions
  - When `api_keys_enabled: false` in config → middleware is no-op
- [ ] Register middleware in `src/main.rs` router (before CORS layer)
- [ ] Add `api_keys_enabled: bool` to `config.yaml` and `Settings` struct in `src/config.rs` (default: `true`)

### 35C: API key management endpoints
- [ ] Create `src/api/api_keys.rs`
  - `GET /api/v1/api-keys` — list keys (masked). Requires localhost or admin permission.
  - `POST /api/v1/api-keys` — create key. Request: `{ label, permissions, expires_at? }`. Response: `{ id, key }` (raw key shown once).
  - `DELETE /api/v1/api-keys/:id` — revoke key. Requires localhost or admin permission.
  - `create_api_key` handler: generate raw key, hash it, store hash + prefix, return raw key once
  - `list_api_keys` handler: return keys with masked values (prefix + `••••••••`)
  - `delete_api_key` handler: remove key by ID, atomic save
- [ ] Register routes in `src/api/mod.rs`

### 35D: Frontend — API keys store
- [ ] Create `frontend/src/stores/apiKeys.svelte.ts`
  - `loadApiKeys()` — fetch `GET /api/v1/api-keys`
  - `getApiKeys()` — reactive list of `ApiKeySummary`
  - `createApiKey(label, permissions, expiresAt?)` — POST, returns raw key once
  - `revokeApiKey(id)` — DELETE
  - `ApiKeySummary` type: `{ id, label, keyPrefix, permissions, createdAt, expiresAt }`
  - `CreateApiKeyResponse` type: `{ id, key }`

### 35E: Frontend — ApiKeysSection Settings UI
- [ ] Create `frontend/src/components/ApiKeysSection.svelte`
  - Key list table: Label, Key (masked), Permissions (badges), Created, Expires, Revoke button
  - "Create API Key" button → inline form (Label, Permission checkboxes, Expiration)
  - On create → one-time reveal modal with full key + copy-to-clipboard + warning
  - Revoke → ConfirmModal → DELETE
- [ ] Register section in Settings: `registerSection({ id: 'api-keys', label: 'API Keys', icon: '🔑', component: ... })`
  - Place after Icon Packs in `FileTree.svelte`
- [ ] Create `frontend/src/components/ApiKeysSection.test.ts`
  - List rendering, create flow, revoke flow, one-time reveal modal

### 35F: Permission enforcement
- [ ] Add `RequirePermission` guard to existing routes
  - `read`: all GET endpoints
  - `write`: all POST/PUT/DELETE endpoints
  - `admin`: api-keys management
  - No permission required when unauthenticated (backward compatible)
- [ ] Update backend context docs

### 35G: Tests
- [ ] `src/auth/mod.rs` tests (covered in 35A)
- [ ] `src/api/api_keys.rs` integration tests — CRUD, masked list, expired key rejection
- [ ] `src/api/auth.rs` tests — middleware behavior (no header, valid, invalid, expired)
- [ ] Frontend: `ApiKeysSection.test.ts` (covered in 35E)
- [ ] Verify `cargo test --all` passes
- [ ] Verify `cargo clippy -- -D warnings` passes
- [ ] Verify `npx svelte-check --threshold error` passes
- [ ] Verify `npx vitest run` passes

## Verification
- [ ] Start backend with `api_keys_enabled: true`
- [ ] Create API key via Settings UI → see one-time reveal
- [ ] Use key: `curl -H "Authorization: Bearer <key>" http://localhost:9080/api/v1/files` → 200
- [ ] No header → same 200 (unauthenticated access still works)
- [ ] Invalid key → 401
- [ ] Revoke key → 401 on next use
- [ ] Set `api_keys_enabled: false` → all requests proceed without auth

## Version Target
- Backend: v0.22.0 (new feature, minor bump)
- Frontend: v0.22.0 (new feature, minor bump)
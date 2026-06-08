# Code Review — Section 3: Auth & API keys

**Reviewed:** 2026-06-02
**Scope:** `src/auth/*.rs` (4 files, 767 LOC) + auth middleware/endpoints in `src/api/auth.rs`
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The auth module uses industry-standard primitives correctly: Argon2id for pincode hashing (correct parameters: m=65536, t=3, p=4), SHA-256 for API key hashing, constant-time comparison via `ring::constant_time::verify_slices_are_equal`, and session tokens via `ring::rand::SystemRandom` (32 bytes = 256 bits). The session token format is solid (64 hex chars). File-based storage is atomic via the shared `atomic_write_json` helper.

The biggest issues are:
1. **P1: `RateLimiter` is built but never wired** — login/setup/change-pincode endpoints have no brute-force protection despite the rate limiter being in AppState (carried over from Section 1 [P1-001])
2. **P1: 4-digit pincode has 10,000 combinations** — easily brute-forced at the rate-limit-free login endpoint
3. **P2: Session cleanup runs on every middleware call** — O(n) on every authenticated request
4. **P2: `argon2::Params` constructed in 3 places** — duplicated params, risk of drift

---

## Findings

### Security

#### [P1-001] Rate limiter never called in login/setup/change-pincode
**Status:** Open (re-cited from Section 1)
**Files:** `src/api/auth.rs:170-239` (setup_pincode), `src/api/auth.rs:241-302` (login), `src/api/auth.rs:316-378` (change_pincode)
**Issue:** `RateLimiter::with_config` is called in `AppState::new()` with `rate_limit_max_attempts` and `rate_limit_lockout_seconds` from `config.yaml`. The `rate_limiter` field is in `AppState`. But `login`, `setup_pincode`, and `change_pincode` never call `state.rate_limiter.check_and_incr()`. An attacker can brute-force 4-digit pincodes (only 10,000 combinations) without any throttling.
**Fix:** Before `auth::verify_pincode`, extract the client IP from `ConnectInfo<SocketAddr>` and call `state.rate_limiter.check_and_incr(ip)`. Return 429 with `Retry-After` header on lockout. On success, call `state.rate_limiter.reset(ip)`.

#### [P1-002] 4-digit pincode easily brute-forced
**Status:** Open
**File:** `src/auth/pincode.rs:93-113`
**Issue:** `validate_pincode` accepts 4-32 digit pincodes. A 4-digit pincode has only 10,000 combinations. At even 1 attempt per second, a brute-force attack takes ~3 hours. Even with rate limiting (once wired), 4-digit pincodes are still too weak for the security level the application claims.
**Fix:** Increase minimum to 6 digits (1M combinations) or 8 digits (100M). The user-visible 4-digit UX is convenient but the security model is wrong. At minimum, 4 digits should require multi-factor (e.g., 4-digit PIN + email verification).

#### [P1-003] `change_pincode` does not invalidate existing sessions
**Status:** Open
**File:** `src/api/auth.rs:316-378`
**Issue:** When a user changes their pincode, all existing sessions remain valid. If the pincode was compromised, the attacker keeps their session cookie even after the user changes the pincode.
**Fix:** After `auth::change_pincode` succeeds, call `auth::delete_all_sessions_for_ip_or_all()` (or just clear all sessions in the file). The legitimate user will re-login once.

#### [P2-001] Session cleanup runs on every `load_sessions` call
**Status:** Open
**File:** `src/auth/session.rs:100`
**Issue:** `load_sessions` calls `cleanup_expired_sessions(&mut config)` internally. This runs on every auth middleware call (every authenticated request). For a user with 1000 active sessions (unlikely but possible), this is O(1000) per request.
**Fix:** Move cleanup to a periodic background task (e.g., spawned every 5 minutes), or cache the cleanup time. `load_sessions` should just return the file contents.

#### [P2-002] `validate_permissions` only checks `is_empty()`
**Status:** Open
**File:** `src/auth/keys.rs:123-131`
**Issue:** `validate_permissions` rejects empty arrays but doesn't enforce permission semantics. For example, an API key with `[Read]` and another with `[Admin]` would be treated equivalently by `require_permission` (since `Admin` implies everything), but the validation doesn't prevent weird combinations like `[Read, Write]` without `Admin`. The `Permission::Admin` value is the "god mode" but nothing enforces that a user picking `Admin` really means it (they might have intended `Write`).
**Fix:** Validation that makes the permission model explicit:
```rust
// If Admin is present, it's the only one that matters — strip others
let normalized: Vec<Permission> = if permissions.contains(&Permission::Admin) {
    vec![Permission::Admin]
} else {
    permissions.iter().copied().collect::<HashSet<_>>().into_iter().collect()
};
```

#### [P2-003] Pincode verification loads file twice in `change_pincode`
**Status:** Open
**File:** `src/api/auth.rs:320-327, 340-344`
**Issue:** `change_pincode` calls `auth::load_sessions(&root)` (line 324) to verify the session, then later `auth::verify_pincode` → `auth::load_pincode` (which reads the file again). Two file reads for one operation. Also, the current code does session validation *after* pincode verification in some places and before in others — inconsistent.
**Fix:** Cache pincode config once. The file system is local so this is fast, but the duplication of work is unnecessary.

#### [P2-004] `verify_pincode` returns `Result<bool>` instead of `Result<()>` for clearer error handling
**Status:** Open
**File:** `src/auth/pincode.rs:51-63`
**Issue:** `verify_pincode` returns `Ok(true)` or `Ok(false)` or `Err(io::Error)`. The `Err` case is for system errors (file not found, etc.) but it's mixed with the `Ok(false)` semantic. The handler at `src/api/auth.rs:251` does `Ok(Ok(false))` to mean "wrong pincode" — confusing. Better: `Result<bool>` where `false` means wrong pincode and `Err` means system error.
**Fix:** Current signature is fine. But the handler should distinguish: `Ok(true)` → create session; `Ok(false)` → rate-limit-counted 401; `Err(_)` → 500. This is a handler-side issue, not a library issue, but worth flagging.

#### [P2-005] Pincode comparison is constant-time, but session token comparison might not be
**Status:** Open
**File:** `src/api/auth.rs:437-438`
**Issue:** `auth::load_sessions(&root)?` then `auth::is_valid_session(&token, &config)`. `is_valid_session` (session.rs:54-63) does `s.token == token` — Rust's `==` for `String` is NOT constant-time. An attacker can potentially use timing differences to guess session tokens. With 64 hex chars (256 bits), the risk is low but non-zero.
**Fix:** Use `subtle::ConstantTimeEq` or implement a manual constant-time comparison:
```rust
fn ct_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() { return false; }
    let mut diff = 0u8;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}
```

#### [P2-006] `validate_label` allows control characters and newlines
**Status:** Open
**File:** `src/auth/keys.rs:107-121`
**Issue:** `validate_label` only checks empty and length. A label like `"MyKey\nadmin\ntrue"` would be stored. If the label is displayed in a UI, newlines could enable label-spoofing attacks. The label should be restricted to printable characters.
**Fix:** `label.chars().all(|c| !c.is_control())` in the validation.

#### [P2-007] `key_prefix` uses `••••` which are Unicode bullets (U+2022)
**Status:** Open
**File:** `src/auth/keys.rs:52`
**Issue:** `format!("{}••••", &raw_key[..8])` — the bullets are Unicode characters that may not render correctly in all fonts/contexts. This is for display only, but a UI displaying the key prefix should use `••••` (four bullets) consistently.
**Fix:** Use a single character repeated 4 times: `"••••".repeat(4)`. Or use dots: `"...".` Either way, document the rendering requirement.

#### [P2-008] API key creation logs no audit trail
**Status:** Open
**File:** `src/api/api_keys.rs:140-168`
**Issue:** `create_api_key` creates a key and returns it once. There's no audit log of "key X was created at time T from IP Y". If a key is leaked, there's no way to tell when/where it was created.
**Fix:** Add an audit log table or file (JSONL append-only) that records: `key_id, created_at, source_ip, user_agent`. Log entries should be append-only and signed/hashed for tamper resistance (overkill for MVP but worth a P2).

#### [P2-009] `argon2::Params` constructed in 3 places
**Status:** Open
**Files:** `src/auth/pincode.rs:34,56`
**Issue:** `Params::new(65536, 3, 4, Some(PHC_HASH_LENGTH))` is duplicated in `set_pincode` and `verify_pincode`. If the parameters are changed in one place but not the other, verification fails (the salt/hash were generated with different params).
**Fix:** Single `fn argon2_params() -> Result<Params, io::Error>` in `pincode.rs`:
```rust
fn argon2_params() -> Result<Params, io::Error> {
    Params::new(65536, 3, 4, Some(PHC_HASH_LENGTH))
        .map_err(|e| io::Error::other(format!("argon2 params failed: {}", e)))
}
```
Use in both `set_pincode` and `verify_pincode`.

#### [P2-010] `set_pincode` can overwrite an existing pincode
**Status:** Open
**File:** `src/api/auth.rs:170-239`
**Issue:** The handler doesn't check if a pincode already exists before calling `set_pincode`. This is by design (only the first call should set it), but if the pincode file is deleted externally and the user tries `change_pincode`, it would call `set_pincode` which creates a new one without verifying the current. Wait — `change_pincode` (auth.rs:316) does call `verify_pincode(current_pin, ...)` before `set_pincode(new_pin, ...)`. If the file is missing, `verify_pincode` returns `Err(NotFound)`, which propagates as 500. So a deleted pincode file can't be recreated via `change_pincode` — only `setup_pincode` works, and `setup_pincode` correctly checks `has_pincode_set` first.
**Status:** Actually OK. The `setup_pincode` handler does `if auth::has_pincode_set(&root) { return Err(AlreadyExists) }` correctly. No fix needed.

#### [P2-011] `argon2::Params` is created from user-controlled `Some(PHC_HASH_LENGTH)`
**Status:** Open
**File:** `src/auth/pincode.rs:34,56`
**Issue:** `Some(PHC_HASH_LENGTH)` is `Some(32)`. The argon2 PHC string is self-describing and embeds the salt + params. The PHC is parsed when verifying, not when hashing. So the `Some(32)` is the *target output length*, not a parsed-from-input value. This is safe but confusing.
**Fix:** Add a comment explaining `Some(32)` is the output length parameter, not security-relevant input.

#### [P3-001] Session token is just `bytes.iter().map(format!("{:02x}")).collect()`
**Status:** Open
**File:** `src/auth/session.rs:30-36`
**Issue:** Simple hex encoding, fine. The `.expect("secure random generation failed")` will panic if `SystemRandom` fails (which is extremely unlikely but possible in test environments).
**Fix:** Return `Result<String, io::Error>` instead of panicking. Caller can decide.

#### [P3-002] `key_prefix` stores first 8 hex chars + 4 bullets
**Status:** Open
**File:** `src/auth/keys.rs:52`
**Issue:** `format!("{}••••", &raw_key[..8])` — 12 chars total. This is a display value, not security-relevant. But the raw_key is 64 hex chars, so 8 chars is 4 bytes of entropy. Not a secret leak, but worth noting.
**Fix:** Document that `key_prefix` is for display, not security.

---

### DRY (Don't Repeat Yourself)

#### [P2-012] `to_hex` function duplicated between `keys.rs` and `session.rs`
**Status:** ✅ Closed 2026-06-07 (sprint7-dry-trivial-bundle)
**Files:** `src/auth/keys.rs:41-43`, `src/auth/session.rs:35` (inline)
**Issue:** `to_hex(bytes)` in keys.rs is exactly the same as the inline `.iter().map(|b| format!("{:02x}", b)).collect()` in session.rs:35. Both modules generate hex from random bytes.
**Fix:** Extracted `pub(super) fn to_hex(bytes: &[u8]) -> String` to a new `src/auth/util.rs`. `keys.rs::generate_api_key`/`hash_key` and `session.rs::generate_session_token` now share it.

#### [P2-013] `load_*` and `save_*` boilerplate duplicated across 3 auth modules
**Status:** ✅ Closed (Sprint 4, Pattern 12 — `load_or_default<T>` / `load_required<T>` extracted to `storage::helpers`; auth/{pincode,session,keys} migrated)
**Files:** `src/auth/pincode.rs:79-91,23-49`, `src/auth/session.rs:91-108`, `src/auth/keys.rs:76-90`
**Issue:** All three modules have:
- A `load_*` function: read file, parse JSON, return Config
- A `save_*` function: serialize JSON, write atomically
- A `*_FILE` constant
- A Config struct with the data

The save pattern is the same. The load pattern is the same. The Config struct shape is the same.
**Fix:** Generic `JsonConfigFile<T>` helper:
```rust
pub struct JsonConfigFile<T: Default + Serialize + DeserializeOwned> {
    filename: &'static str,
    _phantom: PhantomData<T>,
}
impl<T: Default + Serialize + DeserializeOwned> JsonConfigFile<T> {
    pub fn load(&self, root: &Path) -> io::Result<T> { ... }
    pub fn save(&self, root: &Path, data: &T) -> io::Result<()> { ... }
}
```
Each module creates `static PINCODE_FILE: JsonConfigFile<PincodeConfig> = JsonConfigFile { filename: ".pincode.json", _phantom: PhantomData };`. Then `pincode::load_pincode(root)` becomes `PINCODE_FILE.load(root)`.

#### [P2-014] PincodeConfig, SessionsConfig, ApiKeysConfig all have the same wrapper shape
**Status:** ✅ Closed as not-worth-doing 2026-06-08
**Files:** `src/auth/pincode.rs:17-21`, `src/auth/session.rs:15-22`, `src/auth/keys.rs:15-39`
**Issue:** All three Config structs wrap the actual data with `#[serde(default)]` and a single field. They're effectively named tuples. Could be unified.
**Audit 2026-06-08:** The cr's framing is factually wrong about PincodeConfig and the unification doesn't earn its keep for the other two.

1. **PincodeConfig is not a wrapper.** It has two fields (`pin_hash` + `created_at`), no `#[serde(default)]`, no `Default` impl, and is loaded via `load_required` (not `load_or_default`). It's the actual pincode data, not a single-field shell.
2. **SessionsConfig and ApiKeysConfig ARE single-field wrappers** (`{ sessions: Vec<SessionToken> }` / `{ keys: Vec<ApiKey> }`), but:
   - **SessionsConfig** doesn't fit the [[P2-008]] `ConfigCollection` trait — SessionToken has no id/name (the 64-char hex token IS the identifier), `delete_session` keys on token with `NotFound` semantics that `delete_in` doesn't produce, and `load_sessions` auto-runs `cleanup_expired_sessions` on every call — a side effect no other manager has.
   - **ApiKeysConfig**: ApiKey has id + label (could be a NamedItem) but there is no `ApiKeyManager`. `api/api_keys.rs` does `load + mutate + save` inside a `blocking()` closure on each request — no in-memory `Arc<RwLock<Config>>` cache. To fit ConfigCollection we'd need to introduce `ApiKeyManager` + plumb it into `AppState` — substantial auth architecture change for ~5 LOC of struct-definition savings.
3. **A generic `JsonConfig<T>` newtype adds zero value over `Vec<T>` directly.** Every caller would go from `config.sessions.push(s)` to `config.0.push(s)` or `config.items.push(s)` — strictly worse readability, no behavior change.
4. **The cr's own fix text already hedged** with "Or accept the duplication and ensure consistency in how they handle defaults" — low confidence from the original author.

The literal duplication is ~10 LOC of struct definitions. Below the bar for any abstraction that wouldn't make the code worse. Accept the duplication; tracked here for the record so a future audit doesn't re-open it on the same shallow reading.

#### [P2-015] `auth::is_valid_session` and `auth::is_key_expired` duplicate the "now < expires_at" logic
**Status:** ✅ Closed 2026-06-07 (sprint7-dry-trivial-bundle)
**Files:** `src/auth/session.rs:54-63`, `src/auth/keys.rs:69-74`, plus `src/auth/session.rs:80-88` (`cleanup_expired_sessions`, found on re-audit — 3 sites total).
**Issue:** All three sites check `Option<DateTime<Utc>>` against `Utc::now()`. Same logic.
**Fix:** Extracted `pub(super) fn is_expired(expires_at: Option<DateTime<Utc>>) -> bool` to `src/auth/util.rs`. None = "never expires" (matches existing semantics for both permanent admin keys and non-remembered sessions).

---

### Efficiency

#### [P2-016] `argon2` verification takes ~100ms per call
**Status:** Open (design constraint)
**File:** `src/auth/pincode.rs:56-62`
**Issue:** Argon2id with m=65536, t=3, p=4 takes ~100ms on modern hardware. This is intentional (rate-limit cost) but means the login endpoint is slow. Combined with [P1-001] (no rate limiting), an attacker can make ~10 attempts per second from a single CPU, exhausting the 10,000 pincode combinations in ~17 minutes.
**Fix:** Once rate limiting is wired (P1-001), the cost becomes acceptable. Optionally: use a faster hash for session tokens (they don't need argon2 — just SHA-256 is enough since they're already 256-bit random).

#### [P2-017] Session file is re-parsed on every request
**Status:** Open
**File:** `src/auth/session.rs:91-108`, called from `src/api/auth.rs:437` on every auth middleware
**Issue:** `load_sessions` reads and parses the JSON file on every auth middleware call. For a high-traffic app, this is wasted I/O. A memory cache with TTL (e.g., 1 second) would be safe (sessions don't change frequently).
**Fix:** Add a `RwLock<SessionsCache>` to `StorageEngine` or `AppState` that caches the parsed sessions for 1 second. Invalidate on `add_session` / `delete_session`.

#### [P2-018] `cleanup_expired_sessions` on every `load_sessions` (also P2-001)
**Status:** Open (duplicate of P2-001)

#### [P3-003] Pincode hashing parameters are at the higher end of recommended range
**Status:** Open (configurable)
**File:** `src/auth/pincode.rs:34,56`
**Issue:** `m=65536, t=3, p=4` (64MB memory, 3 iterations, 4 parallelism). This is at the OWASP-recommended upper end. If pincode verification becomes a bottleneck (e.g., on high-load servers), these can be reduced.
**Fix:** Add config options `pincode_memory_kib`, `pincode_iterations`, `pincode_parallelism` and read from `config.yaml`. Default to current values.

---

### Extensibility

#### [P2-019] `Permission` enum is 3 hardcoded variants
**Status:** Open
**File:** `src/auth/keys.rs:27-33`
**Issue:** Adding a new permission (e.g., `Permission::Backup`, `Permission::Import`) requires changes to:
- The `Permission` enum
- The `serde` rename rule
- The `require_permission` check (which checks for exact equality or Admin)
- Documentation

**Fix:** Use a string-typed permission system: `pub permissions: Vec<String>` with a `const ALLOWED_PERMISSIONS: &[&str] = &["read", "write", "admin"];` list. Or, use bitflags for performance.

#### [P2-020] Rate limiter is per-IP but doesn't consider proxy chains
**Status:** Open
**File:** `src/api/auth.rs:49-97`
**Issue:** `RateLimiter` uses `IpAddr` as the key. If the app runs behind a reverse proxy (which it does in dev via Vite, and in production), all requests appear to come from the proxy IP. The localhost-bypass comment (Section 1 [P1-005]) mentioned this is removed, so the proxy IP gets rate-limited globally.
**Fix:** Use `X-Forwarded-For` / `X-Real-IP` headers when present and trusted. Or: rely on the rate limiter being per-`ConnectInfo<SocketAddr>` AND require `X-Forwarded-For` only from trusted proxy IPs.

#### [P2-021] No concept of API key scopes / resources
**Status:** Open
**File:** `src/auth/keys.rs:15-25`
**Issue:** `ApiKey.permissions` is a flat `Vec<Permission>`. There's no way to say "this key can read notes but only in workspace X". For an API key system that may be exposed to external integrations, this is a gap.
**Fix:** Add optional `scopes: Option<Vec<ApiKeyScope>>` where `ApiKeyScope` is a tree-path prefix or regex. Enforce at the API layer (e.g., `notes` handler checks the path matches the key's scope).

---

### Theme Compliance

N/A — backend has no UI.

---

## Cross-Section Patterns

- **Atomic write is consistently used** in all 3 auth modules via the shared helper. This is consistent with Section 2.
- **No rate limiting on auth endpoints** despite the limiter being built. This is the #1 P1 in Sections 1 and 3.
- **Hex encoding duplicated** in two modules. Small but worth a one-line helper.
- **`*Config` struct shape duplicated** across 3 modules. Could be generic.
- **Permission system is minimal** — 3 hardcoded variants, no scopes.

## Recommended Fix Order

1. **P1-001**: Wire up rate limiting (prerequisite: P2-020 for proxy support). This is a prerequisite for P1-002 being effective.
2. **P1-002**: Increase minimum pincode length to 6 digits.
3. **P1-003**: Invalidate sessions on pincode change.
4. **P2-002**: Normalize permissions (strip when Admin present).
5. **P2-009, P2-012, P2-013, P2-014**: Extract shared auth utilities (argon2 params, to_hex, JsonConfigFile, *Config wrapper).
6. **P2-016, P2-017**: Session caching.
7. **P2-001**: Move session cleanup to background task.

## Notes for Future Sections

- Section 4 (Plugins) will reference the Permission enum. Any permission changes affect plugin code.
- Section 6 (Tags/Themes/Workspaces/Search/AI) doesn't directly interact with auth but uses the same file storage patterns.
- The `json!` macro and the `auth::*` re-exports in `api/auth.rs` are duplicated patterns that would benefit from a `pub use auth::Permission;` in the auth module's mod.rs.

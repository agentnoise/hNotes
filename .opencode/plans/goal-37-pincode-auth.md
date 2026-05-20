# Goal 37: Pincode Authentication — Implementation Plan

## Problem

The current API key system validates keys _when provided_ but leaves all endpoints completely open without a key. There is no user authentication — anyone who can reach the server has full access. The `security_level` config field is unused, and `api_keys_enabled` doesn't gate anything.

## Architecture

**Two auth paths, one middleware:**

| Path                     | Used by               | Mechanism                                                                 | Scope                    |
| ------------------------ | --------------------- | ------------------------------------------------------------------------- | ------------------------ |
| Pincode → session cookie | Local UI (browser)    | POST `/api/v1/auth/login` with pincode → `hnotes_session` HttpOnly cookie | Full access (admin)      |
| API key → Bearer token   | External integrations | `Authorization: Bearer <key>` header                                      | Respects key permissions |

**Enforcement rule:** When auth is active (always, after first pincode is set):

- Requests with no credentials → **401 Unauthorized**
- Except: requests from `127.0.0.1` / `::1` → pass through (local bypass)
- Except: `GET /api/v1/auth/status` → always accessible (tells frontend whether auth is needed)

## Backend Sub-Goals

### 37A: Session module (`src/auth/session.rs`)

- `SessionToken` struct: `token: String` (32-byte hex), `created_at: DateTime<Utc>`, `expires_at: Option<DateTime<Utc>>`, `remember: bool`
- `SessionsConfig` struct: `sessions: Vec<SessionToken>`, persisted in `.sessions.json`
- `generate_session_token() -> String` — 32-byte random hex via `ring::rand`
- `create_session(token, remember)` / `load_sessions(root)` / `save_sessions(root)` / `is_valid_session(token)` / `delete_session(token)`
- Remember-me sessions: `expires_at = Some(now + 30 days)`
- Non-remember sessions: `expires_at = None` (valid until browser closes; server doesn't enforce an expiry but cleans up old sessions on load)
- ~8 tests: generate, validate, persist, delete, cleanup expired

### 37B: Pincode module (`src/auth/pincode.rs`)

- `PincodeConfig` struct: `pin_hash: String`, `pin_salt: String`, `created_at: DateTime<Utc>`
- Persisted in `.pincode.json` in data dir
- `set_pincode(raw_pin, root)` — generates random 16-byte salt, hashes with Argon2id, saves
- `verify_pincode(raw_pin, root) -> bool` — loads config, verifies against stored hash
- `has_pincode_set(root) -> bool` — checks if `.pincode.json` exists and is valid
- `change_pincode(current, new, root) -> Result` — verifies current, sets new
- Uses `argon2` crate for hashing (suitable for short PINs with high iteration count)
- New dependency: `argon2` crate
- ~8 tests: set, verify correct, verify incorrect, has_pincode, change, change wrong current, change same pin, persistence

### 37C: Auth endpoints (`src/api/auth.rs` — expand existing)

- `GET /api/v1/auth/status` — returns `{ pincode_set: bool }` (always accessible, no auth required)
- `POST /api/v1/auth/setup` — `{ pin: "1234" }` → sets initial pincode. Only succeeds if no pincode is set yet. Returns session cookie.
- `POST /api/v1/auth/login` — `{ pin: "1234", remember?: bool }` → verifies pincode, returns `{ ok: true }` + `hnotes_session` HttpOnly cookie. Returns 401 on wrong pin.
- `POST /api/v1/auth/logout` — clears session cookie, removes session from store
- `POST /api/v1/auth/change-pincode` — `{ current_pin: "...", new_pin: "..." }` — verifies current, sets new
- Rate limiting: `POST /auth/login` and `POST /auth/setup` — track failed attempts per IP in-memory. After 5 failures, lock out for 30 seconds. `HashMap<IpAddr, (u32, Instant)>` with periodic cleanup. No external dependency.

### 37D: Auth middleware rewrite (`src/api/auth.rs` — rewrite `api_key_middleware`)

- Remove `api_keys_enabled` config toggle — auth is always on after pincode is set
- New middleware flow:
  1. `GET /auth/status` → always pass through (no auth needed)
  2. `POST /auth/login`, `POST /auth/setup` → rate-limited but no valid session needed
  3. Check if request originates from `127.0.0.1` or `::1` → pass through (local bypass)
  4. Check `hnotes_session` cookie → if valid, insert `AuthInfo { source: Session, permissions: [Admin] }` → pass through
  5. Check `Authorization: Bearer <key>` → if valid, insert `AuthInfo { source: ApiKey, permissions: [...] }` → pass through
  6. Otherwise → return 401 with `WWW-Authenticate: Bearer realm="hnotes"` header
- `permission_guard` stays the same — checks `AuthInfo.permissions` if present
- `AuthInfo` gains a `source` field: `enum AuthSource { Session, ApiKey }`
- `AppState` changes: remove `api_keys_enabled: bool`

### 37E: Config cleanup (`src/config.rs`)

- Remove `api_keys_enabled` field (auth is always active once pincode is set)
- Remove `security_level` field (unused)
- Add `session_max_age_hours: u64` (default: 720 = 30 days) for remember-me sessions
- Add `rate_limit_max_attempts: u32` (default: 5)
- Add `rate_limit_lockout_seconds: u64` (default: 30)

### 37F: Update `check_admin_or_respond` in `api_keys.rs`

- Revert the recent change that allows No Auth through as admin
- Now unauthenticated requests won't reach this handler (middleware blocks them)
- Session-based requests have `AuthInfo` with `Admin` permission
- API key requests have `AuthInfo` with their specific permissions
- Restore: `None` → `Err(unauthorized_json("Authentication required"))`

## Frontend Sub-Goals

### 37G: Auth store (`frontend/src/stores/auth.svelte.ts`)

- Reactive state: `pincodeSet`, `authenticated`, `loading`, `rateLimitedUntil`
- `checkAuthStatus()` — GET `/auth/status`, updates `pincodeSet`
- `login(pin, remember)` — POST `/auth/login`, sets `authenticated`
- `setupPincode(pin)` — POST `/auth/setup`, sets `authenticated`
- `logout()` — POST `/auth/logout`, clears `authenticated`
- `changePincode(current, new)` — POST `/auth/change-pinode`
- On 401 response anywhere → trigger lock screen

### 37H: Auth guard in API client (`frontend/src/api/client.ts`)

- Modify `request()` to check response status codes
- On 401 → if not already on lock screen, redirect to lock screen via auth store
- Add `credentials: 'same-origin'` to all fetch calls (ensures cookies are sent)
- The API key client functions (`listApiKeys`, etc.) work since sessions grant admin

### 37I: Lock screen overlay (`frontend/src/components/LockScreen.svelte`)

- Full-page overlay with hnotes branding, a pincode input (4 digits, masked, auto-advance)
- "Remember me for 30 days" checkbox
- Error states: wrong pincode (shake animation + "Incorrect pincode" message), rate-limited (countdown timer)
- Accessible: numeric keypad, keyboard support (Enter to submit), focus management

### 37J: First-run setup (`frontend/src/components/PincodeSetup.svelte`)

- Shown when `pincode_set === false` (first launch or after data dir reset)
- "Create a 4-digit pincode" → confirm pincode → creates pin
- Then shows the workspace selection CTA (existing flow)
- Full-page overlay, same visual style as lock screen

### 37K: App.svelte auth flow integration

- On mount: call `checkAuthStatus()`
- If `pincode_set === false` → show `PincodeSetup` (full-page)
- If `pincode_set === true && !authenticated` → show `LockScreen` (full-page)
- If `authenticated === true` → show normal app
- Watch for 401 responses globally → trigger lock screen
- After successful login/setup → proceed to existing workspace initialization

### 37L: Settings — Change pincode

- In existing Settings modal, add a "Security" section (or subsection under Appearance)
- "Change Pincode" button → inline form: current pin, new pin, confirm new pin
- No "Remove Pincode" option — auth is always on

## Migration Notes

- On first launch after upgrade, `.pincode.json` doesn't exist → `has_pincode_set()` returns `false` → frontend shows setup flow → user creates pincode → all endpoints become protected
- Existing `config.yaml` with `api_keys_enabled` field → field is removed/ignored
- Existing `.api_keys.json` continues to work for external integrations
- The `security_level` config field is removed (was unused)

## Key Decisions

- Per-server pincode (not per-workspace)
- 4-digit PIN
- UI setup flow, no config-file option to disable auth
- Session cookie until browser closes, remember-me checkbox for 30 days
- 127.0.0.1/::1 bypass for local access
- Auth always on (no toggle) once pincode is set
- Rate limiting: 5 attempts then 30-second lockout per IP
- Full-page overlay lock screen (not a route)

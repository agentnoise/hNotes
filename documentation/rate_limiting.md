# Rate Limiting & Authentication Endpoints

**Status:** Active (Goal 47, backend v0.27.0)
**Section:** §47 (post-§37 follow-up)

## Overview

The hnotes backend uses a per-IP rate limiter to protect the pincode-based
authentication endpoints from brute-force attacks. The limiter is a
simple in-memory counter whose lockouts get longer each time.

| Setting                             | Default | Config field                 | Env var                             |
| ----------------------------------- | ------- | ---------------------------- | ----------------------------------- |
| Max failed attempts before lockout  | 5       | `rate_limit_max_attempts`    | `HNOTES_RATE_LIMIT_MAX_ATTEMPTS`    |
| First lockout (seconds)             | 30      | `rate_limit_lockout_seconds` | `HNOTES_RATE_LIMIT_LOCKOUT_SECONDS` |
| Trusted reverse proxies (CIDR list) | `[]`    | `trusted_proxies`            | `HNOTES_TRUSTED_PROXIES`            |

## Endpoints affected

The rate limiter is wired into three endpoints:

| Method | Path                          | When rate-limited                                           |
| ------ | ----------------------------- | ----------------------------------------------------------- |
| `POST` | `/api/v1/auth/setup`          | Only when the pincode is **not yet set** (first-time setup) |
| `POST` | `/api/v1/auth/login`          | Always                                                      |
| `POST` | `/api/v1/auth/change-pincode` | Always                                                      |

`GET /api/v1/auth/status` and `POST /api/v1/auth/logout` are **not** rate-limited
(no secret to brute-force).

## Behavior

For each of the three rate-limited endpoints, the rate limiter increments a
per-IP counter on every call. Once the counter exceeds `max_attempts`,
the IP is locked out and all further attempts return
`429 Too Many Requests` with a `Retry-After` header until the window
expires.

Each lockout in a row lasts longer: 1, 2, 10, 30, then 120 times
`lockout_seconds`. With the default that is 30 s, 1 min, 5 min, 15 min, then
an hour each time. A successful sign-in, or a day without tries, starts over.
IPv6 addresses are counted per /64, since one visitor usually has a whole one.

- **Failed attempts count.** A wrong pincode on `login` or `change-pincode`
  counts toward the limit. The counter is **not** reset on failure.
- **Successful attempts reset.** A successful `login` or `change-pincode`
  clears the counter for that IP. A successful `setup` (first-time pin
  creation) also clears the counter.
- **Per-IP buckets.** Each IP has its own counter. A locked-out IP doesn't
  affect other IPs.
- **In-memory state.** The counter map is held in process memory and lost
  on server restart. This is acceptable for brute-force protection because
  an attacker can't restart the server. A
  persistent counter (e.g., SQLite) would be a future enhancement if
  multi-replica deployments are introduced.

## Response shape

### Successful authentication (200 / 201)

```http
HTTP/1.1 200 OK
Set-Cookie: hnotes_session=<token>; HttpOnly; SameSite=Lax; Path=/
Content-Type: application/json

{"ok": true}
```

### Locked out (429)

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 30
Content-Type: application/json

{
  "error": "Too many attempts. Please try again later.",
  "retry_after_seconds": 30
}
```

`Retry-After` is in seconds (integer). The `retry_after_seconds` field in
the JSON body is the same value for convenience; the frontend's
`parseLoginError` reads this field to drive the lock-screen countdown.

## Trusted reverse proxies

By default, the rate limiter keys on the immediate TCP peer (from
`ConnectInfo<SocketAddr>`). This is correct for direct connections, but
behind a reverse proxy (Vite dev server, nginx, Caddy, Cloudflare), all
requests share the proxy's IP — so the limiter would bucket every user
together.

To support proxied deployments, set `trusted_proxies` in `config.yaml`
(or `HNOTES_TRUSTED_PROXIES` env var) to a list of CIDR networks covering
the proxy's IP. When the immediate peer matches one of these CIDRs, the
limiter reads the visitor's address from `X-Forwarded-For` (falling back to
`X-Real-IP`) instead.

For the published images, see "Counting wrong tries per visitor" in
[install_server.md](install_server.md#counting-wrong-tries-per-visitor).

**Example** — Vite dev proxy on localhost:

```yaml
# config.yaml
trusted_proxies:
  - "127.0.0.1/32"
  - "::1/128"
```

**Example** — nginx on a private network:

```yaml
trusted_proxies:
  - "10.0.0.0/8"
  - "192.168.0.0/16"
```

**Security warning:** Do **not** add untrusted networks to `trusted_proxies`.
An attacker who can reach the backend through an untrusted IP could
spoof `X-Forwarded-For` to evade the rate limiter. The peer-trust check
is the load-bearing invariant: only set this to networks you control.

`X-Forwarded-For` may be a chain of IPs (`client, proxy1, proxy2`). Each proxy
adds the address it saw at the **end**, and a visitor can put anything at the
start, so the limiter reads from the right, skips trusted proxies, and takes the
first address that isn't one. If every address is trusted, it takes the leftmost.
Without a usable address it falls back to `X-Real-IP`, then to the peer IP.

## Auth endpoint reference

### `GET /api/v1/auth/status`

Returns whether a pincode is set and whether the current session is valid.

**Request body:** none

**Response (200):**

```json
{
  "pincode_set": true,
  "authenticated": true,
  "short_pin": false
}
```

`short_pin` is `true` when the PIN was set before 0.63, when 4 digits were enough.
It is only ever `true` for a signed-in session, so the lock screen gives nothing away.

### `POST /api/v1/auth/setup`

Sets the initial pincode. Only succeeds if no pincode is configured.
The first successful call creates a session cookie. Subsequent calls
return 400.

**Request body:**

```json
{ "pin": "correct horse battery" }
```

- `pin`: a PIN or password, 6–128 characters, no line breaks or control
  characters (see `auth::pincode::validate_pincode`).

**Response (201):** Sets the `hnotes_session` cookie, returns `{"ok": true}`.

**Errors:**

- `400 Bad Request` — pincode already set, or invalid pin format
- `429 Too Many Requests` — rate-limited (only when pincode is not yet set)

### `POST /api/v1/auth/login`

Verifies the pincode and creates a new session.

**Request body:**

```json
{ "pin": "correct horse battery", "remember": false }
```

- `pin`: the PIN or password. Its length isn't checked, so 4-digit PINs set
  before 0.63 keep working.
- `remember` (optional, default `false`): if `true`, the session cookie
  lasts `session_max_age_hours` (30 days by default). It is marked `Secure`
  only when the page was loaded over HTTPS (from the `Origin` header), since
  browsers drop a `Secure` cookie sent over plain HTTP

**Response (200):** Sets the `hnotes_session` cookie, returns `{"ok": true}`.

**Errors:**

- `400 Bad Request` — pincode not set (server is in setup state)
- `401 Unauthorized` — wrong pincode
- `429 Too Many Requests` — rate-limited

### `POST /api/v1/auth/logout`

Ends the current session. Idempotent — succeeds even if no session exists.

**Request body:** none

**Response (200):** Clears the `hnotes_session` cookie, returns `{"ok": true}`.

### `POST /api/v1/auth/change-pincode`

Changes the PIN or password. Requires a valid session cookie. Saved secrets (the
AI key and git tokens) are encrypted again with the new one, and every other
session is ended. API keys keep working.

**Request body:**

```json
{ "current_pin": "482915", "new_pin": "correct horse battery" }
```

- `current_pin`: the existing pincode (verified server-side)
- `new_pin`: 6–128 characters, as for `setup`

**Response (200):**

```json
{ "ok": true }
```

**Errors:**

- `400 Bad Request` — invalid new pin, or pincode not set
- `401 Unauthorized` — invalid session, or wrong current pincode
- `429 Too Many Requests` — rate-limited

## Internal implementation notes

- `RateLimiter` (in `src/api/auth/rate_limit.rs`) is a `HashMap<IpAddr, RateLimitEntry>`
  behind a `Mutex`. Each entry tracks the attempts, the lockouts
  in a row, when the lock ends and the last try.
- `IpNet` (in `src/api/helpers.rs`) is a hand-rolled IPv4/IPv6 CIDR parser.
  It avoids pulling in the `ipnet` / `cidr` crates and works around the
  nightly-only status of `std::net::Ipv4Net` / `Ipv6Net`.
- `extract_client_ip` (in `src/api/helpers.rs`) is the canonical client-IP
  extractor. It takes the request headers, the peer socket address, and
  the trusted-proxy list, and returns the IP to use for rate-limit bucketing.
- The 429 response includes a `Retry-After: <seconds>` header per
  RFC 7231 §7.1.3.

## Future work

- **Persistent rate-limit state:** if the backend is ever run in
  multiple replicas, the in-memory limiter no longer works correctly
  (each replica has its own counter). A Redis- or SQLite-backed counter
  would fix this. Not needed for single-replica MVP.
- **Sliding window vs fixed window:** the current implementation uses a
  fixed window (counter resets to 0 when the lockout expires). A sliding
  window would be more accurate at preventing sustained low-rate attacks.
  Acceptable trade-off for MVP.

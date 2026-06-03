use crate::auth::{self, Permission};
use crate::api::state::AppState;
use crate::api::state::blocking;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::Method;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Instant;

// ── AuthInfo (carried in request extensions by middleware) ──

// ── AuthInfo (carried in request extensions by middleware) ──

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthSource {
    Session,
    ApiKey,
}

#[derive(Clone)]
#[allow(dead_code)]
pub struct AuthInfo {
    pub key_id: String,
    #[allow(dead_code)]
    pub permissions: Vec<Permission>,
    #[allow(dead_code)]
    pub source: AuthSource,
}

// ── Rate limiter ──
//
// Limits per IP are configured at construction time (see Settings in
// src/config.rs: rate_limit_max_attempts, rate_limit_lockout_seconds).

struct RateLimitEntry {
    attempts: u32,
    locked_until: Option<Instant>,
}

#[derive(Clone)]
pub struct RateLimiter {
    entries: Arc<Mutex<HashMap<IpAddr, RateLimitEntry>>>,
    max_attempts: u32,
    lockout_secs: u64,
}

impl RateLimiter {
    pub fn with_config(max_attempts: u32, lockout_secs: u64) -> Self {
        Self {
            entries: Arc::new(Mutex::new(HashMap::new())),
            max_attempts,
            lockout_secs,
        }
    }

    /// Increment the attempt counter for `ip` and report whether the caller
    /// is locked out.
    ///
    /// - `Ok(())` — under the threshold, the attempt is recorded.
    /// - `Err((attempts, retry_after_secs))` — `attempts` is the count that
    ///   tripped the lockout, `retry_after_secs` is how long until the
    ///   lockout window expires (caller should set `Retry-After` to this).
    ///
    /// Lockout triggers when the counter *exceeds* `max_attempts`. So with
    /// `max_attempts = 5`, the first 5 failed attempts return `Ok` and the
    /// 6th returns `Err`.
    pub fn check_and_incr(&self, ip: IpAddr) -> Result<(), (u32, u64)> {
        let mut entries = self.entries.lock().unwrap();
        let now = Instant::now();
        let entry = entries.entry(ip).or_insert(RateLimitEntry {
            attempts: 0,
            locked_until: None,
        });

        if let Some(locked_until) = entry.locked_until {
            if now < locked_until {
                let remaining = (locked_until - now).as_secs() + 1;
                return Err((entry.attempts, remaining));
            }
            entry.locked_until = None;
            entry.attempts = 0;
        }

        entry.attempts += 1;
        if entry.attempts > self.max_attempts {
            entry.locked_until = Some(now + std::time::Duration::from_secs(self.lockout_secs));
            let remaining = self.lockout_secs;
            Err((entry.attempts, remaining))
        } else {
            Ok(())
        }
    }

    /// Clear the rate-limit state for `ip`. Called after a successful auth
    /// so legitimate users aren't penalized by an early mistake.
    pub fn reset(&self, ip: &IpAddr) {
        let mut entries = self.entries.lock().unwrap();
        entries.remove(ip);
    }

    /// Test/diagnostic helper: number of distinct IPs currently tracked.
    /// Not used in production paths.
    #[allow(dead_code)]
    pub fn tracked_count(&self) -> usize {
        self.entries.lock().unwrap().len()
    }
}

// ── Request types ──

#[derive(Deserialize)]
pub struct SetupPincodeRequest {
    pub pin: String,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub pin: String,
    #[serde(default)]
    pub remember: bool,
}

#[derive(Deserialize)]
pub struct ChangePincodeRequest {
    pub current_pin: String,
    pub new_pin: String,
}

// ── Response types ──

#[derive(Serialize)]
pub struct AuthStatusResponse {
    pub pincode_set: bool,
    /// Whether the request carried a valid session cookie. Lets the frontend
    /// decide on mount whether to load the app or show the lock screen,
    /// without probing an authenticated endpoint (which races with login).
    pub authenticated: bool,
}

#[derive(Serialize)]
pub struct LoginResponse {
    pub ok: bool,
}

// ── Cookie constants ──

const SESSION_COOKIE_NAME: &str = "hnotes_session";

// ── Endpoint handlers ──

pub async fn auth_status(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
) -> impl IntoResponse {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pincode_set = blocking(move || auth::has_pincode_set(&root))
        .await
        .unwrap_or(false);

    // Validate the session cookie the same way the auth middleware does, so the
    // frontend gets a definitive "are you logged in?" answer on mount.
    let authenticated = match extract_session_token(&headers) {
        Some(token) => blocking(move || {
            let config = auth::load_sessions(&root2)?;
            Ok::<bool, io::Error>(auth::is_valid_session(&token, &config))
        })
        .await
        .map(|r| r.unwrap_or(false))
        .unwrap_or(false),
        None => false,
    };

    Json(AuthStatusResponse {
        pincode_set,
        authenticated,
    })
}

pub async fn setup_pincode(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: axum::http::HeaderMap,
    Json(req): Json<SetupPincodeRequest>,
) -> axum::response::Response {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pin = req.pin.clone();
    // Extra clone kept around so we can unlock the AiManager after the
    // pin is committed to disk. The `pin` binding gets moved into the
    // blocking closure below.
    let pin_for_unlock = req.pin.clone();
    let session_max_age = state.session_max_age_hours as i64;
    let client_ip =
        crate::api::helpers::extract_client_ip(&headers, peer, &state.trusted_proxies);

    // Rate-limit the first-time setup path. Once a pincode is set, subsequent
    // setup calls return 400 AlreadyExists immediately and are not
    // rate-limited (no secret to brute-force).
    if !auth::has_pincode_set(&root) {
        if let Err((_attempts, retry_after)) = state.rate_limiter.check_and_incr(client_ip) {
            return rate_limited_response(retry_after);
        }
    }

    match blocking(move || {
        if auth::has_pincode_set(&root) {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Pincode already set",
            ));
        }
        auth::set_pincode(&pin, &root)
    })
    .await
    {
        Ok(Ok(())) => {
            let remember = false;
            match blocking(move || {
                let session = auth::create_session(remember, session_max_age);
                let token = session.token.clone();
                auth::add_session(session, &root2)?;
                Ok::<String, io::Error>(token)
            })
            .await
            {
                Ok(Ok(token)) => {
                    // Setup succeeded — clear any lockout state for this IP.
                    state.rate_limiter.reset(&client_ip);
                    // Best-effort unlock of the AI key. First-run setup
                    // means there's no existing encrypted blob; this
                    // call just generates the encryption salt and
                    // caches the key for any subsequent update_config.
                    if let Err(e) = state.ai_manager.unlock(&pin_for_unlock).await {
                        tracing::warn!(error = %e, "AI manager unlock failed on setup");
                    }
                    let cookie = build_session_cookie(&token, remember);
                    (
                        StatusCode::CREATED,
                        [(SET_COOKIE, cookie)],
                        Json(LoginResponse { ok: true }),
                    )
                        .into_response()
                }
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": "Failed to create session" })),
                )
                    .into_response(),
            }
        }
        Ok(Err(e)) => match e.kind() {
            io::ErrorKind::AlreadyExists => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            io::ErrorKind::InvalidInput => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "Failed to set pincode" })),
            )
                .into_response(),
        },
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Failed to set pincode" })),
        )
            .into_response(),
    }
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: axum::http::HeaderMap,
    Json(req): Json<LoginRequest>,
) -> axum::response::Response {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pin = req.pin.clone();
    // Extra clone for unlocking the AiManager after the pin verifies.
    // The `pin` binding gets moved into the blocking verify closure.
    let pin_for_unlock = req.pin.clone();
    let remember = req.remember;
    let session_max_age = state.session_max_age_hours as i64;
    let client_ip =
        crate::api::helpers::extract_client_ip(&headers, peer, &state.trusted_proxies);

    // Rate-limit before doing the (expensive) Argon2id verify. The
    // verify is ~100ms; without this check an attacker can burn CPU
    // even on wrong pincodes and still not get rate-limited.
    if let Err((_attempts, retry_after)) = state.rate_limiter.check_and_incr(client_ip) {
        return rate_limited_response(retry_after);
    }

    match blocking(move || auth::verify_pincode(&pin, &root)).await {
        Ok(Ok(true)) => {
            match blocking(move || {
                let session = auth::create_session(remember, session_max_age);
                let token = session.token.clone();
                auth::add_session(session, &root2)?;
                Ok::<String, io::Error>(token)
            })
            .await
            {
                Ok(Ok(token)) => {
                    // Login succeeded — clear the lockout state for this IP.
                    state.rate_limiter.reset(&client_ip);
                    // Best-effort unlock of the AI key with the verified pin.
                    // Failures here (e.g. ai-config has an encrypted blob
                    // under a different pin from an out-of-band edit) are
                    // logged but never block login — the user can still
                    // access notes; only AI is unavailable until re-config.
                    if let Err(e) = state.ai_manager.unlock(&pin_for_unlock).await {
                        tracing::warn!(error = %e, "AI manager unlock failed on login");
                    }
                    let cookie = build_session_cookie(&token, remember);
                    (
                        StatusCode::OK,
                        [(SET_COOKIE, cookie)],
                        Json(LoginResponse { ok: true }),
                    )
                        .into_response()
                }
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": "Failed to create session" })),
                )
                    .into_response(),
            }
        }
        Ok(Ok(false)) => {
            // Wrong pincode — leave the attempt counter ticking.
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "Invalid pincode" })),
            )
                .into_response()
        }
        Ok(Err(e)) => match e.kind() {
            io::ErrorKind::NotFound => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Pincode not set" })),
            )
                .into_response(),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "Verification failed" })),
            )
                .into_response(),
        },
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Verification failed" })),
        )
            .into_response(),
    }
}

pub async fn logout(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
) -> axum::response::Response {
    if let Some(token) = extract_session_token(&headers) {
        let root = state.storage.root_dir().to_path_buf();
        let _ = blocking(move || auth::delete_session(&token, &root)).await;
    }
    let cookie = clear_session_cookie();
    (StatusCode::OK, [(SET_COOKIE, cookie)], Json(LoginResponse { ok: true })).into_response()
}

pub async fn change_pincode(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: axum::http::HeaderMap,
    Json(req): Json<ChangePincodeRequest>,
) -> axum::response::Response {
    let client_ip =
        crate::api::helpers::extract_client_ip(&headers, peer, &state.trusted_proxies);

    // Rate-limit before any work — both session lookup and pin verification
    // cost CPU/IO. An attacker shouldn't be able to make us re-hash argon2
    // on every request.
    if let Err((_attempts, retry_after)) = state.rate_limiter.check_and_incr(client_ip) {
        return rate_limited_response(retry_after);
    }

    if let Some(token) = extract_session_token(&headers) {
        let root = state.storage.root_dir().to_path_buf();
        match blocking(move || {
            let config = auth::load_sessions(&root)?;
            Ok::<bool, io::Error>(auth::is_valid_session(&token, &config))
        })
        .await
        {
            Ok(Ok(true)) => {}
            _ => {
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "Invalid session" })),
                )
                    .into_response();
            }
        }
    }

    let root = state.storage.root_dir().to_path_buf();
    let current = req.current_pin.clone();
    let new_pin = req.new_pin.clone();
    // Keep clones for the AI key rotation after the pin changes. The
    // `current`/`new_pin` bindings get moved into the blocking closure.
    let current_for_rotate = req.current_pin.clone();
    let new_for_rotate = req.new_pin.clone();

    match blocking(move || auth::change_pincode(&current, &new_pin, &root)).await {
        Ok(Ok(())) => {
            // Successful change — clear lockout state for this IP.
            state.rate_limiter.reset(&client_ip);
            // Re-encrypt the AI key under the new pin. There's a brief
            // cross-file inconsistency window: if this rotate write
            // fails after pincode.json was already updated, the next
            // login will derive the new pin's key but the on-disk
            // encrypted api_key is still under the old key — surface
            // as a warning at unlock time; user re-enters the api_key.
            if let Err(e) = state
                .ai_manager
                .rotate(&current_for_rotate, &new_for_rotate)
                .await
            {
                tracing::warn!(
                    error = %e,
                    "AI key rotation failed after pincode change; user may need to re-enter their API key"
                );
            }
            (
                StatusCode::OK,
                Json(serde_json::json!({ "ok": true })),
            )
                .into_response()
        }
        Ok(Err(e)) => match e.kind() {
            io::ErrorKind::PermissionDenied => (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            io::ErrorKind::InvalidInput => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            io::ErrorKind::NotFound => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Pincode not set" })),
            )
                .into_response(),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "Failed to change pincode" })),
            )
                .into_response(),
        },
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Failed to change pincode" })),
        )
            .into_response(),
    }
}

// ── Cookie helpers ──

fn build_session_cookie(token: &str, remember: bool) -> String {
    let max_age = if remember {
        "; Max-Age=2592000; Secure"
    } else {
        ""
    };
    format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/{}",
        SESSION_COOKIE_NAME,
        token,
        max_age
    )
}

fn clear_session_cookie() -> String {
    format!(
        "{}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
        SESSION_COOKIE_NAME
    )
}

fn extract_session_token(headers: &axum::http::HeaderMap) -> Option<String> {
    let cookie_header = headers.get(COOKIE)?.to_str().ok()?;
    for cookie in cookie_header.split(';') {
        let cookie = cookie.trim();
        if let Some(value) = cookie.strip_prefix(&format!("{}=", SESSION_COOKIE_NAME)) {
            return Some(value.to_string());
        }
    }
    None
}

// ── Middleware ──

pub async fn auth_middleware(
    axum::extract::State(state): axum::extract::State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();

    // Auth endpoints are always accessible (no auth needed for login/setup/status).
    // The middleware is attached to the `/api/v1` nested router, and Axum strips
    // the nest prefix before inner middleware sees the path — so we match the
    // post-strip path `/auth/`, not `/api/v1/auth/`. The previous prefix check
    // never matched any real request; /auth/* worked only because it fell
    // through to the (now-removed) localhost bypass.
    if path.starts_with("/auth/") {
        return next.run(req).await;
    }

    // Check session cookie first
    if let Some(token) = extract_session_token(req.headers()) {
        let root = state.storage.root_dir().to_path_buf();
        match blocking(move || {
            let config = auth::load_sessions(&root)?;
            Ok::<bool, io::Error>(auth::is_valid_session(&token, &config))
        })
        .await
        {
            Ok(Ok(true)) => {
                let info = AuthInfo {
                    key_id: String::new(),
                    permissions: vec![Permission::Admin],
                    source: AuthSource::Session,
                };
                let mut req = req;
                req.extensions_mut().insert(info);
                return next.run(req).await;
            }
            _ => {
                // Invalid session cookie — fall through to check Bearer/localhost
            }
        }
    }

    // Check Authorization: Bearer <key> header
    let auth_header = req
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());

    if let Some(header_val) = auth_header {
        let raw_key = match extract_bearer_token(header_val) {
            Some(key) => key,
            None => {
                return unauthorized_response("Invalid Authorization header format");
            }
        };

        let key_hash = auth::hash_key(raw_key);

        let keys_config = {
            let root = state.storage.root_dir().to_path_buf();
            match auth::load_api_keys(&root) {
                Ok(config) => config,
                Err(_) => {
                    return unauthorized_response("API key storage error");
                }
            }
        };

        match auth::find_key_by_hash(&keys_config.keys, &key_hash) {
            Some(key) => {
                if auth::is_key_expired(key) {
                    return unauthorized_response("API key has expired");
                }
                let info = AuthInfo {
                    key_id: key.id.clone(),
                    permissions: key.permissions.clone(),
                    source: AuthSource::ApiKey,
                };
                let mut req = req;
                req.extensions_mut().insert(info);
                next.run(req).await
            }
            None => unauthorized_response("Invalid API key"),
        }
    } else {
        // No session cookie, no Bearer key, no /auth/* exemption — reject.
        //
        // The previous IP-based localhost bypass was removed because any
        // reverse proxy (Vite dev server, nginx, Caddy, Cloudflare) makes
        // the backend see the proxy's IP as the peer, not the real client.
        // Trusting "loopback" then granted Admin to whoever the proxy was
        // forwarding for — including unauthenticated LAN/Internet callers.
        // Auth is now required regardless of peer IP: the in-app frontend
        // carries a session cookie after pincode login, external clients
        // carry a Bearer API key. ConnectInfo is unused.
        unauthorized_response("Authentication required")
    }
}

pub async fn permission_guard(req: Request, next: Next) -> Response {
    let auth_info = req.extensions().get::<AuthInfo>().cloned();
    if let Some(info) = auth_info {
        let method = req.method().clone();
        let required = method_to_permission(&method);
        if !require_permission(&info.permissions, required) {
            return forbidden_response(&format!(
                "Insufficient permissions: {} requires {:?}",
                method,
                required
            ));
        }
    }
    next.run(req).await
}

fn method_to_permission(method: &Method) -> Permission {
    match method {
        &Method::GET | &Method::HEAD | &Method::OPTIONS => Permission::Read,
        _ => Permission::Write,
    }
}

fn extract_bearer_token(header_val: &str) -> Option<&str> {
    let parts: Vec<&str> = header_val.splitn(2, ' ').collect();
    if parts.len() == 2 && parts[0].eq_ignore_ascii_case("Bearer") {
        let token = parts[1].trim();
        if !token.is_empty() {
            return Some(token);
        }
    }
    None
}

fn unauthorized_response(message: &str) -> Response {
    let body = axum::Json(serde_json::json!({ "error": message }));
    (
        StatusCode::UNAUTHORIZED,
        [(
            axum::http::header::WWW_AUTHENTICATE,
            "Bearer realm=\"hnotes\"".to_string(),
        )],
        body,
    )
        .into_response()
}

fn forbidden_response(message: &str) -> Response {
    (
        StatusCode::FORBIDDEN,
        axum::Json(serde_json::json!({ "error": message })),
    )
        .into_response()
}

/// 429 Too Many Requests with `Retry-After` header (seconds). Used by
/// `setup_pincode`, `login`, and `change_pincode` once an IP exceeds the
/// rate-limit threshold. The JSON body field is `retry_after_seconds`
/// (not `retry_after`) — the frontend `parseLoginError` reads
/// `retry_after_seconds` to drive its countdown, so the wire format
/// is part of the public contract.
fn rate_limited_response(retry_after_secs: u64) -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        [(
            axum::http::header::RETRY_AFTER,
            retry_after_secs.to_string(),
        )],
        axum::Json(serde_json::json!({
            "error": "Too many attempts. Please try again later.",
            "retry_after_seconds": retry_after_secs,
        })),
    )
        .into_response()
}

#[allow(dead_code)]
pub fn require_permission(permissions: &[Permission], required: Permission) -> bool {
    permissions.contains(&required) || permissions.contains(&Permission::Admin)
}

#[allow(dead_code)]
pub fn has_any_auth(extensions: &axum::http::Extensions) -> bool {
    extensions.get::<AuthInfo>().is_some()
}

#[allow(dead_code)]
pub fn get_auth_info(extensions: &axum::http::Extensions) -> Option<&AuthInfo> {
    extensions.get::<AuthInfo>()
}
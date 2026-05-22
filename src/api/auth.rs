use crate::auth::{self, Permission};
use crate::api::state::AppState;
use crate::api::state::blocking;
use axum::extract::State;
use axum::extract::Request;
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::Method;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Instant;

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
#[allow(dead_code)]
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

    #[allow(dead_code)]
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
        if entry.attempts >= self.max_attempts {
            entry.locked_until = Some(now + std::time::Duration::from_secs(self.lockout_secs));
            let remaining = self.lockout_secs;
            Err((entry.attempts, remaining))
        } else {
            Ok(())
        }
    }

    #[allow(dead_code)]
    pub fn reset(&self, ip: &IpAddr) {
        let mut entries = self.entries.lock().unwrap();
        entries.remove(ip);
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
    Json(req): Json<SetupPincodeRequest>,
) -> axum::response::Response {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pin = req.pin.clone();
    let session_max_age = state.session_max_age_hours as i64;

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
    Json(req): Json<LoginRequest>,
) -> axum::response::Response {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pin = req.pin.clone();
    let remember = req.remember;
    let session_max_age = state.session_max_age_hours as i64;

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
    headers: axum::http::HeaderMap,
    Json(req): Json<ChangePincodeRequest>,
) -> axum::response::Response {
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

    match blocking(move || auth::change_pincode(&current, &new_pin, &root)).await {
        Ok(Ok(())) => (
            StatusCode::OK,
            Json(serde_json::json!({ "ok": true })),
        )
            .into_response(),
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
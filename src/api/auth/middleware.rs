// Auth middleware: session-cookie OR Bearer-API-key check, plus the
// permission guard that runs *after* the middleware to map HTTP method
// to required permission (GET/HEAD/OPTIONS → Read, everything else →
// Write; Admin satisfies both).

use crate::api::state::{blocking, AppState};
use crate::auth::{self, Permission};
use axum::extract::{Request, State};
use axum::http::Method;
use axum::middleware::Next;
use axum::response::Response;
use std::io;

use super::cookies::extract_session_token;
use super::responses::{forbidden_response, unauthorized_response};
use super::types::AuthInfo;
use super::utils::require_permission;

pub async fn auth_middleware(
    State(state): State<AppState>,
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
                    permissions: vec![Permission::Admin],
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
                    permissions: key.permissions.clone(),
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
        let required = required_permission(&method, req.uri().path());
        if !require_permission(&info.permissions, required) {
            return forbidden_response(&format!(
                "Insufficient permissions: {} requires {:?}",
                method, required
            ));
        }
    }
    next.run(req).await
}

/// The permission a request needs. `/mcp` is a POST that only reads (§72;
/// its handler checks `Read` itself and holds no write tools), so it needs
/// `Read` like a GET.
fn required_permission(method: &Method, path: &str) -> Permission {
    if path == "/mcp" {
        return Permission::Read;
    }
    method_to_permission(method)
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

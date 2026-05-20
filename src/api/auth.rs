#[allow(unused_imports)]
use crate::auth::{self, Permission};
use crate::api::state::AppState;
use axum::{
    extract::Request,
    http::{Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};

#[derive(Clone)]
#[allow(dead_code)]
pub struct AuthInfo {
    #[allow(dead_code)]
    pub key_id: String,
    pub permissions: Vec<Permission>,
}

pub async fn api_key_middleware(
    axum::extract::State(state): axum::extract::State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    if !state.api_keys_enabled {
        return next.run(req).await;
    }

    let auth_header = req
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());

    match auth_header {
        None => next.run(req).await,
        Some(header_val) => {
            let raw_key = match extract_bearer_token(header_val) {
                Some(key) => key,
                None => {
                    return unauthorized_response("Invalid Authorization header format");
                }
            };

            let key_hash = auth::hash_key(raw_key);

            let keys_config = {
                let root = state.storage.root_dir();
                match auth::load_api_keys(root) {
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
                    };
                    let mut req = req;
                    req.extensions_mut().insert(info);
                    next.run(req).await
                }
                None => unauthorized_response("Invalid API key"),
            }
        }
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
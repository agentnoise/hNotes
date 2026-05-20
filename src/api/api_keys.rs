use crate::api::auth::{require_permission, AuthInfo};
use crate::api::error::AppError;
use crate::api::state::blocking;
use crate::api::AppState;
use crate::auth::{self, Permission};
use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    Extension,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::io;
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateApiKeyRequest {
    pub label: String,
    pub permissions: Vec<Permission>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<chrono::DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct CreateApiKeyResponse {
    pub id: String,
    pub key: String,
}

#[derive(Debug, Serialize)]
pub struct ApiKeySummary {
    pub id: String,
    pub label: String,
    pub key_prefix: String,
    pub permissions: Vec<Permission>,
    pub created_at: chrono::DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<chrono::DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct ListApiKeysResponse {
    pub keys: Vec<ApiKeySummary>,
}

fn forbidden_json(msg: &str) -> axum::response::Response {
    (
        StatusCode::FORBIDDEN,
        axum::Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

fn bad_request_json(msg: &str) -> axum::response::Response {
    (
        StatusCode::BAD_REQUEST,
        axum::Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

#[allow(clippy::result_large_err)]
fn check_admin_or_respond(auth: &Option<AuthInfo>) -> Result<(), axum::response::Response> {
    if let Some(ref info) = auth {
        if require_permission(&info.permissions, Permission::Admin) {
            Ok(())
        } else {
            Err(forbidden_json("Admin permission required"))
        }
    } else {
        // No Authorization header — request comes from the local trusted UI.
        // External API calls must present a valid Bearer token (middleware
        // inserts AuthInfo), so unauthenticated requests are safe to treat
        // as admin since they originate from the app itself.
        Ok(())
    }
}

pub async fn list_api_keys(
    State(state): State<AppState>,
    auth: Option<Extension<AuthInfo>>,
) -> axum::response::Response {
    if !state.api_keys_enabled {
        return forbidden_json("API keys are not enabled");
    }

    if let Err(resp) = check_admin_or_respond(&auth.map(|e| e.0)) {
        return resp;
    }

    match blocking(move || -> io::Result<ListApiKeysResponse> {
        let root = state.storage.root_dir();
        let config = auth::load_api_keys(root)?;
        let summaries: Vec<ApiKeySummary> = config
            .keys
            .into_iter()
            .map(|k| ApiKeySummary {
                id: k.id,
                label: k.label,
                key_prefix: k.key_prefix,
                permissions: k.permissions,
                created_at: k.created_at,
                expires_at: k.expires_at,
            })
            .collect();
        Ok(ListApiKeysResponse { keys: summaries })
    })
    .await
    {
        Ok(Ok(response)) => (StatusCode::OK, axum::Json(response)).into_response(),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn create_api_key(
    State(state): State<AppState>,
    auth: Option<Extension<AuthInfo>>,
    axum::Json(req): axum::Json<CreateApiKeyRequest>,
) -> axum::response::Response {
    if !state.api_keys_enabled {
        return forbidden_json("API keys are not enabled");
    }

    if let Err(resp) = check_admin_or_respond(&auth.map(|e| e.0)) {
        return resp;
    }

    if let Err(e) = auth::validate_label(&req.label) {
        return bad_request_json(&e.to_string());
    }

    if let Err(e) = auth::validate_permissions(&req.permissions) {
        return bad_request_json(&e.to_string());
    }

    let label = req.label.clone();
    let permissions = req.permissions.clone();
    let expires_at = req.expires_at;

    match blocking(move || -> io::Result<CreateApiKeyResponse> {
        let root = state.storage.root_dir();
        let mut config = auth::load_api_keys(root)?;

        let (raw_key, key_hash, key_prefix) = auth::generate_api_key();
        let id = Uuid::new_v4().to_string();

        let new_key = auth::ApiKey {
            id: id.clone(),
            label,
            key_hash,
            key_prefix,
            permissions,
            created_at: Utc::now(),
            expires_at,
        };

        config.keys.push(new_key);
        auth::save_api_keys(root, &config)?;

        Ok(CreateApiKeyResponse { id, key: raw_key })
    })
    .await
    {
        Ok(Ok(response)) => (StatusCode::CREATED, axum::Json(response)).into_response(),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn delete_api_key(
    State(state): State<AppState>,
    auth: Option<Extension<AuthInfo>>,
    axum::extract::Path(key_id): axum::extract::Path<String>,
) -> axum::response::Response {
    if !state.api_keys_enabled {
        return forbidden_json("API keys are not enabled");
    }

    if let Err(resp) = check_admin_or_respond(&auth.map(|e| e.0)) {
        return resp;
    }

    if let Err(e) = auth::validate_key_id(&key_id) {
        return bad_request_json(&e.to_string());
    }

    match blocking(move || -> io::Result<()> {
        let root = state.storage.root_dir();
        let mut config = auth::load_api_keys(root)?;

        let initial_len = config.keys.len();
        config.keys.retain(|k| k.id != key_id);

        if config.keys.len() == initial_len {
            return Err(io::Error::new(io::ErrorKind::NotFound, "API key not found"));
        }

        auth::save_api_keys(root, &config)?;
        Ok(())
    })
    .await
    {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(e)) => AppError::user(e, "API key not found".to_string()).into_response(),
        Err(e) => e.into_response(),
    }
}
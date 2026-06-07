use crate::api::auth::{require_permission, AuthInfo};
use crate::api::error::AppError;
use crate::api::state::blocking;
use crate::api::AppState;
use crate::auth::{self, Permission};
use axum::{extract::State, http::StatusCode, Extension, Json};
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

/// Verifies the caller has admin permission. Returns 401 if no auth info
/// reached the handler (middleware misconfiguration), 403 if authenticated
/// but lacking admin.
fn check_admin(auth: &Option<AuthInfo>) -> Result<(), AppError> {
    match auth {
        Some(info) => {
            if require_permission(&info.permissions, Permission::Admin) {
                Ok(())
            } else {
                Err(AppError::user(
                    io::Error::new(io::ErrorKind::PermissionDenied, "admin required"),
                    "Admin permission required".to_string(),
                ))
            }
        }
        None => Err(AppError::unauthorized("Authentication required")),
    }
}

pub async fn list_api_keys(
    State(state): State<AppState>,
    auth: Option<Extension<AuthInfo>>,
) -> Result<(StatusCode, Json<ListApiKeysResponse>), AppError> {
    check_admin(&auth.map(|e| e.0))?;

    let response = blocking(move || -> io::Result<ListApiKeysResponse> {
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
    .await??;

    Ok((StatusCode::OK, Json(response)))
}

pub async fn create_api_key(
    State(state): State<AppState>,
    auth: Option<Extension<AuthInfo>>,
    Json(req): Json<CreateApiKeyRequest>,
) -> Result<(StatusCode, Json<CreateApiKeyResponse>), AppError> {
    check_admin(&auth.map(|e| e.0))?;

    auth::validate_label(&req.label)?;
    auth::validate_permissions(&req.permissions)?;

    let label = req.label.clone();
    let permissions = req.permissions.clone();
    let expires_at = req.expires_at;

    let response = blocking(move || -> io::Result<CreateApiKeyResponse> {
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
    .await??;

    Ok((StatusCode::CREATED, Json(response)))
}

pub async fn delete_api_key(
    State(state): State<AppState>,
    auth: Option<Extension<AuthInfo>>,
    axum::extract::Path(key_id): axum::extract::Path<String>,
) -> Result<StatusCode, AppError> {
    check_admin(&auth.map(|e| e.0))?;
    auth::validate_key_id(&key_id)?;

    blocking(move || -> io::Result<()> {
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
    .await??;

    Ok(StatusCode::NO_CONTENT)
}

use crate::api::error::AppError;
use crate::api::state::AppState;
use crate::storage::types::Workspace;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Request body for creating a new workspace.
#[derive(Debug, Deserialize)]
pub struct CreateWorkspaceRequest {
    pub name: String,
    pub root_path: String,
    pub settings: Option<HashMap<String, String>>,
}

/// Request body for updating an existing workspace (partial).
#[derive(Debug, Deserialize)]
pub struct UpdateWorkspaceRequest {
    pub name: Option<String>,
    pub root_path: Option<String>,
    pub settings: Option<HashMap<String, String>>,
}

/// Request body for setting the active workspace.
#[derive(Debug, Deserialize)]
pub struct SetActiveWorkspaceRequest {
    pub workspace_id: String,
}

/// Full workspace response.
#[derive(Debug, Serialize)]
pub struct WorkspaceResponse {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub settings: HashMap<String, String>,
    pub created_at: u64,
}

/// Active workspace response.
#[derive(Debug, Serialize)]
pub struct ActiveWorkspaceResponse {
    pub workspace_id: Option<String>,
}

/// Validates that workspace name and root_path are non-empty and root_path
/// does not contain path traversal sequences.
fn validate_workspace_fields(name: Option<&str>, root_path: Option<&str>) -> Result<(), AppError> {
    if let Some(n) = name {
        if n.trim().is_empty() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace name cannot be empty",
                ),
                "Workspace name cannot be empty".to_string(),
            ));
        }
    }
    if let Some(p) = root_path {
        if p.trim().is_empty() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace root_path cannot be empty",
                ),
                "Workspace root_path cannot be empty".to_string(),
            ));
        }
        // Defense-in-depth: reject path traversal sequences in root_path
        if p.split(&['/', '\\']).any(|segment| segment == "..") {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace root_path cannot contain '..' path segments",
                ),
                "Workspace root_path cannot contain '..' path segments".to_string(),
            ));
        }
    }
    Ok(())
}

/// Converts a Workspace model to a WorkspaceResponse.
fn workspace_to_response(w: &Workspace) -> WorkspaceResponse {
    WorkspaceResponse {
        id: w.id.clone(),
        name: w.name.clone(),
        root_path: w.root_path.clone(),
        settings: w.settings.clone(),
        created_at: w.created_at,
    }
}

/// GET /api/v1/workspaces — List all workspaces.
///
/// Returns a JSON array of workspace objects.
pub async fn list_workspaces(
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkspaceResponse>>, AppError> {
    let config = state.workspace_manager.config().await;
    let workspaces: Vec<WorkspaceResponse> = config
        .workspaces
        .iter()
        .map(workspace_to_response)
        .collect();
    Ok(Json(workspaces))
}

/// GET /api/v1/workspaces/active — Get the currently active workspace preference.
///
/// Returns `{workspace_id: string}` when a preference is set, or 404 if none.
pub async fn get_active_workspace(
    State(state): State<AppState>,
) -> Result<Json<ActiveWorkspaceResponse>, AppError> {
    let active_id = state.workspace_manager.active_workspace_id().await;
    match active_id {
        Some(id) => Ok(Json(ActiveWorkspaceResponse {
            workspace_id: Some(id),
        })),
        None => Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "No active workspace set"),
            "No active workspace set".to_string(),
        )),
    }
}

/// POST /api/v1/workspaces — Create a new workspace.
///
/// Validates that name and root_path are non-empty and the name is unique
/// (case-insensitive). Returns 201 Created with the new workspace.
pub async fn create_workspace(
    State(state): State<AppState>,
    Json(body): Json<CreateWorkspaceRequest>,
) -> Result<(StatusCode, Json<WorkspaceResponse>), AppError> {
    validate_workspace_fields(Some(&body.name), Some(&body.root_path))?;

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let workspace = Workspace {
        id: uuid::Uuid::new_v4().to_string(),
        name: body.name.trim().to_string(),
        root_path: body.root_path.trim().to_string(),
        settings: body.settings.unwrap_or_default(),
        created_at: now,
    };

    state
        .workspace_manager
        .create_workspace(workspace.clone())
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::user(e, "A workspace with this name already exists".to_string())
            }
            _ => AppError::new(e),
        })?;

    Ok((StatusCode::CREATED, Json(workspace_to_response(&workspace))))
}

/// PUT /api/v1/workspaces/:id — Update an existing workspace (partial update).
///
/// Any of name, root_path, or settings may be provided.
/// Duplicate name check is performed atomically inside the write lock to
/// prevent TOCTOU races.
/// Returns 404 if the workspace does not exist.
pub async fn update_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<UpdateWorkspaceRequest>,
) -> Result<(StatusCode, Json<WorkspaceResponse>), AppError> {
    validate_workspace_fields(body.name.as_deref(), body.root_path.as_deref())?;

    let id_clone = id.clone();
    let found = state
        .workspace_manager
        .update_workspace(&id, body.name.as_deref(), |workspace| {
            if let Some(ref name) = body.name {
                workspace.name = name.trim().to_string();
            }
            if let Some(ref root_path) = body.root_path {
                workspace.root_path = root_path.trim().to_string();
            }
            if let Some(settings) = body.settings {
                workspace.settings = settings;
            }
        })
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::user(e, "A workspace with this name already exists".to_string())
            }
            _ => AppError::new(e),
        })?;

    if !found {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Workspace not found"),
            "Workspace not found".to_string(),
        ));
    }

    let config = state.workspace_manager.config().await;
    let workspace = config
        .workspaces
        .into_iter()
        .find(|w| w.id == id_clone)
        .unwrap();

    Ok((StatusCode::OK, Json(workspace_to_response(&workspace))))
}

/// DELETE /api/v1/workspaces/:id — Delete a workspace.
///
/// Returns 204 No Content on success, 404 if the workspace does not exist.
/// Does NOT delete files on disk.
pub async fn delete_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    let found = state.workspace_manager.delete_workspace(&id).await?;
    if !found {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Workspace not found"),
            "Workspace not found".to_string(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// PUT /api/v1/workspaces/active — Set the active workspace preference.
///
/// Body: `{workspace_id: string}`. Returns 204 No Content on success.
/// Returns 400 if workspace_id is empty or the workspace does not exist.
pub async fn set_active_workspace(
    State(state): State<AppState>,
    Json(body): Json<SetActiveWorkspaceRequest>,
) -> Result<StatusCode, AppError> {
    if body.workspace_id.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "workspace_id cannot be empty",
            ),
            "workspace_id cannot be empty".to_string(),
        ));
    }

    state
        .workspace_manager
        .set_active(body.workspace_id)
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::InvalidInput => {
                AppError::user(e, "Workspace not found".to_string())
            }
            _ => AppError::new(e),
        })?;

    Ok(StatusCode::NO_CONTENT)
}

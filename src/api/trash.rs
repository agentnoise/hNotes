use axum::{
    extract::{State, Json},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use crate::storage::TrashEntry;
use crate::tags::collect_md_contents;
use super::error::AppError;
use super::state::AppState;
use std::path::Path;

/// Request body for restoring a trashed item.
#[derive(Debug, Deserialize)]
pub struct RestoreRequest {
    /// The trash entry ID to restore.
    pub trash_id: String,
    /// Optional target path (if different from original).
    pub target_path: Option<String>,
}

/// Response body for trash restore.
#[derive(Debug, Serialize)]
pub struct RestoreResponse {
    /// The relative path where the item was restored.
    pub path: String,
}

/// GET /api/v1/trash - List all items in the trash.
pub async fn list_trash(
    State(state): State<AppState>,
) -> Result<Json<Vec<TrashEntry>>, AppError> {
    let entries = tokio::task::spawn_blocking(move || {
        state.storage.list_trash()
    })
    .await
    .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))??;

    Ok(Json(entries))
}

/// POST /api/v1/trash/restore - Restore an item from trash.
pub async fn restore_trash(
    State(state): State<AppState>,
    Json(body): Json<RestoreRequest>,
) -> Result<Json<RestoreResponse>, AppError> {
    let state_clone = state.clone();
    let restored_path = tokio::task::spawn_blocking(move || {
        state_clone.storage.restore_from_trash(&body.trash_id, body.target_path.as_deref())
    })
    .await
    .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))??;

    // Convert absolute filesystem path to relative path from root_dir
    let path_str = state.storage.relative_path(&restored_path);

    // Re-index tags for the restored item
    if Path::new(&path_str).extension().and_then(|s| s.to_str()) == Some("md") {
        // Single .md file: read content and update the tag index
        let content = tokio::task::spawn_blocking({
            let full_path = state.storage.root_dir.join(&path_str);
            move || std::fs::read_to_string(&full_path)
        })
        .await
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))??;
        let mut index = state.tag_index.write().await;
        index.update_note(&path_str, &content);
    } else {
        // Check if the restored item is a directory
        let full_restored_path = state.storage.root_dir.join(&path_str);
        let is_dir = tokio::task::spawn_blocking(move || {
            full_restored_path.is_dir()
        })
        .await
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;

        if is_dir {
            // Directory: recursively collect all .md files and re-index each
            let root_dir = state.storage.root_dir.clone();
            let dir_path = state.storage.root_dir.join(&path_str);
            let child_contents = tokio::task::spawn_blocking(move || {
                collect_md_contents(&dir_path, &root_dir)
            })
            .await
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))??;
            let mut index = state.tag_index.write().await;
            for (rel_path, content) in child_contents {
                index.update_note(&rel_path, &content);
            }
        }
        // If neither .md file nor directory, nothing to index
    }

    Ok(Json(RestoreResponse { path: path_str }))
}

/// DELETE /api/v1/trash/empty - Permanently delete all trash contents.
pub async fn empty_trash(
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    tokio::task::spawn_blocking(move || {
        state.storage.empty_trash()
    })
    .await
    .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))??;

    Ok(StatusCode::NO_CONTENT)
}


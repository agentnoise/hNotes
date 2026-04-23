use axum::{
    extract::State,
    Json,
};
use crate::storage::FileNode;
use super::error::AppError;
use super::state::AppState;

/// GET /api/v1/files - Returns the full folder/file tree.
pub async fn get_file_tree(
    State(state): State<AppState>,
) -> Result<Json<Vec<FileNode>>, AppError> {
    let tree = tokio::task::spawn_blocking(move || {
        state.storage.get_file_tree()
    })
    .await
    .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))??;
    
    Ok(Json(tree))
}

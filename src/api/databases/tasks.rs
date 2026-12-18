//! §71 follow-up: tick a task-database row done from Today and folder pages.

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::state::{blocking, AppState};
use crate::databases::task_rows::{self, StatusChange};
use axum::{
    extract::{Query, State},
    Json,
};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct SetTaskDoneRequest {
    /// The database file, e.g. `Projects/Lamp/task.hnotesdb` (extension optional).
    pub path: String,
    pub row_id: String,
    /// Tick (true) or open again (false). Ignored when `status` is given.
    #[serde(default = "yes")]
    pub done: bool,
    /// Set this status instead (an option of the status column), e.g. to undo.
    #[serde(default)]
    pub status: Option<String>,
}

fn yes() -> bool {
    true
}

/// POST /api/v1/database-tasks/done — set a task row's status to the done
/// option (or an open one, or a given one). Responds with the new and the
/// previous status, so the caller can offer an undo.
pub async fn set_task_done(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<SetTaskDoneRequest>,
) -> Result<Json<StatusChange>, AppError> {
    let path = body.path.trim().trim_start_matches('/');
    let path = path.strip_suffix(".hnotesdb").unwrap_or(path).to_string();
    super::path::validate_database_path(&path)?;
    super::path::validate_row_id(&body.row_id)?;
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let change = blocking(move || {
        task_rows::set_row_done(&root, &path, &body.row_id, body.done, body.status.as_deref())
    })
    .await?
    .map_err(|e| match e.kind() {
        std::io::ErrorKind::InvalidInput => {
            let msg = e.to_string();
            AppError::user(e, msg)
        }
        std::io::ErrorKind::NotFound => AppError::user(e, "That task no longer exists".to_string()),
        _ => AppError::new(e),
    })?;
    Ok(Json(change))
}

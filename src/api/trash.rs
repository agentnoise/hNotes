use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, tag_index_path, validate_root_path, WorkspaceQuery};
use super::state::AppState;
use crate::storage::TrashEntry;
use crate::tags::collect_md_contents;
use axum::{
    extract::{Json, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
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
///
/// Accepts optional `?root=` query parameter to filter entries to a specific workspace.
/// When `root` is provided, only entries whose `workspace_root` matches are returned.
/// When `root` is absent, all trash entries are returned (legacy behavior).
pub async fn list_trash(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<Vec<TrashEntry>>, AppError> {
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let storage = state.storage.clone();
    let entries = blocking(move || storage.list_trash()).await??;

    let root = query.root.as_deref().map(|r| r.trim()).unwrap_or("");
    let root = if root.is_empty() { None } else { Some(root) };

    let filtered = if let Some(root_str) = root {
        entries
            .into_iter()
            .filter(|e| e.workspace_root.as_deref() == Some(root_str))
            .collect()
    } else {
        entries
    };

    Ok(Json(filtered))
}

/// POST /api/v1/trash/restore - Restore an item from trash.
///
/// Accepts optional `?root=` query parameter for workspace scoping.
/// The `root` is used to resolve the effective workspace root for path
/// validation and tag index scoping. The actual restore destination is
/// determined by the trash entry's `workspace_root` (if present) or the
/// `?root=` parameter (if the entry has no workspace root).
pub async fn restore_trash(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<RestoreRequest>,
) -> Result<Json<RestoreResponse>, AppError> {
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let storage = state.storage.clone();
    let (restored_path, restore_base) =
        blocking(move || storage.restore_from_trash(&body.trash_id, body.target_path.as_deref()))
            .await??;

    let path_str = state.storage.relative_path_from(&restored_path, &restore_base);

    let index_root: Option<String> = if restore_base != state.storage.root_dir {
        Some(restore_base.to_string_lossy().into_owned())
    } else if effective_root != state.storage.root_dir {
        Some(effective_root.to_string_lossy().into_owned())
    } else {
        None
    };

    if Path::new(&path_str).extension().and_then(|s| s.to_str()) == Some(crate::storage::NOTE_EXT) {
        let full_path = restore_base.join(&path_str);
        let content = blocking(move || std::fs::read_to_string(&full_path))
            .await?
            .ok();
        let mut index = state.tag_index.write().await;
        if let Some(content) = content {
            let indexed_path = tag_index_path(&index_root, &path_str);
            index.update_note(&indexed_path, &content);
            // §80: a restored note is back in the workspace.
            state.plugin_runtime.dispatch_event(
                crate::plugins::runtime::PluginEvent::note("note.created", &path_str).with_content(content),
                Some(restore_base.clone()),
            );
        }
    } else {
        let full_restored_path = restore_base.join(&path_str);
        let is_dir = blocking(move || full_restored_path.is_dir()).await?;

        if is_dir {
            let dir_path = restore_base.join(&path_str);
            let base_for_contents = restore_base.clone();
            let child_contents =
                blocking(move || collect_md_contents(&dir_path, &base_for_contents)).await??;
            let mut index = state.tag_index.write().await;
            for (rel_path, content) in child_contents {
                let indexed_path = tag_index_path(&index_root, &rel_path);
                index.update_note(&indexed_path, &content);
            }
        }
    }

    Ok(Json(RestoreResponse { path: path_str }))
}

/// DELETE /api/v1/trash/empty - Permanently delete all trash contents.
///
/// Accepts optional `?root=` query parameter to only empty trash entries
/// belonging to a specific workspace. When `root` is provided, only entries
/// whose `workspace_root` matches are permanently deleted; entries from other
/// workspaces are preserved. When `root` is absent, all trash entries are
/// deleted (legacy behavior).
pub async fn empty_trash(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<StatusCode, AppError> {
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let root_owned = query
        .root
        .as_deref()
        .map(|r| r.trim())
        .filter(|r| !r.is_empty())
        .map(|r| r.to_owned());

    let storage = state.storage.clone();
    if let Some(root_str) = root_owned {
        // Workspace-scoped: only delete entries matching this workspace root
        blocking(move || storage.empty_trash_for_workspace(&root_str)).await??;
    } else {
        // Legacy: delete everything
        blocking(move || storage.empty_trash()).await??;
    }

    Ok(StatusCode::NO_CONTENT)
}
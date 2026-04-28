//! Batch operations API handlers.
//!
//! Provides endpoints for bulk file tree operations: batch trash and batch move.
//! Both endpoints follow a "best effort" model — they process all items and
//! report results, rather than failing fast on the first error.

use super::error::AppError;
use super::helpers::{join_root, validate_root_path};
use super::notes::validate_path;
use super::state::AppState;
use crate::tags::collect_md_contents;
use axum::extract::{Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};

/// Maximum number of paths allowed in a single batch request.
const BATCH_PATH_LIMIT: usize = 100;

/// Query parameters for batch endpoints (workspace root scoping).
#[derive(Debug, Deserialize, Default)]
pub struct BatchQuery {
    /// Optional workspace root path for workspace-scoped operations.
    pub root: Option<String>,
}

/// Request body for `POST /api/v1/batch/trash`.
#[derive(Debug, Deserialize)]
pub struct BatchTrashRequest {
    /// Array of paths to move to trash.
    pub paths: Vec<String>,
}

/// Response body for `POST /api/v1/batch/trash`.
#[derive(Debug, Serialize)]
pub struct BatchTrashResponse {
    /// Paths that were successfully moved to trash.
    pub succeeded: Vec<String>,
    /// Paths that could not be moved, with error descriptions.
    pub failed: Vec<BatchFailure>,
}

/// Request body for `POST /api/v1/batch/move`.
#[derive(Debug, Deserialize)]
pub struct BatchMoveRequest {
    /// Array of paths to move.
    pub paths: Vec<String>,
    /// Destination folder path.
    pub destination: String,
}

/// Response body for `POST /api/v1/batch/move`.
#[derive(Debug, Serialize)]
pub struct BatchMoveResponse {
    /// Paths that were successfully moved.
    pub succeeded: Vec<String>,
    /// Paths that could not be moved, with error descriptions.
    pub failed: Vec<BatchFailure>,
}

/// A single failure entry in a batch response.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct BatchFailure {
    /// The path that failed.
    pub path: String,
    /// Human-readable error message.
    pub error: String,
}

/// POST /api/v1/batch/trash — Move multiple items to trash.
///
/// For each path in the `paths` array, performs the same trash logic as
/// `DELETE /api/v1/notes/*path`. Returns 200 with succeeded/failed arrays.
/// Returns 400 if `paths` is empty or exceeds 100 items.
///
/// Respects the `?root=` query parameter for workspace scoping:
/// when provided, each path is prefixed with the root before processing.
pub async fn batch_trash(
    State(state): State<AppState>,
    Query(query): Query<BatchQuery>,
    Json(body): Json<BatchTrashRequest>,
) -> Result<Json<BatchTrashResponse>, AppError> {
    // Validate paths array
    if body.paths.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "paths array cannot be empty",
            ),
            "paths array cannot be empty".to_string(),
        ));
    }
    if body.paths.len() > BATCH_PATH_LIMIT {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("paths array exceeds limit of {}", BATCH_PATH_LIMIT),
            ),
            format!("paths array exceeds limit of {}", BATCH_PATH_LIMIT),
        ));
    }

    // Validate each path in the batch array
    for path in &body.paths {
        validate_path(path)?;
    }

    // Validate and determine workspace root prefix (if any)
    let root_prefix = match &query.root {
        Some(r) if !r.trim().is_empty() => {
            validate_root_path(r)?;
            let trimmed = r.trim().to_string();
            Some(trimmed)
        }
        _ => None,
    };

    let mut succeeded: Vec<String> = Vec::new();
    let mut failed: Vec<BatchFailure> = Vec::new();

    // Process each path individually (best effort)
    for path in body.paths {
        // Apply workspace root prefix
        let full_path = match &root_prefix {
            Some(root) => join_root(root, &path),
            None => path.clone(),
        };

        let tag_index = state.tag_index.clone();
        let path_for_tags = full_path.clone();
        let state_clone = state.clone();

        let result =
            tokio::task::spawn_blocking(move || state_clone.storage.move_to_trash(&full_path))
                .await
                .map_err(|e| std::io::Error::other(e.to_string()))?;

        match result {
            Ok(entry) => {
                // Update tag index
                let mut index = tag_index.write().await;
                if entry.is_dir {
                    index.remove_prefix(&path_for_tags);
                } else {
                    index.remove_path(&path_for_tags);
                }
                succeeded.push(path);
            }
            Err(e) => {
                let message = match e.kind() {
                    std::io::ErrorKind::NotFound => "Not found".to_string(),
                    std::io::ErrorKind::PermissionDenied => "Permission denied".to_string(),
                    std::io::ErrorKind::AlreadyExists => "Already exists".to_string(),
                    _ => e.to_string(),
                };
                failed.push(BatchFailure {
                    path,
                    error: message,
                });
            }
        }
    }

    Ok(Json(BatchTrashResponse { succeeded, failed }))
}

/// POST /api/v1/batch/move — Move multiple items to a destination folder.
///
/// For each path in the `paths` array, moves the item into the destination
/// folder. Validates that the destination exists and is a directory before
/// processing. Prevents circular moves (moving a folder into itself or a
/// descendant). Returns 200 with succeeded/failed arrays. Returns 400 if
/// `paths` is empty, exceeds 100 items, or `destination` is invalid.
///
/// Respects the `?root=` query parameter for workspace scoping.
pub async fn batch_move(
    State(state): State<AppState>,
    Query(query): Query<BatchQuery>,
    Json(body): Json<BatchMoveRequest>,
) -> Result<Json<BatchMoveResponse>, AppError> {
    // Validate paths array
    if body.paths.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "paths array cannot be empty",
            ),
            "paths array cannot be empty".to_string(),
        ));
    }
    if body.paths.len() > BATCH_PATH_LIMIT {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("paths array exceeds limit of {}", BATCH_PATH_LIMIT),
            ),
            format!("paths array exceeds limit of {}", BATCH_PATH_LIMIT),
        ));
    }
    // Validate destination is non-empty
    if body.destination.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "destination cannot be empty",
            ),
            "destination cannot be empty".to_string(),
        ));
    }

    // Validate each path in the batch array
    for path in &body.paths {
        validate_path(path)?;
    }

    // Validate and determine workspace root prefix (if any)
    let root_prefix = match &query.root {
        Some(r) if !r.trim().is_empty() => {
            validate_root_path(r)?;
            let trimmed = r.trim().to_string();
            Some(trimmed)
        }
        _ => None,
    };

    let destination = body.destination;
    let paths = body.paths;

    // Apply workspace root to destination
    let full_destination = match &root_prefix {
        Some(root) => join_root(root, &destination),
        None => destination,
    };

    // Validate that the destination exists and is a directory
    let state_clone = state.clone();
    let dest_for_validation = full_destination.clone();
    tokio::task::spawn_blocking(move || {
        use crate::storage::PathUtil;
        // First try to sanitize — if the path doesn't exist yet, sanitize_path
        // will validate against traversal but return the non-canonical path.
        // We then check existence and directoryness ourselves.
        let root_dir = &state_clone.storage.root_dir;
        let safe_path = PathUtil::sanitize_path(root_dir, &dest_for_validation)?;

        if !safe_path.exists() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Destination not found",
            ));
        }
        if !safe_path.is_dir() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Destination is not a directory",
            ));
        }
        Ok(())
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))??;

    let mut succeeded: Vec<String> = Vec::new();
    let mut failed: Vec<BatchFailure> = Vec::new();

    // Process each path individually (best effort)
    for path in paths {
        // Apply workspace root prefix
        let full_path = match &root_prefix {
            Some(root) => join_root(root, &path),
            None => path.clone(),
        };

        // Circular move prevention: check if moving this path into the destination
        // would create a circular reference (e.g., moving "folder" into "folder/sub")
        if is_circular_move(&full_path, &full_destination) {
            failed.push(BatchFailure {
                path,
                error: "Circular move: cannot move a folder into itself or a descendant"
                    .to_string(),
            });
            continue;
        }

        // Compute the new path: destination/filename
        let filename = std::path::Path::new(&full_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&full_path);
        let new_path = if full_destination.ends_with('/') {
            format!("{}{}", full_destination, filename)
        } else {
            format!("{}/{}", full_destination, filename)
        };

        let old_path_for_tags = full_path.clone();
        let new_path_owned = new_path.clone();
        let state_clone = state.clone();
        let tag_index = state.tag_index.clone();

        let result = tokio::task::spawn_blocking(move || {
            state_clone
                .storage
                .move_or_rename(&full_path, &new_path_owned)
        })
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;

        match result {
            Ok(new_abs_path) => {
                // Convert absolute path to relative path
                let relative_path = state.storage.relative_path(&new_abs_path);

                // Update tag index
                let is_dir = tokio::task::spawn_blocking({
                    let p = new_abs_path.clone();
                    move || p.is_dir()
                })
                .await
                .map_err(|e| std::io::Error::other(e.to_string()))?;

                if is_dir {
                    let root_dir = state.storage.root_dir.clone();
                    let new_abs_path_clone = new_abs_path.clone();
                    let child_contents = tokio::task::spawn_blocking(move || {
                        collect_md_contents(&new_abs_path_clone, &root_dir)
                    })
                    .await
                    .map_err(|e| std::io::Error::other(e.to_string()))??;

                    let mut index = tag_index.write().await;
                    index.remove_prefix(&old_path_for_tags);
                    for (rel_path, content) in child_contents {
                        index.update_note(&rel_path, &content);
                    }
                } else {
                    let content = tokio::task::spawn_blocking({
                        let full_path = state.storage.root_dir.join(&relative_path);
                        move || std::fs::read_to_string(&full_path)
                    })
                    .await
                    .map_err(|e| std::io::Error::other(e.to_string()))?
                    .ok();

                    let mut index = tag_index.write().await;
                    index.remove_path(&old_path_for_tags);
                    if let Some(content) = content {
                        index.update_note(&relative_path, &content);
                    }
                }

                succeeded.push(path);
            }
            Err(e) => {
                let message = match e.kind() {
                    std::io::ErrorKind::NotFound => "Not found".to_string(),
                    std::io::ErrorKind::PermissionDenied => "Permission denied".to_string(),
                    std::io::ErrorKind::AlreadyExists => {
                        "Already exists at destination".to_string()
                    }
                    std::io::ErrorKind::InvalidInput => "Invalid path".to_string(),
                    _ => e.to_string(),
                };
                failed.push(BatchFailure {
                    path,
                    error: message,
                });
            }
        }
    }

    Ok(Json(BatchMoveResponse { succeeded, failed }))
}

/// Checks whether moving `src` into `dst` would create a circular reference.
///
/// A circular move occurs when `dst` is `src` itself or a descendant of `src`.
/// For example, moving "folder" into "folder/sub" is circular.
fn is_circular_move(src: &str, dst: &str) -> bool {
    // Normalize paths: ensure no trailing slash for comparison
    let src_normalized = src.trim_end_matches('/');
    let dst_normalized = dst.trim_end_matches('/');

    // Moving to the same location is not circular per se, but it's a no-op
    // that rename_exclusive would fail on (AlreadyExists). We don't flag it
    // as circular here — the storage layer will return the appropriate error.

    // Check if destination is within the source directory
    // e.g., src = "folder", dst = "folder/sub" → circular
    if dst_normalized.starts_with(src_normalized)
        && dst_normalized.len() > src_normalized.len()
        && dst_normalized.as_bytes().get(src_normalized.len()) == Some(&b'/')
    {
        return true;
    }

    // Check exact match
    if dst_normalized == src_normalized {
        return true;
    }

    false
}

#[cfg(test)]
mod unit_tests {
    use super::*;

    #[test]
    fn test_batch_failure_serialization() {
        let failure = BatchFailure {
            path: "missing.md".to_string(),
            error: "Not found".to_string(),
        };
        let json = serde_json::to_string(&failure).unwrap();
        assert!(json.contains("missing.md"));
        assert!(json.contains("Not found"));

        // Deserialize back
        let deserialized: BatchFailure = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized, failure);
    }

    #[test]
    fn test_batch_trash_response_serialization() {
        let response = BatchTrashResponse {
            succeeded: vec!["a.md".to_string(), "b.md".to_string()],
            failed: vec![BatchFailure {
                path: "c.md".to_string(),
                error: "Not found".to_string(),
            }],
        };
        let json = serde_json::to_string(&response).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["succeeded"].as_array().unwrap().len(), 2);
        assert_eq!(parsed["failed"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn test_batch_move_response_serialization() {
        let response = BatchMoveResponse {
            succeeded: vec!["a.md".to_string()],
            failed: vec![],
        };
        let json = serde_json::to_string(&response).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["succeeded"].as_array().unwrap().len(), 1);
        assert_eq!(parsed["failed"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn test_is_circular_move_self() {
        assert!(is_circular_move("folder", "folder"));
        assert!(is_circular_move("folder", "folder/"));
    }

    #[test]
    fn test_is_circular_move_descendant() {
        assert!(is_circular_move("folder", "folder/sub"));
        assert!(is_circular_move("folder", "folder/sub/deep"));
    }

    #[test]
    fn test_is_circular_move_not_circular() {
        assert!(!is_circular_move("folder", "other-folder"));
        assert!(!is_circular_move("folder", "other-folder/sub"));
        assert!(!is_circular_move("a.md", "target"));
    }

    #[test]
    fn test_is_circular_move_partial_name_not_circular() {
        // "folder-extra" should not be treated as inside "folder"
        assert!(!is_circular_move("folder", "folder-extra"));
    }

    #[test]
    fn test_is_circular_move_trailing_slash() {
        assert!(is_circular_move("folder/", "folder/sub"));
        assert!(is_circular_move("folder", "folder/sub/"));
    }
}

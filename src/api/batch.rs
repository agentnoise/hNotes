//! Batch operations API handlers.
//!
//! Provides endpoints for bulk file tree operations: batch trash and batch move.
//! Both endpoints follow a "best effort" model — they process all items and
//! report results, rather than failing fast on the first error.

use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::state::AppState;
use axum::extract::{Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};

/// Maximum number of paths allowed in a single batch request.
const BATCH_PATH_LIMIT: usize = 100;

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
    /// Notes and databases whose links were pointed at the new paths.
    pub links_updated: Vec<String>,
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
/// Supports workspace scoping via `?root=` query parameter.
pub async fn batch_trash(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<BatchTrashRequest>,
) -> Result<Json<BatchTrashResponse>, AppError> {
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

    for path in &body.paths {
        validate_path(path)?;
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let mut succeeded: Vec<String> = Vec::new();
    let mut failed: Vec<BatchFailure> = Vec::new();

    for path in body.paths {
        match super::notes::trash_item(&state, &query.root, &root_dir, path.clone()).await {
            Ok(_) => succeeded.push(path),
            Err(e) => {
                let message = match e.error.kind() {
                    std::io::ErrorKind::NotFound => "Not found".to_string(),
                    std::io::ErrorKind::PermissionDenied => "Permission denied".to_string(),
                    std::io::ErrorKind::AlreadyExists => "Already exists".to_string(),
                    _ => "Internal error".to_string(),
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
/// Supports workspace scoping via `?root=` query parameter.
pub async fn batch_move(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<BatchMoveRequest>,
) -> Result<Json<BatchMoveResponse>, AppError> {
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
    if body.destination.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "destination cannot be empty",
            ),
            "destination cannot be empty".to_string(),
        ));
    }

    for path in &body.paths {
        validate_path(path)?;
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let destination = body.destination;
    let paths = body.paths;

    // Validate destination exists under the resolved root
    let dest_for_validation = destination.clone();
    let root_for_validation = root_dir.clone();
    blocking(move || {
        let safe_path =
            crate::storage::PathUtil::sanitize_path(&root_for_validation, &dest_for_validation)?;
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
    .await??;

    let mut succeeded: Vec<String> = Vec::new();
    let mut failed: Vec<BatchFailure> = Vec::new();

    let before = super::link_updates::snapshot(&state, &root_dir).await;
    let mut moves = Vec::new();

    for path in paths {
        if is_circular_move(&path, &destination) {
            failed.push(BatchFailure {
                path,
                error: "Circular move: cannot move a folder into itself or a descendant"
                    .to_string(),
            });
            continue;
        }

        let filename = std::path::Path::new(&path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&path);
        let new_path = format!("{}/{}", destination.trim_end_matches('/'), filename);

        match super::notes::move_item(&state, &query.root, &root_dir, path.clone(), new_path).await
        {
            Ok(new_path) => {
                moves.push((path.clone(), new_path));
                succeeded.push(path);
            }
            Err(e) => {
                let message = match e.error.kind() {
                    std::io::ErrorKind::NotFound => "Not found".to_string(),
                    std::io::ErrorKind::PermissionDenied => "Permission denied".to_string(),
                    std::io::ErrorKind::AlreadyExists => {
                        "Already exists at destination".to_string()
                    }
                    std::io::ErrorKind::InvalidInput => "Invalid path".to_string(),
                    _ => "Internal error".to_string(),
                };
                failed.push(BatchFailure {
                    path,
                    error: message,
                });
            }
        }
    }

    let links_updated =
        super::link_updates::update_links(&state, &query.root, &root_dir, before, moves).await;
    Ok(Json(BatchMoveResponse { succeeded, failed, links_updated }))
}

/// Checks whether moving `src` into `dst` would create a circular reference.
///
/// A circular move occurs when `dst` is `src` itself or a descendant of `src`.
/// For example, moving "folder" into "folder/sub" is circular.
///
/// **Note**: This is a lexical best-effort check that uses string matching.
/// It does not resolve `..` segments or handle symlinks. The subsequent
/// `sanitize_path` call in the storage layer catches actual path traversal.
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
            links_updated: vec![],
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

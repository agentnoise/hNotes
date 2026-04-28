//! Batch operations API handlers.
//!
//! Provides endpoints for bulk file tree operations: batch trash and batch move.
//! Both endpoints follow a "best effort" model — they process all items and
//! report results, rather than failing fast on the first error.

use super::blocking;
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

        let storage = state.storage.clone();
        let tag_index = state.tag_index.clone();
        let path_for_tags = full_path.clone();

        let result = blocking(move || storage.move_to_trash(&full_path)).await?;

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
    let storage = state.storage.clone();
    let dest_for_validation = full_destination.clone();
    blocking(move || {
        use crate::storage::PathUtil;
        let root_dir = &storage.root_dir;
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
    .await??;

    let mut succeeded: Vec<String> = Vec::new();
    let mut failed: Vec<BatchFailure> = Vec::new();

    // Pre-compute move mappings and filter circular moves
    let mut move_jobs: Vec<(String, String, String)> = Vec::new(); // (original_path, full_src, full_dst)
    for path in paths {
        let full_path = match &root_prefix {
            Some(root) => join_root(root, &path),
            None => path.clone(),
        };

        if is_circular_move(&full_path, &full_destination) {
            failed.push(BatchFailure {
                path,
                error: "Circular move: cannot move a folder into itself or a descendant"
                    .to_string(),
            });
            continue;
        }

        let filename = std::path::Path::new(&full_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&full_path);
        let new_path = if full_destination.ends_with('/') {
            format!("{}{}", full_destination, filename)
        } else {
            format!("{}/{}", full_destination, filename)
        };

        move_jobs.push((path, full_path, new_path));
    }

    // Execute all moves in a single blocking call
    let storage = state.storage.clone();
    let jobs_clone = move_jobs.clone();
    let move_results: Vec<(String, Result<std::path::PathBuf, std::io::Error>)> =
        blocking(move || {
            let mut results = Vec::new();
            for (original_path, full_src, full_dst) in jobs_clone {
                let result = storage.move_or_rename(&full_src, &full_dst);
                results.push((original_path, result));
            }
            results
        })
        .await?;

    // Update tag index for all successful moves
    let mut tag_updates_needed: Vec<(String, std::path::PathBuf, bool)> = Vec::new();
    for (original_path, result) in move_results {
        match result {
            Ok(new_abs_path) => {
                let is_dir = new_abs_path.is_dir();
                tag_updates_needed.push((original_path.clone(), new_abs_path, is_dir));
                succeeded.push(original_path);
            }
            Err(e) => {
                let message = match e.kind() {
                    std::io::ErrorKind::NotFound => "Not found".to_string(),
                    std::io::ErrorKind::PermissionDenied => "Permission denied".to_string(),
                    std::io::ErrorKind::AlreadyExists => {
                        "Already exists at destination".to_string()
                    }
                    std::io::ErrorKind::InvalidInput => "Invalid path".to_string(),
                    _ => "Internal error".to_string(),
                };
                failed.push(BatchFailure {
                    path: original_path,
                    error: message,
                });
            }
        }
    }

    // Collect tag index data in a single blocking call (before acquiring async lock)
    let storage = state.storage.clone();
    let tag_updates_clone = tag_updates_needed.clone();
    #[allow(clippy::type_complexity)]
    let tag_data: Vec<(String, Option<Vec<(String, String)>>)> = blocking(move || {
        let mut data = Vec::new();
        for (_original_path, new_abs_path, is_dir) in &tag_updates_clone {
            let relative_path = storage.relative_path(new_abs_path);
            if *is_dir {
                let root_dir = storage.root_dir.clone();
                let children = collect_md_contents(new_abs_path, &root_dir).unwrap_or_default();
                data.push((relative_path, Some(children)));
            } else {
                let full_note_path = storage.root_dir.join(&relative_path);
                if let Ok(content) = std::fs::read_to_string(&full_note_path) {
                    data.push((relative_path.clone(), Some(vec![(relative_path, content)])));
                } else {
                    data.push((relative_path, None));
                }
            }
        }
        data
    })
    .await?;

    // Apply tag index updates under write lock
    let mut index = state.tag_index.write().await;
    for (i, (original_path, _, is_dir)) in tag_updates_needed.iter().enumerate() {
        // Find old full path for removal
        let old_full_path = move_jobs
            .iter()
            .find(|(p, _, _)| p == original_path)
            .map(|(_, src, _)| src.clone())
            .unwrap_or_default();

        if *is_dir {
            index.remove_prefix(&old_full_path);
        } else {
            index.remove_path(&old_full_path);
        }

        let (_relative_path, children_opt) = &tag_data[i];
        if let Some(children) = children_opt {
            for (rel_path, content) in children {
                index.update_note(rel_path, content);
            }
        }
    }

    Ok(Json(BatchMoveResponse { succeeded, failed }))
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

/// Import handler for bulk file uploads into the workspace.
///
/// Provides `POST /api/v1/notes/import` — accepts a multipart form with
/// a `target_path` text field and one or more file parts, each containing
/// a relative path as its filename. Files are written under the target
/// folder, creating intermediate directories as needed. Name collisions
/// are resolved by auto-suffixing with `-2`, `-3`, etc.
///
/// Supports workspace scoping via the `?root=` query parameter.
use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::state::AppState;
use axum::{
    extract::{Multipart, Query, State},
    http::StatusCode,
    Json,
};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Response body for the import endpoint.
#[derive(Debug, Serialize)]
pub struct ImportResponse {
    /// Files that were successfully imported.
    pub imported: Vec<ImportEntry>,
    /// Files that failed to import, with error messages.
    pub failed: Vec<ImportFailure>,
}

/// A single successfully imported file entry.
#[derive(Debug, Serialize)]
pub struct ImportEntry {
    /// The original relative path as provided in the multipart file's filename.
    pub original: String,
    /// The actual relative path after collision resolution (within the workspace root).
    pub actual: String,
}

/// A single failed import entry.
#[derive(Debug, Serialize)]
pub struct ImportFailure {
    /// The original relative path as provided in the multipart file's filename.
    pub original: String,
    /// A user-facing error message explaining why the import failed.
    pub error: String,
}

/// POST /api/v1/notes/import - Import files into the workspace.
///
/// Accepts a multipart form with:
/// - `target_path` (text field, required): the folder path under which files are placed.
/// - One or more file parts, each with a filename representing its relative path.
///
/// Files are written under `{target_path}/{relative_path}`, creating intermediate
/// directories as needed. Name collisions are resolved by auto-suffixing the
/// filename stem with `-2`, `-3`, etc. (e.g., `note.md` → `note-2.md`).
///
/// Returns a JSON response listing imported and failed files.
///
/// Supports workspace scoping via the `?root=` query parameter.
/// Returns 404 if the target_path does not exist or is not a directory.
/// Returns 400 for path traversal attempts, empty filenames, or invalid paths.
pub async fn import_notes(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<ImportResponse>), AppError> {
    // Collect all fields: one text field (target_path) + file parts
    let mut target_path: Option<String> = None;
    let mut file_parts: Vec<(String, Vec<u8>)> = Vec::new(); // (relative_path, data)

    while let Some(field) = multipart.next_field().await.map_err(|e| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()),
            "Failed to parse multipart form".to_string(),
        )
    })? {
        let field_name = field.name().unwrap_or("").to_string();

        if field_name == "target_path" {
            let text = field.text().await.map_err(|e| {
                AppError::user(
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()),
                    "Failed to read target_path field".to_string(),
                )
            })?;
            target_path = Some(text.trim().to_string());
        } else {
            // It's a file part — the filename is the relative path
            let filename = field
                .file_name()
                .map(|s| s.to_string())
                .unwrap_or_default();

            // Skip parts with no filename
            if filename.is_empty() {
                continue;
            }

            let data = field.bytes().await.map_err(|e| {
                AppError::user(
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()),
                    "Failed to read file data".to_string(),
                )
            })?;

            // Accept even empty files (but skip if data is zero-length and
            // this was likely not intentional)
            file_parts.push((filename, data.to_vec()));
        }
    }

    // Validate target_path is present
    let target_path = target_path.unwrap_or_default();
    if target_path.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "target_path is required",
            ),
            "target_path is required".to_string(),
        ));
    }

    // Reject if no files were provided
    if file_parts.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "No files to import",
            ),
            "No files to import".to_string(),
        ));
    }

    // Validate the target path for security
    validate_path(&target_path)?;

    // Resolve the effective root for workspace scoping
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    // Verify target_path exists and is a directory — run in blocking context
    // for consistent filesystem access
    let target_path_clone = target_path.clone();
    let root_clone = root_dir.clone();
    let (target_exists, target_is_dir) = blocking(move || {
        let target_abs = crate::storage::PathUtil::sanitize_path(&root_clone, &target_path_clone)?;
        Ok::<(bool, bool), std::io::Error>((target_abs.exists(), target_abs.exists() && target_abs.is_dir()))
    }).await??;

    if !target_exists || !target_is_dir {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "Target folder not found",
            ),
            "Target folder not found".to_string(),
        ));
    }

    // Process each file in blocking tasks
    let mut imported = Vec::new();
    let mut failed = Vec::new();

    for (original_path, data) in file_parts {
        let root = root_dir.clone();
        let tp = target_path.clone();
        let op = original_path.clone();
        // §80: an imported markdown file is a new note.
        let note_text = original_path
            .to_lowercase()
            .ends_with(".md")
            .then(|| String::from_utf8(data.clone()).ok())
            .flatten();

        match blocking(move || {
            import_single_file(&root, &tp, &op, &data)
        }).await {
            Ok(Ok(actual_path)) => {
                if let Some(text) = note_text {
                    state.plugin_runtime.dispatch_event(
                        crate::plugins::runtime::PluginEvent::note("note.created", &actual_path.replace('\\', "/")).with_content(text),
                        Some(root_dir.clone()),
                    );
                }
                imported.push(ImportEntry {
                    original: original_path,
                    actual: actual_path.replace('\\', "/"),
                });
            }
            Ok(Err(app_err)) => {
                let error_msg = extract_error_message(&app_err);
                failed.push(ImportFailure {
                    original: original_path,
                    error: error_msg,
                });
            }
            Err(join_err) => {
                // The join error from the blocking task itself
                failed.push(ImportFailure {
                    original: original_path,
                    error: format!("Task panicked: {:?}", join_err),
                });
            }
        }
    }

    Ok((
        StatusCode::OK,
        Json(ImportResponse { imported, failed }),
    ))
}

/// Import a single file into the workspace under the given target folder.
///
/// Returns the actual relative path (from root_dir) of the written file,
/// after any collision resolution. Must be called from within a blocking
/// context since it performs synchronous I/O.
fn import_single_file(
    root_dir: &Path,
    target_path: &str,
    original_path: &str,
    data: &[u8],
) -> Result<String, AppError> {
    // Validate the original path before processing
    validate_path(original_path)?;

    // Sanitize and resolve the target base directory
    let target_abs = crate::storage::PathUtil::sanitize_path(root_dir, target_path)
        .map_err(|e| AppError::user(e, "Invalid target path".to_string()))?;

    // Build the destination path: target_abs / original_path
    let dest_path = target_abs.join(original_path);

    // Create intermediate directories if needed
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            AppError::new(std::io::Error::other(format!(
                "Failed to create directories: {}",
                e
            )))
        })?;
    }

    // Resolve name collisions by finding a unique name
    let final_path = resolve_collision_name(&dest_path)?;

    // Write the file atomically using create_new (TOCTOU-safe)
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&final_path)
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                AppError::user(e, format!("File already exists: {}", final_path.display()))
            } else {
                AppError::new(e)
            }
        })?;

    std::io::Write::write_all(&mut file, data).map_err(AppError::new)?;
    file.sync_all().map_err(AppError::new)?;

    // Compute the relative path from root_dir
    let relative = final_path
        .strip_prefix(root_dir)
        .map_err(|_| {
            AppError::new(std::io::Error::other("Failed to compute relative path"))
        })?
        .to_string_lossy()
        .to_string();

    Ok(relative)
}

/// Find a non-existing filename for a candidate path, resolving collisions
/// by appending `-2`, `-3`, etc. to the stem.
///
/// If the candidate path does not exist, returns it as-is. Otherwise,
/// appends incrementing numeric suffixes until a free name is found:
/// `note.md` → `note-2.md`, `note-2.md` → `note-3.md`, etc.
///
/// The caller is responsible for the actual file creation (using
/// `create_new(true)` for TOCTOU safety on the returned path).
fn resolve_collision_name(candidate: &Path) -> Result<PathBuf, AppError> {
    // No collision — return as-is
    if !candidate.exists() {
        return Ok(candidate.to_path_buf());
    }

    // Extract stem and extension
    let stem = candidate
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let ext = candidate
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");

    let parent = candidate.parent().unwrap_or(Path::new("."));

    // Try suffixes from -2 up to -1000
    for i in 2..=1000 {
        let suffixed_name = if ext.is_empty() {
            format!("{}-{}", stem, i)
        } else {
            format!("{}-{}.{}", stem, i, ext)
        };
        let suffixed_path = parent.join(&suffixed_name);

        if !suffixed_path.exists() {
            return Ok(suffixed_path);
        }
    }

    Err(AppError::new(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "Could not find a unique filename after 1000 attempts",
    )))
}

/// Extract a user-safe error message from an AppError for inclusion in
/// the `failed` response array.
fn extract_error_message(error: &AppError) -> String {
    match error.error.kind() {
        std::io::ErrorKind::NotFound => "Target folder not found".to_string(),
        std::io::ErrorKind::PermissionDenied => "Access denied".to_string(),
        std::io::ErrorKind::AlreadyExists => "Resource already exists".to_string(),
        std::io::ErrorKind::InvalidData | std::io::ErrorKind::InvalidInput => {
            error
                .message
                .clone()
                .unwrap_or_else(|| "Invalid request".to_string())
        }
        _ => "Internal server error".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_collision_name_no_collision() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("test.md");
        let result = resolve_collision_name(&path).unwrap();
        assert_eq!(result, path);
    }

    #[test]
    fn test_resolve_collision_name_with_suffix() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("note.md"), "existing").unwrap();
        std::fs::write(tmp.path().join("note-2.md"), "also existing").unwrap();

        let candidate = tmp.path().join("note.md");
        let result = resolve_collision_name(&candidate).unwrap();
        assert_eq!(result, tmp.path().join("note-3.md"));
    }

    #[test]
    fn test_resolve_collision_name_chain() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("file.md"), "1").unwrap();
        std::fs::write(tmp.path().join("file-2.md"), "2").unwrap();
        std::fs::write(tmp.path().join("file-3.md"), "3").unwrap();
        std::fs::write(tmp.path().join("file-4.md"), "4").unwrap();

        let candidate = tmp.path().join("file.md");
        let result = resolve_collision_name(&candidate).unwrap();
        assert_eq!(result, tmp.path().join("file-5.md"));
    }

    #[test]
    fn test_resolve_collision_name_no_extension() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("README"), "existing").unwrap();
        std::fs::write(tmp.path().join("README-2"), "also").unwrap();

        let candidate = tmp.path().join("README");
        let result = resolve_collision_name(&candidate).unwrap();
        assert_eq!(result, tmp.path().join("README-3"));
    }
}

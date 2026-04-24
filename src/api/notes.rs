use super::error::AppError;
use super::state::AppState;
use crate::storage::TrashEntry;
use crate::tags::collect_md_contents;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    Json,
};
use serde::{Deserialize, Serialize};

/// Request body for creating a new note or folder.
#[derive(Debug, Deserialize)]
pub struct CreateNoteRequest {
    /// The path for the new note or folder (relative to data root).
    pub path: String,
    /// Optional initial content for the note (ignored for folders).
    pub content: Option<String>,
    /// Whether to create a folder instead of a note.
    #[serde(default)]
    pub is_folder: bool,
}

/// Request body for updating a note.
#[derive(Debug, Deserialize)]
pub struct UpdateNoteRequest {
    /// The new content for the note.
    pub content: String,
    /// Optional epoch seconds timestamp for optimistic concurrency control.
    pub expected_modified: Option<u64>,
}

/// Request body for moving/renaming a note or folder.
#[derive(Debug, Deserialize)]
pub struct MoveRequest {
    /// The current path of the note or folder (relative to data root).
    pub old_path: String,
    /// The new path for the note or folder (relative to data root).
    pub new_path: String,
}

/// Response body for moving/renaming a note or folder.
#[derive(Debug, Serialize)]
pub struct MoveResponse {
    /// The relative path of the moved/renamed item.
    pub path: String,
}

/// Response body for creating a note or folder.
#[derive(Debug, Serialize)]
pub struct CreateNoteResponse {
    /// The relative path of the created note or folder.
    pub path: String,
}

/// Response body for updating a note.
#[derive(Debug, Serialize)]
pub struct UpdateNoteResponse {
    /// The relative path of the updated note.
    pub path: String,
    /// Modification time as Unix epoch seconds after the write.
    pub modified: u64,
}

/// Validates a note/path string for basic sanity.
/// Rejects empty paths, whitespace-only paths, and paths containing null bytes.
fn validate_path(path: &str) -> Result<(), AppError> {
    if path.is_empty() || path.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Path cannot be empty"),
            "Path cannot be empty".to_string(),
        ));
    }
    if path.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Path cannot contain null bytes",
            ),
            "Path cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

/// Validates note content for basic sanity.
/// Rejects content containing null bytes, which can cause issues with
/// markdown rendering and file storage.
fn validate_content(content: &str) -> Result<(), AppError> {
    if content.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Content cannot contain null bytes",
            ),
            "Content cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

/// Formats a SystemTime as an HTTP-date string per RFC 7232 §7.1.1.1.
/// Falls back to the epoch timestamp ("Thu, 01 Jan 1970 00:00:00 GMT") for
/// pre-epoch timestamps, using 0 rather than the current time.
fn format_http_date(time: std::time::SystemTime) -> String {
    let secs = time
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Use chrono for reliable RFC 7232 HTTP-date formatting
    let dt = chrono::DateTime::from_timestamp(secs as i64, 0)
        .unwrap_or_else(|| chrono::DateTime::from_timestamp(0, 0).unwrap());
    dt.format("%a, %d %b %Y %H:%M:%S GMT").to_string()
}

/// GET /api/v1/notes/*path - Read a note's content as a streaming markdown response.
///
///
/// **BREAKING CHANGE**: This endpoint changed from returning JSON to streaming
/// raw markdown with Content-Type text/markdown. API versioning (e.g. /api/v1/)
/// should be added in a future release to manage such changes gracefully.
///
/// Returns the note content with Content-Type: text/markdown; charset=utf-8,
/// X-Modified-Time header containing epoch seconds, Last-Modified header in
/// RFC 7232 HTTP-date format, and Content-Length header.
pub async fn get_note(
    State(state): State<AppState>,
    Path(path): Path<String>,
) -> Result<Response, AppError> {
    // Sanitize the path, validate the file exists, and open the file handle
    // all within the same synchronous call to eliminate the TOCTOU race window (C3).
    // The returned std::fs::File handle is then converted to tokio::fs::File
    // for async streaming — no second open() call is needed, which also
    // preserves proper error kinds (C4).
    let (std_file, modified, file_size) =
        tokio::task::spawn_blocking(move || state.storage.open_note(&path))
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))??;

    // Convert modification time to epoch seconds.
    // Use 0 as fallback for pre-epoch timestamps instead of current time (m13).
    let modified_secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Convert std::fs::File to tokio::fs::File for async streaming.
    let file = tokio::fs::File::from_std(std_file);

    // Convert to a streaming body using tokio_util::ReaderStream
    let stream = tokio_util::io::ReaderStream::new(file);
    let body = Body::from_stream(stream);

    // Build the response with appropriate headers
    let modified_str = modified_secs.to_string();
    let last_modified_str = format_http_date(modified);
    let content_length_str = file_size.to_string();
    let response = Response::builder()
        .status(StatusCode::OK)
        .header(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/markdown; charset=utf-8"),
        )
        .header("X-Modified-Time", modified_str)
        .header("Last-Modified", last_modified_str)
        .header(header::CONTENT_LENGTH, content_length_str)
        // Prevent browser/CDN caching — stale mtime causes false 409 conflicts
        .header(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))
        // Expose X-Modified-Time to JavaScript (required for cross-origin requests)
        .header(
            "Access-Control-Expose-Headers",
            HeaderValue::from_static("X-Modified-Time"),
        )
        .body(body)
        .expect("response builder with valid status and headers cannot fail");

    Ok(response)
}

/// POST /api/v1/notes - Create a new note or folder.
pub async fn create_note(
    State(state): State<AppState>,
    Json(body): Json<CreateNoteRequest>,
) -> Result<(StatusCode, Json<CreateNoteResponse>), AppError> {
    // P2-007: Validate the path before proceeding
    validate_path(&body.path)?;

    // Validate content does not contain null bytes (M1: consistent with update_note)
    if let Some(ref content) = body.content {
        validate_content(content)?;
    }

    let path_for_response = body.path.clone();
    let is_folder = body.is_folder;
    let content = body.content.unwrap_or_default();
    let path = body.path;
    let tag_index = state.tag_index.clone();

    if is_folder {
        tokio::task::spawn_blocking(move || state.storage.create_folder(&path))
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))??;
    } else {
        // P1-002: Non-atomic create+write can leave orphaned empty files.
        // If write_note fails after create_note, we attempt cleanup by
        // moving the orphaned file to trash. This is a best-effort cleanup;
        // if trash move also fails, the empty file remains (non-catastrophic).
        // A future improvement would add initial_content to StorageEngine::create_note
        // for true atomic create-with-content.
        let path_for_tag = path.clone();
        let content_for_tag = content.clone();
        tokio::task::spawn_blocking(move || -> std::io::Result<()> {
            state.storage.create_note(&path)?;
            if !content.is_empty() {
                if let Err(e) = state.storage.write_note(&path, &content, None) {
                    // Best-effort cleanup: move the orphaned empty file to trash
                    let _ = state.storage.move_to_trash(&path);
                    return Err(e);
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))??;

        // Update tag index with tags from the new note content
        if !content_for_tag.is_empty() {
            let mut index = tag_index.write().await;
            index.update_note(&path_for_tag, &content_for_tag);
        }
    }

    Ok((
        StatusCode::CREATED,
        Json(CreateNoteResponse {
            path: path_for_response,
        }),
    ))
}

/// PUT /api/v1/notes/*path - Update a note's content.
pub async fn update_note(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Json(body): Json<UpdateNoteRequest>,
) -> Result<Json<UpdateNoteResponse>, AppError> {
    // Validate content does not contain null bytes
    validate_content(&body.content)?;

    let path_for_response = path.clone();
    let expected_modified = body
        .expected_modified
        .map(|secs| std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(secs));
    let content = body.content;
    let content_for_tags = content.clone();
    let tag_index = state.tag_index.clone();
    let path_for_tags = path.clone();

    let modified = tokio::task::spawn_blocking(move || {
        let final_path = state
            .storage
            .write_note(&path, &content, expected_modified)?;
        // Read modification time after successful write
        let meta = std::fs::metadata(&final_path)?;
        let mtime = meta.modified()?;
        let epoch_secs = mtime
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Ok::<u64, std::io::Error>(epoch_secs)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))??;

    // Update tag index after successful write
    let mut index = tag_index.write().await;
    index.update_note(&path_for_tags, &content_for_tags);

    Ok(Json(UpdateNoteResponse {
        path: path_for_response,
        modified,
    }))
}

/// DELETE /api/v1/notes/*path - Move a note to trash.
pub async fn delete_note(
    State(state): State<AppState>,
    Path(path): Path<String>,
) -> Result<Json<TrashEntry>, AppError> {
    let tag_index = state.tag_index.clone();
    let path_for_tags = path.clone();

    let entry = tokio::task::spawn_blocking(move || state.storage.move_to_trash(&path))
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))??;

    // Remove note/directory from tag index after successful move to trash
    let mut index = tag_index.write().await;
    if entry.is_dir {
        // Directory: remove all child .md file paths from the index
        index.remove_prefix(&path_for_tags);
    } else {
        index.remove_path(&path_for_tags);
    }

    Ok(Json(entry))
}

/// PUT /api/v1/notes/move - Move or rename a note or folder.
pub async fn move_note(
    State(state): State<AppState>,
    Json(body): Json<MoveRequest>,
) -> Result<(StatusCode, Json<MoveResponse>), AppError> {
    // Validate both paths
    validate_path(&body.old_path)?;
    validate_path(&body.new_path)?;

    let old_path = body.old_path;
    let old_path_for_tags = old_path.clone();
    let new_path = body.new_path;
    let state_clone = state.clone();
    let tag_index = state.tag_index.clone();

    let new_abs_path = tokio::task::spawn_blocking(move || {
        state_clone.storage.move_or_rename(&old_path, &new_path)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))??;

    // Convert absolute path to relative path for response and tag index
    let relative_path = state.storage.relative_path(&new_abs_path);

    // Update tag index: handle both single files and directories
    // Read file/directory contents BEFORE acquiring the write lock to avoid blocking I/O under lock
    let new_abs_path_clone = new_abs_path.clone();
    let is_dir = tokio::task::spawn_blocking(move || new_abs_path_clone.is_dir())
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;

    if is_dir {
        // Directory move: collect all .md files at new location, remove old prefix, add new entries
        let root_dir = state.storage.root_dir.clone();
        let child_contents =
            tokio::task::spawn_blocking(move || collect_md_contents(&new_abs_path, &root_dir))
                .await
                .map_err(|e| std::io::Error::other(e.to_string()))??;

        let mut index = tag_index.write().await;
        index.remove_prefix(&old_path_for_tags);
        for (rel_path, content) in child_contents {
            index.update_note(&rel_path, &content);
        }
    } else {
        // Single file move: read content and update index
        let relative_path_clone = relative_path.clone();
        let content = tokio::task::spawn_blocking({
            let new_full_path = state.storage.root_dir.join(&relative_path_clone);
            move || std::fs::read_to_string(&new_full_path)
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

    Ok((
        StatusCode::OK,
        Json(MoveResponse {
            path: relative_path,
        }),
    ))
}

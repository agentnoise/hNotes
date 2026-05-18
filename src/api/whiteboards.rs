//! API handlers for `.whiteboard` files (Fabric.js freeform canvas).
//!
//! Whiteboards are first-class workspace objects stored as `.whiteboard`
//! JSON files directly in the workspace tree (not hidden in `.assets/`).
//! The content is the Fabric.js `canvas.toJSON()` serialization wrapped
//! with a top-level `{"kind":"whiteboard"}` marker so the backend can
//! validate the file type without parsing the Fabric object schema.
//!
//! File management (rename, move, trash, delete) reuses the existing note
//! CRUD endpoints since they operate on any path regardless of extension.
//!
//! Routes:
//! - `POST   /api/v1/whiteboards`        → create_whiteboard
//! - `GET    /api/v1/whiteboards/*path`  → get_whiteboard
//! - `PUT    /api/v1/whiteboards/*path`  → update_whiteboard
use super::blocking;
use super::canvas_files::{unique_canvas_path, validate_canvas_json, write_canvas_atomic, slug_from_name};
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::Response,
    Json,
};
use serde::{Deserialize, Serialize};
use std::io;

/// File extension for whiteboard files.
const WHITEBOARD_EXT: &str = "whiteboard";
/// Expected top-level `kind` discriminator inside a whiteboard JSON file.
const WHITEBOARD_KIND: &str = "whiteboard";
/// Empty whiteboard template — an empty Fabric.js canvas.
const EMPTY_WHITEBOARD: &str =
    r##"{"kind":"whiteboard","version":1,"fabric":{"objects":[],"background":"#ffffff"}}"##;

// ─── Request / Response types ─────────────────────────────────────────────────

/// Request body for POST /api/v1/whiteboards.
#[derive(Debug, Deserialize)]
pub struct CreateWhiteboardRequest {
    /// Human-readable name. Defaults to "Untitled Whiteboard".
    #[serde(default)]
    pub name: Option<String>,
    /// Folder path relative to workspace root. Defaults to root.
    #[serde(default)]
    pub parent_path: Option<String>,
}

/// Response from POST /api/v1/whiteboards.
#[derive(Debug, Serialize)]
pub struct CreateWhiteboardResponse {
    /// Relative path to the created file (e.g. "projects/my-whiteboard.whiteboard").
    pub path: String,
}

/// Request body for PUT /api/v1/whiteboards/*path.
#[derive(Debug, Deserialize)]
pub struct UpdateWhiteboardRequest {
    /// Raw whiteboard JSON string. Must parse as JSON with `kind:"whiteboard"`.
    pub data: String,
}

/// Query parameters shared by all whiteboard endpoints.
#[derive(Debug, Deserialize, Default)]
pub struct WhiteboardQuery {
    /// Optional workspace root for scoping.
    pub root: Option<String>,
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

/// POST /api/v1/whiteboards — create a new `.whiteboard` file.
pub async fn create_whiteboard(
    State(state): State<AppState>,
    Query(query): Query<WhiteboardQuery>,
    Json(req): Json<CreateWhiteboardRequest>,
) -> Result<(StatusCode, Json<CreateWhiteboardResponse>), AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let name = req
        .name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| "Untitled Whiteboard".to_string());
    let parent = req.parent_path.unwrap_or_default();

    let response = blocking(move || -> io::Result<CreateWhiteboardResponse> {
        let base_slug = slug_from_name(&name);
        if base_slug.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Whiteboard name produces an empty slug",
            ));
        }

        // Resolve and validate the parent directory
        let parent_dir = if parent.trim().is_empty() {
            effective_root.clone()
        } else {
            crate::storage::PathUtil::sanitize_path(&effective_root, &parent)?
        };

        if !parent_dir.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Parent directory '{}' does not exist", parent),
            ));
        }

        let file_path = unique_canvas_path(&parent_dir, &base_slug, WHITEBOARD_EXT)?;
        write_canvas_atomic(&file_path, EMPTY_WHITEBOARD)?;

        // Build relative path from effective_root
        let rel = file_path
            .strip_prefix(&effective_root)
            .unwrap_or(&file_path)
            .to_string_lossy()
            .into_owned();

        Ok(CreateWhiteboardResponse { path: rel })
    })
    .await??;

    Ok((StatusCode::CREATED, Json(response)))
}

/// GET /api/v1/whiteboards/*path — return the raw whiteboard JSON.
pub async fn get_whiteboard(
    State(state): State<AppState>,
    Query(query): Query<WhiteboardQuery>,
    Path(path): Path<String>,
) -> Result<Response, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let data = blocking(move || -> io::Result<String> {
        let file_path = crate::storage::PathUtil::sanitize_path(&effective_root, &path)?;

        if !file_path.exists() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "Whiteboard not found"));
        }
        if file_path.extension().and_then(|s| s.to_str()) != Some(WHITEBOARD_EXT) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Path does not point to a .whiteboard file",
            ));
        }

        // Read and validate the JSON to catch corrupt files early
        let content = std::fs::read_to_string(&file_path)?;
        let _: serde_json::Value = serde_json::from_str(&content).map_err(|e| {
            io::Error::new(io::ErrorKind::InvalidData, format!("Corrupt whiteboard JSON: {}", e))
        })?;
        Ok(content)
    })
    .await??;

    // Prevent browser/CDN caching — whiteboard data changes on every edit
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, header::HeaderValue::from_static("application/json"))
        .header(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"))
        .body(data.into())
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to build response: {}", e))))
}

/// PUT /api/v1/whiteboards/*path — overwrite the whiteboard with validated JSON.
pub async fn update_whiteboard(
    State(state): State<AppState>,
    Query(query): Query<WhiteboardQuery>,
    Path(path): Path<String>,
    Json(req): Json<UpdateWhiteboardRequest>,
) -> Result<StatusCode, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    blocking(move || -> io::Result<()> {
        let file_path = crate::storage::PathUtil::sanitize_path(&effective_root, &path)?;

        if file_path.extension().and_then(|s| s.to_str()) != Some(WHITEBOARD_EXT) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Path does not point to a .whiteboard file",
            ));
        }

        validate_canvas_json(&req.data, WHITEBOARD_KIND)?;
        write_canvas_atomic(&file_path, &req.data)?;
        Ok(())
    })
    .await??;

    Ok(StatusCode::NO_CONTENT)
}

// ─── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_empty_whiteboard_template_is_valid() {
        // The bundled template must itself pass whiteboard validation.
        assert!(validate_canvas_json(EMPTY_WHITEBOARD, WHITEBOARD_KIND).is_ok());
    }

    #[test]
    fn test_empty_whiteboard_rejected_as_diagram() {
        assert!(validate_canvas_json(EMPTY_WHITEBOARD, "diagram").is_err());
    }
}

//! API handlers for `.diagram` files (Svelte Flow node/edge diagrams).
//!
//! Diagrams are first-class workspace objects stored as `.diagram` JSON
//! files directly in the workspace tree. The content is Svelte Flow's
//! `{ nodes, edges, viewport }` shape wrapped with a top-level
//! `{"kind":"diagram"}` marker so the backend can validate the file type
//! without parsing the node/edge schema. The schema is intentionally
//! generic so a future mindmap feature can reuse the `.diagram` format.
//!
//! File management (rename, move, trash, delete) reuses the existing note
//! CRUD endpoints since they operate on any path regardless of extension.
//!
//! Routes:
//! - `POST   /api/v1/diagrams`        → create_diagram
//! - `GET    /api/v1/diagrams/*path`  → get_diagram
//! - `PUT    /api/v1/diagrams/*path`  → update_diagram
use super::blocking;
use super::canvas_files::{slug_from_name, unique_canvas_path, validate_canvas_json, write_canvas_atomic};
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

/// File extension for diagram files.
const DIAGRAM_EXT: &str = "diagram";
/// Expected top-level `kind` discriminator inside a diagram JSON file.
const DIAGRAM_KIND: &str = "diagram";
/// Empty diagram template — an empty Svelte Flow graph.
const EMPTY_DIAGRAM: &str =
    r#"{"kind":"diagram","version":1,"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}"#;

// ─── Request / Response types ─────────────────────────────────────────────────

/// Request body for POST /api/v1/diagrams.
#[derive(Debug, Deserialize)]
pub struct CreateDiagramRequest {
    /// Human-readable name. Defaults to "Untitled Diagram".
    #[serde(default)]
    pub name: Option<String>,
    /// Folder path relative to workspace root. Defaults to root.
    #[serde(default)]
    pub parent_path: Option<String>,
}

/// Response from POST /api/v1/diagrams.
#[derive(Debug, Serialize)]
pub struct CreateDiagramResponse {
    /// Relative path to the created file (e.g. "projects/my-diagram.diagram").
    pub path: String,
}

/// Request body for PUT /api/v1/diagrams/*path.
#[derive(Debug, Deserialize)]
pub struct UpdateDiagramRequest {
    /// Raw diagram JSON string. Must parse as JSON with `kind:"diagram"`.
    pub data: String,
}

/// Query parameters shared by all diagram endpoints.
#[derive(Debug, Deserialize, Default)]
pub struct DiagramQuery {
    /// Optional workspace root for scoping.
    pub root: Option<String>,
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

/// POST /api/v1/diagrams — create a new `.diagram` file.
pub async fn create_diagram(
    State(state): State<AppState>,
    Query(query): Query<DiagramQuery>,
    Json(req): Json<CreateDiagramRequest>,
) -> Result<(StatusCode, Json<CreateDiagramResponse>), AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let name = req
        .name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| "Untitled Diagram".to_string());
    let parent = req.parent_path.unwrap_or_default();

    let response = blocking(move || -> io::Result<CreateDiagramResponse> {
        let base_slug = slug_from_name(&name);
        if base_slug.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Diagram name produces an empty slug",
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

        let file_path = unique_canvas_path(&parent_dir, &base_slug, DIAGRAM_EXT)?;
        write_canvas_atomic(&file_path, EMPTY_DIAGRAM)?;

        // Build relative path from effective_root
        let rel = file_path
            .strip_prefix(&effective_root)
            .unwrap_or(&file_path)
            .to_string_lossy()
            .into_owned();

        Ok(CreateDiagramResponse { path: rel })
    })
    .await??;

    Ok((StatusCode::CREATED, Json(response)))
}

/// GET /api/v1/diagrams/*path — return the raw diagram JSON.
pub async fn get_diagram(
    State(state): State<AppState>,
    Query(query): Query<DiagramQuery>,
    Path(path): Path<String>,
) -> Result<Response, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let data = blocking(move || -> io::Result<String> {
        let file_path = crate::storage::PathUtil::sanitize_path(&effective_root, &path)?;

        if !file_path.exists() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "Diagram not found"));
        }
        if file_path.extension().and_then(|s| s.to_str()) != Some(DIAGRAM_EXT) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Path does not point to a .diagram file",
            ));
        }

        // Read and validate the JSON to catch corrupt files early
        let content = std::fs::read_to_string(&file_path)?;
        let _: serde_json::Value = serde_json::from_str(&content).map_err(|e| {
            io::Error::new(io::ErrorKind::InvalidData, format!("Corrupt diagram JSON: {}", e))
        })?;
        Ok(content)
    })
    .await??;

    // Prevent browser/CDN caching — diagram data changes on every edit
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, header::HeaderValue::from_static("application/json"))
        .header(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"))
        .body(data.into())
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to build response: {}", e))))
}

/// PUT /api/v1/diagrams/*path — overwrite the diagram with validated JSON.
pub async fn update_diagram(
    State(state): State<AppState>,
    Query(query): Query<DiagramQuery>,
    Path(path): Path<String>,
    Json(req): Json<UpdateDiagramRequest>,
) -> Result<StatusCode, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    blocking(move || -> io::Result<()> {
        let file_path = crate::storage::PathUtil::sanitize_path(&effective_root, &path)?;

        if file_path.extension().and_then(|s| s.to_str()) != Some(DIAGRAM_EXT) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Path does not point to a .diagram file",
            ));
        }

        validate_canvas_json(&req.data, DIAGRAM_KIND)?;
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
    fn test_empty_diagram_template_is_valid() {
        assert!(validate_canvas_json(EMPTY_DIAGRAM, DIAGRAM_KIND).is_ok());
    }

    #[test]
    fn test_empty_diagram_rejected_as_whiteboard() {
        assert!(validate_canvas_json(EMPTY_DIAGRAM, "whiteboard").is_err());
    }
}

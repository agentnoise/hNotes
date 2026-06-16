//! API handlers for `.wnote` files — Fabric.js canvas in restricted
//! "notebook" layout for hand-written ("written") notes.
//!
//! Written notes share the on-disk JSON shape with whiteboards
//! (`{"kind":"whiteboard"}` wrapping a Fabric.js canvas) — only the
//! file extension and the embedded `"mode":"notebook"` field
//! distinguish them. That keeps the validation cheap (the same
//! `kind:"whiteboard"` check applies) and lets the frontend reuse the
//! whiteboard editor in a restricted layout.
//!
//! Thin spec + delegation module, same pattern as `whiteboards.rs` and
//! `diagrams.rs`.
//!
//! Routes:
//! - `POST   /api/v1/written-notes`        → create_written_note
//! - `GET    /api/v1/written-notes/*path`  → get_written_note
//! - `PUT    /api/v1/written-notes/*path`  → update_written_note

use super::canvas_files::{
    handle_create, handle_get, handle_update, CanvasCreateRequest, CanvasCreateResponse,
    CanvasSpec, CanvasUpdateRequest,
};
use super::error::AppError;
use super::helpers::WorkspaceQuery;
use super::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Response,
    Json,
};

/// Per-type configuration for written notes. The JSON shape is shared
/// with whiteboards (`kind: "whiteboard"`); the on-disk extension and
/// the embedded `mode` field are what mark it as a written note. The
/// template includes `mode: "notebook"` so a freshly-created file
/// opens in restricted layout without any frontend post-processing.
/// The `mode` value stays "notebook" for backward compatibility with
/// already-shipped editor code that branches on that exact string.
const SPEC: CanvasSpec = CanvasSpec {
    ext: crate::storage::WNOTE_EXT,
    kind: "whiteboard",
    friendly: "Written Note",
    default_name: "Untitled Written Note",
    empty_template: r##"{"kind":"whiteboard","version":1,"mode":"notebook","fabric":{"objects":[],"background":"#ffffff"}}"##,
};

/// POST /api/v1/written-notes — create a new `.wnote` file.
pub async fn create_written_note(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<CanvasCreateRequest>,
) -> Result<(StatusCode, Json<CanvasCreateResponse>), AppError> {
    handle_create(&SPEC, state, query, req).await
}

/// GET /api/v1/written-notes/*path — return the raw written-note JSON.
pub async fn get_written_note(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Path(path): Path<String>,
) -> Result<Response, AppError> {
    handle_get(&SPEC, state, query, path).await
}

/// PUT /api/v1/written-notes/*path — overwrite the written note with validated JSON.
pub async fn update_written_note(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Path(path): Path<String>,
    Json(req): Json<CanvasUpdateRequest>,
) -> Result<StatusCode, AppError> {
    handle_update(&SPEC, state, query, path, req).await
}

#[cfg(test)]
mod tests {
    use super::super::canvas_files::validate_canvas_json;
    use super::SPEC;

    #[test]
    fn test_empty_written_note_template_is_valid() {
        // The bundled template validates as the whiteboard kind because
        // written notes reuse the whiteboard JSON shape.
        assert!(validate_canvas_json(SPEC.empty_template, SPEC.kind).is_ok());
    }

    #[test]
    fn test_empty_written_note_template_carries_notebook_mode() {
        // Spot-check the mode field — if the template ever drops it, a
        // freshly-created written note would open in standard layout.
        assert!(SPEC.empty_template.contains(r#""mode":"notebook""#));
    }
}

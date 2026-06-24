//! API handlers for `.whiteboard` files (Fabric.js freeform canvas).
//!
//! Thin spec + delegation module. The actual create/get/update logic
//! lives in `canvas_files`; this module only carries the per-type
//! `CanvasSpec` and the route-handler shells that Axum binds. Diagrams
//! (`.diagram`) mirror this layout.
//!
//! Routes:
//! - `POST   /api/v1/whiteboards`        → create_whiteboard
//! - `GET    /api/v1/whiteboards/*path`  → get_whiteboard
//! - `PUT    /api/v1/whiteboards/*path`  → update_whiteboard

use super::canvas_files::{
    handle_create, handle_get, handle_update, CanvasCreateRequest, CanvasCreateResponse,
    CanvasSpec, CanvasUpdateRequest,
};
use super::helpers::WorkspaceQuery;
use super::error::AppError;
use super::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Response,
    Json,
};

/// Per-type configuration for whiteboards: Fabric.js canvas wrapped in
/// `{"kind":"whiteboard"}` with an empty objects list and a white
/// background. The template must pass `validate_canvas_json` for the
/// `whiteboard` kind, which is asserted by the test below.
const SPEC: CanvasSpec = CanvasSpec {
    ext: crate::storage::WHITEBOARD_EXT,
    kind: "whiteboard",
    friendly: "Whiteboard",
    default_name: "Untitled Whiteboard",
    empty_template:
        r##"{"kind":"whiteboard","version":1,"fabric":{"objects":[],"background":"#ffffff"}}"##,
};

/// POST /api/v1/whiteboards — create a new `.whiteboard` file.
pub async fn create_whiteboard(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<CanvasCreateRequest>,
) -> Result<(StatusCode, Json<CanvasCreateResponse>), AppError> {
    handle_create(&SPEC, state, query, req).await
}

/// GET /api/v1/whiteboards/*path — return the raw whiteboard JSON.
pub async fn get_whiteboard(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Path(path): Path<String>,
) -> Result<Response, AppError> {
    handle_get(&SPEC, state, query, path).await
}

/// PUT /api/v1/whiteboards/*path — overwrite the whiteboard with validated JSON.
pub async fn update_whiteboard(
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
    fn test_empty_whiteboard_template_is_valid() {
        // The bundled template must itself pass whiteboard validation.
        assert!(validate_canvas_json(SPEC.empty_template, SPEC.kind).is_ok());
    }

    #[test]
    fn test_empty_whiteboard_rejected_as_other_kind() {
        assert!(validate_canvas_json(SPEC.empty_template, "mindmap").is_err());
    }
}

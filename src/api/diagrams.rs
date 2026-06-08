//! API handlers for `.diagram` files (Svelte Flow node/edge diagrams).
//!
//! Thin spec + delegation module. The actual create/get/update logic
//! lives in `canvas_files`; this module only carries the per-type
//! `CanvasSpec` and the route-handler shells that Axum binds. The
//! `.diagram` schema is intentionally generic so a future mindmap
//! feature can reuse the format.
//!
//! Routes:
//! - `POST   /api/v1/diagrams`        → create_diagram
//! - `GET    /api/v1/diagrams/*path`  → get_diagram
//! - `PUT    /api/v1/diagrams/*path`  → update_diagram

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

/// Per-type configuration for diagrams: Svelte Flow `{nodes, edges,
/// viewport}` shape wrapped in `{"kind":"diagram"}`. The template must
/// pass `validate_canvas_json` for the `diagram` kind, which is
/// asserted by the test below.
const SPEC: CanvasSpec = CanvasSpec {
    ext: crate::storage::DIAGRAM_EXT,
    kind: "diagram",
    friendly: "Diagram",
    default_name: "Untitled Diagram",
    empty_template:
        r#"{"kind":"diagram","version":1,"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}"#,
};

/// POST /api/v1/diagrams — create a new `.diagram` file.
pub async fn create_diagram(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<CanvasCreateRequest>,
) -> Result<(StatusCode, Json<CanvasCreateResponse>), AppError> {
    handle_create(&SPEC, state, query, req).await
}

/// GET /api/v1/diagrams/*path — return the raw diagram JSON.
pub async fn get_diagram(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Path(path): Path<String>,
) -> Result<Response, AppError> {
    handle_get(&SPEC, state, query, path).await
}

/// PUT /api/v1/diagrams/*path — overwrite the diagram with validated JSON.
pub async fn update_diagram(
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
    fn test_empty_diagram_template_is_valid() {
        assert!(validate_canvas_json(SPEC.empty_template, SPEC.kind).is_ok());
    }

    #[test]
    fn test_empty_diagram_rejected_as_whiteboard() {
        assert!(validate_canvas_json(SPEC.empty_template, "whiteboard").is_err());
    }
}

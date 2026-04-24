use super::error::AppError;
use super::state::AppState;
use crate::tags::{NoteInfo, TagCount};
/// Tag API handlers for listing tags and querying notes by tag.
///
/// Provides two endpoints:
/// - `GET /api/v1/tags` — Return all unique tags with note counts, sorted by count descending.
/// - `GET /api/v1/tags/{tag}` — Return all notes containing a specific tag.
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};

/// GET /api/v1/tags — Return all unique tags with note counts.
///
/// Returns a JSON array of `{tag, count}` objects sorted by count descending,
/// then alphabetically for equal counts.
///
/// **Response**: `200 OK` with `[{"tag": "rust", "count": 5}, ...]`
pub async fn list_tags(State(state): State<AppState>) -> Result<Json<Vec<TagCount>>, AppError> {
    let index = state.tag_index.read().await;
    let tags = index.all_tags();
    Ok(Json(tags))
}

/// GET /api/v1/tags/{tag} — Return all notes containing a specific tag.
///
/// Returns a JSON array of `{path, title}` objects for notes containing the tag.
/// Returns an empty array if the tag is not found.
/// Returns 400 Bad Request if the tag name is empty.
///
/// **Response**: `200 OK` with `[{"path": "notes/example.md", "title": "example"}, ...]`
pub async fn get_notes_for_tag(
    State(state): State<AppState>,
    Path(tag): Path<String>,
) -> Result<(StatusCode, Json<Vec<NoteInfo>>), AppError> {
    if tag.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Tag name cannot be empty"),
            "Tag name cannot be empty".to_string(),
        ));
    }

    let index = state.tag_index.read().await;
    let notes = index.notes_for_tag(&tag);
    Ok((StatusCode::OK, Json(notes)))
}

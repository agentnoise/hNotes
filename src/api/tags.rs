use super::error::AppError;
use super::helpers::validate_root_path;
use super::state::AppState;
use crate::tags::{path_to_title, NoteInfo, TagCount};
/// Tag API handlers for listing tags and querying notes by tag.
///
/// Provides two endpoints:
/// - `GET /api/v1/tags` — Return all unique tags with note counts, sorted by count descending.
///   Accepts optional `root` query parameter to scope tags to a workspace subdirectory.
/// - `GET /api/v1/tags/{tag}` — Return all notes containing a specific tag.
///   Accepts optional `root` query parameter; returned paths are scoped to the root.
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;

/// Query parameters for tag API endpoints
#[derive(Debug, Deserialize, Default)]
pub struct TagsQuery {
    /// Optional workspace root path to scope results to a subdirectory.
    /// When provided, only tags from notes under this root are returned,
    /// and paths are relative to this root rather than the full data directory.
    pub root: Option<String>,
}

/// GET /api/v1/tags — Return all unique tags with note counts.
///
/// Returns a JSON array of `{tag, count}` objects sorted by count descending,
/// then alphabetically for equal counts.
///
/// When `root` is provided, only tags from notes under the root directory
/// are returned, and counts reflect only those notes.
pub async fn list_tags(
    State(state): State<AppState>,
    Query(query): Query<TagsQuery>,
) -> Result<Json<Vec<TagCount>>, AppError> {
    // Validate root parameter for early rejection if present
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let index = state.tag_index.read().await;
    let root = query.root.as_deref().map(|r| r.trim()).unwrap_or("");
    let root = if root.is_empty() { None } else { Some(root) };

    let tags = index.all_tags();

    // If a root is specified, filter to only include paths under that root
    // and strip the root prefix from paths for count calculation
    let tags = if let Some(root_str) = root {
        let root_prefix = format!("{}/", root_str);
        tags.into_iter()
            .filter_map(|mut tc| {
                let notes = index.notes_for_tag(&tc.tag);
                let filtered: Vec<_> = notes
                    .into_iter()
                    .filter(|n| n.path.starts_with(&root_prefix))
                    .collect();
                tc.count = filtered.len();
                if tc.count > 0 { Some(tc) } else { None }
            })
            .collect()
    } else {
        tags
    };

    Ok(Json(tags))
}

/// GET /api/v1/tags/{tag} — Return all notes containing a specific tag.
///
/// Returns a JSON array of `{path, title}` objects for notes containing the tag.
/// Returns an empty array if the tag is not found.
/// Returns 400 Bad Request if the tag name is empty.
///
/// When `root` is provided, only notes under that root are returned,
/// and paths are relative to the root (i.e., the root prefix is stripped).
pub async fn get_notes_for_tag(
    State(state): State<AppState>,
    Path(tag): Path<String>,
    Query(query): Query<TagsQuery>,
) -> Result<(StatusCode, Json<Vec<NoteInfo>>), AppError> {
    if tag.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Tag name cannot be empty"),
            "Tag name cannot be empty".to_string(),
        ));
    }

    // Validate root parameter for early rejection if present
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let index = state.tag_index.read().await;
    let mut notes = index.notes_for_tag(&tag);

    let root = query.root.as_deref().map(|r| r.trim()).unwrap_or("");
    let root = if root.is_empty() { None } else { Some(root) };

    if let Some(root_str) = root {
        let root_prefix = format!("{}/", root_str);
        // Filter to only notes under the root, then strip the root prefix from paths
        notes = notes
            .into_iter()
            .filter(|n| n.path.starts_with(&root_prefix))
            .map(|mut n| {
                let root_pfx = root_prefix.clone();
                if let Some(stripped) = n.path.strip_prefix(&root_pfx) {
                    let stripped_owned = stripped.to_string();
                    n.title = path_to_title(&stripped_owned);
                    n.path = stripped_owned;
                }
                n
            })
            .collect();
    }

    Ok((StatusCode::OK, Json(notes)))
}

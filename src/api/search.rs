use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, tag_index_path};
use super::state::AppState;
use crate::search::SearchResult;

#[derive(Debug, Deserialize, Default)]
pub struct SearchQuery {
    pub q: Option<String>,
    pub root: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SearchResponse {
    pub results: Vec<SearchResult>,
}

pub async fn search_notes(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Result<(StatusCode, Json<SearchResponse>), AppError> {
    let q = match &query.q {
        Some(q) if !q.trim().is_empty() => q.trim().to_string(),
        _ => {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "empty query"),
                "Search query must not be empty".to_string(),
            ));
        }
    };

    let _root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let root_prefix = match &query.root {
        Some(r) if !r.trim().is_empty() && r.trim().starts_with('/') => {
            Some(tag_index_path(&query.root, ""))
        }
        _ => None,
    };

    let search_index = state.search_index.clone();
    let root_prefix_owned = root_prefix.clone();
    let limit = 50;

    let results = blocking(move || {
        let index = search_index.blocking_read();
        index.search(&q, root_prefix_owned.as_deref(), limit)
    })
    .await?;

    Ok((StatusCode::OK, Json(SearchResponse { results })))
}
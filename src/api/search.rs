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

/// Strip a root prefix from a stored path to produce a relative path.
/// When workspaces use absolute roots, the search index stores full paths like
/// `/home/user/notes/diary/test.md`. The frontend needs relative paths like
/// `diary/test.md` to construct correct URLs. This function strips the root,
/// handling both trailing-slash and non-trailing-slash cases.
fn strip_root_prefix(path: &str, root_prefix: &str) -> String {
    if root_prefix.is_empty() {
        return path.to_string();
    }
    // root_prefix comes from tag_index_path(root, "") which ensures trailing slash
    if let Some(stripped) = path.strip_prefix(root_prefix) {
        return stripped.to_string();
    }
    // Fallback: try stripping without the trailing slash
    if root_prefix.ends_with('/') && !root_prefix.is_empty() {
        let root_trimmed = &root_prefix[..root_prefix.len() - 1];
        if let Some(stripped) = path.strip_prefix(root_trimmed) {
            return stripped.to_string();
        }
    }
    path.to_string()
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
        Some(r) if !r.trim().is_empty() && crate::storage::path_util::is_absolute_root(r.trim()) => {
            Some(tag_index_path(&query.root, ""))
        }
        _ => None,
    };

    let root_prefix_owned = root_prefix.clone();
    let limit = 50;

    let mut results = blocking(move || {
        state.search_index.search(&q, root_prefix_owned.as_deref(), limit)
    })
    .await?;

    // Strip root prefix from paths so frontend gets relative paths
    // (e.g., "notes/test.md" instead of "/home/user/notes/test.md")
    if let Some(ref prefix) = root_prefix {
        for result in &mut results {
            result.path = strip_root_prefix(&result.path, prefix);
        }
    }

    Ok((StatusCode::OK, Json(SearchResponse { results })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_strip_root_prefix_with_trailing_slash() {
        // root_prefix from tag_index_path ends with /
        let root = "/home/user/notes/";
        assert_eq!(
            strip_root_prefix("/home/user/notes/diary/test.md", root),
            "diary/test.md"
        );
    }

    #[test]
    fn test_strip_root_prefix_without_trailing_slash_in_path() {
        // tag_index_path(root, "") always adds trailing slash, but path might not have it
        let root = "/home/user/notes/";
        assert_eq!(
            strip_root_prefix("/home/user/notes/test.md", root),
            "test.md"
        );
    }

    #[test]
    fn test_strip_root_prefix_empty_prefix() {
        assert_eq!(
            strip_root_prefix("notes/test.md", ""),
            "notes/test.md"
        );
    }

    #[test]
    fn test_strip_root_prefix_no_match() {
        // Path doesn't start with the root prefix
        let root = "/home/user/notes/";
        assert_eq!(
            strip_root_prefix("/other/path/test.md", root),
            "/other/path/test.md"
        );
    }

    #[test]
    fn test_strip_root_prefix_exact_root() {
        // Path is exactly the root (edge case)
        let root = "/home/user/notes/";
        assert_eq!(
            strip_root_prefix("/home/user/notes/", root),
            ""
        );
    }

    #[test]
    fn test_strip_root_preserves_relative_path_when_no_root() {
        // Without root prefix, relative paths pass through unchanged
        assert_eq!(
            strip_root_prefix("notes/test.md", ""),
            "notes/test.md"
        );
    }
}
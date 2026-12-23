use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use super::blocking;
use super::embeddings::embedding_settings_for_root;
use super::error::AppError;
use super::helpers::{resolve_effective_root, tag_index_path};
use super::state::AppState;
use crate::embeddings::{search as vsearch, storage as vstorage};
use crate::search::SearchResult;

#[derive(Debug, Deserialize, Default)]
pub struct SearchQuery {
    pub q: Option<String>,
    pub root: Option<String>,
    /// `lexical` | `semantic` | `hybrid`. Ignored (treated as `lexical`) when
    /// semantic search is disabled for the workspace. Defaults to `hybrid` when
    /// semantic search is enabled, else `lexical`.
    pub mode: Option<String>,
    pub limit: Option<usize>,
}

/// A search hit with a `match_type` telling the user *why* it surfaced, plus an
/// optional semantic `chunk_snippet` (the matched passage).
#[derive(Debug, Serialize)]
pub struct ApiSearchResult {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub score: f32,
    pub match_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chunk_snippet: Option<String>,
    /// For a PDF: the page that matched (none when its name did).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<u32>,
    /// For a PDF: the id of the comment or highlight that matched.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anno: Option<String>,
}

/// How long a search waits for new PDFs to be read. Reading goes on after it.
const PDF_WAIT: std::time::Duration = std::time::Duration::from_secs(1);

/// Matches in the workspace's PDFs, and whether some are still being read.
/// Best effort: a failure leaves them out.
async fn search_pdfs(root: &std::path::Path, q: &str, limit: usize) -> (Vec<ApiSearchResult>, bool) {
    let sync_root = root.to_path_buf();
    let mut reading_pdfs = blocking(move || crate::pdf_text::needs_reading(&sync_root)).await.is_ok_and(|r| r.unwrap_or(false));
    if reading_pdfs {
        let sync_root = root.to_path_buf();
        let reading = tokio::task::spawn_blocking(move || crate::pdf_text::sync(&sync_root));
        // `true`: read them all. `false`: another search is still at it.
        reading_pdfs = !matches!(tokio::time::timeout(PDF_WAIT, reading).await, Ok(Ok(true)));
    }
    let (root_dir, q) = (root.to_path_buf(), q.to_string());
    let hits = match blocking(move || crate::pdf_text::search(&root_dir, &q, limit)).await {
        Ok(Ok(hits)) => hits,
        Ok(Err(e)) => {
            tracing::warn!(root = %root.display(), error = %e, "Searching PDFs failed");
            Vec::new()
        }
        Err(_) => Vec::new(),
    };
    let results = hits
        .into_iter()
        .enumerate()
        .map(|(rank, h)| ApiSearchResult {
            title: title_from_path(&h.path),
            snippet: h.snippet,
            score: 1.0 / (RRF_K + rank as f32 + 1.0),
            match_type: "lexical".to_string(),
            chunk_snippet: None,
            page: h.page,
            anno: h.anno,
            path: h.path,
        })
        .collect();
    (results, reading_pdfs)
}

/// Notes and PDFs in one list, by rank in their own: their scores come from
/// different indexes, and can't be compared.
fn merge_by_rank(notes: Vec<ApiSearchResult>, pdfs: Vec<ApiSearchResult>, limit: usize) -> Vec<ApiSearchResult> {
    let (mut notes, mut pdfs) = (notes.into_iter(), pdfs.into_iter());
    let mut merged = Vec::new();
    while merged.len() < limit {
        let before = merged.len();
        merged.extend(notes.next());
        merged.extend(pdfs.next());
        if merged.len() == before {
            break;
        }
    }
    merged.truncate(limit);
    merged
}

#[derive(Debug, Serialize)]
pub struct SearchResponse {
    pub results: Vec<ApiSearchResult>,
    /// The mode actually used (may differ from the request when semantic is off).
    pub mode: String,
    /// New PDFs are still being read: a later search may find more.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub reading_pdfs: bool,
}

/// RRF constant — dampens the contribution of low-ranked items. 60 is the
/// commonly used default and needs no per-workspace tuning.
const RRF_K: f32 = 60.0;

/// Derive a display title from a note path when no lexical hit supplies one.
pub(crate) fn title_from_path(path: &str) -> String {
    path.rsplit('/')
        .next()
        .unwrap_or(path)
        .strip_suffix(".md")
        .unwrap_or(path)
        .to_string()
}

/// First `max` characters of a chunk, trimmed — a cheap semantic snippet.
pub(crate) fn snippet_of(text: &str, max: usize) -> String {
    let t = text.trim();
    let truncated: String = t.chars().take(max).collect();
    if t.chars().count() > max {
        format!("{}…", truncated.trim_end())
    } else {
        truncated
    }
}

/// One semantic hit collapsed to note level (best-scoring chunk per path).
struct SemHit {
    path: String,
    score: f32,
    snippet: String,
}

/// Strip a root prefix from a stored path to produce a relative path.
#[derive(Debug, Deserialize, Default)]
pub struct RebuildQuery {
    pub root: Option<String>,
}

/// `POST /api/v1/index/rebuild?root=` — re-read every note of the workspace
/// into the tag, search and task indexes and drop notes whose file is gone,
/// for when the indexes have drifted from disk (notes changed outside
/// hnotes). Semantic search has its own reindex. Answers with the counts.
pub async fn rebuild_indexes(
    State(state): State<AppState>,
    Query(query): Query<RebuildQuery>,
) -> Result<Json<crate::indexing::SyncStats>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    if !root.is_dir() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "workspace folder not found"),
            "Workspace folder not found".into(),
        ));
    }
    let stats = state.note_indexer.reconcile(query.root.clone(), &root, None).await?;
    tracing::info!(root = %root.display(), updated = stats.updated, removed = stats.removed, "indexes rebuilt");
    Ok(Json(stats))
}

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

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let limit = query.limit.unwrap_or(20).clamp(1, 100);

    // Resolve the effective mode: semantic modes collapse to lexical unless the
    // workspace has semantic search enabled.
    let settings = embedding_settings_for_root(&state, &query.root).await;
    let requested = query.mode.as_deref().unwrap_or("").to_lowercase();
    let mode = if !settings.enabled {
        "lexical"
    } else {
        match requested.as_str() {
            "lexical" => "lexical",
            "semantic" => "semantic",
            _ => "hybrid", // "hybrid" or unspecified, when enabled
        }
    };

    // --- Lexical retrieval (always available) ---
    let root_prefix = match &query.root {
        Some(r) if !r.trim().is_empty() && crate::storage::path_util::is_absolute_root(r.trim()) => {
            Some(tag_index_path(&query.root, ""))
        }
        _ => None,
    };
    let lexical: Vec<SearchResult> = if mode == "semantic" {
        Vec::new()
    } else {
        let q2 = q.clone();
        let prefix = root_prefix.clone();
        let index = state.search_index.clone();
        let cand = limit.max(50);
        let mut results = blocking(move || index.search(&q2, prefix.as_deref(), cand)).await?;
        if let Some(ref prefix) = root_prefix {
            for r in &mut results {
                r.path = strip_root_prefix(&r.path, prefix);
            }
        }
        results
    };

    // --- Semantic retrieval (only when enabled and mode wants it) ---
    let semantic: Vec<SemHit> = if mode == "lexical" {
        Vec::new()
    } else {
        match semantic_search(&state, &settings, &root_dir, &q, limit.max(50)).await {
            Ok(hits) => hits,
            Err(e) => {
                // Embedding/Ollama failure: degrade to lexical rather than error
                // out a search box. Hybrid still returns its lexical half.
                tracing::warn!(error = ?e, "§51 semantic search failed; falling back to lexical");
                Vec::new()
            }
        }
    };

    // PDFs are matched by their words only, so not when looking by meaning.
    let (pdfs, reading_pdfs) = if mode == "semantic" { (Vec::new(), false) } else { search_pdfs(&root_dir, &q, limit).await };
    let notes: Vec<ApiSearchResult> = match mode {
        "lexical" => lexical
            .into_iter()
            .take(limit)
            .map(|r| ApiSearchResult {
                path: r.path,
                title: r.title,
                snippet: r.snippet,
                score: r.score,
                match_type: "lexical".to_string(),
                chunk_snippet: None,
                page: None,
                anno: None,
            })
            .collect(),
        "semantic" => semantic
            .into_iter()
            .take(limit)
            .map(|h| ApiSearchResult {
                title: title_from_path(&h.path),
                snippet: h.snippet.clone(),
                score: h.score,
                match_type: "semantic".to_string(),
                chunk_snippet: Some(h.snippet),
                page: None,
                anno: None,
                path: h.path,
            })
            .collect(),
        _ => fuse_hybrid(lexical, semantic, limit),
    };

    let results = merge_by_rank(notes, pdfs, limit);
    Ok((StatusCode::OK, Json(SearchResponse { results, mode: mode.to_string(), reading_pdfs })))
}

/// Embed the query and cosine-scan the sidecar, collapsing to the best chunk
/// per note. Returns hits sorted by descending similarity.
async fn semantic_search(
    state: &AppState,
    settings: &crate::embeddings::EmbeddingSettings,
    root_dir: &std::path::Path,
    q: &str,
    limit: usize,
) -> Result<Vec<SemHit>, AppError> {
    let query_vecs = state
        .ai_manager
        .embed(settings.endpoint.clone(), &settings.model, &[q.to_string()])
        .await
        .map_err(|e| AppError::new(std::io::Error::other(e.to_string())))?;
    let query_vec = match query_vecs.into_iter().next() {
        Some(v) => v,
        None => return Ok(Vec::new()),
    };

    let sidecar = vstorage::sidecar_path_for_root(root_dir);
    let hits = blocking(move || -> std::io::Result<Vec<SemHit>> {
        let chunks = vstorage::load_all(&sidecar)?;
        // Best chunk per note path.
        let mut best: HashMap<String, (f32, String)> = HashMap::new();
        for c in &chunks {
            let score = vsearch::cosine(&query_vec, &c.embedding);
            best.entry(c.path.clone())
                .and_modify(|e| {
                    if score > e.0 {
                        *e = (score, c.text.clone());
                    }
                })
                .or_insert((score, c.text.clone()));
        }
        let mut hits: Vec<SemHit> = best
            .into_iter()
            .map(|(path, (score, text))| SemHit { path, score, snippet: snippet_of(&text, 240) })
            .collect();
        hits.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.path.cmp(&b.path))
        });
        hits.truncate(limit);
        Ok(hits)
    })
    .await??;
    Ok(hits)
}

/// Reciprocal Rank Fusion of the lexical and semantic ranked lists, keyed by
/// note path. A path present in both is a `hybrid` match; otherwise it keeps
/// its single source's `match_type`.
fn fuse_hybrid(
    lexical: Vec<SearchResult>,
    semantic: Vec<SemHit>,
    limit: usize,
) -> Vec<ApiSearchResult> {
    let lex_by_path: HashMap<String, (usize, SearchResult)> = lexical
        .into_iter()
        .enumerate()
        .map(|(i, r)| (r.path.clone(), (i, r)))
        .collect();
    let sem_by_path: HashMap<String, (usize, SemHit)> = semantic
        .into_iter()
        .enumerate()
        .map(|(i, h)| (h.path.clone(), (i, h)))
        .collect();

    let mut paths: Vec<String> = lex_by_path.keys().cloned().collect();
    for p in sem_by_path.keys() {
        if !lex_by_path.contains_key(p) {
            paths.push(p.clone());
        }
    }

    let mut scored: Vec<(String, f32)> = paths
        .into_iter()
        .map(|p| {
            let mut rrf = 0.0;
            if let Some((rank, _)) = lex_by_path.get(&p) {
                rrf += 1.0 / (RRF_K + *rank as f32 + 1.0);
            }
            if let Some((rank, _)) = sem_by_path.get(&p) {
                rrf += 1.0 / (RRF_K + *rank as f32 + 1.0);
            }
            (p, rrf)
        })
        .collect();
    scored.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.0.cmp(&b.0))
    });
    scored.truncate(limit);

    scored
        .into_iter()
        .map(|(path, score)| {
            let lex = lex_by_path.get(&path).map(|(_, r)| r);
            let sem = sem_by_path.get(&path).map(|(_, h)| h);
            let match_type = match (lex.is_some(), sem.is_some()) {
                (true, true) => "hybrid",
                (true, false) => "lexical",
                _ => "semantic",
            };
            ApiSearchResult {
                title: lex.map(|r| r.title.clone()).unwrap_or_else(|| title_from_path(&path)),
                snippet: lex
                    .map(|r| r.snippet.clone())
                    .or_else(|| sem.map(|h| h.snippet.clone()))
                    .unwrap_or_default(),
                score,
                match_type: match_type.to_string(),
                chunk_snippet: sem.map(|h| h.snippet.clone()),
                page: None,
                anno: None,
                path,
            }
        })
        .collect()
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
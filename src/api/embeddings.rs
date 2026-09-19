//! §51 Semantic Search — HTTP surface for the per-workspace embeddings index.
//!
//! - `GET  /api/v1/embeddings/status?root=` — counts + model; never errors.
//! - `POST /api/v1/embeddings/reindex?root=` — 202, kicks off a background full
//!   reindex; 409 when semantic search is disabled for the workspace.
//!
//! All of this is inert unless the workspace has `semantic_search_enabled`.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use std::collections::HashMap;

use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::search::{snippet_of, title_from_path};
use super::state::AppState;
use crate::embeddings::{search as vsearch, storage, EmbeddingSettings};

#[derive(Debug, Deserialize, Default)]
pub struct RootQuery {
    pub root: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct StatusResponse {
    pub enabled: bool,
    pub indexed: i64,
    pub notes: i64,
    pub model: Option<String>,
    pub dim: Option<i64>,
    pub last_reindex: Option<i64>,
}

/// Resolve a workspace's semantic-search settings from its stored `settings`
/// map, matched by root path. Returns the disabled default when no workspace
/// matches the given root (e.g. the bare storage root with no workspace).
pub async fn embedding_settings_for_root(
    state: &AppState,
    root: &Option<String>,
) -> EmbeddingSettings {
    let target = match root {
        Some(r) if !r.trim().is_empty() => r.trim().trim_end_matches('/').to_string(),
        _ => return EmbeddingSettings::from_map(&std::collections::HashMap::new()),
    };
    let config = state.workspace_manager.config().await;
    for ws in &config.workspaces {
        if ws.root_path.trim_end_matches('/') == target {
            return EmbeddingSettings::from_map(&ws.settings);
        }
    }
    EmbeddingSettings::from_map(&std::collections::HashMap::new())
}

/// GET /embeddings/status — safe to call regardless of enablement.
pub async fn embeddings_status(
    State(state): State<AppState>,
    Query(query): Query<RootQuery>,
) -> Result<(StatusCode, Json<StatusResponse>), AppError> {
    let settings = embedding_settings_for_root(&state, &query.root).await;
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let sidecar = storage::sidecar_path_for_root(&root_dir);

    let st = super::blocking(move || storage::status(&sidecar)).await??;

    Ok((
        StatusCode::OK,
        Json(StatusResponse {
            enabled: settings.enabled,
            indexed: st.indexed_chunks,
            notes: st.indexed_notes,
            model: st.model,
            dim: st.dim,
            last_reindex: st.last_reindex,
        }),
    ))
}

#[derive(Debug, Serialize)]
pub struct ReindexResponse {
    pub started: bool,
}

/// POST /embeddings/reindex — 202 Accepted; runs the full walk in the
/// background. 409 when semantic search is disabled for the workspace.
pub async fn embeddings_reindex(
    State(state): State<AppState>,
    Query(query): Query<RootQuery>,
) -> Result<(StatusCode, Json<ReindexResponse>), AppError> {
    let settings = embedding_settings_for_root(&state, &query.root).await;
    if !settings.enabled {
        return Err(AppError {
            error: std::io::Error::new(std::io::ErrorKind::InvalidInput, "semantic search disabled"),
            message: Some("Semantic search is not enabled for this workspace".to_string()),
            code: None,
            status: Some(StatusCode::CONFLICT),
        });
    }
    if settings.provider != "ollama" {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "unsupported provider"),
            format!(
                "Embedding provider '{}' is not supported (only 'ollama' in v1)",
                settings.provider
            ),
        ));
    }
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    // Fire-and-forget background reindex. Progress/errors are logged; a client
    // polls GET /embeddings/status for counts.
    let ai = state.ai_manager.clone();
    tokio::spawn(async move {
        match crate::embeddings::indexer::build_from_workspace_root(&ai, &root_dir, &settings).await
        {
            Ok(stats) => tracing::info!(
                notes = stats.notes,
                chunks = stats.chunks,
                "§51 semantic reindex complete"
            ),
            Err(e) => tracing::warn!(error = %e, "§51 semantic reindex failed"),
        }
    });

    Ok((StatusCode::ACCEPTED, Json(ReindexResponse { started: true })))
}

#[derive(Debug, Deserialize, Default)]
pub struct RelatedQuery {
    pub root: Option<String>,
    /// Workspace-relative path of the note to find neighbours for.
    pub path: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Serialize)]
pub struct RelatedNote {
    pub path: String,
    pub title: String,
    pub score: f32,
    pub snippet: String,
}

#[derive(Debug, Serialize)]
pub struct RelatedResponse {
    pub related: Vec<RelatedNote>,
}

/// §51 Phase 3 (RAG) — retrieve the top-`k` note chunks most relevant to
/// `query` for injection into AI chat context. Best-effort: returns an empty
/// list when semantic search is off, the query can't be embedded, or the index
/// is empty — so a retrieval hiccup never breaks a chat. Chunk-level (passages),
/// not note-level, since the model wants the specific relevant text.
pub async fn retrieve_context(
    state: &AppState,
    root: &Option<String>,
    query: &str,
    k: usize,
) -> Vec<(String, String)> {
    let settings = embedding_settings_for_root(state, root).await;
    if !settings.enabled {
        return Vec::new();
    }
    let query_vec = match state
        .ai_manager
        .embed(settings.endpoint.clone(), &settings.model, &[query.to_string()])
        .await
    {
        Ok(v) => match v.into_iter().next() {
            Some(vec) => vec,
            None => return Vec::new(),
        },
        Err(e) => {
            tracing::warn!(error = ?e, "§51 RAG: query embed failed; skipping retrieval");
            return Vec::new();
        }
    };
    let root_dir = match resolve_effective_root(&state.storage.root_dir, root) {
        Ok(d) => d,
        Err(_) => return Vec::new(),
    };
    let sidecar = storage::sidecar_path_for_root(&root_dir);

    super::blocking(move || {
        let chunks = storage::load_all(&sidecar).unwrap_or_default();
        let mut scored: Vec<(f32, String, String)> = chunks
            .into_iter()
            .map(|c| (vsearch::cosine(&query_vec, &c.embedding), c.path, c.text))
            .collect();
        scored.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.1.cmp(&b.1))
        });
        scored.truncate(k);
        scored.into_iter().map(|(_, path, text)| (path, text)).collect()
    })
    .await
    .unwrap_or_default()
}

/// GET /embeddings/related — notes most similar to `path`, by cosine over the
/// note's stored chunk centroid. No embedding request needed (vectors already
/// stored). Returns an empty list when semantic search is off or the note isn't
/// indexed yet — never errors on those.
pub async fn embeddings_related(
    State(state): State<AppState>,
    Query(query): Query<RelatedQuery>,
) -> Result<(StatusCode, Json<RelatedResponse>), AppError> {
    let settings = embedding_settings_for_root(&state, &query.root).await;
    let target = query.path.clone().unwrap_or_default();
    if !settings.enabled || target.trim().is_empty() {
        return Ok((StatusCode::OK, Json(RelatedResponse { related: Vec::new() })));
    }
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let sidecar = storage::sidecar_path_for_root(&root_dir);
    let limit = query.limit.unwrap_or(5).clamp(1, 25);

    let related = super::blocking(move || -> std::io::Result<Vec<RelatedNote>> {
        let chunks = storage::load_all(&sidecar)?;
        // Source-note vectors → centroid as the query.
        let source: Vec<Vec<f32>> = chunks
            .iter()
            .filter(|c| c.path == target)
            .map(|c| c.embedding.clone())
            .collect();
        let query_vec = vsearch::centroid(&source);
        if query_vec.is_empty() {
            return Ok(Vec::new());
        }
        // Best cosine per other note.
        let mut best: HashMap<String, (f32, String)> = HashMap::new();
        for c in &chunks {
            if c.path == target {
                continue;
            }
            let score = vsearch::cosine(&query_vec, &c.embedding);
            best.entry(c.path.clone())
                .and_modify(|e| {
                    if score > e.0 {
                        *e = (score, c.text.clone());
                    }
                })
                .or_insert((score, c.text.clone()));
        }
        let mut out: Vec<RelatedNote> = best
            .into_iter()
            .map(|(path, (score, text))| RelatedNote {
                title: title_from_path(&path),
                snippet: snippet_of(&text, 160),
                score,
                path,
            })
            .collect();
        out.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.path.cmp(&b.path))
        });
        out.truncate(limit);
        Ok(out)
    })
    .await??;

    Ok((StatusCode::OK, Json(RelatedResponse { related })))
}

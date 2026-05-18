use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;
use crate::templates::storage;
use crate::templates::{
    CreateTemplateRequest, InstantiateTemplateRequest, InstantiateTemplateResponse,
    ListTemplatesResponse,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;

#[derive(Debug, Deserialize, Default)]
pub struct TemplatesQuery {
    pub root: Option<String>,
}

pub async fn list_templates(
    State(state): State<AppState>,
    Query(query): Query<TemplatesQuery>,
) -> Result<Json<ListTemplatesResponse>, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let entries = blocking(move || storage::list_templates(&effective_root)).await??;
    Ok(Json(entries))
}

pub async fn create_template(
    State(state): State<AppState>,
    Query(query): Query<TemplatesQuery>,
    Json(body): Json<CreateTemplateRequest>,
) -> Result<(StatusCode, Json<crate::templates::CreateTemplateResponse>), AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let source_path = body.source_path.clone();
    let source_type = body.source_type.clone();
    let result = blocking(move || {
        storage::create_template(&effective_root, &source_path, &source_type)
    })
    .await??;
    Ok((StatusCode::CREATED, Json(result)))
}

pub async fn delete_template(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<TemplatesQuery>,
) -> Result<axum::http::StatusCode, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    blocking(move || storage::delete_template(&effective_root, &path)).await??;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

pub async fn instantiate_template(
    State(state): State<AppState>,
    Query(query): Query<TemplatesQuery>,
    Json(body): Json<InstantiateTemplateRequest>,
) -> Result<(StatusCode, Json<InstantiateTemplateResponse>), AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let template_path = body.template_path.clone();
    let name = body.name.clone();
    let parent_path = body.parent_path.clone();
    let root_for_index = effective_root.clone();
    let result = blocking(move || {
        storage::instantiate_template(
            &effective_root,
            &template_path,
            &name,
            parent_path.as_deref(),
        )
    })
    .await??;

    let created_path = result.path.clone();

    // Post-instantiation index updates: these are synchronous filesystem reads
    // that must run on the blocking thread pool to avoid stalling the async runtime.
    if created_path.ends_with(".md") {
        let root_clone = root_for_index.clone();
        let path_clone = created_path.clone();
        let content = blocking(move || {
            std::fs::read_to_string(root_clone.join(&path_clone))
        }).await?.ok();

        if let Some(content) = content {
            let mut index = state.tag_index.write().await;
            index.update_note(&created_path, &content);
            drop(index);
            state.search_index.update_note(&created_path, &content);
        }
    } else {
        let root_clone = root_for_index.clone();
        let path_clone = created_path.clone();
        let is_dir = blocking(move || {
            std::fs::metadata(root_clone.join(&path_clone))
                .map(|m| m.is_dir())
                .unwrap_or(false)
        }).await?;

        if is_dir {
            // scan_dir_for_tags and scan_dir_for_search do synchronous
            // read_dir/read_to_string calls, so they must run in blocking().
            let root_clone = root_for_index.clone();
            let path_clone = created_path.clone();
            let tag_results = blocking(move || {
                let mut results = Vec::new();
                collect_md_entries(&root_clone, &path_clone, &mut results);
                results
            }).await?;

            for (rel_path, content) in &tag_results {
                state.tag_index.write().await.update_note(rel_path, content);
            }
            for (rel_path, content) in &tag_results {
                state.search_index.update_note(rel_path, content);
            }
        }
    }

    Ok((StatusCode::CREATED, Json(result)))
}

/// Recursively collect `.md` file entries (relative_path, content) under a directory.
/// Skips dot-prefixed entries. Designed to be called within a `blocking()` closure.
fn collect_md_entries(root: &std::path::Path, dir_path: &str, results: &mut Vec<(String, String)>) {
    let Ok(entries) = std::fs::read_dir(root.join(dir_path)) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        let sub_path = if dir_path.is_empty() {
            name_str.to_string()
        } else {
            format!("{}/{}", dir_path, name_str)
        };
        if file_type.is_dir() {
            collect_md_entries(root, &sub_path, results);
        } else if name_str.ends_with(".md") {
            if let Ok(content) = std::fs::read_to_string(entry.path()) {
                results.push((sub_path, content));
            }
        }
    }
}
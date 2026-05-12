use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;
use crate::tags::TagIndex;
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
    Ok(axum::http::StatusCode::OK)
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

    if created_path.ends_with(".md") {
        if let Ok(content) = std::fs::read_to_string(root_for_index.join(&created_path)) {
            let mut index = state.tag_index.write().await;
            index.update_note(&created_path, &content);
            drop(index);
            state.search_index.update_note(&created_path, &content);
        }
    } else if std::fs::metadata(root_for_index.join(&created_path))
        .map(|m| m.is_dir())
        .unwrap_or(false)
    {
        let mut index = state.tag_index.write().await;
        scan_dir_for_tags(&root_for_index, &created_path, &mut index);
        drop(index);
        scan_dir_for_search(&root_for_index, &created_path, &state.search_index);
    }

    Ok((StatusCode::CREATED, Json(result)))
}

fn scan_dir_for_tags(root: &std::path::Path, dir_path: &str, index: &mut TagIndex) {
    let Ok(entries) = std::fs::read_dir(root.join(dir_path)) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') {
            continue;
        }
        let sub_path = if dir_path.is_empty() {
            name_str.to_string()
        } else {
            format!("{}/{}", dir_path, name_str)
        };
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            scan_dir_for_tags(root, &sub_path, index);
        } else if name_str.ends_with(".md") {
            if let Ok(content) = std::fs::read_to_string(entry.path()) {
                index.update_note(&sub_path, &content);
            }
        }
    }
}

fn scan_dir_for_search(
    root: &std::path::Path,
    dir_path: &str,
    search_index: &crate::search::SearchIndex,
) {
    let Ok(entries) = std::fs::read_dir(root.join(dir_path)) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') {
            continue;
        }
        let sub_path = if dir_path.is_empty() {
            name_str.to_string()
        } else {
            format!("{}/{}", dir_path, name_str)
        };
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            scan_dir_for_search(root, &sub_path, search_index);
        } else if name_str.ends_with(".md") {
            if let Ok(content) = std::fs::read_to_string(entry.path()) {
                search_index.update_note(&sub_path, &content);
            }
        }
    }
}
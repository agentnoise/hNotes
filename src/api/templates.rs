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
    let result = blocking(move || {
        storage::instantiate_template(
            &effective_root,
            &template_path,
            &name,
            parent_path.as_deref(),
        )
    })
    .await??;
    Ok((StatusCode::CREATED, Json(result)))
}
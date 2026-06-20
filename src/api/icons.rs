use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::state::AppState;
use crate::icons::storage;
use crate::icons::{IconsMap, SetIconRequest};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};

pub async fn get_all_icons(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<IconsMap>, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let icons = blocking(move || storage::get_all_icons(&effective_root)).await??;
    Ok(Json(icons))
}

pub async fn set_icon(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<SetIconRequest>,
) -> Result<(StatusCode, Json<crate::icons::IconEntry>), AppError> {
    validate_path(&path)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let path_str = path.clone();
    let icon_meta = body.icon.clone();
    let entry =
        blocking(move || storage::set_icon(&effective_root, &path_str, icon_meta)).await??;
    Ok((StatusCode::OK, Json(entry)))
}

pub async fn remove_icon(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<StatusCode, AppError> {
    validate_path(&path)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let path_str = path.clone();
    blocking(move || storage::remove_icon(&effective_root, &path_str)).await??;
    Ok(StatusCode::NO_CONTENT)
}

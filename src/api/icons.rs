use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::notes::validate_path;
use super::state::AppState;
use crate::icons::storage;
use crate::icons::{
    CreateEmojiSetRequest, EmojiSet, EmojiSetSummary, IconsMap, SetIconRequest,
    UpdateEmojiSetRequest,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;

#[derive(Debug, Deserialize, Default)]
pub struct IconsQuery {
    pub root: Option<String>,
}

fn validate_emoji_set_id(id: &str) -> Result<(), AppError> {
    if id.is_empty() || id.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Emoji set id cannot be empty"),
            "Emoji set id cannot be empty".to_string(),
        ));
    }
    if id.contains('/') || id.contains('\\') || id.split('/').any(|s| s == "..") || id.contains("..") {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Emoji set id cannot contain path separators or traversal",
            ),
            "Emoji set id cannot contain path separators or traversal".to_string(),
        ));
    }
    if id.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Emoji set id cannot contain null bytes"),
            "Emoji set id cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

pub async fn get_all_icons(
    State(state): State<AppState>,
    Query(query): Query<IconsQuery>,
) -> Result<Json<IconsMap>, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let icons = blocking(move || storage::get_all_icons(&effective_root)).await??;
    Ok(Json(icons))
}

pub async fn set_icon(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<IconsQuery>,
    Json(body): Json<SetIconRequest>,
) -> Result<(StatusCode, Json<crate::icons::IconEntry>), AppError> {
    validate_path(&path)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let path_str = path.clone();
    let icon_str = body.icon.clone();
    let entry = blocking(move || storage::set_icon(&effective_root, &path_str, icon_str.as_deref()))
        .await??;
    Ok((StatusCode::OK, Json(entry)))
}

pub async fn remove_icon(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<IconsQuery>,
) -> Result<StatusCode, AppError> {
    validate_path(&path)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let path_str = path.clone();
    blocking(move || storage::remove_icon(&effective_root, &path_str)).await??;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_emoji_sets(
    State(state): State<AppState>,
    Query(query): Query<IconsQuery>,
) -> Result<Json<Vec<EmojiSetSummary>>, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let summaries = blocking(move || storage::list_emoji_sets(&effective_root)).await??;
    Ok(Json(summaries))
}

pub async fn get_emoji_set(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<IconsQuery>,
) -> Result<Json<EmojiSet>, AppError> {
    validate_emoji_set_id(&id)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let id_str = id.clone();
    let set = blocking(move || storage::get_emoji_set(&effective_root, &id_str)).await??;
    Ok(Json(set))
}

pub async fn create_emoji_set(
    State(state): State<AppState>,
    Query(query): Query<IconsQuery>,
    Json(body): Json<CreateEmojiSetRequest>,
) -> Result<(StatusCode, Json<EmojiSet>), AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let req = body.clone();
    let set = blocking(move || storage::create_emoji_set(&effective_root, &req)).await??;
    Ok((StatusCode::CREATED, Json(set)))
}

pub async fn update_emoji_set(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<IconsQuery>,
    Json(body): Json<UpdateEmojiSetRequest>,
) -> Result<Json<EmojiSet>, AppError> {
    validate_emoji_set_id(&id)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let id_str = id.clone();
    let req = body.clone();
    let set = blocking(move || storage::update_emoji_set(&effective_root, &id_str, &req)).await??;
    Ok(Json(set))
}

pub async fn delete_emoji_set(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<IconsQuery>,
) -> Result<StatusCode, AppError> {
    validate_emoji_set_id(&id)?;
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let id_str = id.clone();
    blocking(move || storage::delete_emoji_set(&effective_root, &id_str)).await??;
    Ok(StatusCode::NO_CONTENT)
}
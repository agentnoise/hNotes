use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, tag_index_path, validate_path, WorkspaceQuery};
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

pub async fn list_templates(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<ListTemplatesResponse>, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let entries = blocking(move || storage::list_templates(&effective_root)).await??;
    Ok(Json(entries))
}

pub async fn create_template(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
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
    Query(query): Query<WorkspaceQuery>,
) -> Result<axum::http::StatusCode, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    blocking(move || storage::delete_template(&effective_root, &path)).await??;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

pub async fn instantiate_template(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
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

    index_created(&state, &query.root, &root_for_index, &result.path).await?;

    Ok((StatusCode::CREATED, Json(result)))
}

/// Bring the indexes up to date for a note or folder just made from a
/// template: tags and search (under the same workspace-prefixed paths every
/// other write uses) and the §53 task index; and raise a `note.created`
/// plugin event for each note (§80).
pub(crate) async fn index_created(
    state: &AppState,
    query_root: &Option<String>,
    root: &std::path::Path,
    created_path: &str,
) -> Result<(), AppError> {
    let (root_c, path_c) = (root.to_path_buf(), created_path.to_string());
    let notes = blocking(move || {
        let full = root_c.join(&path_c);
        let mut results = Vec::new();
        if full.is_dir() {
            collect_md_entries(&root_c, &path_c, &mut results);
        } else if path_c.ends_with(".md") {
            if let Ok(content) = std::fs::read_to_string(&full) {
                results.push((path_c.clone(), content));
            }
        }
        results
    })
    .await?;
    let now = super::notes::now_epoch_secs();
    for (rel, content) in &notes {
        let key = tag_index_path(query_root, rel);
        state.tag_index.write().await.update_note(&key, content);
        state.search_index.update_note(&key, content);
        super::notes::reindex_note_tasks(root, rel, content, now).await;
        state.plugin_runtime.dispatch_event(
            crate::plugins::runtime::PluginEvent::note("note.created", rel).with_content(content.clone()),
            Some(root.to_path_buf()),
        );
    }
    Ok(())
}

/// POST /api/v1/projects — §74 "New project": make `parent_path/name` from
/// the workspace's "Project" folder template, creating the built-in one first
/// when there is none.
pub async fn create_project(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<CreateProjectRequest>,
) -> Result<(StatusCode, Json<CreateProjectResponse>), AppError> {
    let parent = body.parent_path.unwrap_or_default().trim().trim_matches('/').to_string();
    if !parent.is_empty() {
        validate_path(&parent)?;
    }
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let (root_c, name, parent_c) = (root.clone(), body.name.clone(), parent.clone());
    let (made, template_created) = blocking(move || {
        storage::create_project(&root_c, name.trim(), (!parent_c.is_empty()).then_some(parent_c.as_str()))
    })
    .await?
    .map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => AppError::user(e, "A folder with that name already exists here".to_string()),
        std::io::ErrorKind::InvalidInput => {
            let msg = e.to_string();
            AppError::user(e, msg)
        }
        _ => AppError::new(e),
    })?;
    index_created(&state, &query.root, &root, &made.path).await?;
    let name = made.path.rsplit('/').next().unwrap_or(&made.path).to_string();
    let page = format!("{}/{}", made.path, crate::storage::helpers::overview_note_name(&name));
    Ok((
        StatusCode::CREATED,
        Json(CreateProjectResponse { path: made.path, page, template_created }),
    ))
}

#[derive(Debug, serde::Deserialize)]
pub struct CreateProjectRequest {
    pub name: String,
    pub parent_path: Option<String>,
}

#[derive(Debug, serde::Serialize)]
pub struct CreateProjectResponse {
    /// The new project folder.
    pub path: String,
    /// Its folder page (overview note), to open.
    pub page: String,
    /// True when the built-in Project template was created for this call.
    pub template_created: bool,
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
use super::blocking;
use super::link_updates;
use super::error::AppError;
use super::helpers::{
    resolve_effective_root, tag_index_path, validate_path, validate_root_path, WorkspaceQuery,
};
use super::state::AppState;
use crate::frontmatter;
use crate::storage::TrashEntry;
use crate::tags::collect_md_contents;
use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    Json,
};
use serde::{Deserialize, Serialize};

/// Request body for creating a new note or folder.
#[derive(Debug, Deserialize)]
pub struct CreateNoteRequest {
    /// The path for the new note or folder (relative to data root).
    pub path: String,
    /// Optional initial content for the note (ignored for folders).
    pub content: Option<String>,
    /// Whether to create a folder instead of a note.
    #[serde(default)]
    pub is_folder: bool,
}

/// Request body for updating a note.
#[derive(Debug, Deserialize)]
pub struct UpdateNoteRequest {
    /// The new content for the note.
    pub content: String,
    /// Optional epoch seconds timestamp for optimistic concurrency control.
    pub expected_modified: Option<u64>,
}

/// Request body for moving/renaming a note or folder.
#[derive(Debug, Deserialize)]
pub struct MoveRequest {
    /// The current path of the note or folder (relative to data root).
    pub old_path: String,
    /// The new path for the note or folder (relative to data root).
    pub new_path: String,
}

/// Response body for moving/renaming a note or folder.
#[derive(Debug, Serialize)]
pub struct MoveResponse {
    /// The relative path of the moved/renamed item.
    pub path: String,
    /// Notes and databases whose links were pointed at the new path.
    pub links_updated: Vec<String>,
}

/// Response body for creating a note or folder.
#[derive(Debug, Serialize)]
pub struct CreateNoteResponse {
    /// The relative path of the created note or folder.
    pub path: String,
}

/// Response body for updating a note.
#[derive(Debug, Serialize)]
pub struct UpdateNoteResponse {
    /// The relative path of the updated note.
    pub path: String,
    /// Modification time as Unix epoch seconds after the write.
    pub modified: u64,
}

/// Validates note content for basic sanity.
/// Rejects content containing null bytes, which can cause issues with
/// markdown rendering and file storage.
fn validate_content(content: &str) -> Result<(), AppError> {
    if content.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Content cannot contain null bytes",
            ),
            "Content cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

/// Formats a SystemTime as an HTTP-date string per RFC 7232 §7.1.1.1.
/// Falls back to the epoch timestamp ("Thu, 01 Jan 1970 00:00:00 GMT") for
/// pre-epoch timestamps, using 0 rather than the current time.
fn format_http_date(time: std::time::SystemTime) -> String {
    let secs = time
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Use chrono for reliable RFC 7232 HTTP-date formatting
    let dt = chrono::DateTime::from_timestamp(secs as i64, 0)
        .unwrap_or_else(|| chrono::DateTime::from_timestamp(0, 0).unwrap());
    dt.format("%a, %d %b %Y %H:%M:%S GMT").to_string()
}

/// GET /api/v1/notes/*path - Read a note's content as a streaming markdown response.
///
/// Returns the note content with Content-Type: text/markdown; charset=utf-8,
/// X-Modified-Time header containing epoch seconds, X-Banner header containing
/// the banner image path from frontmatter (or omitted if none), Last-Modified
/// header in RFC 7232 HTTP-date format, and Content-Length header.
/// Supports workspace scoping via the `?root=` query parameter.
pub async fn get_note(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Response, AppError> {
    // Validate the path before processing
    validate_path(&path)?;

    // Validate the root parameter for early rejection if present
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    // Resolve effective root directory for workspace scoping (with containment verification)
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    // Read file content and metadata in one blocking call using a single file handle
    // to avoid the TOCTOU window between separate read() and metadata() calls.
    let path_clone = path.clone();
    let result = blocking(move || {
        let safe_path = crate::storage::PathUtil::sanitize_path(&root_dir, &path_clone)?;
        if !safe_path.is_file() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "Note not found",
            ));
        }
        let mut file = std::fs::File::open(&safe_path)?;
        let metadata = file.metadata()?;
        let modified = metadata.modified()?;
        let size = metadata.len();
        let mut content = Vec::with_capacity(size as usize);
        std::io::Read::read_to_end(&mut file, &mut content)?;
        Ok::<_, std::io::Error>((content, modified, size))
    })
    .await??;

    let (content_bytes, modified, file_size) = result;

    // Parse frontmatter for the banner field (from_utf8_lossy avoids cloning the bytes)
    let lossy_str = String::from_utf8_lossy(&content_bytes);
    let fm = frontmatter::parse_frontmatter(&lossy_str);
    let banner = fm.banner;

    // Convert modification time to epoch seconds
    let modified_secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Build the response headers
    let last_modified_str = format_http_date(modified);
    let content_length_str = file_size.to_string();

    let mut response_builder = Response::builder()
        .status(StatusCode::OK)
        .header(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/markdown; charset=utf-8"),
        )
        .header("X-Modified-Time", modified_secs.to_string())
        .header("Last-Modified", last_modified_str)
        .header(header::CONTENT_LENGTH, content_length_str)
        // Prevent browser/CDN caching — stale mtime causes false 409 conflicts
        .header(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))
        // Expose custom headers to JavaScript (required for cross-origin requests)
        .header(
            "Access-Control-Expose-Headers",
            HeaderValue::from_static("X-Modified-Time, X-Banner"),
        );

    // Add X-Banner header if the note has a banner in frontmatter
    if let Some(ref banner_path) = banner {
        response_builder = response_builder.header(
            "X-Banner",
            HeaderValue::from_str(banner_path).unwrap_or_else(|_| HeaderValue::from_static("")),
        );
    }

    let response = response_builder
        .body(Body::from(content_bytes))
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to build response: {}", e))))?;

    Ok(response)
}

pub(crate) fn now_epoch_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// §53 — re-index a note's `- [ ]` tasks into the per-workspace sidecar.
/// Best-effort: failures are logged, never propagated to the note operation.
/// `rel_path` is relative to the workspace root.
pub(crate) async fn reindex_note_tasks(root_dir: &std::path::Path, rel_path: &str, content: &str, modified: i64) {
    let sidecar = crate::tasks::sidecar_path_for_root(root_dir);
    let rel = rel_path.to_string();
    let log = rel.clone();
    let tags = frontmatter::parse_frontmatter(content).tags.unwrap_or_default();
    let content = content.to_string();
    if let Ok(Err(e)) =
        blocking(move || crate::tasks::upsert_for_note(&sidecar, &rel, &content, &tags, modified)).await
    {
        tracing::warn!(path = %log, error = %e, "§53 task index upsert failed");
    }
}

/// §53 — remove a note's (or a folder subtree's) tasks from the sidecar.
async fn remove_note_tasks(root_dir: &std::path::Path, rel_prefix: &str) {
    let sidecar = crate::tasks::sidecar_path_for_root(root_dir);
    let prefix = rel_prefix.to_string();
    let log = prefix.clone();
    if let Ok(Err(e)) = blocking(move || crate::tasks::remove_prefix(&sidecar, &prefix)).await {
        tracing::warn!(path = %log, error = %e, "§53 task index remove failed");
    }
}

/// §53 — rewrite task paths after a note/folder move (content unchanged).
async fn rename_note_tasks(root_dir: &std::path::Path, old: &str, new: &str) {
    let sidecar = crate::tasks::sidecar_path_for_root(root_dir);
    let (old, new) = (old.to_string(), new.to_string());
    let log = old.clone();
    if let Ok(Err(e)) = blocking(move || crate::tasks::rename_path(&sidecar, &old, &new)).await {
        tracing::warn!(old = %log, error = %e, "§53 task index rename failed");
    }
}

/// §51 — schedule a debounced re-embed of a note. Fully gated: does nothing
/// unless the note's workspace has semantic search enabled. Best-effort — the
/// scheduler logs failures and never affects the note operation.
async fn reindex_note_embeddings(
    state: &AppState,
    root_query: &Option<String>,
    root_dir: &std::path::Path,
    rel_path: &str,
    content: &str,
    modified: i64,
) {
    let settings = crate::api::embeddings::embedding_settings_for_root(state, root_query).await;
    if !settings.enabled {
        return;
    }
    let tags = frontmatter::parse_frontmatter(content).tags.unwrap_or_default();
    crate::embeddings::indexer::schedule_note_reindex(
        state.ai_manager.clone(),
        root_dir.to_path_buf(),
        rel_path.to_string(),
        content.to_string(),
        tags,
        settings,
        modified,
    );
}

/// §51 — drop a note's (or a folder subtree's) embeddings after delete. Not
/// gated on the enabled flag: keeping the sidecar consistent is cheap and a
/// no-op when it doesn't exist.
async fn remove_note_embeddings(root_dir: &std::path::Path, rel_prefix: &str) {
    let sidecar = crate::embeddings::storage::sidecar_path_for_root(root_dir);
    let prefix = rel_prefix.to_string();
    let log = prefix.clone();
    if let Ok(Err(e)) =
        blocking(move || crate::embeddings::storage::remove_prefix(&sidecar, &prefix)).await
    {
        tracing::warn!(path = %log, error = %e, "§51 embeddings remove failed");
    }
}

/// §51 — rewrite embedding paths after a note/folder move (content unchanged,
/// so vectors stay valid). No-op when no sidecar exists.
async fn rename_note_embeddings(root_dir: &std::path::Path, old: &str, new: &str) {
    let sidecar = crate::embeddings::storage::sidecar_path_for_root(root_dir);
    let (old, new) = (old.to_string(), new.to_string());
    let log = old.clone();
    if let Ok(Err(e)) =
        blocking(move || crate::embeddings::storage::rename_path(&sidecar, &old, &new)).await
    {
        tracing::warn!(old = %log, error = %e, "§51 embeddings rename failed");
    }
}

/// POST /api/v1/notes - Create a new note or folder.
///
/// Supports workspace scoping via `?root=` query parameter.
pub async fn create_note(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<CreateNoteRequest>,
) -> Result<(StatusCode, Json<CreateNoteResponse>), AppError> {
    // Validate the path before proceeding
    validate_path(&body.path)?;

    if let Some(ref content) = body.content {
        validate_content(content)?;
    }

    // Resolve the effective root for workspace scoping
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let path_for_response = body.path.clone();
    let is_folder = body.is_folder;
    let content = body.content.unwrap_or_default();
    let path = body.path;
    let path_for_tag = tag_index_path(&query.root, &path);
    let content_for_tag = content.clone();
    let tag_index = state.tag_index.clone();

    if is_folder {
        let storage = state.storage.clone();
        let root_clone = root_dir.clone();
        blocking(move || storage.create_folder_at(&root_clone, &path)).await??;
    } else {
        let storage = state.storage.clone();
        let root_clone = root_dir.clone();
        let root_clone2 = root_dir.clone();
        let content_clone = content.clone();
        blocking(move || -> std::io::Result<()> {
            storage.create_note_at(&root_clone, &path)?;
            if !content_clone.is_empty() {
                if let Err(e) = storage.write_note_at(&root_clone2, &path, &content_clone, None)
                {
                    let _ = storage.move_to_trash_at(&root_clone2, &path);
                    return Err(e);
                }
            }
            Ok(())
        })
        .await??;

        if !content_for_tag.is_empty() {
            let mut index = tag_index.write().await;
            index.update_note(&path_for_tag, &content_for_tag);
        }
        if !content_for_tag.is_empty() {
            state.search_index.update_note(&path_for_tag, &content_for_tag);
        }
        reindex_note_tasks(&root_dir, &path_for_response, &content_for_tag, now_epoch_secs()).await;
        reindex_note_embeddings(&state, &query.root, &root_dir, &path_for_response, &content_for_tag, now_epoch_secs()).await;
        state.plugin_runtime.dispatch_event(
            crate::plugins::runtime::PluginEvent::note("note.created", &path_for_response).with_content(content_for_tag.clone()),
            Some(root_dir.clone()),
        );
    }

    Ok((
        StatusCode::CREATED,
        Json(CreateNoteResponse {
            path: path_for_response,
        }),
    ))
}

/// PUT /api/v1/notes/*path - Update a note's content.
///
/// Supports workspace scoping via `?root=` query parameter.
pub async fn update_note(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<UpdateNoteRequest>,
) -> Result<Json<UpdateNoteResponse>, AppError> {
    validate_path(&path)?;
    validate_content(&body.content)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let path_for_response = path.clone();
    let expected_modified = body
        .expected_modified
        .map(|secs| std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(secs));
    let content = body.content;
    let content_for_tags = content.clone();
    let tag_index = state.tag_index.clone();
    let path_for_tags = tag_index_path(&query.root, &path);

    let storage = state.storage.clone();
    let root_clone = root_dir.clone();
    let modified = blocking(move || {
        let final_path =
            storage.write_note_at(&root_clone, &path, &content, expected_modified)?;
        let meta = std::fs::metadata(&final_path)?;
        let mtime = meta.modified()?;
        let epoch_secs = mtime
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Ok::<u64, std::io::Error>(epoch_secs)
    })
    .await??;

    let mut index = tag_index.write().await;
    index.update_note(&path_for_tags, &content_for_tags);
    drop(index);

    state.search_index.update_note(&path_for_tags, &content_for_tags);

    reindex_note_tasks(&root_dir, &path_for_response, &content_for_tags, modified as i64).await;
    reindex_note_embeddings(&state, &query.root, &root_dir, &path_for_response, &content_for_tags, modified as i64).await;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent::note("note.saved", &path_for_response).with_content(content_for_tags.clone()),
        Some(root_dir.clone()),
    );

    Ok(Json(UpdateNoteResponse {
        path: path_for_response,
        modified,
    }))
}

/// DELETE /api/v1/notes/*path - Move a note to trash.
///
/// Returns 200 with a `TrashEntry` body (rather than 204 No Content) so the
/// frontend can offer one-click undo. Standard REST convention prefers 204
/// for deletions, but this endpoint intentionally returns the deleted item's
/// metadata to support the trash-restore workflow.
///
/// Supports workspace scoping via `?root=` query parameter.
pub async fn delete_note(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<TrashEntry>, AppError> {
    validate_path(&path)?;
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    Ok(Json(trash_item(&state, &query.root, &root_dir, path).await?))
}

/// Move one file or folder to the trash and drop it from every index (tags,
/// search, tasks, embeddings, icons). `path` must already be validated.
pub(super) async fn trash_item(
    state: &AppState,
    query_root: &Option<String>,
    root_dir: &std::path::Path,
    path: String,
) -> Result<TrashEntry, AppError> {
    let root_dir = root_dir.to_path_buf();
    let storage = state.storage.clone();
    let tag_index = state.tag_index.clone();
    let path_for_tags = tag_index_path(query_root, &path);

    let root_clone = root_dir.clone();
    let path_for_icons = path.clone();
    let entry = blocking(move || storage.move_to_trash_at(&root_clone, &path)).await??;

    let mut index = tag_index.write().await;
    if entry.is_dir {
        index.remove_prefix(&path_for_tags);
    } else {
        index.remove_path(&path_for_tags);
    }
    drop(index);

    if entry.is_dir {
        state.search_index.remove_prefix(&path_for_tags);
    } else {
        state.search_index.remove_path(&path_for_tags);
    }

    remove_note_tasks(&root_dir, &path_for_icons).await;
    remove_note_embeddings(&root_dir, &path_for_icons).await;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent::note("note.deleted", &path_for_icons),
        Some(root_dir.clone()),
    );

    let root_for_icons = root_dir.clone();
    blocking(move || {
        if let Err(e) = crate::icons::storage::remove_icons_for_path(&root_for_icons, &path_for_icons) {
            tracing::warn!(path = %path_for_icons, error = %e, "Failed to clean up icons for deleted note");
        }
    })
    .await?;

    Ok(entry)
}

/// PUT /api/v1/notes/move - Move or rename a note or folder.
///
/// Supports workspace scoping via `?root=` query parameter.
pub async fn move_note(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<MoveRequest>,
) -> Result<(StatusCode, Json<MoveResponse>), AppError> {
    validate_path(&body.old_path)?;
    validate_path(&body.new_path)?;
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let before = link_updates::snapshot(&state, &root_dir).await;
    let old_path = body.old_path.clone();
    let path = move_item(&state, &query.root, &root_dir, body.old_path, body.new_path).await?;
    let moves = vec![(old_path, path.clone())];
    let links_updated = link_updates::update_links(&state, &query.root, &root_dir, before, moves).await;
    Ok((StatusCode::OK, Json(MoveResponse { path, links_updated })))
}

/// Move or rename one file or folder and carry it over in every index (tags,
/// search, tasks, embeddings, icons). Both paths must already be validated.
/// Returns the new path, relative to the workspace root. Links to it are the
/// caller's job ([`link_updates`]), once per request.
pub(super) async fn move_item(
    state: &AppState,
    query_root: &Option<String>,
    root_dir: &std::path::Path,
    old_path: String,
    new_path: String,
) -> Result<String, AppError> {
    let root_dir = root_dir.to_path_buf();
    let old_path_for_tags = tag_index_path(query_root, &old_path);
    let old_path_for_icons = old_path.clone();
    let tag_index = state.tag_index.clone();
    let storage = state.storage.clone();

    let root_clone = root_dir.clone();
    let new_abs_path =
        blocking(move || storage.move_or_rename_at(&root_clone, &old_path, &new_path)).await??;

    let relative_path = state.storage.relative_path_from(&new_abs_path, &root_dir);

    let new_abs_path_clone = new_abs_path.clone();
    let is_dir = blocking(move || new_abs_path_clone.is_dir()).await?;

    if is_dir {
        let workspace_root = root_dir.clone();
        let child_contents =
            blocking(move || collect_md_contents(&new_abs_path, &workspace_root))
                .await?
                .unwrap_or_else(|e| {
                    // The move itself is done, so don't report it as failed.
                    tracing::warn!(error = %e, "Failed to re-read a moved folder for indexing");
                    Vec::new()
                });

        let mut index = tag_index.write().await;
        index.remove_prefix(&old_path_for_tags);
        for (rel_path, content) in &child_contents {
            let indexed_path = tag_index_path(query_root, rel_path);
            index.update_note(&indexed_path, content);
        }
        drop(index);

        state.search_index.remove_prefix(&old_path_for_tags);
        for (rel_path, content) in &child_contents {
            let indexed_path = tag_index_path(query_root, rel_path);
            state.search_index.update_note(&indexed_path, content);
        }
    } else {
        // Only markdown notes are full-text/tag indexed. Other first-class
        // files (.whiteboard, .hnotesdb) are JSON — feeding their content to
        // the indexes would pollute search results and corrupt frontmatter
        // parsing. We still clear the old path below so a rename away from
        // .md is cleaned up correctly.
        let is_markdown = relative_path.ends_with(".md");
        let content = if is_markdown {
            let relative_path_clone = relative_path.clone();
            let workspace_root = root_dir.clone();
            blocking(move || {
                let full_path = workspace_root.join(&relative_path_clone);
                std::fs::read_to_string(&full_path)
            })
            .await?
            .ok()
        } else {
            None
        };

        let mut index = tag_index.write().await;
        index.remove_path(&old_path_for_tags);
        if let Some(ref content) = content {
            let indexed_path = tag_index_path(query_root, &relative_path);
            index.update_note(&indexed_path, content);
        }
        drop(index);

        state.search_index.remove_path(&old_path_for_tags);
        if let Some(content) = content {
            let indexed_path = tag_index_path(query_root, &relative_path);
            state.search_index.update_note(&indexed_path, &content);
        }
    }

    rename_note_tasks(&root_dir, &old_path_for_icons, &relative_path).await;
    rename_note_embeddings(&root_dir, &old_path_for_icons, &relative_path).await;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent { old_path: Some(old_path_for_icons.clone()), ..crate::plugins::runtime::PluginEvent::note("note.renamed", &relative_path) },
        Some(root_dir.clone()),
    );

    let root_for_icons = root_dir.clone();
    let new_path_for_icons = relative_path.clone();
    blocking(move || {
        if let Err(e) = crate::icons::storage::rename_icon_path(&root_for_icons, &old_path_for_icons, &new_path_for_icons) {
            tracing::warn!(old_path = %old_path_for_icons, new_path = %new_path_for_icons, error = %e, "Failed to rename icon path after move");
        }
    })
    .await?;

    Ok(relative_path)
}

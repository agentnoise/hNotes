use crate::api::error::AppError;
use crate::api::state::{blocking, AppState};
use crate::workspaces::{marker, Workspace};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Error code returned when create/update is called against a directory
/// that has no `.hnotes-workspace` marker. The frontend keys off this to
/// decide whether to retry with `initialize: true` or to surface the
/// "this isn't a workspace yet" UX.
pub const ERR_MARKER_MISSING: &str = "MARKER_MISSING";

/// Custom deserializer that distinguishes between a missing field, an explicit
/// null, and a present value. This is the "nullable if present" pattern:
/// - Field absent from JSON → `None` (don't change)
/// - Field present as `null` → `Some(None)` (clear the value)
/// - Field present with a value → `Some(Some(value))`
mod nullable_option {
    use serde::de::Deserializer;
    use serde::Deserialize;

    pub fn deserialize<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        D: Deserializer<'de>,
        T: Deserialize<'de>,
    {
        // Use Option<T> as the deserialization hint: when the field is present
        // and the value is `null`, serde deserializes it as `None`. When the
        // field is present with a real value, it becomes `Some(value)`. We wrap
        // that in another `Some` to distinguish from the absent-field case.
        let opt = Option::<T>::deserialize(deserializer)?;
        Ok(Some(opt))
    }
}

/// Request body for creating a new workspace.
///
/// When `initialize` is true and the target directory has no
/// `.hnotes-workspace` marker, the backend writes one as part of the
/// create. Otherwise a missing marker yields a 400 with code
/// `MARKER_MISSING`. Defaults to false so API clients have to opt in to
/// initialization explicitly; the UI passes `true` because going through
/// the choose-folder + name + create form is itself the user's consent.
#[derive(Debug, Deserialize)]
pub struct CreateWorkspaceRequest {
    pub name: String,
    pub root_path: String,
    pub settings: Option<HashMap<String, String>>,
    #[serde(default)]
    pub initialize: bool,
    /// §73 — start an empty folder with Inbox / Projects / Journal /
    /// Learning (see `workspaces::starter`). Ignored when the folder already
    /// holds anything visible.
    #[serde(default)]
    pub starter_folders: bool,
}

/// Request body for updating an existing workspace (partial).
///
/// `open_tabs` and `active_tab` use the double-Option pattern:
/// - `Some(Some(value))` → set the field to the given value
/// - `Some(None)` → explicitly set the field to null (clear it)
/// - `None` → don't change the field (omit from request)
#[derive(Debug, Deserialize)]
pub struct UpdateWorkspaceRequest {
    pub name: Option<String>,
    pub root_path: Option<String>,
    pub settings: Option<HashMap<String, String>>,
    /// Set tab paths. `Some(Some([...]))` replaces tabs, `Some(None)` clears them,
    /// `None` (field omitted) leaves them unchanged.
    #[serde(default, deserialize_with = "nullable_option::deserialize")]
    pub open_tabs: Option<Option<Vec<String>>>,
    /// Set active tab. `Some(Some("path"))` sets it, `Some(None)` clears it,
    /// `None` (field omitted) leaves it unchanged.
    #[serde(default, deserialize_with = "nullable_option::deserialize")]
    pub active_tab: Option<Option<String>>,
    /// When `root_path` is being changed to a directory without a marker,
    /// write a marker as part of the update. Same semantics as create.
    #[serde(default)]
    pub initialize: bool,
}

/// Request body for setting the active workspace.
#[derive(Debug, Deserialize)]
pub struct SetActiveWorkspaceRequest {
    pub workspace_id: String,
}

/// Full workspace response.
#[derive(Debug, Serialize)]
pub struct WorkspaceResponse {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub settings: HashMap<String, String>,
    pub created_at: u64,
    pub open_tabs: Option<Vec<String>>,
    pub active_tab: Option<String>,
    /// Only on create with `starter_folders: true`: whether the starter
    /// folders were added (`false` when the folder wasn't empty).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub starter_folders: Option<bool>,
}

/// Active workspace response.
#[derive(Debug, Serialize)]
pub struct ActiveWorkspaceResponse {
    pub workspace_id: Option<String>,
}

/// Validates that workspace name is non-empty and root_path is an absolute,
/// existing directory that does not contain path traversal sequences.
fn validate_workspace_fields(name: Option<&str>, root_path: Option<&str>) -> Result<(), AppError> {
    if let Some(n) = name {
        if n.trim().is_empty() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace name cannot be empty",
                ),
                "Workspace name cannot be empty".to_string(),
            ));
        }
    }
    if let Some(p) = root_path {
        let trimmed = p.trim();
        if trimmed.is_empty() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace root_path cannot be empty",
                ),
                "Workspace root_path cannot be empty".to_string(),
            ));
        }
        // Require an absolute path. Accepts POSIX (`/…`) and Windows
        // (`C:\…`, UNC) forms via the shared predicate so the create/update
        // gate agrees with `resolve_effective_root` and the tag-index keying.
        if !crate::storage::path_util::is_absolute_root(trimmed) {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace root_path must be an absolute path",
                ),
                "Workspace root_path must be an absolute path (e.g. /home/user/Notes or C:\\Users\\You\\Notes)".to_string(),
            ));
        }
        // Defense-in-depth: reject path traversal sequences in root_path
        if trimmed.split(&['/', '\\']).any(|segment| segment == "..") {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace root_path cannot contain '..' path segments",
                ),
                "Workspace root_path cannot contain '..' path segments".to_string(),
            ));
        }
        // Verify the directory exists and is actually a directory
        let canonical = crate::storage::path_util::canonicalize(trimmed).map_err(|e| {
            AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("Workspace root_path does not exist or is not accessible: {}", e),
                ),
                "The selected directory does not exist or is not accessible. Please choose an existing folder.".to_string(),
            )
        })?;
        if !canonical.is_dir() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Workspace root_path must be a directory, not a file",
                ),
                "The selected path is a file, not a directory. Please choose a folder.".to_string(),
            ));
        }
    }
    Ok(())
}

/// Verify the workspace marker sidecar at `root_path`, writing one when
/// `initialize` is true. Returns `Err` with code `MARKER_MISSING` when the
/// marker is absent and the caller didn't opt in to initialization — the
/// frontend interprets this as "ask the user to confirm" or, in the UI's
/// case, retries with `initialize: true`.
///
/// The marker is the consent token: any path the user has actually walked
/// through the choose-folder flow already carries a marker (or will, after
/// this call writes one). API clients without the `initialize` flag get a
/// loud refusal instead of a silent workspace registration in `/etc`.
fn ensure_workspace_marker(
    root_path: &str,
    workspace_id: &str,
    initialize: bool,
) -> Result<(), AppError> {
    let root = std::path::Path::new(root_path);
    if marker::has_marker(root) {
        return Ok(());
    }
    if !initialize {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Workspace marker missing",
            ),
            "This directory has not been initialized as an hnotes workspace. \
             Confirm to create a workspace marker here."
                .to_string(),
        )
        .with_code(ERR_MARKER_MISSING));
    }
    marker::write_marker(root, workspace_id).map_err(|e| {
        AppError::new(std::io::Error::other(format!(
            "Failed to write workspace marker: {}",
            e
        )))
    })
}

/// Checks that a new root_path does not nest inside or contain any existing
/// workspace root. Returns an AppError with a descriptive message if overlap
/// is detected. The root_path should already be validated as an absolute,
/// existing directory.
fn check_workspace_overlap(
    root_path: &str,
    existing_workspaces: &[Workspace],
    exclude_id: Option<&str>,
) -> Result<(), AppError> {
    let canonical_new = crate::storage::path_util::canonicalize(root_path).map_err(|e| {
        AppError::new(std::io::Error::other(format!(
            "Failed to canonicalize workspace root: {}",
            e
        )))
    })?;

    for existing in existing_workspaces {
        // Skip the workspace being updated (if we're updating)
        if let Some(excluded) = exclude_id {
            if existing.id == excluded {
                continue;
            }
        }

        let canonical_existing = match crate::storage::path_util::canonicalize(&existing.root_path) {
            Ok(p) => p,
            Err(_) => continue, // Skip workspaces whose root no longer exists
        };

        // Same directory is not nesting — skip (let duplicate-name check handle it)
        if canonical_new == canonical_existing {
            continue;
        }

        // Check if new root is inside an existing workspace
        if canonical_new.starts_with(&canonical_existing) {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!(
                        "This path is already inside workspace '{}'",
                        existing.name
                    ),
                ),
                format!(
                    "This path is already inside workspace '{}'. Choose a different folder.",
                    existing.name
                ),
            ));
        }

        // Check if existing workspace is inside the new root
        if canonical_existing.starts_with(&canonical_new) {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!(
                        "Workspace '{}' is already inside this path",
                        existing.name
                    ),
                ),
                format!(
                    "Workspace '{}' is already inside this path. Choose a different folder.",
                    existing.name
                ),
            ));
        }
    }

    Ok(())
}

/// Converts a Workspace model to a WorkspaceResponse.
fn workspace_to_response(w: &Workspace) -> WorkspaceResponse {
    WorkspaceResponse {
        id: w.id.clone(),
        name: w.name.clone(),
        root_path: w.root_path.clone(),
        settings: w.settings.clone(),
        created_at: w.created_at,
        open_tabs: w.open_tabs.clone(),
        active_tab: w.active_tab.clone(),
        starter_folders: None,
    }
}

/// GET /api/v1/workspaces — List all workspaces.
///
/// Returns a JSON array of workspace objects.
pub async fn list_workspaces(
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkspaceResponse>>, AppError> {
    let config = state.workspace_manager.config().await;
    let workspaces: Vec<WorkspaceResponse> = config
        .workspaces
        .iter()
        .map(workspace_to_response)
        .collect();
    Ok(Json(workspaces))
}

/// GET /api/v1/workspaces/active — Get the currently active workspace preference.
///
/// Returns `{workspace_id: string}` when a preference is set, or 404 if none.
pub async fn get_active_workspace(
    State(state): State<AppState>,
) -> Result<Json<ActiveWorkspaceResponse>, AppError> {
    let active_id = state.workspace_manager.active_workspace_id().await;
    match active_id {
        Some(id) => Ok(Json(ActiveWorkspaceResponse {
            workspace_id: Some(id),
        })),
        None => Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "No active workspace set"),
            "No active workspace set".to_string(),
        )),
    }
}

/// How long a request waits for a new workspace's notes to be indexed. A big
/// folder carries on behind it.
const INDEX_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// Index the notes already in a folder that just became a workspace, so
/// search, tags and tasks have them.
async fn index_workspace(state: &AppState, root_path: &str) {
    let (indexer, root_path) = (state.note_indexer.clone(), root_path.to_string());
    let job = tokio::spawn(async move {
        let root = std::path::PathBuf::from(&root_path);
        match indexer.reconcile(Some(root_path), &root, None).await {
            Ok(s) => tracing::info!(root = %root.display(), notes = s.updated, "new workspace indexed"),
            Err(e) => tracing::warn!(root = %root.display(), error = %e, "indexing a new workspace failed"),
        }
    });
    let _ = tokio::time::timeout(INDEX_WAIT, job).await;
}

/// POST /api/v1/workspaces — Create a new workspace.
///
/// Validates that name and root_path are non-empty and the name is unique
/// (case-insensitive). Returns 201 Created with the new workspace.
pub async fn create_workspace(
    State(state): State<AppState>,
    Json(body): Json<CreateWorkspaceRequest>,
) -> Result<(StatusCode, Json<WorkspaceResponse>), AppError> {
    validate_workspace_fields(Some(&body.name), Some(&body.root_path))?;

    // Check that the new root doesn't overlap with any existing workspace
    {
        let config = state.workspace_manager.config().await;
        check_workspace_overlap(&body.root_path, &config.workspaces, None)?;
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    // §73 — decide on starter folders before persisting, so the daily-note
    // setting can be saved with the workspace. Only an empty folder gets them.
    let starter = if body.starter_folders {
        let root = std::path::PathBuf::from(body.root_path.trim());
        blocking(move || super::starter::is_empty_vault(&root)).await??
    } else {
        false
    };
    let mut settings = body.settings.unwrap_or_default();
    if starter {
        settings
            .entry(super::starter::DAILY_NOTE_FOLDER_KEY.to_string())
            .or_insert_with(|| super::starter::DAILY_FOLDER.to_string());
    }

    let workspace = Workspace {
        id: uuid::Uuid::new_v4().to_string(),
        name: body.name.trim().to_string(),
        root_path: body.root_path.trim().to_string(),
        settings,
        created_at: now,
        open_tabs: None,
        active_tab: None,
    };

    // Marker check happens after id assignment but before persistence so
    // the on-disk marker matches the workspace it belongs to. If marker
    // writing fails the workspace is not registered — better than leaving
    // a marker that points to a workspace that was never persisted.
    ensure_workspace_marker(&workspace.root_path, &workspace.id, body.initialize)?;

    state
        .workspace_manager
        .create_workspace(workspace.clone())
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::user(e, "A workspace with this name already exists".to_string())
            }
            _ => AppError::new(e),
        })?;

    let mut response = workspace_to_response(&workspace);
    if body.starter_folders {
        let mut added = false;
        if starter {
            let storage = state.storage.clone();
            let root = std::path::PathBuf::from(&workspace.root_path);
            // The workspace exists by now; a failure here only costs the
            // starter layout, so it's logged and reported, not an error.
            match blocking(move || super::starter::create(&storage, &root)).await {
                Ok(Ok(())) => added = true,
                Ok(Err(e)) => tracing::warn!(error = %e, "§73 starter folders failed"),
                Err(e) => tracing::warn!(error = ?e.error, "§73 starter folders failed"),
            }
        }
        response.starter_folders = Some(added);
    }
    index_workspace(&state, &workspace.root_path).await;

    Ok((StatusCode::CREATED, Json(response)))
}

/// PUT /api/v1/workspaces/:id — Update an existing workspace (partial update).
///
/// Any of name, root_path, or settings may be provided.
/// Duplicate name check is performed atomically inside the write lock to
/// prevent TOCTOU races.
/// Returns 404 if the workspace does not exist.
pub async fn update_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<UpdateWorkspaceRequest>,
) -> Result<(StatusCode, Json<WorkspaceResponse>), AppError> {
    validate_workspace_fields(body.name.as_deref(), body.root_path.as_deref())?;

    // If root_path is being changed, check for overlap with other workspaces
    // AND ensure the new directory has a marker (or get permission to write one).
    let mut old_root = None;
    if let Some(ref new_root) = body.root_path {
        let config = state.workspace_manager.config().await;
        old_root = config.workspaces.iter().find(|w| w.id == id).map(|w| w.root_path.clone());
        check_workspace_overlap(new_root, &config.workspaces, Some(&id))?;
        ensure_workspace_marker(new_root, &id, body.initialize)?;
    }

    let new_root = body.root_path.as_deref().map(|r| r.trim().to_string());
    let id_clone = id.clone();
    let found = state
        .workspace_manager
        .update_workspace(&id, body.name.as_deref(), |workspace| {
            if let Some(ref name) = body.name {
                workspace.name = name.trim().to_string();
            }
            if let Some(ref root_path) = body.root_path {
                workspace.root_path = root_path.trim().to_string();
            }
            if let Some(settings) = body.settings {
                workspace.settings = settings;
            }
            // Double-Option pattern: Some(Some(val)) = set, Some(None) = clear, None = skip
            if let Some(open_tabs) = body.open_tabs {
                workspace.open_tabs = open_tabs;
            }
            if let Some(active_tab) = body.active_tab {
                workspace.active_tab = active_tab;
            }
        })
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::user(e, "A workspace with this name already exists".to_string())
            }
            _ => AppError::new(e),
        })?;

    if !found {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Workspace not found"),
            "Workspace not found".to_string(),
        ));
    }

    let config = state.workspace_manager.config().await;
    let workspace = config
        .workspaces
        .into_iter()
        .find(|w| w.id == id_clone)
        .ok_or_else(|| AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Workspace not found"),
            "Workspace not found".to_string(),
        ))?;

    if let Some(root) = new_root.filter(|r| Some(r) != old_root.as_ref()) {
        index_workspace(&state, &root).await;
    }

    Ok((StatusCode::OK, Json(workspace_to_response(&workspace))))
}

/// DELETE /api/v1/workspaces/:id — Delete a workspace.
///
/// Returns 204 No Content on success, 404 if the workspace does not exist.
/// Does NOT delete files on disk.
pub async fn delete_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    let found = state.workspace_manager.delete_workspace(&id).await?;
    if !found {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Workspace not found"),
            "Workspace not found".to_string(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// PUT /api/v1/workspaces/active — Set the active workspace preference.
///
/// Body: `{workspace_id: string}`. Returns 204 No Content on success.
/// Returns 400 if workspace_id is empty or the workspace does not exist.
pub async fn set_active_workspace(
    State(state): State<AppState>,
    Json(body): Json<SetActiveWorkspaceRequest>,
) -> Result<StatusCode, AppError> {
    if body.workspace_id.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "workspace_id cannot be empty",
            ),
            "workspace_id cannot be empty".to_string(),
        ));
    }

    state
        .workspace_manager
        .set_active(body.workspace_id)
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::InvalidInput => {
                AppError::user(e, "Workspace not found".to_string())
            }
            _ => AppError::new(e),
        })?;

    Ok(StatusCode::NO_CONTENT)
}

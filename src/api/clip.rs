//! §83 `POST /api/v1/clip` — the web clipper, in core.
//!
//! The browser extension posts a page converted to Markdown; the note is
//! written through the normal note API (indexed, events raised) with the
//! workspace's clipper settings (`crate::clipper`). Older extension builds
//! post to `/api/v1/plugins/web-clipper/clip`; while no plugin of that id is
//! installed, plugin dispatch hands those requests here.

use std::path::PathBuf;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::error::AppError;
use super::helpers::{resolve_root_or_workspace, WorkspaceQuery};
use super::state::{blocking, AppState};
use crate::clipper::{self, ClipRequest, ClipSettings};

/// Numbered names tried when the clip's name is taken (`name-2.md` …).
const MAX_ATTEMPTS: u32 = 50;

#[derive(Debug, Default, Deserialize)]
pub struct ClipQuery {
    pub root: Option<String>,
    /// A workspace id, as the extension sends it.
    pub workspace: Option<String>,
}

/// POST /api/v1/clip?workspace=<uuid> (or ?root=<path>)
pub async fn clip(
    State(state): State<AppState>,
    Query(query): Query<ClipQuery>,
    Json(req): Json<ClipRequest>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let root = resolve_root_or_workspace(&state, query.root.as_deref(), query.workspace.as_deref()).await?;
    clip_into(&state, root, req).await
}

/// The workspace's clipper settings: its `web-clipper` config doc, else what
/// the web-clipper plugin had saved there, else the defaults.
pub fn settings_for(root: &std::path::Path) -> ClipSettings {
    match crate::storage::workspace_config::read(root, clipper::CONFIG_NAME) {
        Ok(Some(doc)) => ClipSettings::from_doc(&doc),
        Ok(None) => {
            let old = crate::plugins::workspace::settings(root, "web-clipper");
            if old.is_empty() {
                ClipSettings::default()
            } else {
                ClipSettings::from_plugin_settings(&old)
            }
        }
        Err(e) => {
            tracing::warn!(error = %e, "unreadable web-clipper settings; using the defaults");
            ClipSettings::default()
        }
    }
}

/// Write a clip into the workspace at `root`. Answers `201 {"path"}`; a bad
/// request is `400 {"error"}`.
pub async fn clip_into(state: &AppState, root: PathBuf, req: ClipRequest) -> Result<(StatusCode, Json<Value>), AppError> {
    let settings_root = root.clone();
    let settings = blocking(move || Ok::<_, std::io::Error>(settings_for(&settings_root))).await??;
    let note = clipper::build(&req, &settings, chrono::Utc::now())
        .map_err(|m| AppError::user(std::io::Error::new(std::io::ErrorKind::InvalidInput, m.clone()), m))?;

    // The note API scopes by `?root=`; the default workspace is no root.
    let ws_root = (root != state.storage.root_dir).then(|| root.to_string_lossy().into_owned());
    for n in 1..=MAX_ATTEMPTS {
        let path = note.path(n);
        let result = super::notes::create_note(
            State(state.clone()),
            Query(WorkspaceQuery { root: ws_root.clone() }),
            Json(super::notes::CreateNoteRequest { path, content: Some(note.content.clone()), is_folder: false }),
        )
        .await;
        match result {
            Ok((_, Json(created))) => return Ok((StatusCode::CREATED, Json(json!({ "path": created.path })))),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    let msg = format!("{} and {} numbered copies already exist", note.path(1), MAX_ATTEMPTS - 1);
    Err(AppError::user(std::io::Error::new(std::io::ErrorKind::AlreadyExists, msg.clone()), msg))
}

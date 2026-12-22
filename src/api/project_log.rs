//! §76 log to project: add a dated entry to a project's `Log.md`.
//!
//! `POST /api/v1/project-log {project, text, date?, source?}` writes `text`
//! under `## YYYY-MM-DD` in `<project>/Log.md` (see `mdtext::add_log_entry`),
//! creating the note on first use. `source` (the daily note the text came
//! from) is linked at the end of the entry. The note is written through
//! `notes::create_note` / `notes::update_note` like any edit, so indexes and
//! plugin events follow, and a log changed meanwhile is refused, not
//! overwritten. The MCP `log_to_project` tool calls [`write_log`] too.

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::state::{blocking, AppState};

pub use crate::mdtext::PROJECT_LOG_NOTE as LOG_NOTE;

#[derive(Debug, Deserialize)]
pub struct LogRequest {
    /// The project folder, workspace-relative.
    pub project: String,
    /// Markdown to log.
    pub text: String,
    /// `YYYY-MM-DD`; today when missing.
    #[serde(default)]
    pub date: Option<String>,
    /// The note the text came from (linked from the entry).
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct LogResponse {
    /// The log note, workspace-relative.
    pub log_path: String,
    pub date: String,
    /// Wikilink target of the entry's day: `<project>/Log#YYYY-MM-DD`.
    pub link: String,
    /// The project's name (its folder's name).
    pub project_name: String,
    /// Whether the log note was created by this entry.
    pub created: bool,
}

fn bad(msg: &str) -> AppError {
    AppError::user(std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.to_string()), msg.to_string())
}

fn visible(path: &str, what: &str) -> Result<String, AppError> {
    let p = path.trim().trim_matches('/').to_string();
    if p.is_empty() {
        return Err(bad(&format!("Missing {what}")));
    }
    validate_path(&p)?;
    if p.split('/').any(|s| s.starts_with('.')) {
        return Err(bad(&format!("The {what} can't be hidden")));
    }
    Ok(p)
}

pub async fn log_to_project(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<LogRequest>,
) -> Result<Json<LogResponse>, AppError> {
    write_log(&state, &query.root, req).await.map(Json)
}

/// Write one log entry (shared by the endpoint and the MCP tool).
pub async fn write_log(state: &AppState, query_root: &Option<String>, req: LogRequest) -> Result<LogResponse, AppError> {
    let project = visible(&req.project, "project folder")?;
    let source = match req.source.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(visible(s, "source note")?),
        None => None,
    };
    let date = match req.date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| bad("The date must be YYYY-MM-DD"))?,
        None => chrono::Local::now().date_naive(),
    };
    if req.text.trim().is_empty() {
        return Err(bad("Nothing to log: the text is empty"));
    }
    let root = resolve_effective_root(&state.storage.root_dir, query_root)?;

    // The project must be a folder; reuse an existing log note whatever its case.
    let (dir_rel, r) = (project.clone(), root.clone());
    let existing = blocking(move || -> std::io::Result<Option<String>> {
        let dir = crate::storage::path_util::PathUtil::sanitize_path(&crate::storage::path_util::canonicalize(&r)?, &dir_rel)?;
        if !dir.is_dir() {
            return Err(std::io::Error::new(std::io::ErrorKind::NotFound, "no such project folder"));
        }
        for e in std::fs::read_dir(&dir)? {
            let name = e?.file_name().to_string_lossy().into_owned();
            if name.eq_ignore_ascii_case(LOG_NOTE) {
                return Ok(Some(name));
            }
        }
        Ok(None)
    })
    .await?
    .map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => bad(&format!("No project folder \"{project}\"")),
        _ => AppError::new(e),
    })?;

    let project_name = project.rsplit('/').next().unwrap_or(&project).to_string();
    let entry = crate::mdtext::entry_with_source(&req.text, source.as_deref());
    let created = existing.is_none();
    let log_path = format!("{project}/{}", existing.as_deref().unwrap_or(LOG_NOTE));
    let ws = || Query(WorkspaceQuery { root: query_root.clone() });

    if created {
        let content = crate::mdtext::add_log_entry("", &project_name, date, &entry).map_err(|m| bad(&m))?;
        let _ = super::notes::create_note(
            State(state.clone()),
            ws(),
            Json(super::notes::CreateNoteRequest { path: log_path.clone(), content: Some(content), is_folder: false }),
        )
        .await?;
    } else {
        let resp = super::notes::get_note(State(state.clone()), Path(log_path.clone()), ws()).await?;
        let modified = resp
            .headers()
            .get("X-Modified-Time")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok());
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .map_err(|e| AppError::new(std::io::Error::other(e.to_string())))?;
        let before = String::from_utf8(bytes.to_vec()).map_err(|_| bad("The log note isn't valid UTF-8 text"))?;
        let after = crate::mdtext::add_log_entry(&before, &project_name, date, &entry).map_err(|m| bad(&m))?;
        let _ = super::notes::update_note(
            State(state.clone()),
            Path(log_path.clone()),
            ws(),
            Json(super::notes::UpdateNoteRequest { content: after, expected_modified: modified }),
        )
        .await?;
    }

    let day = date.format("%Y-%m-%d").to_string();
    let stem = log_path.strip_suffix(".md").unwrap_or(&log_path);
    Ok(LogResponse { link: format!("{stem}#{day}"), log_path, date: day, project_name, created })
}

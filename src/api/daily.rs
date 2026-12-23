//! §75 daily notes keyed by date: list them by day (the Journal page), and
//! tidy their names to the workspace's daily-note format.
//!
//! The tidy is two calls: `GET /daily-notes/tidy` returns the plan (nothing
//! changes), `POST /daily-notes/tidy` applies the renames the user ticked. The
//! server works the plan out again and applies only ticked items that are
//! still in it. Every rename goes through `notes::move_item`, so the tag,
//! search, task and embedding indexes, icons and plugin events follow; then
//! `link_updates` points links at the new names.

use std::collections::HashSet;

use axum::extract::{Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::state::{blocking, AppState};
use crate::daily::{self, DailyNote, TidyPlan, Unreadable};

#[derive(Debug, Deserialize)]
pub struct DailyQuery {
    pub root: Option<String>,
    /// The daily-note folder, workspace-relative (`""` = everywhere).
    #[serde(default)]
    pub folder: String,
    /// The daily-note format, for the tidy (e.g. `YYYY/MM/YYYY-MM-DD`).
    #[serde(default)]
    pub format: String,
}

#[derive(Debug, Serialize)]
pub struct DailyNotesResponse {
    /// Newest first.
    pub notes: Vec<DailyNote>,
    pub unreadable: Vec<Unreadable>,
}

fn bad(msg: &str) -> AppError {
    AppError::user(std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.to_string()), msg.to_string())
}

fn checked_folder(folder: &str) -> Result<String, AppError> {
    let f = folder.trim().trim_matches('/').to_string();
    if !f.is_empty() {
        validate_path(&f)?;
        if f.split('/').any(|s| s.starts_with('.')) {
            return Err(bad("The daily-note folder can't be hidden"));
        }
    }
    Ok(f)
}

fn checked_format(format: &str) -> Result<String, AppError> {
    let f = format.trim().trim_matches('/').to_string();
    let ok_chars = f.chars().all(|c| c.is_ascii_alphanumeric() || "/_-.: ".contains(c));
    if f.is_empty() || !ok_chars || f.split('/').any(|s| s.is_empty() || s.starts_with('.')) {
        return Err(bad("That date format can't be used for file names"));
    }
    Ok(f)
}

/// GET /api/v1/daily-notes?folder= — every daily note under the folder, by date.
pub async fn list_daily_notes(
    State(state): State<AppState>,
    Query(q): Query<DailyQuery>,
) -> Result<Json<DailyNotesResponse>, AppError> {
    let folder = checked_folder(&q.folder)?;
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let (notes, unreadable) = blocking(move || daily::scan(&root, &folder)).await??;
    Ok(Json(DailyNotesResponse { notes, unreadable }))
}

async fn work_out_plan(state: &AppState, q: &DailyQuery) -> Result<(std::path::PathBuf, String, TidyPlan), AppError> {
    let folder = checked_folder(&q.folder)?;
    let format = checked_format(&q.format)?;
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let (r, f) = (root.clone(), folder.clone());
    let plan = blocking(move || daily::plan(&r, &f, &format)).await?.map_err(|m| bad(&m))?;
    Ok((root, folder, plan))
}

/// GET /api/v1/daily-notes/tidy?folder=&format= — what a tidy would rename.
pub async fn tidy_plan(State(state): State<AppState>, Query(q): Query<DailyQuery>) -> Result<Json<TidyPlan>, AppError> {
    let (_, _, plan) = work_out_plan(&state, &q).await?;
    Ok(Json(plan))
}

#[derive(Debug, Deserialize)]
pub struct TidyRequest {
    pub folder: String,
    pub format: String,
    /// The `from` of each ticked move.
    pub moves: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Moved {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Serialize)]
pub struct TidyResponse {
    pub moved: Vec<Moved>,
    pub failed: Vec<Unreadable>,
    /// Notes whose `[[links]]` were pointed at new names.
    pub links_updated: Vec<String>,
}

/// POST /api/v1/daily-notes/tidy — rename the ticked daily notes.
pub async fn tidy_apply(
    State(state): State<AppState>,
    Query(wq): Query<WorkspaceQuery>,
    Json(body): Json<TidyRequest>,
) -> Result<Json<TidyResponse>, AppError> {
    let q = DailyQuery { root: wq.root.clone(), folder: body.folder, format: body.format };
    let (root, _, plan) = work_out_plan(&state, &q).await?;
    let ticked: HashSet<String> = body.moves.into_iter().collect();

    let before = super::link_updates::snapshot(&state, &root).await;

    let mut moved = Vec::new();
    let mut failed = Vec::new();
    let mut renames = Vec::new();
    for m in plan.moves.into_iter().filter(|m| ticked.contains(&m.from)) {
        // One move at a time: links are updated once, at the end.
        let step = |old: String, new: String| {
            let (state, query_root, root) = (&state, &wq.root, &root);
            async move {
                validate_path(&old)?;
                validate_path(&new)?;
                super::notes::move_item(state, query_root, root, old, new).await
            }
        };
        let result = async {
            let to = step(m.from.clone(), m.to.clone()).await?;
            renames.push((m.from.clone(), to));
            if m.from != m.note_from {
                // A day folder: its note keeps the folder's old name until renamed too.
                let old_name = m.from.rsplit('/').next().unwrap_or(&m.from);
                let old = format!("{}/{old_name}.md", m.to);
                let new = step(old.clone(), m.note_to.clone()).await?;
                renames.push((old, new));
            }
            Ok::<(), AppError>(())
        }
        .await;
        match result {
            Ok(()) => {
                moved.push(Moved { from: m.from, to: m.to });
            }
            Err(e) => failed.push(Unreadable { path: m.from, reason: e.message.unwrap_or_else(|| "Could not rename it".into()) }),
        }
    }

    let links_updated = super::link_updates::update_links(&state, &wq.root, &root, before, renames).await;
    Ok(Json(TidyResponse { moved, failed, links_updated }))
}

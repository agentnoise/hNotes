//! §75 daily notes keyed by date: list them by day (the Journal page), and
//! tidy their names to the workspace's daily-note format.
//!
//! The tidy is two calls: `GET /daily-notes/tidy` returns the plan (nothing
//! changes), `POST /daily-notes/tidy` applies the renames the user ticked. The
//! server works the plan out again and applies only ticked items that are
//! still in it. Every rename goes through `notes::move_note`, so the tag,
//! search, task and embedding indexes, icons and plugin events follow; then
//! `[[links]]` to renamed notes are updated through `notes::update_note`.

use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::notes::{MoveRequest, UpdateNoteRequest};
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

    // Names before any move, to know which bare-name links are unambiguous.
    let r = root.clone();
    let all_names = blocking(move || note_names(&r)).await?;

    let mut moved = Vec::new();
    let mut failed = Vec::new();
    let mut renames = Vec::new();
    for m in plan.moves.into_iter().filter(|m| ticked.contains(&m.from)) {
        let step = |old: String, new: String| {
            let state = state.clone();
            let root = wq.root.clone();
            async move {
                super::notes::move_note(State(state), Query(WorkspaceQuery { root }), Json(MoveRequest { old_path: old, new_path: new }))
                    .await
                    .map(|_| ())
            }
        };
        let result = async {
            step(m.from.clone(), m.to.clone()).await?;
            if m.from != m.note_from {
                // A day folder: its note keeps the folder's old name until renamed too.
                let old_name = m.from.rsplit('/').next().unwrap_or(&m.from);
                step(format!("{}/{old_name}.md", m.to), m.note_to.clone()).await?;
            }
            Ok::<(), AppError>(())
        }
        .await;
        match result {
            Ok(()) => {
                renames.push((m.note_from.clone(), m.note_to.clone()));
                moved.push(Moved { from: m.from, to: m.to });
            }
            Err(e) => failed.push(Unreadable { path: m.from, reason: e.message.unwrap_or_else(|| "Could not rename it".into()) }),
        }
    }

    let links_updated = if renames.is_empty() { vec![] } else { update_links(&state, &wq.root, &root, &renames, &all_names).await? };
    Ok(Json(TidyResponse { moved, failed, links_updated }))
}

/// How many notes share each bare name, across the workspace.
fn note_names(root: &std::path::Path) -> BTreeMap<String, usize> {
    let mut names = BTreeMap::new();
    let _ = crate::storage::helpers::walk_workspace(root, root, |abs, _, _| {
        if abs.extension().and_then(|e| e.to_str()) == Some("md") {
            if let Some(stem) = abs.file_stem().and_then(|s| s.to_str()) {
                *names.entry(stem.to_string()).or_insert(0) += 1;
            }
        }
        std::ops::ControlFlow::Continue(())
    });
    names
}

/// Rewrite `[[links]]` to the renamed notes in every note that has one.
async fn update_links(
    state: &AppState,
    query_root: &Option<String>,
    root: &std::path::Path,
    renames: &[(String, String)],
    all_names: &BTreeMap<String, usize>,
) -> Result<Vec<String>, AppError> {
    let (paths, names) = daily::link_maps(renames, all_names);
    let r = root.to_path_buf();
    let candidates = blocking(move || {
        let mut out = Vec::new();
        let _ = crate::storage::helpers::walk_workspace(&r, &r, |abs, rel, _| {
            if abs.extension().and_then(|e| e.to_str()) == Some("md") {
                if let Ok(text) = std::fs::read_to_string(abs) {
                    if text.contains("[[") {
                        out.push(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"));
                    }
                }
            }
            std::ops::ControlFlow::Continue(())
        });
        out
    })
    .await?;
    let mut updated = Vec::new();
    for path in candidates {
        let resp = super::notes::get_note(State(state.clone()), Path(path.clone()), Query(WorkspaceQuery { root: query_root.clone() })).await?;
        let modified = resp
            .headers()
            .get("X-Modified-Time")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok());
        let Ok(bytes) = axum::body::to_bytes(resp.into_body(), usize::MAX).await else { continue };
        let Ok(text) = String::from_utf8(bytes.to_vec()) else { continue };
        if let Some(new) = daily::rewrite_links(&text, &paths, &names) {
            // A note changed meanwhile keeps its links; the rest still go through.
            if super::notes::update_note(
                State(state.clone()),
                Path(path.clone()),
                Query(WorkspaceQuery { root: query_root.clone() }),
                Json(UpdateNoteRequest { content: new, expected_modified: modified }),
            )
            .await
            .is_ok()
            {
                updated.push(path);
            }
        }
    }
    Ok(updated)
}

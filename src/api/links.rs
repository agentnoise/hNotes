//! `[[links]]` in notes, database note-link cells and PDF comments, and paths
//! in query blocks: update them after files move, and list the ones pointing at a file (`GET /links/incoming`).
//!
//! Updating is best-effort: the move is already done, so a note that can't be
//! updated is reported and skipped, never an error.

use std::path::Path;

use axum::extract::{Path as UrlPath, Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path, WorkspaceQuery};
use super::notes::UpdateNoteRequest;
use super::state::AppState;
use crate::databases::{ColumnType, DatabaseRow, HnotesDatabase};
use crate::links::{LinkIndex, Rewriter};
use crate::storage::helpers::atomic_write_json;
use crate::storage::pdf_sidecar::sidecar_path;

/// What links can reach right now. Take one before moving anything.
pub(super) async fn snapshot(state: &AppState, root_dir: &Path) -> Option<LinkIndex> {
    let (storage, root) = (state.storage.clone(), root_dir.to_path_buf());
    let tree = blocking(move || {
        let extra = crate::plugins::viewer_extensions(storage.root_dir(), &root);
        storage.get_file_tree_with(&root, &extra)
    })
    .await;
    match tree {
        Ok(Ok(tree)) => Some(LinkIndex::new(&tree)),
        _ => {
            tracing::warn!("Can't work out links: the file tree is unreadable");
            None
        }
    }
}

enum Edit {
    Note { path: String, content: String, modified: Option<u64> },
    Row { db: String, row: String, fields: Map<String, Value> },
    /// A PDF's annotations, with new text in some comments.
    Pdf { path: String, doc: Value },
}

/// What a move did to links elsewhere: paths of notes, databases and PDFs.
#[derive(Debug, Default, Serialize)]
pub struct LinkReport {
    /// Links in these were pointed at the new path.
    pub links_updated: Vec<String>,
    /// These still have a link that worked before the move and no longer does.
    pub links_broken: Vec<String>,
}

/// Point links at the new paths of `moves` (old, new).
pub(super) async fn update_links(
    state: &AppState,
    query_root: &Option<String>,
    root_dir: &Path,
    before: Option<LinkIndex>,
    moves: Vec<(String, String)>,
) -> LinkReport {
    let Some(before) = before.filter(|_| !moves.is_empty()) else { return LinkReport::default() };
    let Some(after) = snapshot(state, root_dir).await else { return LinkReport::default() };
    let root = root_dir.to_path_buf();
    let (edits, mut broken) = blocking(move || find_edits(&root, &Rewriter::new(before, after, moves))).await.unwrap_or_default();

    let mut updated: Vec<String> = Vec::new();
    for edit in edits {
        let (path, result) = match edit {
            Edit::Note { path, content, modified } => {
                // A note changed meanwhile keeps its text; the rest still go through.
                let result = super::notes::update_note(
                    State(state.clone()),
                    UrlPath(path.clone()),
                    Query(WorkspaceQuery { root: query_root.clone() }),
                    Json(UpdateNoteRequest { content, expected_modified: modified }),
                )
                .await
                .map(|_| ())
                .map_err(|e| e.error.to_string());
                (path, result)
            }
            Edit::Row { db, row, fields } => {
                let (root, db_path, row_id) = (root_dir.to_path_buf(), db.clone(), row.clone());
                let result = match blocking(move || crate::databases::storage::update_row(&root, &db_path, &row_id, fields)).await {
                    Ok(r) => r.map(|_| ()).map_err(|e| e.to_string()),
                    Err(e) => Err(e.error.to_string()),
                };
                if result.is_ok() {
                    super::databases::tasks::emit_row_updated(state, root_dir, &db, &row).await;
                }
                (db, result)
            }
            Edit::Pdf { path, doc } => {
                let file = sidecar_path(root_dir, &path);
                let result = match blocking(move || atomic_write_json(&file, &doc)).await {
                    Ok(r) => r.map_err(|e| e.to_string()),
                    Err(e) => Err(e.error.to_string()),
                };
                (path, result)
            }
        };
        match result {
            Ok(()) if !updated.contains(&path) => updated.push(path),
            Ok(()) => {}
            Err(error) => {
                tracing::warn!(path = %path, error = %error, "Failed to update links after a move");
                broken.push(path);
            }
        }
    }
    broken.sort();
    broken.dedup();
    LinkReport { links_updated: updated, links_broken: broken }
}

/// The edits to make, and the files with a link that can't be fixed.
fn find_edits(root: &Path, rewriter: &Rewriter) -> (Vec<Edit>, Vec<String>) {
    let mut edits = Vec::new();
    let mut all_broken = Vec::new();
    for path in rewriter.sources() {
        let mut broken = false;
        let file = root.join(path);
        if path.ends_with(".md") {
            let modified = std::fs::metadata(&file)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs());
            let Ok(text) = std::fs::read_to_string(&file) else { continue };
            if let Some(content) = rewriter.rewrite_markdown(&text, &mut broken) {
                edits.push(Edit::Note { path: path.clone(), content, modified });
            }
            if broken {
                all_broken.push(path.clone());
            }
            continue;
        }
        if is_pdf(path) {
            let Some(mut doc) = read_annotations(root, path) else { continue };
            let mut changed = false;
            for comment in comments_mut(&mut doc) {
                if let Some(new) = rewriter.rewrite_markdown(comment, &mut broken) {
                    *comment = new;
                    changed = true;
                }
            }
            if changed {
                edits.push(Edit::Pdf { path: path.clone(), doc });
            }
            if broken {
                all_broken.push(path.clone());
            }
            continue;
        }
        let Ok(db) = crate::databases::storage::get_database(root, path) else { continue };
        let links = link_columns(&db);
        for row in &db.rows {
            let fields: Map<String, Value> = links
                .iter()
                .filter_map(|id| Some((id.to_string(), rewriter.rewrite_cell(row.fields.get(*id)?.as_str()?, &mut broken)?.into())))
                .collect();
            if !fields.is_empty() {
                edits.push(Edit::Row { db: path.clone(), row: row.id.clone(), fields });
            }
        }
        if broken {
            all_broken.push(path.clone());
        }
    }
    (edits, all_broken)
}

fn is_pdf(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".pdf")
}

fn read_annotations(root: &Path, pdf: &str) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(sidecar_path(root, pdf)).ok()?).ok()
}

/// The comments on a PDF's notes and highlights.
fn comments_mut(doc: &mut Value) -> impl Iterator<Item = &mut String> {
    let annotations = doc.get_mut("annotations").and_then(Value::as_array_mut).into_iter().flatten();
    annotations.filter_map(|a| match a.get_mut("comment") {
        Some(Value::String(text)) => Some(text),
        _ => None,
    })
}

fn link_columns(db: &HnotesDatabase) -> Vec<&str> {
    db.schema.columns.iter().filter(|c| c.column_type == ColumnType::NoteLink).map(|c| c.id.as_str()).collect()
}

#[derive(Debug, Deserialize)]
pub struct IncomingQuery {
    pub root: Option<String>,
    /// The file to find links to.
    pub path: String,
}

/// A note, database or PDF comment that links to the file.
#[derive(Debug, Serialize)]
pub struct IncomingLink {
    pub path: String,
    /// The line with the link, or the first text of the database row.
    pub text: String,
}

/// GET /api/v1/links/incoming?path= — what links to a file, by path. A link
/// counts when clicking it opens that file. Links from the file to itself
/// are left out.
pub async fn incoming_links(
    State(state): State<AppState>,
    Query(query): Query<IncomingQuery>,
) -> Result<Json<Vec<IncomingLink>>, AppError> {
    validate_path(&query.path)?;
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let Some(index) = snapshot(&state, &root).await else { return Ok(Json(vec![])) };
    let found = blocking(move || find_incoming(&root, &index, &query.path)).await?;
    Ok(Json(found))
}

fn find_incoming(root: &Path, index: &LinkIndex, target: &str) -> Vec<IncomingLink> {
    let mut found: Vec<IncomingLink> = index
        .sources()
        .iter()
        .filter(|path| *path != target)
        .filter_map(|path| {
            let text = if path.ends_with(".md") {
                index.mention(&std::fs::read_to_string(root.join(path)).ok()?, target)?
            } else if is_pdf(path) {
                let mut doc = read_annotations(root, path)?;
                let found = comments_mut(&mut doc).find_map(|comment| index.mention(comment, target));
                found?
            } else {
                let db = crate::databases::storage::get_database(root, path).ok()?;
                let links = link_columns(&db);
                let cell = |row: &DatabaseRow, id: &str| row.fields.get(id).and_then(Value::as_str).unwrap_or("").to_string();
                let row = db.rows.iter().find(|r| links.iter().any(|id| index.cell_links_to(&cell(r, id), target)))?;
                let texts = db.schema.columns.iter().filter(|c| c.column_type == ColumnType::Text);
                texts.map(|c| cell(row, &c.id)).find(|t| !t.is_empty()).unwrap_or_default()
            };
            Some(IncomingLink { path: path.clone(), text })
        })
        .collect();
    found.sort_by_cached_key(|l| l.path.to_lowercase());
    found
}

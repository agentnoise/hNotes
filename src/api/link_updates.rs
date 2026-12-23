//! Update `[[links]]` in notes and database note-link cells after files move.
//! Best-effort: the move is already done, so a note that can't be updated is
//! logged and skipped, never an error.

use std::path::Path;

use axum::extract::{Path as UrlPath, Query, State};
use axum::Json;
use serde_json::{Map, Value};

use super::blocking;
use super::helpers::WorkspaceQuery;
use super::notes::UpdateNoteRequest;
use super::state::AppState;
use crate::databases::ColumnType;
use crate::links::{LinkIndex, Rewriter};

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
            tracing::warn!("Links won't be updated after this move: the file tree is unreadable");
            None
        }
    }
}

enum Edit {
    Note { path: String, content: String, modified: Option<u64> },
    Row { db: String, row: String, fields: Map<String, Value> },
}

/// Point links at the new paths of `moves` (old, new). Returns the notes and
/// databases changed.
pub(super) async fn update_links(
    state: &AppState,
    query_root: &Option<String>,
    root_dir: &Path,
    before: Option<LinkIndex>,
    moves: Vec<(String, String)>,
) -> Vec<String> {
    let Some(before) = before.filter(|_| !moves.is_empty()) else { return vec![] };
    let Some(after) = snapshot(state, root_dir).await else { return vec![] };
    let root = root_dir.to_path_buf();
    let edits = blocking(move || find_edits(&root, &Rewriter::new(before, after, moves))).await.unwrap_or_default();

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
        };
        match result {
            Ok(()) if !updated.contains(&path) => updated.push(path),
            Ok(()) => {}
            Err(error) => tracing::warn!(path = %path, error = %error, "Failed to update links after a move"),
        }
    }
    updated
}

fn find_edits(root: &Path, rewriter: &Rewriter) -> Vec<Edit> {
    let mut edits = Vec::new();
    for path in rewriter.sources() {
        let file = root.join(path);
        if path.ends_with(".md") {
            let modified = std::fs::metadata(&file)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs());
            let Ok(text) = std::fs::read_to_string(&file) else { continue };
            if let Some(content) = rewriter.rewrite_markdown(&text) {
                edits.push(Edit::Note { path: path.clone(), content, modified });
            }
            continue;
        }
        let Ok(db) = crate::databases::storage::get_database(root, path) else { continue };
        let links: Vec<&str> =
            db.schema.columns.iter().filter(|c| c.column_type == ColumnType::NoteLink).map(|c| c.id.as_str()).collect();
        for row in &db.rows {
            let fields: Map<String, Value> = links
                .iter()
                .filter_map(|id| Some((id.to_string(), rewriter.rewrite_cell(row.fields.get(*id)?.as_str()?)?.into())))
                .collect();
            if !fields.is_empty() {
                edits.push(Edit::Row { db: path.clone(), row: row.id.clone(), fields });
            }
        }
    }
    edits
}

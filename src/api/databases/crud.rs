// Database-level CRUD handlers: create, get, delete.
// Delete also handles `/rows/<id>` because both DELETE shapes share a route.

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::state::{blocking, AppState};
use crate::databases::{ColumnDef, HnotesDatabase};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};

use super::path::{parse_database_path, DatabasePathAction};
use super::types::{CreateDatabaseRequest, CreateDatabaseResponse};

/// POST /api/v1/databases - Create a new database.
pub async fn create_database(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<CreateDatabaseRequest>,
) -> Result<(StatusCode, Json<CreateDatabaseResponse>), AppError> {
    super::path::validate_database_name(&body.name)?;

    if let Some(ref folder_path) = body.path {
        super::path::validate_folder_path(folder_path)?;
    }

    // Early validation of column types before entering the blocking closure
    if let Some(ref cols) = body.columns {
        for col in cols {
            super::types::parse_column_type(&col.column_type)?;
        }
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let name = body.name;
    let folder_path = body.path;
    let columns_req = body.columns;

    let (db, path) = blocking(move || {
        let columns = match columns_req {
            Some(cols) if !cols.is_empty() => {
                let column_defs: Vec<ColumnDef> = cols
                    .into_iter()
                    .map(|c| c.into_column_def())
                    .collect::<Result<Vec<_>, _>>()?;
                Some(column_defs)
            }
            _ => None,
        };

        crate::databases::storage::create_database_with_columns(
            &root_dir,
            &name,
            folder_path.as_deref(),
            columns,
        )
    })
    .await??;

    Ok((StatusCode::CREATED, Json(CreateDatabaseResponse { path, database: db })))
}

/// GET /api/v1/databases/*path - Get database by file path.
pub async fn get_database(
    State(state): State<AppState>,
    Path(wildcard_path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<HnotesDatabase>, AppError> {
    let action = parse_database_path(&wildcard_path)?;

    let db_path = match action {
        DatabasePathAction::Database { db_path } => db_path,
        _ => {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "GET only supports database-level paths, not row/reorder paths",
                ),
                "GET only supports database-level paths".to_string(),
            ));
        }
    };

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let db_path_clone = db_path.clone();
    let db = blocking(move || {
        crate::databases::storage::get_database(&root_dir, &db_path_clone)
    })
    .await??;

    Ok(Json(db))
}

/// Delete rows and tell plugins, one event per row. `by`: who did it, when it
/// wasn't the app.
pub(crate) async fn delete_rows(
    state: &AppState,
    root_dir: std::path::PathBuf,
    db_path: String,
    row_ids: Vec<String>,
    by: Option<&str>,
) -> Result<Vec<crate::databases::storage::DeletedRow>, AppError> {
    let (root_c, db_c) = (root_dir.clone(), db_path.clone());
    let deleted = blocking(move || crate::databases::storage::delete_rows(&root_c, &db_c, &row_ids)).await??;
    let file = crate::databases::storage::ensure_hnotesdb_ext(&db_path);
    for d in &deleted {
        let mut event = crate::plugins::runtime::PluginEvent::row("database.row_deleted", &file, &d.row.id);
        if let Some(by) = by {
            event = event.by(by);
        }
        state.plugin_runtime.dispatch_event(event, Some(root_dir.clone()));
    }
    Ok(deleted)
}

/// DELETE /api/v1/databases/*path - Delete database or a row.
///
/// For database deletion: `DELETE /api/v1/databases/projects/tracker`
/// Moves the database file to trash and returns a TrashEntry for undo support.
/// Returns 200 with the TrashEntry (rather than 204 No Content) so the
/// frontend can offer one-click undo, matching the notes delete pattern.
/// For row deletion: `DELETE /api/v1/databases/projects/tracker/rows/row_123`
/// Deletes the row permanently and returns 200 OK.
pub async fn delete_database(
    State(state): State<AppState>,
    Path(wildcard_path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Response, AppError> {
    let action = parse_database_path(&wildcard_path)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    match action {
        DatabasePathAction::Database { db_path } => {
            let db_path_with_ext = crate::databases::storage::ensure_hnotesdb_ext(&db_path);
            let storage = state.storage.clone();
            let entry = blocking(move || storage.move_to_trash_at(&root_dir, &db_path_with_ext))
                .await??;

            Ok((
                StatusCode::OK,
                Json(serde_json::to_value(&entry).map_err(|e| {
                    AppError::new(std::io::Error::other(format!("Serialization error: {}", e)))
                })?),
            )
                .into_response())
        }
        DatabasePathAction::Row { db_path, row_id } => {
            delete_rows(&state, root_dir, db_path, vec![row_id], None).await?;

            Ok(StatusCode::NO_CONTENT.into_response())
        }
        _ => Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "DELETE only supports database-level or row-level paths",
            ),
            "DELETE only supports database-level or row-level paths".to_string(),
        )),
    }
}

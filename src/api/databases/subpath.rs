// POST /api/v1/databases/*path handler.
//
// These sub-actions share the route, distinguished by parsed-path suffix:
//   * `/rows`     — create a new row
//   * `/rows/delete`  — delete several rows, and return them
//   * `/rows/restore` — put such rows back (undo)
//   * `/reorder`  — reorder existing rows
//   * `/query`    — run an embed-SQL query (single-DB or multi-source)
//
// The dispatcher reads the request body once, then delegates to a
// per-action helper. Each helper owns its own body deserialization
// because the body shapes are distinct.

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::state::{blocking, AppState};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};

use super::path::{parse_database_path, DatabasePathAction};
use super::types::{CreateRowRequest, DbQueryRequest, DeleteRowsRequest, ReorderRowsRequest, RestoreRowsRequest};

/// 10 MiB cap on request bodies for POST sub-actions. Embed-queries with
/// large `from` lists are the realistic case; the cap exists mainly to
/// keep an accidental file-upload from being treated as JSON.
const POST_BODY_LIMIT_BYTES: usize = 10 * 1024 * 1024;

/// POST /api/v1/databases/*path - Create a row, reorder rows, or run a query.
pub async fn post_database_subpath(
    State(state): State<AppState>,
    Path(wildcard_path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let action = parse_database_path(&wildcard_path)?;
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    match action {
        DatabasePathAction::Rows { db_path } => handle_create_row(&state, root_dir, db_path, body).await,
        // Not a row's ID: those start with `row_`, and take no POST.
        DatabasePathAction::Row { db_path, row_id } if row_id == "delete" => handle_delete_rows(&state, root_dir, db_path, body).await,
        DatabasePathAction::Row { db_path, row_id } if row_id == "restore" => handle_restore_rows(&state, root_dir, db_path, body).await,
        DatabasePathAction::Reorder { db_path } => handle_reorder(root_dir, db_path, body).await,
        DatabasePathAction::Query { db_path } => handle_query(root_dir, db_path, body).await,
        _ => Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "POST only supports /rows, /rows/delete, /rows/restore, /reorder, or /query sub-paths",
            ),
            "POST only supports /rows, /rows/delete, /rows/restore, /reorder, or /query sub-paths".to_string(),
        )),
    }
}

async fn read_body_as<T: serde::de::DeserializeOwned>(
    body: axum::body::Body,
    label: &'static str,
) -> Result<T, AppError> {
    let bytes = axum::body::to_bytes(body, POST_BODY_LIMIT_BYTES)
        .await
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to read body: {}", e))))?;
    serde_json::from_slice(&bytes).map_err(|e| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidData, e),
            format!("Invalid request body for {}", label),
        )
    })
}

async fn handle_create_row(
    state: &AppState,
    root_dir: std::path::PathBuf,
    db_path: String,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let req: CreateRowRequest = read_body_as(body, "create row").await?;
    let fields = req.fields;
    let (root_c, db_c) = (root_dir.clone(), db_path.clone());
    let row = blocking(move || crate::databases::storage::create_row(&root_c, &db_c, fields))
        .await??;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent::row("database.row_created", &crate::databases::storage::ensure_hnotesdb_ext(&db_path), &row.id).with_row(&row),
        Some(root_dir),
    );

    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(&row).map_err(|e| {
            AppError::new(std::io::Error::other(format!("Serialization error: {}", e)))
        })?),
    ))
}

fn some_rows<T>(rows: Vec<T>, field: &str) -> Result<Vec<T>, AppError> {
    if rows.is_empty() {
        let message = format!("{field} cannot be empty");
        return Err(AppError::user(std::io::Error::new(std::io::ErrorKind::InvalidInput, message.clone()), message));
    }
    Ok(rows)
}

async fn handle_delete_rows(
    state: &AppState,
    root_dir: std::path::PathBuf,
    db_path: String,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let req: DeleteRowsRequest = read_body_as(body, "delete rows").await?;
    let row_ids = some_rows(req.row_ids, "row_ids")?;
    let rows = super::delete_rows(state, root_dir, db_path, row_ids, None).await?;
    Ok((StatusCode::OK, Json(serde_json::json!({ "rows": rows }))))
}

async fn handle_restore_rows(
    state: &AppState,
    root_dir: std::path::PathBuf,
    db_path: String,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let req: RestoreRowsRequest = read_body_as(body, "restore rows").await?;
    let deleted = some_rows(req.rows, "rows")?;
    let (root_c, db_c) = (root_dir.clone(), db_path.clone());
    let rows = blocking(move || crate::databases::storage::restore_rows(&root_c, &db_c, &deleted)).await?.map_err(|e| {
        match e.kind() {
            std::io::ErrorKind::AlreadyExists => AppError::user(e, "A row is already there".to_string()),
            _ => e.into(),
        }
    })?;
    let file = crate::databases::storage::ensure_hnotesdb_ext(&db_path);
    for row in &rows {
        state.plugin_runtime.dispatch_event(
            crate::plugins::runtime::PluginEvent::row("database.row_created", &file, &row.id).with_row(row),
            Some(root_dir.clone()),
        );
    }
    Ok((StatusCode::OK, Json(serde_json::json!({ "rows": rows }))))
}

async fn handle_reorder(
    root_dir: std::path::PathBuf,
    db_path: String,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let req: ReorderRowsRequest = read_body_as(body, "reorder").await?;
    if req.row_ids.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "row_ids cannot be empty"),
            "row_ids cannot be empty".to_string(),
        ));
    }

    let row_ids = req.row_ids;
    blocking(move || crate::databases::storage::reorder_rows(&root_dir, &db_path, &row_ids))
        .await??;

    Ok((StatusCode::OK, Json(serde_json::json!({}))))
}

async fn handle_query(
    root_dir: std::path::PathBuf,
    db_path: String,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let req: DbQueryRequest = read_body_as(body, "query").await?;

    if !req.from.is_empty() {
        return handle_multi_source_query(root_dir, req).await;
    }

    // Single-DB editable embed. Validate + (when editable) inject _row_id
    // before going to the blocking pool. analyze_select returns
    // user-facing error messages.
    let analysis = crate::databases::query::analyze_select(&req.sql).map_err(|msg| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.clone()),
            msg,
        )
    })?;

    let result = blocking(move || {
        crate::databases::storage::query_database(&root_dir, &db_path, &analysis)
    })
    .await??;

    Ok((StatusCode::OK, Json(result)))
}

/// Multi-source embed query: `from` is a list of @from entries (literal
/// paths or globs). The URL `db_path` is unused — typically it's just the
/// first match from the user's `@from` line. Multi-source results are
/// never editable, so analyze_select is called WITHOUT _row_id injection.
async fn handle_multi_source_query(
    root_dir: std::path::PathBuf,
    req: DbQueryRequest,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let on_missing = match req.on_missing.as_deref() {
        Some("error") => crate::databases::storage::OnMissing::Error,
        _ => crate::databases::storage::OnMissing::Skip,
    };
    let sql_validated =
        crate::databases::query::analyze_select_no_inject(&req.sql).map_err(|msg| {
            AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.clone()),
                msg,
            )
        })?;
    let from_patterns = req.from.clone();
    let result = blocking(move || -> std::io::Result<serde_json::Value> {
        let paths =
            crate::databases::path_resolve::expand_patterns(&root_dir, &from_patterns)?;
        crate::databases::storage::query_databases_multi(
            &root_dir,
            &paths,
            &sql_validated,
            on_missing,
        )
    })
    .await??;

    Ok((StatusCode::OK, Json(result)))
}

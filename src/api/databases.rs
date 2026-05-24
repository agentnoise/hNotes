/// API handlers for in-note databases.
///
/// Provides path-based routing for database CRUD operations.
/// Since Axum wildcards can only appear at the end of a path,
/// sub-actions (rows, reorder) are parsed from the wildcard path
/// inside the handlers.
///
/// Route patterns (implemented via wildcard + internal dispatch):
/// - `POST /api/v1/databases`          → create_database
/// - `GET /api/v1/databases/*path`      → get_database
/// - `PUT /api/v1/databases/*path`     → update_database or update_row
/// - `DELETE /api/v1/databases/*path`  → delete_database or delete_row
/// - `POST /api/v1/databases/*path`   → create_row or reorder_rows
///
/// The wildcard `*path` can be:
/// - `projects/tracker`              → database file path
/// - `projects/tracker/rows`         → row collection
/// - `projects/tracker/rows/row_id`  → specific row
/// - `projects/tracker/reorder`      → reorder action
use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;
use crate::databases::{ColumnType, ColumnDef, HnotesDatabase};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::Map as JsonMap;
use std::collections::HashMap;

/// Response body for POST /api/v1/databases — includes the created database plus its path.
#[derive(Debug, Serialize)]
pub struct CreateDatabaseResponse {
    /// Relative path to the database file (without `.hnotesdb` extension).
    /// e.g. "projects/tracker" or "my-db".
    pub path: String,
    /// The created database (all fields flattened into the response).
    #[serde(flatten)]
    pub database: crate::databases::HnotesDatabase,
}

/// Query parameters for database endpoints.
#[derive(Debug, Deserialize, Default)]
pub struct DatabaseQuery {
    /// Optional workspace root path for scoping.
    pub root: Option<String>,
}

/// Request body for creating a new database.
#[derive(Debug, Deserialize)]
pub struct CreateDatabaseRequest {
    /// Database name (required).
    pub name: String,
    /// Target folder path relative to workspace root (optional, defaults to root).
    #[serde(default)]
    pub path: Option<String>,
    /// Optional column definitions. If omitted, a default "Name" text column is created.
    #[serde(default)]
    pub columns: Option<Vec<ColumnDefRequest>>,
}

/// Request body for column definitions during creation.
#[derive(Debug, Deserialize)]
pub struct ColumnDefRequest {
    /// Column name.
    pub name: String,
    /// Column type string (e.g., "text", "select", "number").
    #[serde(rename = "type")]
    pub column_type: String,
    /// Options for select/multi_select columns.
    #[serde(default)]
    pub options: Vec<String>,
}

impl ColumnDefRequest {
    /// Convert to a ColumnDef with a generated ID and parsed type.
    pub fn into_column_def(self) -> Result<ColumnDef, std::io::Error> {
        let ct = parse_column_type_io(&self.column_type)?;
        Ok(ColumnDef {
            id: crate::databases::generate_id(crate::databases::COL_ID_PREFIX),
            name: self.name,
            column_type: ct,
            options: self.options,
        })
    }
}

/// Parse a column type string, returning an io::Error for invalid types.
fn parse_column_type_io(s: &str) -> Result<ColumnType, std::io::Error> {
    match s.to_lowercase().as_str() {
        "text" => Ok(ColumnType::Text),
        "number" => Ok(ColumnType::Number),
        "select" => Ok(ColumnType::Select),
        "multi_select" => Ok(ColumnType::MultiSelect),
        "date" => Ok(ColumnType::Date),
        "checkbox" => Ok(ColumnType::Checkbox),
        "url" => Ok(ColumnType::Url),
        "note_link" => Ok(ColumnType::NoteLink),
        _ => Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "Invalid column type: {}. Valid types: text, number, select, multi_select, date, checkbox, url, note_link",
                s
            ),
        )),
    }
}

/// Parse a column type string, returning an AppError for invalid types.
fn parse_column_type(s: &str) -> Result<ColumnType, AppError> {
    parse_column_type_io(s).map_err(|e| AppError::user(e, format!(
        "Invalid column type: {}. Valid types: text, number, select, multi_select, date, checkbox, url, note_link",
        s
    )))
}

/// Column update fields for `update_columns` in UpdateDatabaseRequest.
#[derive(Debug, Deserialize)]
pub struct ColumnUpdateRequest {
    /// Updated options list for select/multi_select columns.
    #[serde(default)]
    pub options: Option<Vec<String>>,
}

/// Request body for updating a database.
#[derive(Debug, Deserialize)]
pub struct UpdateDatabaseRequest {
    /// New database name (optional).
    pub name: Option<String>,
    /// Columns to add (optional).
    #[serde(default)]
    pub add_columns: Option<Vec<ColumnDefRequest>>,
    /// Columns to rename: { column_id: new_name } (optional).
    #[serde(default)]
    pub rename_columns: Option<HashMap<String, String>>,
    /// Column IDs to remove (optional).
    #[serde(default)]
    pub remove_columns: Option<Vec<String>>,
    /// Column IDs in new order (optional). Must contain all current column IDs.
    #[serde(default)]
    pub reorder_columns: Option<Vec<String>>,
    /// Column updates: { column_id: { options: [...] } } (optional).
    #[serde(default)]
    pub update_columns: Option<HashMap<String, ColumnUpdateRequest>>,
    /// Default view (optional).
    #[serde(default)]
    pub default_view: Option<String>,
    /// Sort configuration (optional, null to clear).
    #[serde(default)]
    pub sort: Option<Option<crate::databases::SortConfig>>,
    /// Filters (optional).
    #[serde(default)]
    pub filters: Option<Vec<crate::databases::FilterConfig>>,
    /// Batch row updates (optional).
    #[serde(default)]
    pub row_updates: Option<Vec<RowUpdate>>,
    /// Direct field values for a single-row PUT (PUT /databases/path/rows/row_id).
    /// Takes precedence over row_updates when both are present.
    #[serde(default)]
    pub fields: Option<JsonMap<String, serde_json::Value>>,
}

/// A batch row update within an UpdateDatabaseRequest.
#[derive(Debug, Deserialize)]
pub struct RowUpdate {
    /// Row ID to update.
    pub row_id: String,
    /// Field values to update.
    pub fields: JsonMap<String, serde_json::Value>,
}

/// Request body for creating a row.
#[derive(Debug, Deserialize)]
pub struct CreateRowRequest {
    /// Optional initial field values.
    #[serde(default)]
    pub fields: Option<JsonMap<String, serde_json::Value>>,
}

/// Request body for reordering rows.
#[derive(Debug, Deserialize)]
pub struct ReorderRowsRequest {
    /// Row IDs in the desired order.
    pub row_ids: Vec<String>,
}

/// Request body for the embed-query endpoint.
///
/// Two modes:
/// * Single-DB (the legacy shape) — only `sql` is provided. The database is
///   taken from the URL path (`/api/v1/databases/<path>/query`).
/// * Multi-source — `from` is a list of `@from` entries (literal paths or
///   globs). The URL path is still required but is treated as a positional
///   anchor (typically the first match the user typed); the actual sources
///   are expanded from `from` server-side.
#[derive(Debug, Deserialize)]
pub struct DbQueryRequest {
    /// SQL — must be a single SELECT, validated by `databases::query::analyze_select`.
    pub sql: String,
    /// Optional list of `@from` entries when this is a multi-source query.
    /// Each entry is either a literal database path or a glob
    /// (`Projects/*/Task`, `Projects/**/Task`, `Projects/{A,B}/Task`).
    /// When empty or absent, the single-DB path is used.
    #[serde(default)]
    pub from: Vec<String>,
    /// Behavior when a source database is missing a referenced `[Name]`
    /// column (or otherwise can't be queried). `"skip"` (default) records
    /// the database in `skipped` and continues; `"error"` aborts the whole
    /// query. Ignored in single-DB mode.
    #[serde(default)]
    pub on_missing: Option<String>,
}

/// Parsed database path with optional sub-action.
#[derive(Debug, Clone)]
pub enum DatabasePathAction {
    /// Database-level operation: path like "projects/tracker"
    Database { db_path: String },
    /// Row collection: path like "projects/tracker/rows"
    Rows { db_path: String },
    /// Single row: path like "projects/tracker/rows/row_123"
    Row { db_path: String, row_id: String },
    /// Reorder: path like "projects/tracker/reorder"
    Reorder { db_path: String },
    /// Embed query: path like "projects/tracker/query"
    Query { db_path: String },
}

/// Parse a wildcard path into a DatabasePathAction.
///
/// Supported patterns:
/// - `projects/tracker`       → Database
/// - `projects/tracker/rows`  → Rows
/// - `projects/tracker/rows/row_123` → Row
/// - `projects/tracker/reorder` → Reorder
pub fn parse_database_path(wildcard_path: &str) -> Result<DatabasePathAction, AppError> {
    let path = wildcard_path.trim();
    if path.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Database path cannot be empty"),
            "Database path cannot be empty".to_string(),
        ));
    }

    // Check for /reorder suffix
    if let Some(db_path) = path.strip_suffix("/reorder") {
        if !db_path.is_empty() {
            validate_database_path(db_path)?;
            return Ok(DatabasePathAction::Reorder {
                db_path: db_path.to_string(),
            });
        }
    }

    // Check for /query suffix (embed query endpoint).
    if let Some(db_path) = path.strip_suffix("/query") {
        if !db_path.is_empty() {
            validate_database_path(db_path)?;
            return Ok(DatabasePathAction::Query {
                db_path: db_path.to_string(),
            });
        }
    }

    // Check for /rows suffix or /rows/<row_id>
    if let Some(rest) = path.strip_suffix("/rows") {
        // Must be "something/rows" — the something is the db_path
        if !rest.is_empty() {
            let db_path = rest.trim_end_matches('/');
            validate_database_path(db_path)?;
            return Ok(DatabasePathAction::Rows {
                db_path: db_path.to_string(),
            });
        }
    }

    // Check for /rows/<row_id> pattern
    if let Some(idx) = path.rfind("/rows/") {
        let db_path = &path[..idx];
        let row_id = &path[idx + 6..]; // skip "/rows/"
        if !db_path.is_empty() && !row_id.is_empty() {
            validate_database_path(db_path)?;
            validate_row_id(row_id)?;
            return Ok(DatabasePathAction::Row {
                db_path: db_path.to_string(),
                row_id: row_id.to_string(),
            });
        }
    }

    // Default: database-level operation
    validate_database_path(path)?;
    Ok(DatabasePathAction::Database {
        db_path: path.to_string(),
    })
}

/// Validate a database path by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
fn validate_database_path(path: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_db_path(path)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// Validate a row ID by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
fn validate_row_id(id: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_row_id(id)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// Validate a database name by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
fn validate_database_name(name: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_db_name(name)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// Validate a folder path by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
fn validate_folder_path(path: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_folder_path(path)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// POST /api/v1/databases - Create a new database.
pub async fn create_database(
    State(state): State<AppState>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<CreateDatabaseRequest>,
) -> Result<(StatusCode, Json<CreateDatabaseResponse>), AppError> {
    validate_database_name(&body.name)?;

    if let Some(ref folder_path) = body.path {
        validate_folder_path(folder_path)?;
    }

    // Early validation of column types before entering the blocking closure
    if let Some(ref cols) = body.columns {
        for col in cols {
            parse_column_type(&col.column_type)?;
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
    Query(query): Query<DatabaseQuery>,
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

/// PUT /api/v1/databases/*path - Update database or a row.
pub async fn update_database(
    State(state): State<AppState>,
    Path(wildcard_path): Path<String>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<UpdateDatabaseRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let action = parse_database_path(&wildcard_path)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    match action {
        DatabasePathAction::Database { db_path } => {
            handle_update_database(root_dir, db_path, body).await
        }
        DatabasePathAction::Row { db_path, row_id } => {
            handle_update_row(root_dir, db_path, row_id, body).await
        }
        _ => Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "PUT only supports database-level or row-level paths",
            ),
            "PUT only supports database-level or row-level paths".to_string(),
        )),
    }
}

async fn handle_update_database(
    root_dir: std::path::PathBuf,
    db_path: String,
    body: UpdateDatabaseRequest,
) -> Result<Json<serde_json::Value>, AppError> {
    // Early validation of column types
    if let Some(ref add_columns) = body.add_columns {
        for col in add_columns {
            parse_column_type(&col.column_type)?;
        }
    }

    let db = blocking(move || {
        let mut db = crate::databases::storage::get_database(&root_dir, &db_path)?;

        if let Some(name) = body.name {
            db.schema.name = name;
        }

        if let Some(add_columns) = body.add_columns {
            for col_req in add_columns {
                let col_def = col_req.into_column_def()?;
                db.schema.columns.push(col_def);
            }
        }

        if let Some(rename_map) = body.rename_columns {
            for col in &mut db.schema.columns {
                if let Some(new_name) = rename_map.get(&col.id) {
                    col.name = new_name.clone();
                }
            }
        }

        if let Some(remove_ids) = body.remove_columns {
            let remove_set: std::collections::HashSet<String> =
                remove_ids.into_iter().collect();
            db.schema.columns.retain(|c| !remove_set.contains(&c.id));

            // Also remove row data for removed columns
            for row in &mut db.rows {
                for col_id in &remove_set {
                    row.fields.remove(col_id);
                }
            }
        }

        if let Some(new_order) = body.reorder_columns {
            let current_ids: std::collections::HashSet<String> =
                db.schema.columns.iter().map(|c| c.id.clone()).collect();
            let new_ids: std::collections::HashSet<String> =
                new_order.iter().cloned().collect();
            if current_ids != new_ids {
                return Err(AppError::user(
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        "reorder_columns must contain all current column IDs and no extra IDs",
                    ),
                    "reorder_columns must contain all current column IDs and no extra IDs".to_string(),
                ));
            }
            let mut reordered = Vec::with_capacity(new_order.len());
            for col_id in &new_order {
                if let Some(col) = db.schema.columns.iter().find(|c| c.id == *col_id) {
                    reordered.push(col.clone());
                }
            }
            db.schema.columns = reordered;
        }

        if let Some(update_map) = body.update_columns {
            for (col_id, update) in &update_map {
                if let Some(col) = db.schema.columns.iter_mut().find(|c| c.id == *col_id) {
                    if let Some(ref options) = update.options {
                        col.options = options.clone();
                    }
                }
            }
        }

        if let Some(default_view) = body.default_view {
            if default_view != "table" && default_view != "kanban" {
                return Err(AppError::user(
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        "default_view must be 'table' or 'kanban'",
                    ),
                    "default_view must be 'table' or 'kanban'".to_string(),
                ));
            }
            db.schema.default_view = default_view;
        }

        if let Some(sort) = body.sort {
            if let Some(ref cfg) = sort {
                if cfg.direction != "asc" && cfg.direction != "desc" {
                    return Err(AppError::user(
                        std::io::Error::new(
                            std::io::ErrorKind::InvalidInput,
                            "Sort direction must be \"asc\" or \"desc\"",
                        ),
                        "Sort direction must be \"asc\" or \"desc\"".to_string(),
                    ));
                }
            }
            db.schema.sort = sort;
        }

        if let Some(filters) = body.filters {
            db.schema.filters = filters;
        }

        // Handle batch row updates
        if let Some(row_updates) = body.row_updates {
            let now = chrono::Utc::now().to_rfc3339();
            for update in row_updates {
                if let Some(row) = db.rows.iter_mut().find(|r| r.id == update.row_id) {
                    for (key, value) in update.fields {
                        row.fields.insert(key, value);
                    }
                    row.updated_at = now.clone();
                }
            }
        }

        crate::databases::storage::write_database_atomic(&root_dir, &db_path, &db)?;

        Ok::<HnotesDatabase, AppError>(db)
    })
    .await??;

    Ok(Json(serde_json::to_value(&db).map_err(|e| AppError::new(std::io::Error::other(format!("Serialization error: {}", e))))?))
}

async fn handle_update_row(
    root_dir: std::path::PathBuf,
    db_path: String,
    row_id: String,
    body: UpdateDatabaseRequest,
) -> Result<Json<serde_json::Value>, AppError> {
    // Accept either {"fields": {...}} (direct) or {"row_updates": [{...}]} (batch)
    let fields = if let Some(direct_fields) = body.fields {
        direct_fields
    } else if let Some(row_updates) = body.row_updates {
        if let Some(update) = row_updates.into_iter().find(|u| u.row_id == row_id) {
            update.fields
        } else {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("Row {} not found in row_updates", row_id),
                ),
                format!("Row {} not found in row_updates", row_id),
            ));
        }
    } else {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Row update requires either 'fields' or 'row_updates' in the request body",
            ),
            "Row update requires either 'fields' or 'row_updates' in the request body".to_string(),
        ));
    };

    let updated_row = blocking(move || {
        crate::databases::storage::update_row(&root_dir, &db_path, &row_id, fields)
    })
    .await??;

    Ok(Json(serde_json::to_value(&updated_row).map_err(|e| AppError::new(std::io::Error::other(format!("Serialization error: {}", e))))?))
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
    Query(query): Query<DatabaseQuery>,
) -> Result<Response, AppError> {
    let action = parse_database_path(&wildcard_path)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    match action {
        DatabasePathAction::Database { db_path } => {
            let db_path_with_ext =
                crate::databases::storage::ensure_hnotesdb_ext(&db_path);
            let storage = state.storage.clone();
            let entry = blocking(move || {
                storage.move_to_trash_at(&root_dir, &db_path_with_ext)
            })
            .await??;

            Ok((StatusCode::OK, Json(serde_json::to_value(&entry).map_err(|e| AppError::new(std::io::Error::other(format!("Serialization error: {}", e))))?)).into_response())
        }
        DatabasePathAction::Row { db_path, row_id } => {
            blocking(move || {
                crate::databases::storage::delete_row(&root_dir, &db_path, &row_id)
            })
            .await??;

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

/// POST /api/v1/databases/*path - Create a row or reorder rows.
pub async fn post_database_subpath(
    State(state): State<AppState>,
    Path(wildcard_path): Path<String>,
    Query(query): Query<DatabaseQuery>,
    body: axum::body::Body,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let action = parse_database_path(&wildcard_path)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    match action {
        DatabasePathAction::Rows { db_path } => {
            // Create row
            let bytes = axum::body::to_bytes(body, 10 * 1024 * 1024)
                .await
                .map_err(|e| {
                    AppError::new(std::io::Error::other(format!("Failed to read body: {}", e)))
                })?;
            let req: CreateRowRequest = serde_json::from_slice(&bytes).map_err(|e| {
                AppError::user(
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e),
                    "Invalid request body for create row".to_string(),
                )
            })?;

            let fields = req.fields;
            let path_clone = db_path.clone();
            let row = blocking(move || {
                crate::databases::storage::create_row(&root_dir, &path_clone, fields)
            })
            .await??;

            Ok((
                StatusCode::CREATED,
                Json(serde_json::to_value(&row).map_err(|e| AppError::new(std::io::Error::other(format!("Serialization error: {}", e))))?),
            ))
        }
        DatabasePathAction::Reorder { db_path } => {
            // Reorder rows
            let bytes = axum::body::to_bytes(body, 10 * 1024 * 1024)
                .await
                .map_err(|e| {
                    AppError::new(std::io::Error::other(format!("Failed to read body: {}", e)))
                })?;
            let req: ReorderRowsRequest = serde_json::from_slice(&bytes).map_err(|e| {
                AppError::user(
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e),
                    "Invalid request body for reorder".to_string(),
                )
            })?;

            if req.row_ids.is_empty() {
                return Err(AppError::user(
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        "row_ids cannot be empty",
                    ),
                    "row_ids cannot be empty".to_string(),
                ));
            }

            let row_ids = req.row_ids;
            let path_clone = db_path.clone();
            blocking(move || {
                crate::databases::storage::reorder_rows(&root_dir, &path_clone, &row_ids)
            })
            .await??;

            Ok((StatusCode::OK, Json(serde_json::json!({}))))
        }
        DatabasePathAction::Query { db_path } => {
            // Run an embed dbquery. If the request body's `from` list is
            // populated, this is a multi-source query — expand patterns
            // and union per-database results. Otherwise it's the existing
            // single-DB editable embed.
            let bytes = axum::body::to_bytes(body, 10 * 1024 * 1024)
                .await
                .map_err(|e| {
                    AppError::new(std::io::Error::other(format!("Failed to read body: {}", e)))
                })?;
            let req: DbQueryRequest = serde_json::from_slice(&bytes).map_err(|e| {
                AppError::user(
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e),
                    "Invalid request body for query".to_string(),
                )
            })?;

            if !req.from.is_empty() {
                // Multi-source path. The URL `db_path` is unused (typically
                // the first match from the user's `@from` line).
                let on_missing = match req.on_missing.as_deref() {
                    Some("error") => crate::databases::storage::OnMissing::Error,
                    _ => crate::databases::storage::OnMissing::Skip,
                };
                // Parse + validate the SQL (single SELECT) without injecting
                // `_row_id` — multi results aren't editable.
                let sql_validated = crate::databases::query::analyze_select_no_inject(&req.sql)
                    .map_err(|msg| {
                        AppError::user(
                            std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.clone()),
                            msg,
                        )
                    })?;
                let from_patterns = req.from.clone();
                let result = blocking(move || -> std::io::Result<serde_json::Value> {
                    let paths = crate::databases::path_resolve::expand_patterns(
                        &root_dir,
                        &from_patterns,
                    )?;
                    crate::databases::storage::query_databases_multi(
                        &root_dir,
                        &paths,
                        &sql_validated,
                        on_missing,
                    )
                })
                .await??;
                return Ok((StatusCode::OK, Json(result)));
            }

            // Validate + (when editable) inject _row_id before going to the blocking pool.
            // analyze_select returns user-facing error messages.
            let analysis = crate::databases::query::analyze_select(&req.sql).map_err(|msg| {
                AppError::user(
                    std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.clone()),
                    msg,
                )
            })?;

            let path_clone = db_path.clone();
            let result = blocking(move || {
                crate::databases::storage::query_database(&root_dir, &path_clone, &analysis)
            })
            .await??;

            Ok((StatusCode::OK, Json(result)))
        }
        _ => Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "POST only supports /rows, /reorder, or /query sub-paths",
            ),
            "POST only supports /rows, /reorder, or /query sub-paths".to_string(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_column_type_valid() {
        assert_eq!(parse_column_type("text").unwrap(), ColumnType::Text);
        assert_eq!(parse_column_type("TEXT").unwrap(), ColumnType::Text);
        assert_eq!(parse_column_type("number").unwrap(), ColumnType::Number);
        assert_eq!(parse_column_type("select").unwrap(), ColumnType::Select);
        assert_eq!(parse_column_type("multi_select").unwrap(), ColumnType::MultiSelect);
        assert_eq!(parse_column_type("date").unwrap(), ColumnType::Date);
        assert_eq!(parse_column_type("checkbox").unwrap(), ColumnType::Checkbox);
        assert_eq!(parse_column_type("url").unwrap(), ColumnType::Url);
        assert_eq!(parse_column_type("note_link").unwrap(), ColumnType::NoteLink);
    }

    #[test]
    fn test_parse_column_type_invalid() {
        let result = parse_column_type("invalid_type");
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_database_path_valid() {
        assert!(validate_database_path("projects/tracker").is_ok());
        assert!(validate_database_path("my-db").is_ok());
    }

    #[test]
    fn test_validate_database_path_empty() {
        assert!(validate_database_path("").is_err());
    }

    #[test]
    fn test_validate_database_path_traversal() {
        assert!(validate_database_path("../etc").is_err());
        assert!(validate_database_path("foo/../bar").is_err());
        assert!(validate_database_path("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_database_path_null_bytes() {
        assert!(validate_database_path("db_\0test").is_err());
    }

    #[test]
    fn test_validate_row_id_valid() {
        assert!(validate_row_id("row_01HZ3K4N5P").is_ok());
    }

    #[test]
    fn test_validate_row_id_empty() {
        assert!(validate_row_id("").is_err());
    }

    #[test]
    fn test_validate_row_id_traversal() {
        assert!(validate_row_id("../etc").is_err());
        assert!(validate_row_id("foo/bar").is_err());
        assert!(validate_row_id("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_row_id_null_bytes() {
        assert!(validate_row_id("row_\0test").is_err());
    }

    #[test]
    fn test_validate_database_name_valid() {
        assert!(validate_database_name("Project Tracker").is_ok());
    }

    #[test]
    fn test_validate_database_name_empty() {
        assert!(validate_database_name("").is_err());
        assert!(validate_database_name("   ").is_err());
    }

    #[test]
    fn test_validate_database_name_null_bytes() {
        assert!(validate_database_name("test\0name").is_err());
    }

    #[test]
    fn test_validate_folder_path_valid() {
        assert!(validate_folder_path("projects").is_ok());
        assert!(validate_folder_path("").is_ok());
        assert!(validate_folder_path("projects/sub").is_ok());
    }

    #[test]
    fn test_validate_folder_path_traversal() {
        assert!(validate_folder_path("../etc").is_err());
        assert!(validate_folder_path("foo/../bar").is_err());
        assert!(validate_folder_path("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_folder_path_null_bytes() {
        assert!(validate_folder_path("test\0path").is_err());
    }

    #[test]
    fn test_parse_database_path_database() {
        match parse_database_path("projects/tracker") {
            Ok(DatabasePathAction::Database { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Database action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_rows() {
        match parse_database_path("projects/tracker/rows") {
            Ok(DatabasePathAction::Rows { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Rows action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_row() {
        match parse_database_path("projects/tracker/rows/row_123") {
            Ok(DatabasePathAction::Row { db_path, row_id }) => {
                assert_eq!(db_path, "projects/tracker");
                assert_eq!(row_id, "row_123");
            }
            other => panic!("Expected Row action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_reorder() {
        match parse_database_path("projects/tracker/reorder") {
            Ok(DatabasePathAction::Reorder { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Reorder action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_empty() {
        assert!(parse_database_path("").is_err());
    }

    #[test]
    fn test_parse_database_path_traversal() {
        assert!(parse_database_path("../etc").is_err());
    }

    #[test]
    fn test_parse_database_path_simple() {
        match parse_database_path("tracker") {
            Ok(DatabasePathAction::Database { db_path }) => {
                assert_eq!(db_path, "tracker");
            }
            other => panic!("Expected Database action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_nested_row() {
        match parse_database_path("projects/team/tracker/rows/row_abc") {
            Ok(DatabasePathAction::Row { db_path, row_id }) => {
                assert_eq!(db_path, "projects/team/tracker");
                assert_eq!(row_id, "row_abc");
            }
            other => panic!("Expected Row action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_query() {
        match parse_database_path("projects/tracker/query") {
            Ok(DatabasePathAction::Query { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Query action, got {:?}", other),
        }
    }
}
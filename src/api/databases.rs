/// API handlers for in-note databases.
///
/// Provides:
/// - `GET /api/v1/databases` — list all databases
/// - `POST /api/v1/databases` — create a new database
/// - `GET /api/v1/databases/:id` — get schema + data
/// - `PUT /api/v1/databases/:id` — update schema
/// - `DELETE /api/v1/databases/:id` — delete database
/// - `POST /api/v1/databases/:id/rows` — create a row
/// - `PUT /api/v1/databases/:id/rows/:row_id` — update a row
/// - `DELETE /api/v1/databases/:id/rows/:row_id` — delete a row
/// - `POST /api/v1/databases/:id/reorder` — reorder rows
use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;
use crate::databases::{
    ColumnDef, ColumnType, DatabaseData, DatabaseRow, DatabaseSchema, FilterConfig, SortConfig,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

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
/// Used for early validation outside blocking closures.
fn parse_column_type(s: &str) -> Result<ColumnType, AppError> {
    parse_column_type_io(s).map_err(|e| AppError::user(e, format!(
        "Invalid column type: {}. Valid types: text, number, select, multi_select, date, checkbox, url, note_link",
        s
    )))
}

/// Response body for listing databases.
#[derive(Debug, Serialize)]
pub struct ListDatabasesResponse {
    pub databases: Vec<DatabaseSchema>,
}

/// Response body for getting a single database.
#[derive(Debug, Serialize)]
pub struct GetDatabaseResponse {
    pub schema: DatabaseSchema,
    pub data: DatabaseData,
}

/// Column update fields for `update_columns` in UpdateDatabaseRequest.
/// Only `options` is currently supported; other fields may be added later.
#[derive(Debug, Deserialize)]
pub struct ColumnUpdateRequest {
    /// Updated options list for select/multi_select columns.
    #[serde(default)]
    pub options: Option<Vec<String>>,
}

/// Request body for updating a database schema.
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
    /// Currently supports updating the options list for select/multi_select columns.
    #[serde(default)]
    pub update_columns: Option<HashMap<String, ColumnUpdateRequest>>,
    /// Default view (optional).
    #[serde(default)]
    pub default_view: Option<String>,
    /// Sort configuration (optional, null to clear).
    #[serde(default)]
    pub sort: Option<Option<SortConfig>>,
    /// Filters (optional).
    #[serde(default)]
    pub filters: Option<Vec<FilterConfig>>,
}

/// Request body for creating a row.
#[derive(Debug, Deserialize)]
pub struct CreateRowRequest {
    /// Optional initial field values.
    #[serde(default)]
    pub fields: Option<HashMap<String, serde_json::Value>>,
}

/// Request body for updating a row.
#[derive(Debug, Deserialize)]
pub struct UpdateRowRequest {
    /// Field values to update.
    pub fields: HashMap<String, serde_json::Value>,
}

/// Request body for reordering rows.
#[derive(Debug, Deserialize)]
pub struct ReorderRowsRequest {
    /// Row IDs in the desired order.
    pub row_ids: Vec<String>,
}

/// Validate a database ID for basic sanity.
/// Rejects empty/whitespace IDs, path traversal characters, and null bytes.
fn validate_database_id(id: &str) -> Result<(), AppError> {
    if id.is_empty() || id.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Database ID cannot be empty"),
            "Database ID cannot be empty".to_string(),
        ));
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Invalid database ID",
            ),
            "Invalid database ID".to_string(),
        ));
    }
    if id.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Database ID cannot contain null bytes",
            ),
            "Database ID cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

/// Validate a row ID for basic sanity.
/// Rejects empty/whitespace IDs, path traversal characters, and null bytes.
fn validate_row_id(id: &str) -> Result<(), AppError> {
    if id.is_empty() || id.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Row ID cannot be empty"),
            "Row ID cannot be empty".to_string(),
        ));
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Invalid row ID",
            ),
            "Invalid row ID".to_string(),
        ));
    }
    if id.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Row ID cannot contain null bytes",
            ),
            "Row ID cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

/// Validate a database name.
fn validate_database_name(name: &str) -> Result<(), AppError> {
    if name.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Database name cannot be empty"),
            "Database name cannot be empty".to_string(),
        ));
    }
    if name.contains('\0') {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Database name cannot contain null bytes",
            ),
            "Database name cannot contain null bytes".to_string(),
        ));
    }
    Ok(())
}

/// GET /api/v1/databases - List all databases.
pub async fn list_databases(
    State(state): State<AppState>,
    Query(query): Query<DatabaseQuery>,
) -> Result<Json<ListDatabasesResponse>, AppError> {
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let databases = blocking(move || {
        crate::databases::storage::list_databases(&root_dir)
    })
    .await??;

    Ok(Json(ListDatabasesResponse { databases }))
}

/// POST /api/v1/databases - Create a new database.
pub async fn create_database(
    State(state): State<AppState>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<CreateDatabaseRequest>,
) -> Result<(StatusCode, Json<DatabaseSchema>), AppError> {
    validate_database_name(&body.name)?;

    // Early validation of column types before entering the blocking closure
    if let Some(ref cols) = body.columns {
        for col in cols {
            parse_column_type(&col.column_type)?;
        }
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let name = body.name;
    let columns_req = body.columns;

    let schema = blocking(move || {
        if let Some(cols) = columns_req {
            let column_defs: Vec<ColumnDef> = cols
                .into_iter()
                .map(|c| c.into_column_def())
                .collect::<Result<Vec<_>, _>>()?;
            crate::databases::storage::create_database_with_columns(&root_dir, &name, column_defs)
        } else {
            crate::databases::storage::create_database(&root_dir, &name)
        }
    })
    .await??;

    Ok((StatusCode::CREATED, Json(schema)))
}

/// GET /api/v1/databases/:id - Get database schema and data.
pub async fn get_database(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<DatabaseQuery>,
) -> Result<Json<GetDatabaseResponse>, AppError> {
    validate_database_id(&id)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let id_clone = id.clone();
    let (schema, data) = blocking(move || {
        let schema = crate::databases::storage::read_schema(&root_dir, &id_clone)?;
        let data = crate::databases::storage::read_data(&root_dir, &id_clone)?;
        Ok::<_, std::io::Error>((schema, data))
    })
    .await??;

    Ok(Json(GetDatabaseResponse { schema, data }))
}

/// PUT /api/v1/databases/:id - Update a database schema.
pub async fn update_database(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<UpdateDatabaseRequest>,
) -> Result<Json<DatabaseSchema>, AppError> {
    validate_database_id(&id)?;

    // Early validation of column types before entering the blocking closure
    if let Some(ref add_columns) = body.add_columns {
        for col in add_columns {
            parse_column_type(&col.column_type)?;
        }
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let id_clone = id.clone();
    let schema = blocking(move || {
        let mut schema = crate::databases::storage::read_schema(&root_dir, &id_clone)?;

        if let Some(name) = body.name {
            schema.name = name;
        }

        if let Some(add_columns) = body.add_columns {
            for col_req in add_columns {
                let col_def = col_req.into_column_def()?;
                schema.columns.push(col_def);
            }
        }

        if let Some(rename_map) = body.rename_columns {
            for col in &mut schema.columns {
                if let Some(new_name) = rename_map.get(&col.id) {
                    col.name = new_name.clone();
                }
            }
        }

        if let Some(remove_ids) = body.remove_columns {
            let remove_set: std::collections::HashSet<String> =
                remove_ids.into_iter().collect();
            schema.columns.retain(|c| !remove_set.contains(&c.id));

            // Also remove row data for removed columns
            if !remove_set.is_empty() {
                let mut data = crate::databases::storage::read_data(&root_dir, &id_clone)?;
                for row in &mut data.rows {
                    for col_id in &remove_set {
                        row.fields.remove(col_id);
                    }
                }
                crate::databases::storage::write_data_atomic(&root_dir, &data)?;
            }
        }

        if let Some(new_order) = body.reorder_columns {
            // Validate that the new order contains all current column IDs
            let current_ids: std::collections::HashSet<String> =
                schema.columns.iter().map(|c| c.id.clone()).collect();
            let new_ids: std::collections::HashSet<String> =
                new_order.iter().cloned().collect();
            if current_ids != new_ids {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "reorder_columns must contain all current column IDs and no extra IDs",
                ));
            }
            let mut reordered = Vec::with_capacity(new_order.len());
            for col_id in &new_order {
                if let Some(col) = schema.columns.iter().find(|c| c.id == *col_id) {
                    reordered.push(col.clone());
                }
            }
            schema.columns = reordered;
        }

        if let Some(update_map) = body.update_columns {
            for (col_id, update) in &update_map {
                if let Some(col) = schema.columns.iter_mut().find(|c| c.id == *col_id) {
                    if let Some(ref options) = update.options {
                        col.options = options.clone();
                    }
                }
                // Future: support updating column type, etc. here
            }
        }

        if let Some(default_view) = body.default_view {
            if default_view != "table" && default_view != "kanban" {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "default_view must be 'table' or 'kanban'",
                ));
            }
            schema.default_view = default_view;
        }

        // Handle sort: Option<Option<SortConfig>> where outer Option = field present, inner Option = value
        if let Some(sort) = body.sort {
            schema.sort = sort;
        }

        if let Some(filters) = body.filters {
            schema.filters = filters;
        }

        schema.updated_at = chrono::Utc::now().to_rfc3339();
        crate::databases::storage::write_schema_atomic(&root_dir, &schema)?;

        Ok::<DatabaseSchema, std::io::Error>(schema)
    })
    .await??;

    Ok(Json(schema))
}

/// DELETE /api/v1/databases/:id - Delete a database.
pub async fn delete_database(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<DatabaseQuery>,
) -> Result<StatusCode, AppError> {
    validate_database_id(&id)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    blocking(move || {
        crate::databases::storage::delete_database(&root_dir, &id)
    })
    .await??;

    Ok(StatusCode::OK)
}

/// POST /api/v1/databases/:id/rows - Create a row.
pub async fn create_row(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<CreateRowRequest>,
) -> Result<(StatusCode, Json<DatabaseRow>), AppError> {
    validate_database_id(&id)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let fields = body.fields;
    let row = blocking(move || {
        crate::databases::storage::create_row(&root_dir, &id, fields)
    })
    .await??;

    Ok((StatusCode::CREATED, Json(row)))
}

/// PUT /api/v1/databases/:id/rows/:row_id - Update a row.
pub async fn update_row(
    State(state): State<AppState>,
    Path((id, row_id)): Path<(String, String)>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<UpdateRowRequest>,
) -> Result<Json<DatabaseRow>, AppError> {
    validate_database_id(&id)?;
    validate_row_id(&row_id)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let fields = body.fields;
    let updated_row = blocking(move || {
        crate::databases::storage::update_row(&root_dir, &id, &row_id, fields)
    })
    .await??;

    Ok(Json(updated_row))
}

/// DELETE /api/v1/databases/:id/rows/:row_id - Delete a row.
pub async fn delete_row(
    State(state): State<AppState>,
    Path((id, row_id)): Path<(String, String)>,
    Query(query): Query<DatabaseQuery>,
) -> Result<StatusCode, AppError> {
    validate_database_id(&id)?;
    validate_row_id(&row_id)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    blocking(move || {
        crate::databases::storage::delete_row(&root_dir, &id, &row_id)
    })
    .await??;

    Ok(StatusCode::OK)
}

/// POST /api/v1/databases/:id/reorder - Reorder rows.
pub async fn reorder_rows(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<DatabaseQuery>,
    Json(body): Json<ReorderRowsRequest>,
) -> Result<StatusCode, AppError> {
    validate_database_id(&id)?;

    if body.row_ids.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "row_ids cannot be empty",
            ),
            "row_ids cannot be empty".to_string(),
        ));
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let row_ids = body.row_ids;
    blocking(move || {
        crate::databases::storage::reorder_rows(&root_dir, &id, &row_ids)
    })
    .await??;

    Ok(StatusCode::OK)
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
    fn test_validate_database_id_valid() {
        assert!(validate_database_id("db_01HZ3K4N5P").is_ok());
    }

    #[test]
    fn test_validate_database_id_empty() {
        assert!(validate_database_id("").is_err());
    }

    #[test]
    fn test_validate_database_id_traversal() {
        assert!(validate_database_id("../etc").is_err());
        assert!(validate_database_id("foo/bar").is_err());
        assert!(validate_database_id("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_database_id_null_bytes() {
        assert!(validate_database_id("db_\0test").is_err());
        assert!(validate_database_id("db_test\0").is_err());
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
        assert!(validate_row_id("row_test\0").is_err());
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
}
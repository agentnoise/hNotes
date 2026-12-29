// Request / response types for the database endpoints, plus column-type
// parsing helpers used during create_database and add_columns.

use crate::api::error::AppError;
use crate::databases::{ColumnDef, ColumnType};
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
pub(super) fn parse_column_type_io(s: &str) -> Result<ColumnType, std::io::Error> {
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
pub(super) fn parse_column_type(s: &str) -> Result<ColumnType, AppError> {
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
    /// Whether the rows may count as tasks (optional).
    #[serde(default)]
    pub tasks: Option<bool>,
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

/// Request body for deleting several rows.
#[derive(Debug, Deserialize)]
pub struct DeleteRowsRequest {
    pub row_ids: Vec<String>,
}

/// Request body for undoing that: the rows it returned.
#[derive(Debug, Deserialize)]
pub struct RestoreRowsRequest {
    pub rows: Vec<crate::databases::storage::DeletedRow>,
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
}

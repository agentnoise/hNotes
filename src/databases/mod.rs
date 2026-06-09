/// In-note databases module for Notion-style structured data tables.
///
/// Each `.hnotesdb` file is a SQLite database (see `sqlite.rs` for the schema).
/// They live as files in the regular file tree alongside notes — first-class
/// tree citizens with a 🗃️ icon. The `HnotesDatabase` / `DatabaseSchema` /
/// `DatabaseRow` types in this module are HTTP DTOs the storage layer projects
/// SQLite state into; they are not serialized to disk.
pub mod path_resolve;
pub mod query;
pub mod sidecar;
pub mod sqlite;
pub mod storage;

pub use query::analyze_select;

use serde::{Deserialize, Serialize};
use serde_json::Map as JsonMap;

/// Prefix for column IDs.
pub const COL_ID_PREFIX: &str = "col_";

/// Prefix for row IDs.
pub const ROW_ID_PREFIX: &str = "row_";

/// File extension for hnotes database files, with leading dot. Use for
/// `ends_with(HNOTESDB_EXT)` / `strip_suffix(HNOTESDB_EXT)` over full
/// filenames.
pub const HNOTESDB_EXT: &str = ".hnotesdb";

/// Bare file extension for hnotes database files, no leading dot. Use
/// with `Path::extension()` which returns the suffix without the dot.
/// Kept in lockstep with [`HNOTESDB_EXT`].
pub const HNOTESDB_EXT_BARE: &str = "hnotesdb";

/// HTTP-shaped representation of a database — what `get_database` returns and
/// what the API serves to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HnotesDatabase {
    /// Database schema (columns, views, sort, filters).
    pub schema: DatabaseSchema,
    /// Data rows.
    #[serde(default)]
    pub rows: Vec<DatabaseRow>,
    /// Creation timestamp (ISO 8601).
    pub created_at: String,
    /// Last update timestamp (ISO 8601).
    pub updated_at: String,
}

/// Database schema defining columns, views, and metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseSchema {
    /// Human-readable database name.
    pub name: String,
    /// Column definitions.
    pub columns: Vec<ColumnDef>,
    /// Default view type: "table" or "kanban".
    #[serde(default = "default_view")]
    pub default_view: String,
    /// Sort configuration (optional).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort: Option<SortConfig>,
    /// Filter configurations.
    #[serde(default)]
    pub filters: Vec<FilterConfig>,
}

fn default_view() -> String {
    "table".to_string()
}

/// A single column definition in a database schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ColumnDef {
    /// Unique column identifier with `col_` prefix.
    pub id: String,
    /// Human-readable column name.
    pub name: String,
    /// Column type (text, number, select, etc.).
    #[serde(rename = "type")]
    pub column_type: ColumnType,
    /// Options for select/multi_select columns.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
}

/// Supported column types for database fields.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum ColumnType {
    #[serde(rename = "text")]
    Text,
    #[serde(rename = "number")]
    Number,
    #[serde(rename = "select")]
    Select,
    #[serde(rename = "multi_select")]
    MultiSelect,
    #[serde(rename = "date")]
    Date,
    #[serde(rename = "checkbox")]
    Checkbox,
    #[serde(rename = "url")]
    Url,
    #[serde(rename = "note_link")]
    NoteLink,
}

impl ColumnType {
    /// Storage identifier — the string written to `_hnotesdb_columns.type` and
    /// returned in JSON responses. Must round-trip via [`ColumnType::from_storage_name`].
    /// Matches the `#[serde(rename = "...")]` annotations on each variant.
    pub const fn storage_name(&self) -> &'static str {
        match self {
            ColumnType::Text => "text",
            ColumnType::Number => "number",
            ColumnType::Select => "select",
            ColumnType::MultiSelect => "multi_select",
            ColumnType::Date => "date",
            ColumnType::Checkbox => "checkbox",
            ColumnType::Url => "url",
            ColumnType::NoteLink => "note_link",
        }
    }

    /// SQLite type affinity for `ALTER TABLE ADD COLUMN`. Many variants map
    /// to the same affinity (e.g. all text-like variants → TEXT) because
    /// affinity is a many-to-one projection of the logical type.
    pub const fn sqlite_affinity(&self) -> &'static str {
        match self {
            ColumnType::Number => "REAL",
            ColumnType::Checkbox => "INTEGER",
            ColumnType::Text
            | ColumnType::Select
            | ColumnType::MultiSelect
            | ColumnType::Date
            | ColumnType::Url
            | ColumnType::NoteLink => "TEXT",
        }
    }
}

/// Sort configuration for a database view.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SortConfig {
    /// Column ID to sort by.
    pub column_id: String,
    /// Sort direction: "asc" or "desc".
    pub direction: String,
}

/// Filter configuration for a database view.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilterConfig {
    /// Column ID to filter on.
    pub column_id: String,
    /// Filter operator (e.g., "equals", "contains", "greater_than").
    pub operator: String,
    /// Filter value to compare against.
    pub value: serde_json::Value,
}

/// A single row in a database.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseRow {
    /// Unique row identifier with `row_` prefix.
    pub id: String,
    /// Field values keyed by column ID.
    #[serde(default)]
    pub fields: JsonMap<String, serde_json::Value>,
    /// Creation timestamp (ISO 8601).
    pub created_at: String,
    /// Last update timestamp (ISO 8601).
    pub updated_at: String,
}

/// An entry returned by `list_databases`, containing the file's relative
/// path and display name.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[allow(dead_code)]
pub struct DatabaseEntry {
    /// Relative path like "projects/tracker.hnotesdb"
    pub path: String,
    /// Display name from the schema's "name" field
    pub name: String,
}

/// Generate a UUID v4-based ID with a given prefix.
/// Uses the `uuid` crate for cryptographically strong randomness.
pub fn generate_id(prefix: &str) -> String {
    format!("{}{}", prefix, uuid::Uuid::new_v4().simple())
}

/// Returns the default value for a cell given its column type.
pub fn default_value_for_type(column_type: &ColumnType) -> serde_json::Value {
    match column_type {
        ColumnType::Text => serde_json::Value::String(String::new()),
        ColumnType::Number => serde_json::Value::Number(0.into()),
        ColumnType::Select => serde_json::Value::String(String::new()),
        ColumnType::MultiSelect => serde_json::Value::Array(Vec::new()),
        ColumnType::Date => serde_json::Value::String(String::new()),
        ColumnType::Checkbox => serde_json::Value::Bool(false),
        ColumnType::Url => serde_json::Value::String(String::new()),
        ColumnType::NoteLink => serde_json::Value::String(String::new()),
    }
}

pub use crate::storage::slug_from_name;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_hnotes_database_serialization() {
        let db = HnotesDatabase {
            schema: DatabaseSchema {
                name: "Project Tracker".to_string(),
                columns: vec![
                    ColumnDef {
                        id: "col_01".to_string(),
                        name: "Task".to_string(),
                        column_type: ColumnType::Text,
                        options: vec![],
                    },
                    ColumnDef {
                        id: "col_02".to_string(),
                        name: "Status".to_string(),
                        column_type: ColumnType::Select,
                        options: vec![
                            "Todo".to_string(),
                            "In Progress".to_string(),
                            "Done".to_string(),
                        ],
                    },
                ],
                default_view: "table".to_string(),
                sort: Some(SortConfig {
                    column_id: "col_02".to_string(),
                    direction: "asc".to_string(),
                }),
                filters: vec![],
            },
            rows: vec![],
            created_at: "2025-01-15T10:30:00Z".to_string(),
            updated_at: "2025-01-15T10:30:00Z".to_string(),
        };

        let json = serde_json::to_string(&db).unwrap();
        assert!(json.contains("\"name\":\"Project Tracker\""));
        assert!(json.contains("\"type\":\"text\""));
        assert!(json.contains("\"type\":\"select\""));
        assert!(json.contains("\"options\":[\"Todo\",\"In Progress\",\"Done\"]"));

        let deserialized: HnotesDatabase = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.schema.name, "Project Tracker");
        assert_eq!(deserialized.schema.columns.len(), 2);
        assert_eq!(deserialized.schema.columns[0].column_type, ColumnType::Text);
        assert_eq!(
            deserialized.schema.columns[1].column_type,
            ColumnType::Select
        );
    }

    #[test]
    fn test_column_type_rename() {
        let json = r#""text""#;
        let ct: ColumnType = serde_json::from_str(json).unwrap();
        assert_eq!(ct, ColumnType::Text);

        let json = r#""multi_select""#;
        let ct: ColumnType = serde_json::from_str(json).unwrap();
        assert_eq!(ct, ColumnType::MultiSelect);

        let json = r#""note_link""#;
        let ct: ColumnType = serde_json::from_str(json).unwrap();
        assert_eq!(ct, ColumnType::NoteLink);
    }

    #[test]
    fn test_database_schema_default_view() {
        let json = r#"{
            "name": "Test",
            "columns": []
        }"#;
        let schema: DatabaseSchema = serde_json::from_str(json).unwrap();
        assert_eq!(schema.default_view, "table");
    }

    #[test]
    fn test_database_row_with_fields() {
        let mut fields = JsonMap::new();
        fields.insert(
            "col_01".to_string(),
            serde_json::Value::String("Hello".to_string()),
        );
        fields.insert("col_02".to_string(), serde_json::Value::Bool(false));

        let row = DatabaseRow {
            id: "row_01".to_string(),
            fields,
            created_at: "2025-01-15T10:30:00Z".to_string(),
            updated_at: "2025-01-15T10:30:00Z".to_string(),
        };

        let json = serde_json::to_string(&row).unwrap();
        let deserialized: DatabaseRow = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.id, "row_01");
        assert_eq!(
            deserialized.fields.get("col_01"),
            Some(&serde_json::Value::String("Hello".to_string()))
        );
    }

    #[test]
    fn test_default_value_for_type() {
        assert_eq!(
            default_value_for_type(&ColumnType::Text),
            serde_json::Value::String(String::new())
        );
        assert_eq!(
            default_value_for_type(&ColumnType::Number),
            serde_json::json!(0)
        );
        assert_eq!(
            default_value_for_type(&ColumnType::Checkbox),
            serde_json::Value::Bool(false)
        );
        assert_eq!(
            default_value_for_type(&ColumnType::MultiSelect),
            serde_json::Value::Array(Vec::new())
        );
    }

    #[test]
    fn test_generate_id_format() {
        let col_id = generate_id(COL_ID_PREFIX);
        assert!(col_id.starts_with("col_"));
        assert_eq!(col_id.len(), 4 + 32);

        let row_id = generate_id(ROW_ID_PREFIX);
        assert!(row_id.starts_with("row_"));
        assert_eq!(row_id.len(), 4 + 32);
    }

    #[test]
    fn test_generate_id_uniqueness() {
        let ids: Vec<String> = (0..100).map(|_| generate_id(ROW_ID_PREFIX)).collect();
        let unique: std::collections::HashSet<_> = ids.iter().collect();
        assert_eq!(unique.len(), 100, "All generated IDs should be unique");
    }

    #[test]
    fn test_sort_config_serialization() {
        let sort = SortConfig {
            column_id: "col_01".to_string(),
            direction: "asc".to_string(),
        };
        let json = serde_json::to_string(&sort).unwrap();
        let deserialized: SortConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.column_id, "col_01");
        assert_eq!(deserialized.direction, "asc");
    }

    #[test]
    fn test_filter_config_serialization() {
        let filter = FilterConfig {
            column_id: "col_02".to_string(),
            operator: "equals".to_string(),
            value: serde_json::Value::String("Done".to_string()),
        };
        let json = serde_json::to_string(&filter).unwrap();
        let deserialized: FilterConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.column_id, "col_02");
        assert_eq!(deserialized.operator, "equals");
        assert_eq!(
            deserialized.value,
            serde_json::Value::String("Done".to_string())
        );
    }

    #[test]
    fn test_database_entry_serialization() {
        let entry = DatabaseEntry {
            path: "projects/tracker.hnotesdb".to_string(),
            name: "Project Tracker".to_string(),
        };
        let json = serde_json::to_string(&entry).unwrap();
        let deserialized: DatabaseEntry = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.path, "projects/tracker.hnotesdb");
        assert_eq!(deserialized.name, "Project Tracker");
    }
}

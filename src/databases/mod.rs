/// In-note databases module for Notion-style structured data tables.
///
/// Databases are stored as sidecar JSON files in `.databases/` within
/// the workspace root. Each database consists of:
/// - A **schema** file (`<id>.schema.json`): column definitions, types, options
/// - A **data** file (`<id>.data.json`): row data with field values
///
/// Notes reference databases via the `database:` frontmatter field.
pub mod storage;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The directory name where database files are stored (hidden by dot-file filter).
pub const DATABASES_DIR: &str = ".databases";

/// Prefix for database IDs.
#[allow(dead_code)]
pub const DB_ID_PREFIX: &str = "db_";

/// Prefix for column IDs.
pub const COL_ID_PREFIX: &str = "col_";

/// Prefix for row IDs.
pub const ROW_ID_PREFIX: &str = "row_";

/// Database schema defining columns, views, and metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseSchema {
    /// Unique identifier with `db_` prefix + ULID.
    pub id: String,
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
    /// Creation timestamp (ISO 8601).
    pub created_at: String,
    /// Last update timestamp (ISO 8601).
    pub updated_at: String,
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

/// Database data containing all rows.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseData {
    /// The database ID this data belongs to.
    pub database_id: String,
    /// Ordered list of rows.
    #[serde(default)]
    pub rows: Vec<DatabaseRow>,
}

/// A single row in a database.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseRow {
    /// Unique row identifier with `row_` prefix + ULID.
    pub id: String,
    /// Field values keyed by column ID.
    #[serde(default)]
    pub fields: HashMap<String, serde_json::Value>,
    /// Creation timestamp (ISO 8601).
    pub created_at: String,
    /// Last update timestamp (ISO 8601).
    pub updated_at: String,
}

/// Generate a ULID-style ID with a given prefix.
/// Uses timestamp + random component for uniqueness.
pub fn generate_id(prefix: &str) -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    // Combine timestamp with random component for uniqueness
    let random_part: u32 = rand_simple();
    format!("{}{:013}{:05}", prefix, millis, random_part % 100000)
}

/// Simple random number generator without external crate dependency.
/// Uses a basic xorshift approach seeded from system time.
fn rand_simple() -> u32 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    // xorshift32
    let mut state = seed as u32;
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    state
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_database_schema_serialization() {
        let schema = DatabaseSchema {
            id: "db_01HZ3K4N5P".to_string(),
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
            created_at: "2025-01-15T10:30:00Z".to_string(),
            updated_at: "2025-01-15T10:30:00Z".to_string(),
        };

        let json = serde_json::to_string(&schema).unwrap();
        assert!(json.contains("\"id\":\"db_01HZ3K4N5P\""));
        assert!(json.contains("\"name\":\"Project Tracker\""));
        assert!(json.contains("\"type\":\"text\""));
        assert!(json.contains("\"type\":\"select\""));
        assert!(json.contains("\"options\":[\"Todo\",\"In Progress\",\"Done\"]"));

        // Round-trip
        let deserialized: DatabaseSchema = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.id, schema.id);
        assert_eq!(deserialized.name, schema.name);
        assert_eq!(deserialized.columns.len(), 2);
        assert_eq!(deserialized.columns[0].column_type, ColumnType::Text);
        assert_eq!(deserialized.columns[1].column_type, ColumnType::Select);
    }

    #[test]
    fn test_column_type_rename() {
        // Verify serde rename_all = lowercase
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
            "id": "db_test",
            "name": "Test",
            "columns": [],
            "created_at": "2025-01-01T00:00:00Z",
            "updated_at": "2025-01-01T00:00:00Z"
        }"#;
        let schema: DatabaseSchema = serde_json::from_str(json).unwrap();
        assert_eq!(schema.default_view, "table");
    }

    #[test]
    fn test_database_data_serialization() {
        let mut fields = HashMap::new();
        fields.insert(
            "col_01".to_string(),
            serde_json::Value::String("Hello".to_string()),
        );
        fields.insert("col_02".to_string(), serde_json::Value::Bool(false));

        let data = DatabaseData {
            database_id: "db_01".to_string(),
            rows: vec![DatabaseRow {
                id: "row_01".to_string(),
                fields,
                created_at: "2025-01-15T10:30:00Z".to_string(),
                updated_at: "2025-01-15T10:30:00Z".to_string(),
            }],
        };

        let json = serde_json::to_string(&data).unwrap();
        let deserialized: DatabaseData = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.database_id, "db_01");
        assert_eq!(deserialized.rows.len(), 1);
        assert_eq!(
            deserialized.rows[0].fields.get("col_01"),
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
        let id = generate_id(DB_ID_PREFIX);
        assert!(id.starts_with("db_"));
        assert!(id.len() > 10);

        let col_id = generate_id(COL_ID_PREFIX);
        assert!(col_id.starts_with("col_"));

        let row_id = generate_id(ROW_ID_PREFIX);
        assert!(row_id.starts_with("row_"));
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
}

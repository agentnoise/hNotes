/// Storage operations for in-note databases.
///
/// Handles file I/O for database schema and data files stored in
/// the `.databases/` directory within the workspace root. All write
/// operations use the atomic write pattern (write-to-temp + rename)
/// to prevent data corruption.
use super::*;
use crate::storage::helpers::atomic_write_json;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// File extension for schema files.
const SCHEMA_EXT: &str = "schema.json";

/// File extension for data files.
const DATA_EXT: &str = "data.json";

/// Returns the path to the `.databases/` directory within the given root.
fn databases_dir(root: &Path) -> PathBuf {
    root.join(DATABASES_DIR)
}

/// Returns the path to a database schema file.
fn schema_path(root: &Path, id: &str) -> PathBuf {
    databases_dir(root).join(format!("{}.{}", id, SCHEMA_EXT))
}

/// Returns the path to a database data file.
fn data_path(root: &Path, id: &str) -> PathBuf {
    databases_dir(root).join(format!("{}.{}", id, DATA_EXT))
}

/// Ensure the `.databases/` directory exists, creating it if necessary.
fn ensure_databases_dir(root: &Path) -> io::Result<()> {
    let dir = databases_dir(root);
    if !dir.exists() {
        fs::create_dir_all(&dir)?;
    }
    Ok(())
}

/// Generate a URL-safe slug from a database name.
///
/// Converts to lowercase, replaces spaces with hyphens, strips
/// non-alphanumeric characters (except hyphens and underscores),
/// and removes leading/trailing hyphens.
#[allow(dead_code)]
pub fn generate_slug(name: &str) -> String {
    let slug: String = name
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '_' {
                c
            } else if c == ' ' || c == '-' {
                '-'
            } else {
                '\0' // Mark for removal
            }
        })
        .filter(|c| *c != '\0')
        .collect();

    // Strip leading/trailing hyphens and collapse consecutive hyphens
    let slug = slug.trim_matches('-');
    let mut result = String::with_capacity(slug.len());
    let mut prev_hyphen = false;
    for c in slug.chars() {
        if c == '-' {
            if !prev_hyphen {
                result.push(c);
                prev_hyphen = true;
            }
        } else {
            result.push(c);
            prev_hyphen = false;
        }
    }

    // Fallback if the slug is empty (e.g., name was all special chars)
    if result.is_empty() {
        result = "database".to_string();
    }

    result
}

/// Create a new database with the given name.
///
/// Creates `.databases/<db_id>.schema.json` and `<db_id>.data.json`.
/// The schema gets a ULID-based ID with `db_` prefix and a default "Name" text column.
/// Returns the created `DatabaseSchema`.
pub fn create_database(root: &Path, name: &str) -> io::Result<DatabaseSchema> {
    ensure_databases_dir(root)?;

    let id = generate_id(DB_ID_PREFIX);

    let now = chrono::Utc::now().to_rfc3339();
    let name_col_id = generate_id(COL_ID_PREFIX);

    let schema = DatabaseSchema {
        id: id.clone(),
        name: name.to_string(),
        columns: vec![ColumnDef {
            id: name_col_id,
            name: "Name".to_string(),
            column_type: ColumnType::Text,
            options: vec![],
        }],
        default_view: "table".to_string(),
        sort: None,
        filters: vec![],
        created_at: now.clone(),
        updated_at: now,
    };

    let schema_file = schema_path(root, &id);
    let data_file = data_path(root, &id);

    // Write schema and data atomically
    atomic_write_json(&schema_file, &schema)?;

    let data = DatabaseData {
        database_id: id.clone(),
        rows: vec![],
    };
    atomic_write_json(&data_file, &data)?;

    Ok(schema)
}

/// Create a new database with custom columns.
///
/// Same as `create_database` but allows specifying column definitions
/// instead of the default "Name" text column.
pub fn create_database_with_columns(
    root: &Path,
    name: &str,
    columns: Vec<ColumnDef>,
) -> io::Result<DatabaseSchema> {
    ensure_databases_dir(root)?;

    let id = generate_id(DB_ID_PREFIX);

    let now = chrono::Utc::now().to_rfc3339();

    let schema = DatabaseSchema {
        id: id.clone(),
        name: name.to_string(),
        columns,
        default_view: "table".to_string(),
        sort: None,
        filters: vec![],
        created_at: now.clone(),
        updated_at: now,
    };

    let schema_file = schema_path(root, &id);
    let data_file = data_path(root, &id);

    atomic_write_json(&schema_file, &schema)?;

    let data = DatabaseData {
        database_id: id.clone(),
        rows: vec![],
    };
    atomic_write_json(&data_file, &data)?;

    Ok(schema)
}

/// Read a database schema from the `.databases/` directory.
pub fn read_schema(root: &Path, id: &str) -> io::Result<DatabaseSchema> {
    // Validate the ID doesn't contain path traversal
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid database ID",
        ));
    }

    let path = schema_path(root, id);
    let content = fs::read_to_string(&path)?;
    serde_json::from_str(&content).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Read database data from the `.databases/` directory.
pub fn read_data(root: &Path, id: &str) -> io::Result<DatabaseData> {
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid database ID",
        ));
    }

    let path = data_path(root, id);
    let content = fs::read_to_string(&path)?;
    serde_json::from_str(&content).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Write a database schema atomically (write-to-temp + rename).
pub fn write_schema_atomic(root: &Path, schema: &DatabaseSchema) -> io::Result<()> {
    ensure_databases_dir(root)?;
    let path = schema_path(root, &schema.id);
    atomic_write_json(&path, schema)
}

/// Write database data atomically (write-to-temp + rename).
pub fn write_data_atomic(root: &Path, data: &DatabaseData) -> io::Result<()> {
    ensure_databases_dir(root)?;
    let path = data_path(root, &data.database_id);
    atomic_write_json(&path, data)
}

/// Delete a database (both schema and data files).
pub fn delete_database(root: &Path, id: &str) -> io::Result<()> {
    let schema_file = schema_path(root, id);
    let data_file = data_path(root, id);

    if schema_file.exists() {
        fs::remove_file(&schema_file)?;
    }
    if data_file.exists() {
        fs::remove_file(&data_file)?;
    }

    Ok(())
}

/// List all databases in the workspace.
///
/// Reads all `*.schema.json` files from `.databases/` and returns
/// the parsed schemas.
pub fn list_databases(root: &Path) -> io::Result<Vec<DatabaseSchema>> {
    let dir = databases_dir(root);
    if !dir.exists() {
        return Ok(Vec::new());
    }

    let mut databases = Vec::new();
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();

        if name_str.ends_with(&format!(".{}", SCHEMA_EXT)) {
            let path = entry.path();
            if let Ok(content) = fs::read_to_string(&path) {
                if let Ok(schema) = serde_json::from_str::<DatabaseSchema>(&content) {
                    databases.push(schema);
                }
            }
        }
    }

    // Sort by name for consistent ordering
    databases.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(databases)
}

/// Add a row to a database with default cell values for each column.
pub fn create_row(
    root: &Path,
    id: &str,
    fields: Option<HashMap<String, serde_json::Value>>,
) -> io::Result<DatabaseRow> {
    let schema = read_schema(root, id)?;
    let mut data = read_data(root, id)?;

    let now = chrono::Utc::now().to_rfc3339();
    let row_id = generate_id(ROW_ID_PREFIX);

    // Start with default values, then override with provided fields
    let mut row_fields = HashMap::new();
    for col in &schema.columns {
        let default = default_value_for_type(&col.column_type);
        row_fields.insert(col.id.clone(), default);
    }

    if let Some(provided) = fields {
        for (key, value) in provided {
            row_fields.insert(key, value);
        }
    }

    let row = DatabaseRow {
        id: row_id,
        fields: row_fields,
        created_at: now.clone(),
        updated_at: now,
    };

    data.rows.push(row.clone());
    write_data_atomic(root, &data)?;

    // Update schema timestamp
    let mut schema = schema;
    schema.updated_at = chrono::Utc::now().to_rfc3339();
    write_schema_atomic(root, &schema)?;

    Ok(row)
}

/// Update a row's cell values.
pub fn update_row(
    root: &Path,
    id: &str,
    row_id: &str,
    fields: HashMap<String, serde_json::Value>,
) -> io::Result<DatabaseRow> {
    let mut data = read_data(root, id)?;

    let row = data
        .rows
        .iter_mut()
        .find(|r| r.id == row_id)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Row not found"))?;

    let now = chrono::Utc::now().to_rfc3339();
    for (key, value) in fields {
        row.fields.insert(key, value);
    }
    row.updated_at = now.clone();

    let updated_row = row.clone();
    write_data_atomic(root, &data)?;

    // Update schema timestamp
    let mut schema = read_schema(root, id)?;
    schema.updated_at = now;
    write_schema_atomic(root, &schema)?;

    Ok(updated_row)
}

/// Delete a row from a database.
pub fn delete_row(root: &Path, id: &str, row_id: &str) -> io::Result<()> {
    let mut data = read_data(root, id)?;

    let original_len = data.rows.len();
    data.rows.retain(|r| r.id != row_id);

    if data.rows.len() == original_len {
        return Err(io::Error::new(io::ErrorKind::NotFound, "Row not found"));
    }

    write_data_atomic(root, &data)?;

    // Update schema timestamp
    let mut schema = read_schema(root, id)?;
    schema.updated_at = chrono::Utc::now().to_rfc3339();
    write_schema_atomic(root, &schema)?;

    Ok(())
}

/// Reorder rows by providing the desired order of row IDs.
pub fn reorder_rows(root: &Path, id: &str, row_ids: &[String]) -> io::Result<()> {
    let mut data = read_data(root, id)?;

    // Build a map from row ID to row for quick lookup
    let row_map: HashMap<String, DatabaseRow> =
        data.rows.drain(..).map(|r| (r.id.clone(), r)).collect();

    // Reorder according to the provided row_ids
    let mut new_rows = Vec::with_capacity(row_ids.len());
    for rid in row_ids {
        if let Some(row) = row_map.get(rid) {
            new_rows.push(row.clone());
        } else {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Row {} not found during reorder", rid),
            ));
        }
    }

    // Append any rows not in the reorder list (preservation)
    for (rid, row) in &row_map {
        if !row_ids.contains(rid) {
            new_rows.push(row.clone());
        }
    }

    data.rows = new_rows;
    write_data_atomic(root, &data)?;

    // Update schema timestamp
    let mut schema = read_schema(root, id)?;
    schema.updated_at = chrono::Utc::now().to_rfc3339();
    write_schema_atomic(root, &schema)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn test_generate_slug_basic() {
        assert_eq!(generate_slug("Project Tracker"), "project-tracker");
    }

    #[test]
    fn test_generate_slug_special_chars() {
        assert_eq!(generate_slug("Hello, World! 2025"), "hello-world-2025");
    }

    #[test]
    fn test_generate_slug_leading_trailing_hyphens() {
        assert_eq!(generate_slug("---test---"), "test");
    }

    #[test]
    fn test_generate_slug_consecutive_hyphens() {
        assert_eq!(generate_slug("a --- b"), "a-b");
    }

    #[test]
    fn test_generate_slug_empty() {
        assert_eq!(generate_slug(""), "database");
    }

    #[test]
    fn test_generate_slug_special_only() {
        assert_eq!(generate_slug("!@#$%"), "database");
    }

    #[test]
    fn test_generate_slug_underscores() {
        assert_eq!(generate_slug("my_database"), "my_database");
    }

    #[test]
    fn test_generate_slug_mixed_case() {
        assert_eq!(generate_slug("My Cool Database"), "my-cool-database");
    }

    #[test]
    fn test_create_database_default_column() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Project Tracker").unwrap();

        assert!(schema.id.starts_with("db_"));
        assert_eq!(schema.name, "Project Tracker");
        assert_eq!(schema.columns.len(), 1);
        assert_eq!(schema.columns[0].name, "Name");
        assert_eq!(schema.columns[0].column_type, ColumnType::Text);
        assert_eq!(schema.default_view, "table");

        // Check files exist
        assert!(schema_path(tmp.path(), &schema.id).exists());
        assert!(data_path(tmp.path(), &schema.id).exists());
    }

    #[test]
    fn test_create_database_unique_ids() {
        let tmp = TempDir::new().unwrap();
        let schema1 = create_database(tmp.path(), "Project Tracker").unwrap();
        let schema2 = create_database(tmp.path(), "Project Tracker").unwrap();

        // Each database gets a unique ID
        assert_ne!(schema1.id, schema2.id);
        assert!(schema1.id.starts_with("db_"));
        assert!(schema2.id.starts_with("db_"));
    }

    #[test]
    fn test_read_schema() {
        let tmp = TempDir::new().unwrap();
        let created = create_database(tmp.path(), "Test DB").unwrap();
        let read_back = read_schema(tmp.path(), &created.id).unwrap();

        assert_eq!(read_back.id, created.id);
        assert_eq!(read_back.name, "Test DB");
    }

    #[test]
    fn test_read_data() {
        let tmp = TempDir::new().unwrap();
        let created = create_database(tmp.path(), "Test DB").unwrap();
        let data = read_data(tmp.path(), &created.id).unwrap();

        assert_eq!(data.database_id, created.id);
        assert!(data.rows.is_empty());
    }

    #[test]
    fn test_write_schema_atomic() {
        let tmp = TempDir::new().unwrap();
        let mut schema = create_database(tmp.path(), "Test DB").unwrap();
        schema.name = "Updated Name".to_string();
        write_schema_atomic(tmp.path(), &schema).unwrap();

        let read_back = read_schema(tmp.path(), &schema.id).unwrap();
        assert_eq!(read_back.name, "Updated Name");
    }

    #[test]
    fn test_delete_database() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();
        assert!(schema_path(tmp.path(), &schema.id).exists());

        delete_database(tmp.path(), &schema.id).unwrap();
        assert!(!schema_path(tmp.path(), &schema.id).exists());
        assert!(!data_path(tmp.path(), &schema.id).exists());
    }

    #[test]
    fn test_list_databases() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Alpha DB").unwrap();
        create_database(tmp.path(), "Beta DB").unwrap();

        let databases = list_databases(tmp.path()).unwrap();
        assert_eq!(databases.len(), 2);

        // Sorted alphabetically
        assert_eq!(databases[0].name, "Alpha DB");
        assert_eq!(databases[1].name, "Beta DB");
    }

    #[test]
    fn test_list_databases_empty() {
        let tmp = TempDir::new().unwrap();
        let databases = list_databases(tmp.path()).unwrap();
        assert!(databases.is_empty());
    }

    #[test]
    fn test_create_row() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();

        let row = create_row(tmp.path(), &schema.id, None).unwrap();
        assert!(row.id.starts_with("row_"));
        assert!(row.fields.contains_key(&schema.columns[0].id));
        assert_eq!(
            row.fields[&schema.columns[0].id],
            serde_json::Value::String(String::new())
        );
    }

    #[test]
    fn test_create_row_with_fields() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();

        let mut fields = HashMap::new();
        fields.insert(
            schema.columns[0].id.clone(),
            serde_json::Value::String("Hello".to_string()),
        );

        let row = create_row(tmp.path(), &schema.id, Some(fields)).unwrap();
        assert_eq!(
            row.fields[&schema.columns[0].id],
            serde_json::Value::String("Hello".to_string())
        );
    }

    #[test]
    fn test_update_row() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();
        let row = create_row(tmp.path(), &schema.id, None).unwrap();

        let mut updates = HashMap::new();
        updates.insert(
            schema.columns[0].id.clone(),
            serde_json::Value::String("Updated".to_string()),
        );

        let updated = update_row(tmp.path(), &schema.id, &row.id, updates).unwrap();
        assert_eq!(
            updated.fields[&schema.columns[0].id],
            serde_json::Value::String("Updated".to_string())
        );
    }

    #[test]
    fn test_delete_row() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();
        let row = create_row(tmp.path(), &schema.id, None).unwrap();

        delete_row(tmp.path(), &schema.id, &row.id).unwrap();

        let data = read_data(tmp.path(), &schema.id).unwrap();
        assert!(data.rows.is_empty());
    }

    #[test]
    fn test_delete_row_not_found() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();

        let result = delete_row(tmp.path(), &schema.id, "row_nonexistent");
        assert!(result.is_err());
    }

    #[test]
    fn test_reorder_rows() {
        let tmp = TempDir::new().unwrap();
        let schema = create_database(tmp.path(), "Test DB").unwrap();

        let row1 = create_row(tmp.path(), &schema.id, None).unwrap();
        let row2 = create_row(tmp.path(), &schema.id, None).unwrap();
        let row3 = create_row(tmp.path(), &schema.id, None).unwrap();

        // Reverse the order
        reorder_rows(
            tmp.path(),
            &schema.id,
            &[row3.id.clone(), row2.id.clone(), row1.id.clone()],
        )
        .unwrap();

        let data = read_data(tmp.path(), &schema.id).unwrap();
        assert_eq!(data.rows[0].id, row3.id);
        assert_eq!(data.rows[1].id, row2.id);
        assert_eq!(data.rows[2].id, row1.id);
    }

    #[test]
    fn test_read_schema_invalid_id_traversal() {
        let tmp = TempDir::new().unwrap();
        let result = read_schema(tmp.path(), "../etc/passwd");
        assert!(result.is_err());
    }

    #[test]
    fn test_read_data_invalid_id_slash() {
        let tmp = TempDir::new().unwrap();
        let result = read_data(tmp.path(), "foo/bar");
        assert!(result.is_err());
    }
}

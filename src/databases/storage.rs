/// Storage operations for in-note databases.
///
/// Handles file I/O for `.hnotesdb` database files stored in the
/// regular file tree, alongside notes. All write operations use the
/// atomic write pattern (write-to-temp + rename) to prevent data
/// corruption.
///
/// Databases are no longer stored in a hidden `.databases/` directory.
/// Instead, they live as `.hnotesdb` files in whatever folder the user
/// creates them in, making them first-class tree citizens visible in
/// the file tree.
use super::*;
use crate::storage::helpers::atomic_write_json;
use crate::storage::path_util::PathUtil;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Validate a database path for basic sanity.
/// Rejects empty paths, `..` traversal components, null bytes, and backslashes.
fn validate_db_path(path: &str) -> io::Result<()> {
    if path.is_empty() || path.trim().is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database path cannot be empty",
        ));
    }
    if path.split('/').any(|s| s == "..") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid database path: traversal not allowed",
        ));
    }
    if path.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid database path: backslashes not allowed",
        ));
    }
    if path.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database path cannot contain null bytes",
        ));
    }
    Ok(())
}

/// Ensure `.hnotesdb` extension is present on a path string.
/// If the path already ends with `.hnotesdb`, returns as-is.
/// Otherwise, appends the extension.
fn ensure_hnotesdb_ext(path: &str) -> String {
    if path.ends_with(HNOTESDB_EXT) {
        path.to_string()
    } else {
        format!("{}{}", path, HNOTESDB_EXT)
    }
}

/// Resolve a database file path relative to the workspace root.
/// Validates the path and appends the `.hnotesdb` extension.
fn resolve_db_file_path(root: &Path, path: &str) -> io::Result<PathBuf> {
    validate_db_path(path)?;
    let path_with_ext = ensure_hnotesdb_ext(path);
    // Use PathUtil::sanitize_path for traversal prevention
    PathUtil::sanitize_path(root, &path_with_ext)
}

/// Create a new database file at the specified folder.
///
/// Generates a slug from the name, checks for filename collision in the
/// target folder, creates the `.hnotesdb` file with a default "Name"
/// text column and empty rows. Uses atomic write.
///
/// If `folder_path` is `None` or empty, creates in the root directory.
/// Returns the created `HnotesDatabase`.
#[allow(dead_code)]
pub fn create_database(
    root: &Path,
    name: &str,
    folder_path: Option<&str>,
) -> io::Result<(HnotesDatabase, String)> {
    create_database_with_columns(root, name, folder_path, None)
}

/// Create a new database file with custom columns.
///
/// Returns the created database and its relative path (without `.hnotesdb` extension),
/// e.g. `"projects/tracker"`. The path is needed by callers for navigation.
pub fn create_database_with_columns(
    root: &Path,
    name: &str,
    folder_path: Option<&str>,
    columns: Option<Vec<ColumnDef>>,
) -> io::Result<(HnotesDatabase, String)> {
    if name.trim().is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database name cannot be empty",
        ));
    }

    // Resolve target folder
    let target_dir = match folder_path {
        Some(fp) if !fp.trim().is_empty() => {
            validate_db_path(fp)?;
            PathUtil::sanitize_path(root, fp)?
        }
        _ => root.to_path_buf(),
    };

    // Ensure the target folder exists
    fs::create_dir_all(&target_dir)?;

    // Generate slug from name
    let base_slug = slug_from_name(name);
    if base_slug.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database name produces an empty slug",
        ));
    }

    // Check for collision in target folder
    let filename = find_available_filename(&target_dir, &base_slug);

    let now = chrono::Utc::now().to_rfc3339();

    // Build columns: use provided or default "Name" text column
    let columns = match columns {
        Some(cols) if !cols.is_empty() => cols,
        _ => vec![ColumnDef {
            id: generate_id(COL_ID_PREFIX),
            name: "Name".to_string(),
            column_type: ColumnType::Text,
            options: vec![],
        }],
    };

    let db = HnotesDatabase {
        db_type: DB_TYPE.to_string(),
        version: DB_VERSION,
        schema: DatabaseSchema {
            name: name.to_string(),
            columns,
            default_view: "table".to_string(),
            sort: None,
            filters: vec![],
        },
        rows: vec![],
        created_at: now.clone(),
        updated_at: now,
    };

    // Write to file
    let base_name = filename
        .strip_suffix(HNOTESDB_EXT)
        .unwrap_or(&filename)
        .to_string();
    let relative_path = match folder_path {
        Some(fp) if !fp.trim().is_empty() => format!("{}/{}", fp.trim_matches('/'), base_name),
        _ => base_name,
    };

    let file_path = target_dir.join(filename);
    atomic_write_json(&file_path, &db)?;

    Ok((db, relative_path))
}

/// Find an available filename in the target directory, appending a
/// numeric suffix if the base slug already exists.
fn find_available_filename(target_dir: &Path, base_slug: &str) -> String {
    let filename = format!("{}{}", base_slug, HNOTESDB_EXT);
    let full_path = target_dir.join(&filename);

    if !full_path.exists() {
        return filename;
    }

    // Try tracker-2.hnotesdb, tracker-3.hnotesdb, etc.
    let mut counter = 2u32;
    loop {
        let filename = format!("{}-{}{}", base_slug, counter, HNOTESDB_EXT);
        if !target_dir.join(&filename).exists() {
            return filename;
        }
        counter += 1;
    }
}

/// Read a database file by its relative path.
///
/// The path is relative to the workspace root and should NOT include
/// the `.hnotesdb` extension (it's appended automatically).
/// Validates db_type and version fields.
pub fn read_database(root: &Path, path: &str) -> io::Result<HnotesDatabase> {
    let file_path = resolve_db_file_path(root, path)?;

    if !file_path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Database not found",
        ));
    }

    let content = fs::read_to_string(&file_path)?;
    let db: HnotesDatabase = serde_json::from_str(&content).map_err(|e| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Failed to parse database file: {}", e),
        )
    })?;

    // Validate type and version
    if db.db_type != DB_TYPE {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "Invalid database type: expected '{}', got '{}'",
                DB_TYPE, db.db_type
            ),
        ));
    }
    if db.version != DB_VERSION {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "Unsupported database version: expected {}, got {}",
                DB_VERSION, db.version
            ),
        ));
    }

    Ok(db)
}

/// Write a database file atomically (write-to-temp + rename).
///
/// Updates the `updated_at` timestamp before writing.
pub fn write_database_atomic(root: &Path, path: &str, db: &HnotesDatabase) -> io::Result<()> {
    let file_path = resolve_db_file_path(root, path)?;

    // Ensure parent directory exists
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)?;
    }

    // Update timestamp
    let mut db = db.clone();
    db.updated_at = chrono::Utc::now().to_rfc3339();

    atomic_write_json(&file_path, &db)
}

/// Delete a database file.
pub fn delete_database(root: &Path, path: &str) -> io::Result<()> {
    let file_path = resolve_db_file_path(root, path)?;

    if !file_path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Database not found",
        ));
    }

    fs::remove_file(&file_path)
}

/// Find all `.hnotesdb` files in the workspace (recursive).
///
/// Walks the directory tree just like how notes are found.
/// Skips dot-prefixed directories and files.
/// Returns entries sorted by name.
#[allow(dead_code)]
pub fn list_databases(root: &Path) -> io::Result<Vec<DatabaseEntry>> {
    if !root.exists() {
        return Ok(Vec::new());
    }

    let mut entries = Vec::new();
    walk_for_databases(root, root, &mut entries)?;

    // Sort by name for consistent ordering
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

/// Recursively walk the directory tree, finding `.hnotesdb` files.
fn walk_for_databases(
    root: &Path,
    current_dir: &Path,
    entries: &mut Vec<DatabaseEntry>,
) -> io::Result<()> {
    if !current_dir.is_dir() {
        return Ok(());
    }

    for entry in fs::read_dir(current_dir)? {
        let entry = entry?;
        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();

        // Skip dot-prefixed entries
        if file_name_str.starts_with('.') {
            continue;
        }

        let path = entry.path();
        if path.is_dir() {
            walk_for_databases(root, &path, entries)?;
        } else if file_name_str.ends_with(HNOTESDB_EXT) {
            // Read the database to get the display name from schema
            if let Ok(content) = fs::read_to_string(&path) {
                if let Ok(db) = serde_json::from_str::<HnotesDatabase>(&content) {
                    // Compute relative path from root
                    let relative_path = path
                        .strip_prefix(root)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .into_owned();

                    entries.push(DatabaseEntry {
                        path: relative_path,
                        name: db.schema.name,
                    });
                }
            }
        }
    }

    Ok(())
}

/// Add a row to a database with default cell values for each column.
pub fn create_row(
    root: &Path,
    db_path: &str,
    fields: Option<serde_json::Map<String, serde_json::Value>>,
) -> io::Result<DatabaseRow> {
    let mut db = read_database(root, db_path)?;

    let now = chrono::Utc::now().to_rfc3339();
    let row_id = generate_id(ROW_ID_PREFIX);

    // Start with default values, then override with provided fields
    let mut row_fields = serde_json::Map::new();
    for col in &db.schema.columns {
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

    db.rows.push(row.clone());
    write_database_atomic(root, db_path, &db)?;

    Ok(row)
}

/// Update a row's cell values.
pub fn update_row(
    root: &Path,
    db_path: &str,
    row_id: &str,
    fields: serde_json::Map<String, serde_json::Value>,
) -> io::Result<DatabaseRow> {
    let mut db = read_database(root, db_path)?;

    // Validate row_id
    if row_id.is_empty()
        || row_id.contains("..")
        || row_id.contains('/')
        || row_id.contains('\\')
        || row_id.contains('\0')
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid row ID",
        ));
    }

    let row = db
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
    write_database_atomic(root, db_path, &db)?;

    Ok(updated_row)
}

/// Delete a row from a database.
pub fn delete_row(root: &Path, db_path: &str, row_id: &str) -> io::Result<()> {
    let mut db = read_database(root, db_path)?;

    // Validate row_id
    if row_id.is_empty()
        || row_id.contains("..")
        || row_id.contains('/')
        || row_id.contains('\\')
        || row_id.contains('\0')
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid row ID",
        ));
    }

    let original_len = db.rows.len();
    db.rows.retain(|r| r.id != row_id);

    if db.rows.len() == original_len {
        return Err(io::Error::new(io::ErrorKind::NotFound, "Row not found"));
    }

    write_database_atomic(root, db_path, &db)?;

    Ok(())
}

/// Reorder rows by providing the desired order of row IDs.
pub fn reorder_rows(root: &Path, db_path: &str, row_ids: &[String]) -> io::Result<()> {
    let mut db = read_database(root, db_path)?;

    // Build a map from row ID to row for quick lookup
    let row_map: std::collections::HashMap<String, DatabaseRow> =
        db.rows.drain(..).map(|r| (r.id.clone(), r)).collect();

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

    db.rows = new_rows;
    write_database_atomic(root, db_path, &db)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn test_create_database_default_column() {
        let tmp = TempDir::new().unwrap();
        let db = create_database(tmp.path(), "Project Tracker", None).unwrap();

        assert_eq!(db.db_type, "hnotesdb");
        assert_eq!(db.version, 1);
        assert_eq!(db.schema.name, "Project Tracker");
        assert_eq!(db.schema.columns.len(), 1);
        assert_eq!(db.schema.columns[0].name, "Name");
        assert_eq!(db.schema.columns[0].column_type, ColumnType::Text);
        assert_eq!(db.schema.default_view, "table");
        assert!(db.rows.is_empty());

        // Check file exists with correct extension
        assert!(tmp.path().join("project-tracker.hnotesdb").exists());
    }

    #[test]
    fn test_create_database_in_subfolder() {
        let tmp = TempDir::new().unwrap();
        let db = create_database(tmp.path(), "Tracker", Some("projects")).unwrap();

        assert_eq!(db.schema.name, "Tracker");
        // File should be in the projects subfolder
        assert!(tmp.path().join("projects/tracker.hnotesdb").exists());
    }

    #[test]
    fn test_create_database_collision_handling() {
        let tmp = TempDir::new().unwrap();
        let _db1 = create_database(tmp.path(), "My Tracker", None).unwrap();
        let db2 = create_database(tmp.path(), "My Tracker", None).unwrap();

        // Second database should get a -2 suffix
        assert!(tmp.path().join("my-tracker.hnotesdb").exists());
        assert!(tmp.path().join("my-tracker-2.hnotesdb").exists());
        assert_eq!(db2.schema.name, "My Tracker");
    }

    #[test]
    fn test_read_database() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();

        let db = read_database(tmp.path(), "test-db").unwrap();
        assert_eq!(db.schema.name, "Test DB");
        assert_eq!(db.db_type, "hnotesdb");
        assert_eq!(db.version, 1);
    }

    #[test]
    fn test_read_database_with_extension() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();

        let db = read_database(tmp.path(), "test-db.hnotesdb").unwrap();
        assert_eq!(db.schema.name, "Test DB");
    }

    #[test]
    fn test_read_database_not_found() {
        let tmp = TempDir::new().unwrap();
        let result = read_database(tmp.path(), "nonexistent");
        assert!(result.is_err());
    }

    #[test]
    fn test_write_database_atomic() {
        let tmp = TempDir::new().unwrap();
        let mut db = create_database(tmp.path(), "Test DB", None).unwrap();
        db.schema.name = "Updated Name".to_string();
        write_database_atomic(tmp.path(), "test-db", &db).unwrap();

        let read_back = read_database(tmp.path(), "test-db").unwrap();
        assert_eq!(read_back.schema.name, "Updated Name");
    }

    #[test]
    fn test_delete_database() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        assert!(tmp.path().join("test-db.hnotesdb").exists());

        delete_database(tmp.path(), "test-db").unwrap();
        assert!(!tmp.path().join("test-db.hnotesdb").exists());
    }

    #[test]
    fn test_delete_database_not_found() {
        let tmp = TempDir::new().unwrap();
        let result = delete_database(tmp.path(), "nonexistent");
        assert!(result.is_err());
    }

    #[test]
    fn test_list_databases() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Alpha DB", None).unwrap();
        create_database(tmp.path(), "Beta DB", None).unwrap();

        let entries = list_databases(tmp.path()).unwrap();
        assert_eq!(entries.len(), 2);

        // Sorted alphabetically by name
        assert_eq!(entries[0].name, "Alpha DB");
        assert_eq!(entries[1].name, "Beta DB");
    }

    #[test]
    fn test_list_databases_in_subfolders() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Root Tracker", None).unwrap();
        create_database(tmp.path(), "Project DB", Some("projects")).unwrap();
        create_database(tmp.path(), "Ideas DB", Some("ideas")).unwrap();

        let entries = list_databases(tmp.path()).unwrap();
        assert_eq!(entries.len(), 3);

        // Check paths include subfolders
        let paths: Vec<&str> = entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"root-tracker.hnotesdb"));
        assert!(paths.contains(&"projects/project-db.hnotesdb"));
        assert!(paths.contains(&"ideas/ideas-db.hnotesdb"));
    }

    #[test]
    fn test_list_databases_empty() {
        let tmp = TempDir::new().unwrap();
        let entries = list_databases(tmp.path()).unwrap();
        assert!(entries.is_empty());
    }

    #[test]
    fn test_create_row() {
        let tmp = TempDir::new().unwrap();
        let db = create_database(tmp.path(), "Test DB", None).unwrap();

        let row = create_row(tmp.path(), "test-db", None).unwrap();
        assert!(row.id.starts_with("row_"));
        assert!(row.fields.contains_key(&db.schema.columns[0].id));
        assert_eq!(
            row.fields[&db.schema.columns[0].id],
            serde_json::Value::String(String::new())
        );
    }

    #[test]
    fn test_create_row_with_fields() {
        let tmp = TempDir::new().unwrap();
        let db = create_database(tmp.path(), "Test DB", None).unwrap();

        let mut fields = serde_json::Map::new();
        fields.insert(
            db.schema.columns[0].id.clone(),
            serde_json::Value::String("Hello".to_string()),
        );

        let row = create_row(tmp.path(), "test-db", Some(fields)).unwrap();
        assert_eq!(
            row.fields[&db.schema.columns[0].id],
            serde_json::Value::String("Hello".to_string())
        );
    }

    #[test]
    fn test_update_row() {
        let tmp = TempDir::new().unwrap();
        let db = create_database(tmp.path(), "Test DB", None).unwrap();
        let row = create_row(tmp.path(), "test-db", None).unwrap();

        let mut updates = serde_json::Map::new();
        updates.insert(
            db.schema.columns[0].id.clone(),
            serde_json::Value::String("Updated".to_string()),
        );

        let updated = update_row(tmp.path(), "test-db", &row.id, updates).unwrap();
        assert_eq!(
            updated.fields[&db.schema.columns[0].id],
            serde_json::Value::String("Updated".to_string())
        );
    }

    #[test]
    fn test_delete_row() {
        let tmp = TempDir::new().unwrap();
        let _db = create_database(tmp.path(), "Test DB", None).unwrap();
        let row = create_row(tmp.path(), "test-db", None).unwrap();

        delete_row(tmp.path(), "test-db", &row.id).unwrap();

        let db = read_database(tmp.path(), "test-db").unwrap();
        assert!(db.rows.is_empty());
    }

    #[test]
    fn test_delete_row_not_found() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();

        let result = delete_row(tmp.path(), "test-db", "row_nonexistent");
        assert!(result.is_err());
    }

    #[test]
    fn test_reorder_rows() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();

        let row1 = create_row(tmp.path(), "test-db", None).unwrap();
        let row2 = create_row(tmp.path(), "test-db", None).unwrap();
        let row3 = create_row(tmp.path(), "test-db", None).unwrap();

        // Reverse the order
        reorder_rows(
            tmp.path(),
            "test-db",
            &[row3.id.clone(), row2.id.clone(), row1.id.clone()],
        )
        .unwrap();

        let db = read_database(tmp.path(), "test-db").unwrap();
        assert_eq!(db.rows[0].id, row3.id);
        assert_eq!(db.rows[1].id, row2.id);
        assert_eq!(db.rows[2].id, row1.id);
    }

    #[test]
    fn test_validate_db_path_traversal() {
        assert!(validate_db_path("../etc/passwd").is_err());
        assert!(validate_db_path("foo/../bar").is_err());
        assert!(validate_db_path("").is_err());
        assert!(validate_db_path("  ").is_err());
        assert!(validate_db_path("foo\\bar").is_err());
        assert!(validate_db_path("foo\0bar").is_err());
    }

    #[test]
    fn test_validate_db_path_valid() {
        assert!(validate_db_path("projects/tracker").is_ok());
        assert!(validate_db_path("my-db").is_ok());
        assert!(validate_db_path("db").is_ok());
    }

    #[test]
    fn test_ensure_hnotesdb_ext() {
        assert_eq!(ensure_hnotesdb_ext("tracker"), "tracker.hnotesdb");
        assert_eq!(ensure_hnotesdb_ext("tracker.hnotesdb"), "tracker.hnotesdb");
        assert_eq!(
            ensure_hnotesdb_ext("projects/tracker"),
            "projects/tracker.hnotesdb"
        );
    }

    #[test]
    fn test_create_database_empty_name() {
        let tmp = TempDir::new().unwrap();
        let result = create_database(tmp.path(), "", None);
        assert!(result.is_err());
    }

    #[test]
    fn test_create_database_whitespace_name() {
        let tmp = TempDir::new().unwrap();
        let result = create_database(tmp.path(), "   ", None);
        assert!(result.is_err());
    }

    #[test]
    fn test_read_database_invalid_path_traversal() {
        let tmp = TempDir::new().unwrap();
        let result = read_database(tmp.path(), "../etc/passwd");
        assert!(result.is_err());
    }

    #[test]
    fn test_delete_database_invalid_path_traversal() {
        let tmp = TempDir::new().unwrap();
        let result = delete_database(tmp.path(), "../../etc/passwd");
        assert!(result.is_err());
    }

    #[test]
    fn test_update_row_invalid_id() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();

        let mut fields = serde_json::Map::new();
        fields.insert(
            "col_01".to_string(),
            serde_json::Value::String("test".to_string()),
        );

        let result = update_row(tmp.path(), "test-db", "../etc", fields);
        assert!(result.is_err());
    }

    #[test]
    fn test_delete_row_invalid_id() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();

        let result = delete_row(tmp.path(), "test-db", "../etc");
        assert!(result.is_err());
    }

    #[test]
    fn test_list_databases_skips_dot_dirs() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Visible DB", None).unwrap();

        // Create a dot-prefixed directory with a database inside
        let dot_dir = tmp.path().join(".hidden");
        fs::create_dir_all(&dot_dir).unwrap();
        let hidden_db = HnotesDatabase {
            db_type: DB_TYPE.to_string(),
            version: DB_VERSION,
            schema: DatabaseSchema {
                name: "Hidden DB".to_string(),
                columns: vec![],
                default_view: "table".to_string(),
                sort: None,
                filters: vec![],
            },
            rows: vec![],
            created_at: "2025-01-01T00:00:00Z".to_string(),
            updated_at: "2025-01-01T00:00:00Z".to_string(),
        };
        atomic_write_json(&dot_dir.join("hidden.hnotesdb"), &hidden_db).unwrap();

        let entries = list_databases(tmp.path()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "Visible DB");
    }
}

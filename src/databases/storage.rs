/// Storage operations for in-note databases, backed by SQLite.
///
/// Each `.hnotesdb` file is a SQLite database (see `sqlite.rs` for the layout).
/// This module exposes a JSON-shaped CRUD API that the HTTP handlers in
/// `crate::api::databases` call into; the on-disk format is fully encapsulated here.
///
/// Schema mutations (add/drop/reorder columns, edit display name, sort, filters)
/// flow through `write_database_atomic`, which diffs the desired `HnotesDatabase`
/// against the live SQLite state inside a single transaction. Per-row changes
/// (`create_row` / `update_row` / `delete_rows` / `reorder_rows`) bypass that path
/// and issue targeted SQL.
/// Maximum number of rows returned by a `dbquery` embed.
/// Applied as an application-level limit (not a SQL LIMIT) so user-supplied
/// LIMIT clauses are capped without conflicting with the query structure.
const DBQUERY_ROW_LIMIT: usize = 500;

use super::query::AnalyzedQuery;
use super::sqlite::{
    column_type_from_str, decode_cell, decode_cell_untyped, encode_cell, open_db, open_db_readonly,
    quote_ident, rusqlite_to_io,
};
use super::*;
use crate::storage::path_util::PathUtil;
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Convenience helper for "database not found" errors.
fn db_not_found() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "Database not found")
}

/// Resolve a database path and return the full filesystem path,
/// or return a "Database not found" error if the file doesn't exist.
fn resolve_and_require_db(root: &Path, path: &str) -> io::Result<PathBuf> {
    let file_path = resolve_db_file_path(root, path)?;
    if !file_path.exists() {
        return Err(db_not_found());
    }
    Ok(file_path)
}

/// Build a HashMap from column ID to ColumnType for typed cell decoding.
fn build_col_type_map(columns: &[ColumnDef]) -> HashMap<String, ColumnType> {
    columns
        .iter()
        .map(|c| (c.id.clone(), c.column_type.clone()))
        .collect()
}

/// Validate a database path for basic sanity.
/// Rejects empty paths, `..` traversal components, null bytes, and backslashes.
pub fn validate_db_path(path: &str) -> io::Result<()> {
    crate::storage::path_util::validate_user_path(path, false)
}

pub fn validate_folder_path(path: &str) -> io::Result<()> {
    crate::storage::path_util::validate_user_path(path, true)
}

/// Validate a database name. Rejects empty/whitespace-only names and null bytes.
pub fn validate_db_name(name: &str) -> io::Result<()> {
    if name.trim().is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database name cannot be empty",
        ));
    }
    if name.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database name cannot contain null bytes",
        ));
    }
    Ok(())
}

/// Ensure `.hnotesdb` extension is present on a path string.
pub fn ensure_hnotesdb_ext(path: &str) -> String {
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
    PathUtil::sanitize_path(root, &path_with_ext)
}

pub fn validate_row_id(id: &str) -> io::Result<()> {
    if id.is_empty() || id.trim().is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Row ID cannot be empty",
        ));
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid row ID",
        ));
    }
    if id.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Row ID cannot contain null bytes",
        ));
    }
    Ok(())
}

/// Create a new database file with custom columns.
///
/// Returns the created database and its relative path (without `.hnotesdb` extension).
pub fn create_database_with_columns(
    root: &Path,
    name: &str,
    folder_path: Option<&str>,
    columns: Option<Vec<ColumnDef>>,
) -> io::Result<(HnotesDatabase, String)> {
    create_database_named(root, name, folder_path, None, columns)
}

/// Create a database whose file is exactly `<folder>/<file_stem>.hnotesdb`
/// (§82 plugins name the path they want); `AlreadyExists` if it's taken.
pub fn create_database_at(
    root: &Path,
    name: &str,
    folder_path: Option<&str>,
    file_stem: &str,
    columns: Option<Vec<ColumnDef>>,
) -> io::Result<(HnotesDatabase, String)> {
    create_database_named(root, name, folder_path, Some(file_stem), columns)
}

fn create_database_named(
    root: &Path,
    name: &str,
    folder_path: Option<&str>,
    file_stem: Option<&str>,
    columns: Option<Vec<ColumnDef>>,
) -> io::Result<(HnotesDatabase, String)> {
    validate_db_name(name)?;

    let target_dir = match folder_path {
        Some(fp) if !fp.trim().is_empty() => {
            validate_db_path(fp)?;
            PathUtil::sanitize_path(root, fp)?
        }
        _ => root.to_path_buf(),
    };

    fs::create_dir_all(&target_dir)?;

    let base_slug = slug_from_name(name);
    if base_slug.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Database name produces an empty slug",
        ));
    }

    let filename = match file_stem {
        Some(stem) => {
            if stem.is_empty() || stem.contains(['/', '\\']) || stem.starts_with('.') {
                return Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid database file name"));
            }
            let f = format!("{stem}{HNOTESDB_EXT}");
            if target_dir.join(&f).exists() {
                return Err(io::Error::new(io::ErrorKind::AlreadyExists, format!("{f} already exists")));
            }
            f
        }
        None => find_available_filename(&target_dir, &base_slug),
    };

    let now = chrono::Utc::now().to_rfc3339();
    let columns = match columns {
        Some(cols) if !cols.is_empty() => cols,
        _ => vec![ColumnDef {
            id: generate_id(COL_ID_PREFIX),
            name: "Name".to_string(),
            column_type: ColumnType::Text,
            options: vec![],
        }],
    };

    let file_path = target_dir.join(&filename);

    // Bootstrap the SQLite file: tables exist after open_db; write meta + columns + ALTER TABLE.
    let mut conn = open_db(&file_path)?;
    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;
        upsert_meta(&tx, "name", name)?;
        upsert_meta(&tx, "default_view", "table")?;
        upsert_meta(&tx, "sort_json", "null")?;
        upsert_meta(&tx, "filters_json", "[]")?;
        upsert_meta(&tx, "created_at", &now)?;
        upsert_meta(&tx, "updated_at", &now)?;
        upsert_meta(
            &tx,
            "format_version",
            &super::sqlite::FORMAT_VERSION.to_string(),
        )?;

        for (i, col) in columns.iter().enumerate() {
            tx.execute(
                "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?, ?, ?, ?, ?)",
                params![
                    col.id,
                    col.name,
                    col.column_type.storage_name(),
                    serde_json::to_string(&col.options).unwrap_or_else(|_| "[]".to_string()),
                    i as i64
                ],
            )?;
            tx.execute(
                &format!(
                    "ALTER TABLE data ADD COLUMN {} {}",
                    quote_ident(&col.id),
                    col.column_type.sqlite_affinity()
                ),
                [],
            )?;
        }
        tx.commit()
    })();

    if let Err(e) = result {
        // Clean up partially-initialized file on failure.
        drop(conn);
        let _ = fs::remove_file(&file_path);
        return Err(rusqlite_to_io(e));
    }

    drop(conn);
    super::twin::after_write(root, &file_path);

    let base_name = filename
        .strip_suffix(HNOTESDB_EXT)
        .unwrap_or(&filename)
        .to_string();
    let relative_path = match folder_path {
        Some(fp) if !fp.trim().is_empty() => format!("{}/{}", fp.trim_matches('/'), base_name),
        _ => base_name,
    };

    let db = HnotesDatabase {
        schema: DatabaseSchema {
            name: name.to_string(),
            columns,
            default_view: "table".to_string(),
            sort: None,
            filters: vec![],
            tasks: true,
        },
        rows: vec![],
        created_at: now.clone(),
        updated_at: now,
    };

    Ok((db, relative_path))
}

/// Find an available filename in the target directory, appending a numeric
/// suffix if the base slug already exists.
///
/// **TOCTOU note**: This function checks for file existence then returns a
/// candidate name, which has a race window where another process could create
/// the same file before us. This is acceptable because the caller (`create_database`)
/// opens the file with `open_db()` which calls `rusqlite::Connection::open()`. If a
/// collision occurs, the resulting `AlreadyExists` error (from SQLite's file lock)
/// will surface to the caller. For stronger atomicity, the caller could use
/// `create_new(true)` to detect the collision — but since SQLite manages its own
/// file locking, the existing behavior is safe in practice.
fn find_available_filename(target_dir: &Path, base_slug: &str) -> String {
    let filename = format!("{}{}", base_slug, HNOTESDB_EXT);
    if !target_dir.join(&filename).exists() {
        return filename;
    }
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
pub fn get_database(root: &Path, db_path: &str) -> io::Result<HnotesDatabase> {
    let file_path = resolve_and_require_db(root, db_path)?;

    let conn = open_db(&file_path)?;
    get_database_from_conn(&conn)
}

fn get_database_from_conn(conn: &Connection) -> io::Result<HnotesDatabase> {
    let meta = read_meta(conn)?;
    let columns = read_columns(conn)?;
    let col_type_map = build_col_type_map(&columns);
    let rows = read_rows(conn, &col_type_map)?;

    let sort: Option<SortConfig> = meta
        .get("sort_json")
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or(None);
    let filters: Vec<FilterConfig> = meta
        .get("filters_json")
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();

    Ok(HnotesDatabase {
        schema: DatabaseSchema {
            name: meta.get("name").cloned().unwrap_or_default(),
            columns,
            default_view: meta
                .get("default_view")
                .cloned()
                .unwrap_or_else(|| "table".to_string()),
            sort,
            filters,
            tasks: meta.get(TASKS_KEY).map(String::as_str) != Some("off"),
        },
        rows,
        created_at: meta.get("created_at").cloned().unwrap_or_default(),
        updated_at: meta.get("updated_at").cloned().unwrap_or_default(),
    })
}

fn read_meta(conn: &Connection) -> io::Result<HashMap<String, String>> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM _hnotesdb_meta")
        .map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map([], |row| {
            let k: String = row.get(0)?;
            let v: String = row.get(1)?;
            Ok((k, v))
        })
        .map_err(rusqlite_to_io)?;
    let mut map = HashMap::new();
    for r in rows {
        let (k, v) = r.map_err(rusqlite_to_io)?;
        map.insert(k, v);
    }
    Ok(map)
}

pub(crate) fn read_columns(conn: &Connection) -> io::Result<Vec<ColumnDef>> {
    let mut stmt = conn
        .prepare("SELECT id, name, type, options FROM _hnotesdb_columns ORDER BY position, id")
        .map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let type_s: String = row.get(2)?;
            let options_s: Option<String> = row.get(3)?;
            Ok((id, name, type_s, options_s))
        })
        .map_err(rusqlite_to_io)?;

    let mut cols = Vec::new();
    for r in rows {
        let (id, name, type_s, options_s) = r.map_err(rusqlite_to_io)?;
        let column_type = column_type_from_str(&type_s)?;
        let options: Vec<String> = options_s
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        cols.push(ColumnDef {
            id,
            name,
            column_type,
            options,
        });
    }
    Ok(cols)
}

/// Project a single SQLite row into a `DatabaseRow`, skipping the `_position`
/// system column and decoding user-defined cells via `col_type_map`. Shared
/// inner loop between `read_rows` (table scan) and `read_single_row`
/// (WHERE _row_id = ?), which otherwise differed only in iteration source.
fn project_row(
    row: &rusqlite::Row<'_>,
    names: &[String],
    col_type_map: &HashMap<String, ColumnType>,
) -> io::Result<DatabaseRow> {
    let mut id = String::new();
    let mut created_at = String::new();
    let mut updated_at = String::new();
    let mut fields = serde_json::Map::new();
    for (idx, name) in names.iter().enumerate() {
        match name.as_str() {
            "_row_id" => id = row.get::<_, String>(idx).map_err(rusqlite_to_io)?,
            "_created_at" => created_at = row.get::<_, String>(idx).map_err(rusqlite_to_io)?,
            "_updated_at" => updated_at = row.get::<_, String>(idx).map_err(rusqlite_to_io)?,
            "_position" => {}
            other => {
                if let Some(ct) = col_type_map.get(other) {
                    let val = decode_cell(row, idx, ct).map_err(rusqlite_to_io)?;
                    fields.insert(other.to_string(), val);
                }
            }
        }
    }
    Ok(DatabaseRow {
        id,
        fields,
        created_at,
        updated_at,
    })
}

fn read_rows(
    conn: &Connection,
    col_type_map: &HashMap<String, ColumnType>,
) -> io::Result<Vec<DatabaseRow>> {
    let mut stmt = conn
        .prepare("SELECT * FROM data ORDER BY _position, _row_id")
        .map_err(rusqlite_to_io)?;

    let count = stmt.column_count();
    let mut names: Vec<String> = Vec::with_capacity(count);
    for i in 0..count {
        names.push(stmt.column_name(i).unwrap_or("").to_string());
    }

    let mut rows_iter = stmt.query([]).map_err(rusqlite_to_io)?;
    let mut result = Vec::new();
    while let Some(row) = rows_iter.next().map_err(rusqlite_to_io)? {
        result.push(project_row(row, &names, col_type_map)?);
    }
    Ok(result)
}

pub fn upsert_meta(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO _hnotesdb_meta (key, value) VALUES (?, ?) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// Meta key that is `off` when a database's rows don't count as tasks. Absent
/// otherwise, so databases that never used the setting stay as they are.
const TASKS_KEY: &str = "tasks";

pub(crate) fn write_tasks_setting(conn: &Connection, tasks: bool) -> rusqlite::Result<()> {
    if tasks {
        conn.execute("DELETE FROM _hnotesdb_meta WHERE key = ?", params![TASKS_KEY])?;
        Ok(())
    } else {
        upsert_meta(conn, TASKS_KEY, "off")
    }
}

/// Whether the database's rows may count as tasks.
pub(crate) fn read_tasks_setting(conn: &Connection) -> io::Result<bool> {
    Ok(read_meta(conn)?.get(TASKS_KEY).map(String::as_str) != Some("off"))
}

/// Apply the in-memory `db` state to disk as a single SQLite transaction.
/// Diffs columns vs. the live `_hnotesdb_columns` (add via ALTER, drop via ALTER,
/// update display name/options/position in place), and replaces all rows in `data`.
pub fn write_database_atomic(root: &Path, db_path: &str, db: &HnotesDatabase) -> io::Result<()> {
    let file_path = resolve_db_file_path(root, db_path)?;
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut conn = open_db(&file_path)?;

    let now = chrono::Utc::now().to_rfc3339();
    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;

        upsert_meta(&tx, "name", &db.schema.name)?;
        upsert_meta(&tx, "default_view", &db.schema.default_view)?;
        upsert_meta(
            &tx,
            "sort_json",
            &serde_json::to_string(&db.schema.sort).unwrap_or_else(|_| "null".to_string()),
        )?;
        upsert_meta(
            &tx,
            "filters_json",
            &serde_json::to_string(&db.schema.filters).unwrap_or_else(|_| "[]".to_string()),
        )?;
        write_tasks_setting(&tx, db.schema.tasks)?;
        upsert_meta(&tx, "updated_at", &now)?;

        // Diff columns.
        let existing: Vec<(String, String)> = {
            let mut stmt = tx.prepare("SELECT id, type FROM _hnotesdb_columns")?;
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let existing_ids: HashSet<String> = existing.iter().map(|(id, _)| id.clone()).collect();
        let desired_ids: HashSet<String> = db.schema.columns.iter().map(|c| c.id.clone()).collect();

        // Drop columns no longer in the desired set.
        for (id, _) in &existing {
            if !desired_ids.contains(id) {
                tx.execute(
                    &format!("ALTER TABLE data DROP COLUMN {}", quote_ident(id)),
                    [],
                )?;
                tx.execute("DELETE FROM _hnotesdb_columns WHERE id = ?", params![id])?;
            }
        }

        // Add new columns / update existing column metadata.
        for (i, col) in db.schema.columns.iter().enumerate() {
            let options_json =
                serde_json::to_string(&col.options).unwrap_or_else(|_| "[]".to_string());
            if existing_ids.contains(&col.id) {
                tx.execute(
                    "UPDATE _hnotesdb_columns SET name = ?, type = ?, options = ?, position = ? WHERE id = ?",
                    params![
                        col.name,
                        col.column_type.storage_name(),
                        options_json,
                        i as i64,
                        col.id
                    ],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?, ?, ?, ?, ?)",
                    params![
                        col.id,
                        col.name,
                        col.column_type.storage_name(),
                        options_json,
                        i as i64
                    ],
                )?;
                tx.execute(
                    &format!(
                        "ALTER TABLE data ADD COLUMN {} {}",
                        quote_ident(&col.id),
                        col.column_type.sqlite_affinity()
                    ),
                    [],
                )?;
            }
        }

        // Replace row contents wholesale. Cheap for the workloads this app handles
        // and keeps the diff logic simple; per-row CRUD goes through dedicated paths.
        tx.execute("DELETE FROM data", [])?;
        for (i, row) in db.rows.iter().enumerate() {
            insert_row(&tx, row, i as i64, &db.schema.columns)?;
        }

        tx.commit()
    })();

    result.map_err(rusqlite_to_io)?;
    drop(conn);
    super::twin::after_write(root, &file_path);
    Ok(())
}

fn insert_row(
    tx: &rusqlite::Transaction<'_>,
    row: &DatabaseRow,
    position: i64,
    columns: &[ColumnDef],
) -> rusqlite::Result<()> {
    let mut col_names: Vec<String> = vec![
        "_row_id".to_string(),
        "_created_at".to_string(),
        "_updated_at".to_string(),
        "_position".to_string(),
    ];
    let mut placeholders: Vec<&'static str> = vec!["?", "?", "?", "?"];
    let mut values: Vec<rusqlite::types::Value> = vec![
        rusqlite::types::Value::Text(row.id.clone()),
        rusqlite::types::Value::Text(row.created_at.clone()),
        rusqlite::types::Value::Text(row.updated_at.clone()),
        rusqlite::types::Value::Integer(position),
    ];
    for col in columns {
        col_names.push(quote_ident(&col.id));
        placeholders.push("?");
        let v = row
            .fields
            .get(&col.id)
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        values.push(encode_cell(&v, &col.column_type));
    }
    let sql = format!(
        "INSERT INTO data ({}) VALUES ({})",
        col_names.join(", "),
        placeholders.join(", ")
    );
    let params_refs: Vec<&dyn rusqlite::ToSql> =
        values.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    tx.execute(&sql, params_refs.as_slice())?;
    Ok(())
}

/// Add a row to a database with default cell values for each column.
pub fn create_row(
    root: &Path,
    db_path: &str,
    fields: Option<serde_json::Map<String, serde_json::Value>>,
) -> io::Result<DatabaseRow> {
    let file_path = resolve_and_require_db(root, db_path)?;
    let mut conn = open_db(&file_path)?;
    let columns = read_columns(&conn)?;

    let now = chrono::Utc::now().to_rfc3339();
    let row_id = generate_id(ROW_ID_PREFIX);

    let mut row_fields = serde_json::Map::new();
    for col in &columns {
        row_fields.insert(col.id.clone(), default_value_for_type(&col.column_type));
    }
    if let Some(provided) = fields {
        for (k, v) in provided {
            row_fields.insert(k, v);
        }
    }
    let row = DatabaseRow {
        id: row_id,
        fields: row_fields,
        created_at: now.clone(),
        updated_at: now.clone(),
    };

    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;
        let next_pos: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(_position), -1) + 1 FROM data",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        insert_row(&tx, &row, next_pos, &columns)?;
        upsert_meta(&tx, "updated_at", &now)?;
        tx.commit()
    })();
    result.map_err(rusqlite_to_io)?;
    drop(conn);
    super::twin::after_write(root, &file_path);

    Ok(row)
}

/// Update a row's cell values.
pub fn update_row(
    root: &Path,
    db_path: &str,
    row_id: &str,
    fields: serde_json::Map<String, serde_json::Value>,
) -> io::Result<DatabaseRow> {
    validate_row_id(row_id)?;
    let file_path = resolve_and_require_db(root, db_path)?;
    let mut conn = open_db(&file_path)?;
    let columns = read_columns(&conn)?;

    let exists: bool = conn
        .query_row(
            "SELECT 1 FROM data WHERE _row_id = ?",
            params![row_id],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if !exists {
        return Err(io::Error::new(io::ErrorKind::NotFound, "Row not found"));
    }

    let now = chrono::Utc::now().to_rfc3339();
    let col_type_map = build_col_type_map(&columns);

    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;
        for (key, value) in &fields {
            if let Some(ct) = col_type_map.get(key) {
                let encoded = encode_cell(value, ct);
                let sql = format!("UPDATE data SET {} = ? WHERE _row_id = ?", quote_ident(key));
                tx.execute(&sql, params![encoded, row_id])?;
            }
        }
        tx.execute(
            "UPDATE data SET _updated_at = ? WHERE _row_id = ?",
            params![now, row_id],
        )?;
        upsert_meta(&tx, "updated_at", &now)?;
        tx.commit()
    })();
    result.map_err(rusqlite_to_io)?;

    // Re-read the updated row to return the canonical state.
    let row = read_single_row(&conn, row_id, &col_type_map)?;
    drop(conn);
    super::twin::after_write(root, &file_path);
    Ok(row)
}

fn read_single_row(
    conn: &Connection,
    row_id: &str,
    col_type_map: &HashMap<String, ColumnType>,
) -> io::Result<DatabaseRow> {
    let mut stmt = conn
        .prepare("SELECT * FROM data WHERE _row_id = ?")
        .map_err(rusqlite_to_io)?;

    let count = stmt.column_count();
    let mut names: Vec<String> = Vec::with_capacity(count);
    for i in 0..count {
        names.push(stmt.column_name(i).unwrap_or("").to_string());
    }

    let mut rows_iter = stmt.query(params![row_id]).map_err(rusqlite_to_io)?;
    let row = rows_iter
        .next()
        .map_err(rusqlite_to_io)?
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Row not found"))?;

    project_row(row, &names, col_type_map)
}

/// A deleted row, with what [`restore_rows`] needs to put it back in place.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DeletedRow {
    #[serde(flatten)]
    pub row: DatabaseRow,
    pub position: i64,
}

/// Delete rows, all or (when one doesn't exist) none, and return them in the
/// order they had.
pub fn delete_rows(root: &Path, db_path: &str, row_ids: &[String]) -> io::Result<Vec<DeletedRow>> {
    for id in row_ids {
        validate_row_id(id)?;
    }
    let ids: HashSet<&String> = row_ids.iter().collect();
    let file_path = resolve_and_require_db(root, db_path)?;
    let mut conn = open_db(&file_path)?;
    let types: HashMap<String, ColumnType> =
        read_columns(&conn)?.into_iter().map(|c| (c.id, c.column_type)).collect();

    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(rusqlite_to_io)?;
    let mut deleted = Vec::with_capacity(ids.len());
    {
        let mut select = tx.prepare("SELECT * FROM data WHERE _row_id = ?").map_err(rusqlite_to_io)?;
        let names: Vec<String> = select.column_names().into_iter().map(String::from).collect();
        let mut delete = tx.prepare("DELETE FROM data WHERE _row_id = ?").map_err(rusqlite_to_io)?;
        for id in ids {
            let mut found = select.query(params![id]).map_err(rusqlite_to_io)?;
            let Some(r) = found.next().map_err(rusqlite_to_io)? else {
                return Err(io::Error::new(io::ErrorKind::NotFound, format!("Row {id} not found")));
            };
            let position = r.get("_position").map_err(rusqlite_to_io)?;
            deleted.push(DeletedRow { row: project_row(r, &names, &types)?, position });
            drop(found);
            delete.execute(params![id]).map_err(rusqlite_to_io)?;
        }
    }
    upsert_meta(&tx, "updated_at", &chrono::Utc::now().to_rfc3339()).map_err(rusqlite_to_io)?;
    tx.commit().map_err(rusqlite_to_io)?;
    drop(conn);
    super::twin::after_write(root, &file_path);
    deleted.sort_by(|a, b| (a.position, &a.row.id).cmp(&(b.position, &b.row.id)));
    Ok(deleted)
}

/// Put back rows that [`delete_rows`] returned, all or none, as they were:
/// same IDs, dates and place. Refused when a row with such an ID exists.
/// Values of columns that are gone by now are left out.
pub fn restore_rows(root: &Path, db_path: &str, rows: &[DeletedRow]) -> io::Result<Vec<DatabaseRow>> {
    for r in rows {
        validate_row_id(&r.row.id)?;
    }
    let file_path = resolve_and_require_db(root, db_path)?;
    let mut conn = open_db(&file_path)?;
    let columns = read_columns(&conn)?;
    let mut rows: Vec<&DeletedRow> = rows.iter().collect();
    rows.sort_by(|a, b| (a.position, &a.row.id).cmp(&(b.position, &b.row.id)));

    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(rusqlite_to_io)?;
    let taken = |sql: &str, p: &dyn rusqlite::ToSql| -> io::Result<bool> {
        tx.query_row(sql, [p], |r| r.get(0)).map_err(rusqlite_to_io)
    };
    for r in &rows {
        if taken("SELECT EXISTS(SELECT 1 FROM data WHERE _row_id = ?)", &r.row.id)? {
            return Err(io::Error::new(io::ErrorKind::AlreadyExists, format!("Row {} exists already", r.row.id)));
        }
        // A row added since may have taken the place: it moves down.
        if taken("SELECT EXISTS(SELECT 1 FROM data WHERE _position = ?)", &r.position)? {
            tx.execute("UPDATE data SET _position = _position + 1 WHERE _position >= ?", params![r.position])
                .map_err(rusqlite_to_io)?;
        }
        insert_row(&tx, &r.row, r.position, &columns).map_err(rusqlite_to_io)?;
    }
    upsert_meta(&tx, "updated_at", &chrono::Utc::now().to_rfc3339()).map_err(rusqlite_to_io)?;
    tx.commit().map_err(rusqlite_to_io)?;
    drop(conn);
    super::twin::after_write(root, &file_path);
    Ok(rows
        .into_iter()
        .map(|r| {
            let mut row = r.row.clone();
            row.fields.retain(|id, _| columns.iter().any(|c| c.id == *id));
            row
        })
        .collect())
}

/// Run an analyzed `dbquery` against the named database. Uses a read-only
/// connection plus the sqlite authorizer; expressions whose projected name
/// matches a known `col_<uuid>` are decoded with that column's logical type
/// (multi_select arrays parsed, checkbox booleans, etc.), other projections
/// fall back to generic SQLite affinity decoding.
/// Shared prelude for `query_database` and `query_databases_multi`. Resolves
/// the workspace-relative db_path, opens a read-only connection, reads the
/// column definitions, builds a `col_id → ColumnDef` lookup, and resolves
/// `[Name]` references in the SQL via the per-db name-to-id map. Returns
/// `(conn, col_lookup, resolved_sql)` ready for `conn.prepare(&resolved_sql)`.
fn prepare_db_query(
    root: &Path,
    db_path: &str,
    sql: &str,
) -> io::Result<(Connection, HashMap<String, ColumnDef>, String)> {
    let file_path = resolve_and_require_db(root, db_path)?;
    let conn = open_db_readonly(&file_path)?;
    let columns = read_columns(&conn)?;
    let col_lookup: HashMap<String, ColumnDef> =
        columns.iter().map(|c| (c.id.clone(), c.clone())).collect();
    let name_to_id = crate::databases::query::build_name_to_id(&columns);
    let resolved_sql = crate::databases::query::resolve_sql(sql, &name_to_id)
        .map_err(|msg| io::Error::new(io::ErrorKind::InvalidInput, msg))?;
    Ok((conn, col_lookup, resolved_sql))
}

pub fn query_database(
    root: &Path,
    db_path: &str,
    analysis: &AnalyzedQuery,
) -> io::Result<serde_json::Value> {
    let (conn, col_lookup, resolved_sql) = prepare_db_query(root, db_path, &analysis.sql)?;

    let mut stmt = conn.prepare(&resolved_sql).map_err(rusqlite_to_io)?;
    let count = stmt.column_count();
    let names: Vec<String> = (0..count)
        .map(|i| stmt.column_name(i).unwrap_or("").to_string())
        .collect();

    let col_descriptors: Vec<serde_json::Value> = names
        .iter()
        .map(|n| match col_lookup.get(n) {
            // Bare `col_<uuid>` projection — surface the user-visible display
            // name from `_hnotesdb_columns` so headers don't leak the UUID.
            // Aliased projections (`SELECT col_x AS Foo`) fall through to
            // the `None` branch and keep their alias.
            Some(c) => serde_json::json!({
                "name": &c.name,
                "col_id": &c.id,
                "type": c.column_type.storage_name(),
                "options": &c.options,
            }),
            None => serde_json::json!({
                "name": n,
                "col_id": serde_json::Value::Null,
                "type": serde_json::Value::Null,
                "options": serde_json::Value::Array(Vec::new()),
            }),
        })
        .collect();

    let mut rows_iter = stmt.query([]).map_err(rusqlite_to_io)?;
    let mut rows: Vec<serde_json::Value> = Vec::new();
    while let Some(row) = rows_iter.next().map_err(rusqlite_to_io)? {
        if rows.len() >= DBQUERY_ROW_LIMIT {
            break;
        }
        let mut row_vals = Vec::with_capacity(count);
        for (i, name) in names.iter().enumerate() {
            let v = match col_lookup.get(name) {
                Some(c) => decode_cell(row, i, &c.column_type).map_err(rusqlite_to_io)?,
                None => decode_cell_untyped(row, i).map_err(rusqlite_to_io)?,
            };
            row_vals.push(v);
        }
        rows.push(serde_json::Value::Array(row_vals));
    }

    Ok(serde_json::json!({
        "columns": col_descriptors,
        "rows": rows,
        "editable": analysis.editable,
        "injected_row_id": analysis.injected_row_id,
        // `sources` and `skipped` mirror the multi-DB response shape so the
        // frontend can dispatch on `sources.length > 1` without checking
        // whether they exist. For a single-DB query, sources is the one
        // queried path and nothing was skipped.
        "sources": [db_path],
        "skipped": serde_json::Value::Array(Vec::new()),
    }))
}

/// Behavior when a database in a multi-source `dbquery` doesn't have one of
/// the referenced `[Name]` columns (or otherwise fails to open / read /
/// prepare).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OnMissing {
    /// Default. Drop the database from the result and record it in `skipped`
    /// with a human-readable reason.
    Skip,
    /// Fail the whole query if any database can't be queried.
    Error,
}

/// Run a SELECT against many `.hnotesdb` databases and return the union of
/// their rows, tagged with the source path.
///
/// `paths` are workspace-relative paths without the `.hnotesdb` extension,
/// already expanded from the user's `@from` patterns by
/// [`crate::databases::path_resolve::expand_patterns`]. `sql` is the
/// validated SELECT body (see [`crate::databases::query::analyze_select_no_inject`]) —
/// `[Name]` refs are resolved *per database* against that database's own
/// column metadata, so two `Task.hnotesdb` files whose "Status" column has
/// different uuids both work from the same query.
///
/// The result is never editable. Every row carries `_db_path` as its
/// first cell. Columns are unified by display name across all databases
/// that contribute rows; select-type columns merge their option sets so
/// the frontend can color-pill values from any source.
///
/// `on_missing` controls what happens when a database can't be queried
/// (column doesn't exist, file unreadable, prepare error). `Skip` records
/// the reason in `skipped` and keeps going; `Error` aborts the whole call.
pub fn query_databases_multi(
    root: &Path,
    paths: &[String],
    sql: &str,
    on_missing: OnMissing,
) -> io::Result<serde_json::Value> {
    use crate::databases::sqlite::{decode_cell, decode_cell_untyped};

    let mut skipped: Vec<serde_json::Value> = Vec::new();
    let mut name_order: Vec<String> = Vec::new();
    // display name → (type-string, options-union)
    let mut name_meta: HashMap<String, (String, Vec<String>)> = HashMap::new();
    let mut all_rows: Vec<serde_json::Value> = Vec::new();
    let sources: Vec<String> = paths.to_vec();
    let mut row_limit_hit = false;

    'outer: for db_path in paths {
        if row_limit_hit {
            break;
        }
        // Macro-ish: try $e, on error skip-or-bubble.
        macro_rules! skip_or_bubble {
            ($e:expr) => {
                match $e {
                    Ok(v) => v,
                    Err(err) => {
                        if on_missing == OnMissing::Error {
                            return Err(io::Error::new(
                                err.kind(),
                                format!("{} (in {})", err, db_path),
                            ));
                        }
                        skipped.push(serde_json::json!({
                            "path": db_path,
                            "reason": err.to_string(),
                        }));
                        continue 'outer;
                    }
                }
            };
        }

        let (conn, col_lookup, resolved_sql) =
            skip_or_bubble!(prepare_db_query(root, db_path, sql));

        let mut stmt = skip_or_bubble!(conn.prepare(&resolved_sql).map_err(rusqlite_to_io));
        let count = stmt.column_count();
        let raw_names: Vec<String> = (0..count)
            .map(|i| stmt.column_name(i).unwrap_or("").to_string())
            .collect();
        // Project each result column back to its user-visible display name
        // via THIS database's `_hnotesdb_columns`. Names without a matching
        // `col_<uuid>` entry (aliases, expressions, `_row_id` if present)
        // stay as-is.
        let display_names: Vec<String> = raw_names
            .iter()
            .map(|n| {
                col_lookup
                    .get(n)
                    .map(|c| c.name.clone())
                    .unwrap_or_else(|| n.clone())
            })
            .collect();

        // Folded column metadata: first DB to project a display name sets
        // the type; subsequent DBs union the `options` array (so select
        // values from any source render with their color pill).
        for (i, display) in display_names.iter().enumerate() {
            let raw = &raw_names[i];
            let (type_str, options): (String, Vec<String>) = match col_lookup.get(raw) {
                Some(c) => (c.column_type.storage_name().to_string(), c.options.clone()),
                None => ("text".to_string(), Vec::new()),
            };
            match name_meta.get_mut(display) {
                Some((existing_type, opts)) => {
                    if existing_type == &type_str {
                        for o in &options {
                            if !opts.contains(o) {
                                opts.push(o.clone());
                            }
                        }
                    }
                }
                None => {
                    name_order.push(display.clone());
                    name_meta.insert(display.clone(), (type_str, options));
                }
            }
        }

        let mut rows_iter = skip_or_bubble!(stmt.query([]).map_err(rusqlite_to_io));
        loop {
            let row_opt = skip_or_bubble!(rows_iter.next().map_err(rusqlite_to_io));
            let row = match row_opt {
                Some(r) => r,
                None => break,
            };
            if all_rows.len() >= DBQUERY_ROW_LIMIT {
                row_limit_hit = true;
                break;
            }

            // Build a per-row display-name → value map, then re-emit in the
            // unified `name_order`. This handles the (rare) case where
            // databases project the same display names in different orders.
            let mut row_map: HashMap<String, serde_json::Value> = HashMap::new();
            for (i, raw_name) in raw_names.iter().enumerate() {
                let v = match col_lookup.get(raw_name) {
                    Some(c) => decode_cell(row, i, &c.column_type).map_err(rusqlite_to_io)?,
                    None => decode_cell_untyped(row, i).map_err(rusqlite_to_io)?,
                };
                row_map.insert(display_names[i].clone(), v);
            }
            let mut vals: Vec<serde_json::Value> = Vec::with_capacity(name_order.len() + 1);
            vals.push(serde_json::Value::String(db_path.clone()));
            for name in &name_order {
                vals.push(row_map.remove(name).unwrap_or(serde_json::Value::Null));
            }
            all_rows.push(serde_json::Value::Array(vals));
        }
    }

    // Final column descriptors: `_db_path` first, then the unified
    // display-named columns in first-seen order.
    let mut col_descriptors: Vec<serde_json::Value> = Vec::with_capacity(name_order.len() + 1);
    col_descriptors.push(serde_json::json!({
        "name": "_db_path",
        "col_id": serde_json::Value::Null,
        "type": "text",
        "options": Vec::<String>::new(),
    }));
    for name in &name_order {
        let (t, opts) = &name_meta[name];
        col_descriptors.push(serde_json::json!({
            "name": name,
            // `col_id` is intentionally null in the multi response — each
            // source has its own uuid for "this" column, so there isn't a
            // single id that means the same thing across the result.
            "col_id": serde_json::Value::Null,
            "type": t,
            "options": opts,
        }));
    }

    Ok(serde_json::json!({
        "columns": col_descriptors,
        "rows": all_rows,
        "editable": false,
        "injected_row_id": false,
        "sources": sources,
        "skipped": skipped,
    }))
}

/// Reorder rows by providing the desired order of row IDs.
/// Rows not present in `row_ids` keep their relative order, appended after the listed ones.
pub fn reorder_rows(root: &Path, db_path: &str, row_ids: &[String]) -> io::Result<()> {
    let file_path = resolve_and_require_db(root, db_path)?;
    let mut conn = open_db(&file_path)?;

    // Verify all listed row_ids exist.
    for rid in row_ids {
        let exists: bool = conn
            .query_row("SELECT 1 FROM data WHERE _row_id = ?", params![rid], |_| {
                Ok(true)
            })
            .unwrap_or(false);
        if !exists {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Row {} not found during reorder", rid),
            ));
        }
    }

    let listed: HashSet<&String> = row_ids.iter().collect();
    let trailing: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT _row_id FROM data ORDER BY _position, _row_id")
            .map_err(rusqlite_to_io)?;
        let iter = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(rusqlite_to_io)?;
        iter.filter_map(|r| r.ok())
            .filter(|id| !listed.contains(id))
            .collect()
    };

    let now = chrono::Utc::now().to_rfc3339();
    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;
        let mut pos: i64 = 0;
        for rid in row_ids {
            tx.execute(
                "UPDATE data SET _position = ? WHERE _row_id = ?",
                params![pos, rid],
            )?;
            pos += 1;
        }
        for rid in &trailing {
            tx.execute(
                "UPDATE data SET _position = ? WHERE _row_id = ?",
                params![pos, rid],
            )?;
            pos += 1;
        }
        upsert_meta(&tx, "updated_at", &now)?;
        tx.commit()
    })();
    result.map_err(rusqlite_to_io)?;
    drop(conn);
    super::twin::after_write(root, &file_path);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn deleted_rows_come_back_as_they_were() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        let (_, path) = create_database(root, "Jobs", None).unwrap();
        let ids: Vec<String> = (0..5).map(|_| create_row(root, &path, None).unwrap().id).collect();
        let before = get_database(root, &path).unwrap();
        let order = || get_database(root, &path).unwrap().rows.into_iter().map(|r| r.id).collect::<Vec<_>>();
        let pick = |n: &[usize]| n.iter().map(|i| ids[*i].clone()).collect::<Vec<_>>();
        assert_eq!(order(), ids);

        // One unknown row: nothing is deleted.
        let mut some = pick(&[1]);
        some.push("row_missing".into());
        assert_eq!(delete_rows(root, &path, &some).unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_eq!(order(), ids);

        // In any order, and named twice.
        let deleted = delete_rows(root, &path, &pick(&[4, 1, 2, 1])).unwrap();
        assert_eq!(deleted.iter().map(|d| d.row.id.clone()).collect::<Vec<_>>(), pick(&[1, 2, 4]));
        assert_eq!(order(), pick(&[0, 3]));

        // A row added since takes the last place; the restored one goes before it.
        let new = create_row(root, &path, None).unwrap().id;
        restore_rows(root, &path, &deleted).unwrap();
        let mut want = ids.clone();
        want.push(new.clone());
        assert_eq!(order(), want);
        assert_eq!(restore_rows(root, &path, &deleted).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(order(), want);

        delete_rows(root, &path, &[new.to_string()]).unwrap();
        let after = get_database(root, &path).unwrap();
        assert_eq!(serde_json::to_value(&after.rows).unwrap(), serde_json::to_value(&before.rows).unwrap());
    }

    /// Test-only convenience wrapper for the common case of creating a
    /// database with no custom columns. Production callers always go
    /// through `create_database_with_columns` so they can pass column
    /// definitions; tests just want a default-column database.
    fn create_database(
        root: &Path,
        name: &str,
        folder_path: Option<&str>,
    ) -> io::Result<(HnotesDatabase, String)> {
        create_database_with_columns(root, name, folder_path, None)
    }

    #[test]
    fn test_create_database_default_column() {
        let tmp = TempDir::new().unwrap();
        let (db, path) = create_database(tmp.path(), "Project Tracker", None).unwrap();

        assert_eq!(db.schema.name, "Project Tracker");
        assert_eq!(db.schema.columns.len(), 1);
        assert_eq!(db.schema.columns[0].name, "Name");
        assert_eq!(db.schema.columns[0].column_type, ColumnType::Text);
        assert_eq!(db.schema.default_view, "table");
        assert!(db.rows.is_empty());
        assert_eq!(path, "project-tracker");
        assert!(tmp.path().join("project-tracker.hnotesdb").exists());
    }

    #[test]
    fn test_create_database_in_subfolder() {
        let tmp = TempDir::new().unwrap();
        let (db, path) = create_database(tmp.path(), "Tracker", Some("projects")).unwrap();
        assert_eq!(db.schema.name, "Tracker");
        assert_eq!(path, "projects/tracker");
        assert!(tmp.path().join("projects/tracker.hnotesdb").exists());
    }

    #[test]
    fn test_create_database_collision_handling() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "My Tracker", None).unwrap();
        let (db2, path2) = create_database(tmp.path(), "My Tracker", None).unwrap();
        assert!(tmp.path().join("my-tracker.hnotesdb").exists());
        assert!(tmp.path().join("my-tracker-2.hnotesdb").exists());
        assert_eq!(db2.schema.name, "My Tracker");
        assert_eq!(path2, "my-tracker-2");
    }

    #[test]
    fn test_get_database() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        let db = get_database(tmp.path(), "test-db").unwrap();
        assert_eq!(db.schema.name, "Test DB");
        assert_eq!(db.schema.columns.len(), 1);
    }

    #[test]
    fn test_get_database_with_extension() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        let db = get_database(tmp.path(), "test-db.hnotesdb").unwrap();
        assert_eq!(db.schema.name, "Test DB");
    }

    #[test]
    fn test_get_database_not_found() {
        let tmp = TempDir::new().unwrap();
        assert!(get_database(tmp.path(), "nonexistent").is_err());
    }

    #[test]
    fn test_write_database_atomic_renames_db() {
        let tmp = TempDir::new().unwrap();
        let (mut db, _) = create_database(tmp.path(), "Test DB", None).unwrap();
        db.schema.name = "Updated Name".to_string();
        write_database_atomic(tmp.path(), "test-db", &db).unwrap();

        let read_back = get_database(tmp.path(), "test-db").unwrap();
        assert_eq!(read_back.schema.name, "Updated Name");
    }

    #[test]
    fn test_write_database_atomic_adds_column() {
        let tmp = TempDir::new().unwrap();
        let (mut db, _) = create_database(tmp.path(), "Test DB", None).unwrap();
        db.schema.columns.push(ColumnDef {
            id: generate_id(COL_ID_PREFIX),
            name: "Done".to_string(),
            column_type: ColumnType::Checkbox,
            options: vec![],
        });
        write_database_atomic(tmp.path(), "test-db", &db).unwrap();

        let read_back = get_database(tmp.path(), "test-db").unwrap();
        assert_eq!(read_back.schema.columns.len(), 2);
        assert_eq!(read_back.schema.columns[1].name, "Done");
        assert_eq!(
            read_back.schema.columns[1].column_type,
            ColumnType::Checkbox
        );
    }

    #[test]
    fn test_write_database_atomic_drops_column() {
        let tmp = TempDir::new().unwrap();
        let (mut db, _) = create_database(tmp.path(), "Test DB", None).unwrap();
        let extra_id = generate_id(COL_ID_PREFIX);
        db.schema.columns.push(ColumnDef {
            id: extra_id.clone(),
            name: "Extra".to_string(),
            column_type: ColumnType::Text,
            options: vec![],
        });
        write_database_atomic(tmp.path(), "test-db", &db).unwrap();

        db.schema.columns.retain(|c| c.id != extra_id);
        write_database_atomic(tmp.path(), "test-db", &db).unwrap();

        let read_back = get_database(tmp.path(), "test-db").unwrap();
        assert_eq!(read_back.schema.columns.len(), 1);
    }

    #[test]
    fn test_create_row() {
        let tmp = TempDir::new().unwrap();
        let (db, _) = create_database(tmp.path(), "Test DB", None).unwrap();
        let row = create_row(tmp.path(), "test-db", None).unwrap();
        assert!(row.id.starts_with("row_"));
        assert!(row.fields.contains_key(&db.schema.columns[0].id));
        assert_eq!(
            row.fields[&db.schema.columns[0].id],
            serde_json::Value::String(String::new())
        );

        let read_back = get_database(tmp.path(), "test-db").unwrap();
        assert_eq!(read_back.rows.len(), 1);
        assert_eq!(read_back.rows[0].id, row.id);
    }

    #[test]
    fn test_create_row_with_fields() {
        let tmp = TempDir::new().unwrap();
        let (db, _) = create_database(tmp.path(), "Test DB", None).unwrap();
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
        let (db, _) = create_database(tmp.path(), "Test DB", None).unwrap();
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
        create_database(tmp.path(), "Test DB", None).unwrap();
        let row = create_row(tmp.path(), "test-db", None).unwrap();
        delete_rows(tmp.path(), "test-db", &[row.id.to_string()]).unwrap();
        let db = get_database(tmp.path(), "test-db").unwrap();
        assert!(db.rows.is_empty());
    }

    #[test]
    fn test_delete_row_not_found() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        assert!(delete_rows(tmp.path(), "test-db", &["row_nonexistent".to_string()]).is_err());
    }

    #[test]
    fn test_reorder_rows() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        let row1 = create_row(tmp.path(), "test-db", None).unwrap();
        let row2 = create_row(tmp.path(), "test-db", None).unwrap();
        let row3 = create_row(tmp.path(), "test-db", None).unwrap();

        reorder_rows(
            tmp.path(),
            "test-db",
            &[row3.id.clone(), row2.id.clone(), row1.id.clone()],
        )
        .unwrap();

        let db = get_database(tmp.path(), "test-db").unwrap();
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
        assert!(create_database(tmp.path(), "", None).is_err());
    }

    #[test]
    fn test_create_database_whitespace_name() {
        let tmp = TempDir::new().unwrap();
        assert!(create_database(tmp.path(), "   ", None).is_err());
    }

    #[test]
    fn test_get_database_invalid_path_traversal() {
        let tmp = TempDir::new().unwrap();
        assert!(get_database(tmp.path(), "../etc/passwd").is_err());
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
        assert!(update_row(tmp.path(), "test-db", "../etc", fields).is_err());
    }

    #[test]
    fn test_delete_row_invalid_id() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        assert!(delete_rows(tmp.path(), "test-db", &["../etc".to_string()]).is_err());
    }

    #[test]
    fn test_round_trip_all_column_types() {
        let tmp = TempDir::new().unwrap();
        let cols = vec![
            ColumnDef {
                id: generate_id(COL_ID_PREFIX),
                name: "Title".to_string(),
                column_type: ColumnType::Text,
                options: vec![],
            },
            ColumnDef {
                id: generate_id(COL_ID_PREFIX),
                name: "Score".to_string(),
                column_type: ColumnType::Number,
                options: vec![],
            },
            ColumnDef {
                id: generate_id(COL_ID_PREFIX),
                name: "Done".to_string(),
                column_type: ColumnType::Checkbox,
                options: vec![],
            },
            ColumnDef {
                id: generate_id(COL_ID_PREFIX),
                name: "Tags".to_string(),
                column_type: ColumnType::MultiSelect,
                options: vec!["a".to_string(), "b".to_string()],
            },
        ];
        let title_id = cols[0].id.clone();
        let score_id = cols[1].id.clone();
        let done_id = cols[2].id.clone();
        let tags_id = cols[3].id.clone();

        let (_db, _) =
            create_database_with_columns(tmp.path(), "All Types", None, Some(cols)).unwrap();

        let mut fields = serde_json::Map::new();
        fields.insert(title_id.clone(), serde_json::json!("hello"));
        fields.insert(score_id.clone(), serde_json::json!(3.5));
        fields.insert(done_id.clone(), serde_json::json!(true));
        fields.insert(tags_id.clone(), serde_json::json!(["a", "b"]));
        create_row(tmp.path(), "all-types", Some(fields)).unwrap();

        let db = get_database(tmp.path(), "all-types").unwrap();
        assert_eq!(db.rows.len(), 1);
        let row = &db.rows[0];
        assert_eq!(row.fields[&title_id], serde_json::json!("hello"));
        assert_eq!(row.fields[&score_id], serde_json::json!(3.5));
        assert_eq!(row.fields[&done_id], serde_json::json!(true));
        assert_eq!(row.fields[&tags_id], serde_json::json!(["a", "b"]));
    }

    // ----- Multi-source dbquery (cross-database) -----

    /// Build a Task-style database under `folder_path` with the same logical
    /// schema each time — Title (text), Status (select with given options).
    /// Returns the column ids so the caller can populate rows by id.
    fn make_task_db(
        root: &Path,
        folder: &str,
        statuses: &[&str],
        rows: &[(&str, &str)],
    ) -> (String, String) {
        let title_id = crate::databases::generate_id(crate::databases::COL_ID_PREFIX);
        let status_id = crate::databases::generate_id(crate::databases::COL_ID_PREFIX);
        let cols = vec![
            ColumnDef {
                id: title_id.clone(),
                name: "Title".to_string(),
                column_type: ColumnType::Text,
                options: vec![],
            },
            ColumnDef {
                id: status_id.clone(),
                name: "Status".to_string(),
                column_type: ColumnType::Select,
                options: statuses.iter().map(|s| s.to_string()).collect(),
            },
        ];
        let (_db, db_path) =
            create_database_with_columns(root, "Task", Some(folder), Some(cols)).unwrap();
        for (title, status) in rows {
            let mut fields = serde_json::Map::new();
            fields.insert(title_id.clone(), serde_json::json!(title));
            fields.insert(status_id.clone(), serde_json::json!(status));
            create_row(root, &db_path, Some(fields)).unwrap();
        }
        (db_path, status_id)
    }

    /// 3 Task databases. Each has its own per-DB `col_<uuid>` for Title /
    /// Status (verified by reading them back below), so any test that
    /// passes prove logical-name resolution is the only thing making
    /// cross-database querying work.
    fn fixture_three_task_dbs(root: &Path) -> Vec<String> {
        let (a, _) = make_task_db(
            root,
            "Projects/ProjectA",
            &["To Do", "In Progress", "Done"],
            &[("Wire harness", "To Do"), ("Solder joints", "Done")],
        );
        let (b, _) = make_task_db(
            root,
            "Projects/ProjectB",
            &["To Do", "Blocked", "Done"],
            &[("Drill template", "To Do"), ("Lay out parts", "Blocked")],
        );
        let (c, _) = make_task_db(
            root,
            "Projects/ProjectC",
            &["To Do", "Done"],
            &[("Acid wash", "Done")],
        );
        vec![a, b, c]
    }

    #[test]
    fn multi_returns_union_with_db_path_first() {
        let tmp = TempDir::new().unwrap();
        let paths = fixture_three_task_dbs(tmp.path());

        let result = query_databases_multi(
            tmp.path(),
            &paths,
            "SELECT [Title], [Status] FROM data WHERE [Status] = 'To Do'",
            OnMissing::Skip,
        )
        .unwrap();

        // _db_path is the first column.
        assert_eq!(result["columns"][0]["name"], "_db_path");
        assert_eq!(result["columns"][1]["name"], "Title");
        assert_eq!(result["columns"][2]["name"], "Status");

        // Three "To Do" rows: ProjectA + ProjectB. (ProjectC has no To Do.)
        let rows = result["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 2, "rows: {:?}", rows);

        // Each row carries the db path in cell 0.
        let mut sources_seen: Vec<String> = rows
            .iter()
            .map(|r| r[0].as_str().unwrap().to_string())
            .collect();
        sources_seen.sort();
        sources_seen.dedup();
        assert_eq!(sources_seen.len(), 2);
    }

    #[test]
    fn multi_sources_lists_every_queried_path() {
        let tmp = TempDir::new().unwrap();
        let paths = fixture_three_task_dbs(tmp.path());

        let result = query_databases_multi(
            tmp.path(),
            &paths,
            "SELECT [Title] FROM data",
            OnMissing::Skip,
        )
        .unwrap();

        let sources = result["sources"].as_array().unwrap();
        assert_eq!(sources.len(), 3);
        assert!(result["skipped"].as_array().unwrap().is_empty());
        // Editable is false in multi-DB mode regardless of SQL shape.
        assert_eq!(result["editable"], serde_json::Value::Bool(false));
    }

    #[test]
    fn multi_skip_reports_missing_column() {
        let tmp = TempDir::new().unwrap();
        let mut paths = fixture_three_task_dbs(tmp.path());
        // Add a 4th DB without the Status column — referencing [Status]
        // should skip it.
        let title_id = crate::databases::generate_id(crate::databases::COL_ID_PREFIX);
        let cols = vec![ColumnDef {
            id: title_id,
            name: "Title".to_string(),
            column_type: ColumnType::Text,
            options: vec![],
        }];
        let (_, no_status_path) = create_database_with_columns(
            tmp.path(),
            "Task",
            Some("Projects/ProjectD"),
            Some(cols),
        )
        .unwrap();
        paths.push(no_status_path.clone());

        let result = query_databases_multi(
            tmp.path(),
            &paths,
            "SELECT [Title], [Status] FROM data",
            OnMissing::Skip,
        )
        .unwrap();

        let skipped = result["skipped"].as_array().unwrap();
        assert_eq!(skipped.len(), 1);
        assert_eq!(skipped[0]["path"], serde_json::Value::String(no_status_path));
        let reason = skipped[0]["reason"].as_str().unwrap();
        assert!(reason.contains("Status"), "reason: {}", reason);
    }

    #[test]
    fn multi_on_missing_error_fails_the_whole_query() {
        let tmp = TempDir::new().unwrap();
        let mut paths = fixture_three_task_dbs(tmp.path());

        // Add a DB without Status, then ask for it under OnMissing::Error.
        let title_id = crate::databases::generate_id(crate::databases::COL_ID_PREFIX);
        let cols = vec![ColumnDef {
            id: title_id,
            name: "Title".to_string(),
            column_type: ColumnType::Text,
            options: vec![],
        }];
        let (_, bad_path) = create_database_with_columns(
            tmp.path(),
            "Task",
            Some("Projects/Other"),
            Some(cols),
        )
        .unwrap();
        paths.push(bad_path);

        let err = query_databases_multi(
            tmp.path(),
            &paths,
            "SELECT [Status] FROM data",
            OnMissing::Error,
        )
        .unwrap_err();
        assert!(format!("{}", err).contains("Status"));
    }

    #[test]
    fn multi_select_options_are_unioned_across_dbs() {
        // ProjectA has [To Do, In Progress, Done], ProjectB has [To Do,
        // Blocked, Done], ProjectC has [To Do, Done]. The aggregated
        // result's Status column should expose the union so the frontend
        // can color-pill any value.
        let tmp = TempDir::new().unwrap();
        let paths = fixture_three_task_dbs(tmp.path());

        let result = query_databases_multi(
            tmp.path(),
            &paths,
            "SELECT [Status] FROM data",
            OnMissing::Skip,
        )
        .unwrap();

        let status_col = &result["columns"][1];
        assert_eq!(status_col["name"], "Status");
        assert_eq!(status_col["type"], "select");
        let opts: Vec<String> = status_col["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        for expected in ["To Do", "In Progress", "Done", "Blocked"] {
            assert!(opts.contains(&expected.to_string()), "missing {}: {:?}", expected, opts);
        }
    }

    #[test]
    fn multi_empty_paths_returns_empty_result_not_error() {
        let tmp = TempDir::new().unwrap();
        let result =
            query_databases_multi(tmp.path(), &[], "SELECT [Status] FROM data", OnMissing::Skip)
                .unwrap();
        assert_eq!(result["rows"].as_array().unwrap().len(), 0);
        assert_eq!(result["sources"].as_array().unwrap().len(), 0);
        assert_eq!(result["skipped"].as_array().unwrap().len(), 0);
        assert_eq!(result["editable"], serde_json::Value::Bool(false));
    }

    #[test]
    fn single_db_response_carries_sources_and_skipped_for_uniform_shape() {
        // The frontend dispatches on sources.length > 1; both single and
        // multi responses must carry both fields so it can do that check.
        let tmp = TempDir::new().unwrap();
        let paths = fixture_three_task_dbs(tmp.path());
        let analysis = crate::databases::query::analyze_select(
            "SELECT [Title], [Status] FROM data",
        )
        .unwrap();
        let result = query_database(tmp.path(), &paths[0], &analysis).unwrap();
        assert_eq!(result["sources"].as_array().unwrap().len(), 1);
        assert_eq!(result["skipped"].as_array().unwrap().len(), 0);
    }
}

/// Storage operations for in-note databases, backed by SQLite.
///
/// Each `.hnotesdb` file is a SQLite database (see `sqlite.rs` for the layout).
/// This module exposes a JSON-shaped CRUD API that the HTTP handlers in
/// `crate::api::databases` call into; the on-disk format is fully encapsulated here.
///
/// Schema mutations (add/drop/reorder columns, edit display name, sort, filters)
/// flow through `write_database_atomic`, which diffs the desired `HnotesDatabase`
/// against the live SQLite state inside a single transaction. Per-row changes
/// (`create_row` / `update_row` / `delete_row` / `reorder_rows`) bypass that path
/// and issue targeted SQL.
/// Maximum number of rows returned by a `dbquery` embed.
/// Applied as an application-level limit (not a SQL LIMIT) so user-supplied
/// LIMIT clauses are capped without conflicting with the query structure.
const DBQUERY_ROW_LIMIT: usize = 500;

use super::query::AnalyzedQuery;
use super::sqlite::{
    column_type_from_str, column_type_str, decode_cell, decode_cell_untyped, encode_cell, open_db,
    open_db_readonly, quote_ident, rusqlite_to_io, sqlite_affinity,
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

/// Create a new database file at the specified folder.
///
/// Generates a slug from the name, checks for filename collision in the target
/// folder, creates the SQLite file with a default "Name" text column.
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
/// Returns the created database and its relative path (without `.hnotesdb` extension).
pub fn create_database_with_columns(
    root: &Path,
    name: &str,
    folder_path: Option<&str>,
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

    let filename = find_available_filename(&target_dir, &base_slug);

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
                    column_type_str(&col.column_type),
                    serde_json::to_string(&col.options).unwrap_or_else(|_| "[]".to_string()),
                    i as i64
                ],
            )?;
            tx.execute(
                &format!(
                    "ALTER TABLE data ADD COLUMN {} {}",
                    quote_ident(&col.id),
                    sqlite_affinity(&col.column_type)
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

    // Populate the listing sidecar so `list_databases` doesn't have to
    // open the SQLite file for this DB. Best-effort: a failure here
    // doesn't roll the create back — the cache is rebuilt lazily on
    // first `walk_for_databases` fallback if missing.
    if let Err(e) = crate::databases::sidecar::write_sidecar(&file_path, name) {
        tracing::warn!(
            path = %file_path.display(),
            error = %e,
            "Failed to write listing sidecar on create; will be rebuilt on first list"
        );
    }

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

fn read_columns(conn: &Connection) -> io::Result<Vec<ColumnDef>> {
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
        let mut row_id = String::new();
        let mut created_at = String::new();
        let mut updated_at = String::new();
        let mut fields = serde_json::Map::new();
        for (idx, name) in names.iter().enumerate() {
            match name.as_str() {
                "_row_id" => row_id = row.get::<_, String>(idx).map_err(rusqlite_to_io)?,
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
        result.push(DatabaseRow {
            id: row_id,
            fields,
            created_at,
            updated_at,
        });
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
                        column_type_str(&col.column_type),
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
                        column_type_str(&col.column_type),
                        options_json,
                        i as i64
                    ],
                )?;
                tx.execute(
                    &format!(
                        "ALTER TABLE data ADD COLUMN {} {}",
                        quote_ident(&col.id),
                        sqlite_affinity(&col.column_type)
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

    // Refresh the listing sidecar so a rename through this path doesn't
    // leave a stale display name in `list_databases`. Best-effort.
    if let Err(e) = crate::databases::sidecar::write_sidecar(&file_path, &db.schema.name) {
        tracing::warn!(
            path = %file_path.display(),
            error = %e,
            "Failed to refresh listing sidecar after write; will be rebuilt on first list"
        );
    }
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

/// Permanently delete a database file and its WAL/SHM sidecars.
///
/// Prefer moving to trash via the API layer. This function is retained
/// for administrative or test use where permanent deletion is intended.
#[allow(dead_code)]
pub fn delete_database(root: &Path, db_path: &str) -> io::Result<()> {
    let file_path = resolve_and_require_db(root, db_path)?;
    fs::remove_file(&file_path)?;
    // Remove the WAL/SHM sidecar files if present.
    let wal = file_path.with_extension("hnotesdb-wal");
    let shm = file_path.with_extension("hnotesdb-shm");
    let _ = fs::remove_file(&wal);
    let _ = fs::remove_file(&shm);
    Ok(())
}

/// A database file that was discovered during a workspace walk but could
/// not be added to the listing — corrupt SQLite, missing display name,
/// permission error, etc. The `reason` is a short human-readable summary
/// safe for API consumption (no filesystem paths or stack traces).
#[derive(Debug, Clone, serde::Serialize, PartialEq)]
#[allow(dead_code)]
pub struct SkippedDatabase {
    pub path: String,
    pub reason: String,
}

/// Result of `list_databases`. Carries both the successfully-listed entries
/// and any `.hnotesdb` files that were found but couldn't be read, so the
/// caller can surface "broken database at X" in the UI rather than silently
/// hiding them.
#[derive(Debug, Clone, serde::Serialize, PartialEq, Default)]
#[allow(dead_code)]
pub struct ListDatabasesResult {
    pub entries: Vec<DatabaseEntry>,
    pub skipped: Vec<SkippedDatabase>,
}

/// Find all `.hnotesdb` files in the workspace (recursive).
///
/// Each file's display name is read from its sidecar
/// (`<file>.hnotesdb.meta`) when present. When the sidecar is missing —
/// either because the database predates the sidecar feature, or because
/// the sidecar was deleted out of band — the function falls back to
/// opening the SQLite file directly and pulling the `name` meta row,
/// then writes a fresh sidecar so the next call is fast. Files that
/// can neither parse a sidecar nor open as SQLite are surfaced in
/// `skipped` with a short reason.
#[allow(dead_code)]
pub fn list_databases(root: &Path) -> io::Result<ListDatabasesResult> {
    if !root.exists() {
        return Ok(ListDatabasesResult::default());
    }
    let mut result = ListDatabasesResult::default();
    walk_for_databases(root, root, &mut result)?;
    result
        .entries
        .sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    result
        .skipped
        .sort_by(|a, b| a.path.cmp(&b.path));
    Ok(result)
}

/// Resolve a discovered `.hnotesdb` file to its display name. Tries the
/// sidecar first (one small file read); on miss, opens the SQLite file
/// to read the `name` meta row and writes a sidecar for next time.
/// Returns `Err` with a short reason string that's safe to surface to
/// API clients — no absolute paths, no stack traces.
fn resolve_database_name(db_file: &Path) -> Result<String, String> {
    if let Some(meta) = crate::databases::sidecar::read_sidecar(db_file) {
        return Ok(meta.name);
    }
    let conn = open_db_readonly(db_file)
        .map_err(|e| format!("Cannot open database file: {}", e))?;
    let name: rusqlite::Result<String> = conn.query_row(
        "SELECT value FROM _hnotesdb_meta WHERE key = 'name'",
        [],
        |r| r.get(0),
    );
    let name = name.map_err(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => {
            "Database is missing its name metadata".to_string()
        }
        _ => format!("Cannot read database metadata: {}", e),
    })?;
    // Lazy-populate the sidecar so the next list call is fast. Sidecar
    // failure is non-fatal — we still return the name we just read.
    if let Err(e) = crate::databases::sidecar::write_sidecar(db_file, &name) {
        tracing::warn!(
            path = %db_file.display(),
            error = %e,
            "Failed to populate listing sidecar; next list call will reopen this file"
        );
    }
    Ok(name)
}

fn walk_for_databases(
    root: &Path,
    current_dir: &Path,
    result: &mut ListDatabasesResult,
) -> io::Result<()> {
    if !current_dir.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(current_dir)? {
        let entry = entry?;
        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();
        if file_name_str.starts_with('.') {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            walk_for_databases(root, &path, result)?;
        } else if file_name_str.ends_with(HNOTESDB_EXT) {
            let relative_path = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .into_owned();
            match resolve_database_name(&path) {
                Ok(name) => result.entries.push(DatabaseEntry {
                    path: relative_path,
                    name,
                }),
                Err(reason) => result.skipped.push(SkippedDatabase {
                    path: relative_path,
                    reason,
                }),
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
    read_single_row(&conn, row_id, &col_type_map)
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

/// Delete a row from a database.
///
/// Wrapped in a transaction alongside the `_updated_at` meta update, matching
/// the pattern used in `update_row` and `create_row`.
pub fn delete_row(root: &Path, db_path: &str, row_id: &str) -> io::Result<()> {
    validate_row_id(row_id)?;
    let file_path = resolve_and_require_db(root, db_path)?;
    let mut conn = open_db(&file_path)?;

    let now = chrono::Utc::now().to_rfc3339();
    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;
        let affected = tx.execute("DELETE FROM data WHERE _row_id = ?", params![row_id])?;
        if affected == 0 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        upsert_meta(&tx, "updated_at", &now)?;
        tx.commit()
    })();

    match result {
        Ok(()) => Ok(()),
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            Err(io::Error::new(io::ErrorKind::NotFound, "Row not found"))
        }
        Err(e) => Err(rusqlite_to_io(e)),
    }
}

/// Run an analyzed `dbquery` against the named database. Uses a read-only
/// connection plus the sqlite authorizer; expressions whose projected name
/// matches a known `col_<uuid>` are decoded with that column's logical type
/// (multi_select arrays parsed, checkbox booleans, etc.), other projections
/// fall back to generic SQLite affinity decoding.
pub fn query_database(
    root: &Path,
    db_path: &str,
    analysis: &AnalyzedQuery,
) -> io::Result<serde_json::Value> {
    let file_path = resolve_and_require_db(root, db_path)?;
    let conn = open_db_readonly(&file_path)?;

    // Pull column metadata so we can resolve `col_<uuid>` projections back to
    // their logical types and options. The readonly authorizer allows READ on
    // any table, so this query goes through fine.
    let columns = read_columns(&conn)?;
    let col_lookup: HashMap<String, ColumnDef> =
        columns.iter().map(|c| (c.id.clone(), c.clone())).collect();

    // Resolve `[Name]` column references against this database's columns
    // (display name → col_<uuid>). Bare `col_<uuid>` identifiers in the SQL
    // are untouched, so existing queries keep working. Unknown `[Name]`s
    // surface as a clear "Unknown column" error instead of an opaque SQLite
    // "no such column: col_<uuid>".
    let name_to_id = crate::databases::query::build_name_to_id(&columns);
    let resolved_sql = crate::databases::query::resolve_sql(&analysis.sql, &name_to_id)
        .map_err(|msg| io::Error::new(io::ErrorKind::InvalidInput, msg))?;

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
                "type": column_type_str(&c.column_type),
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
    use crate::databases::query::{build_name_to_id, resolve_sql};
    use crate::databases::sqlite::{column_type_str, decode_cell, decode_cell_untyped};

    // Helper that either records a `skipped` entry and returns Ok(()), or
    // bubbles the error up — depending on `on_missing`.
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

        let file_path = skip_or_bubble!(resolve_and_require_db(root, db_path));
        let conn = skip_or_bubble!(open_db_readonly(&file_path));
        let columns = skip_or_bubble!(read_columns(&conn));

        let col_lookup: HashMap<String, ColumnDef> = columns
            .iter()
            .map(|c| (c.id.clone(), c.clone()))
            .collect();
        let name_to_id = build_name_to_id(&columns);

        let resolved_sql = match resolve_sql(sql, &name_to_id) {
            Ok(s) => s,
            Err(msg) => {
                if on_missing == OnMissing::Error {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("{} (in {})", msg, db_path),
                    ));
                }
                skipped.push(serde_json::json!({
                    "path": db_path,
                    "reason": msg,
                }));
                continue 'outer;
            }
        };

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
                Some(c) => (column_type_str(&c.column_type).to_string(), c.options.clone()),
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
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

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
        assert!(delete_database(tmp.path(), "nonexistent").is_err());
    }

    #[test]
    fn test_list_databases() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Alpha DB", None).unwrap();
        create_database(tmp.path(), "Beta DB", None).unwrap();
        let result = list_databases(tmp.path()).unwrap();
        assert_eq!(result.entries.len(), 2);
        assert_eq!(result.entries[0].name, "Alpha DB");
        assert_eq!(result.entries[1].name, "Beta DB");
        assert!(result.skipped.is_empty());
    }

    #[test]
    fn test_list_databases_in_subfolders() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Root Tracker", None).unwrap();
        create_database(tmp.path(), "Project DB", Some("projects")).unwrap();
        create_database(tmp.path(), "Ideas DB", Some("ideas")).unwrap();

        let result = list_databases(tmp.path()).unwrap();
        assert_eq!(result.entries.len(), 3);
        let paths: Vec<&str> = result.entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"root-tracker.hnotesdb"));
        assert!(paths.contains(&"projects/project-db.hnotesdb"));
        assert!(paths.contains(&"ideas/ideas-db.hnotesdb"));
        assert!(result.skipped.is_empty());
    }

    #[test]
    fn test_list_databases_empty() {
        let tmp = TempDir::new().unwrap();
        let result = list_databases(tmp.path()).unwrap();
        assert!(result.entries.is_empty());
        assert!(result.skipped.is_empty());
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
        delete_row(tmp.path(), "test-db", &row.id).unwrap();
        let db = get_database(tmp.path(), "test-db").unwrap();
        assert!(db.rows.is_empty());
    }

    #[test]
    fn test_delete_row_not_found() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Test DB", None).unwrap();
        assert!(delete_row(tmp.path(), "test-db", "row_nonexistent").is_err());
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
    fn test_delete_database_invalid_path_traversal() {
        let tmp = TempDir::new().unwrap();
        assert!(delete_database(tmp.path(), "../../etc/passwd").is_err());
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
        assert!(delete_row(tmp.path(), "test-db", "../etc").is_err());
    }

    #[test]
    fn test_list_databases_skips_dot_dirs() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Visible DB", None).unwrap();

        // Create a dot-prefixed directory with a database inside.
        let dot_dir = tmp.path().join(".hidden");
        fs::create_dir_all(&dot_dir).unwrap();
        let hidden_path = dot_dir.join("hidden.hnotesdb");
        let conn = open_db(&hidden_path).unwrap();
        upsert_meta(&conn, "name", "Hidden DB").unwrap();

        let result = list_databases(tmp.path()).unwrap();
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.entries[0].name, "Visible DB");
    }

    #[test]
    fn test_create_database_writes_sidecar() {
        let tmp = TempDir::new().unwrap();
        let (_db, rel) = create_database(tmp.path(), "Tracker", None).unwrap();
        let db_file = tmp.path().join(format!("{}{}", rel, HNOTESDB_EXT));
        let meta = crate::databases::sidecar::read_sidecar(&db_file)
            .expect("sidecar should exist after create");
        assert_eq!(meta.name, "Tracker");
    }

    #[test]
    fn test_write_database_atomic_refreshes_sidecar_on_rename() {
        let tmp = TempDir::new().unwrap();
        let (mut db, rel) = create_database(tmp.path(), "Original Name", None).unwrap();

        // Rename via the unified write path — the sidecar should reflect
        // the new name without us having to re-list.
        db.schema.name = "Renamed".to_string();
        write_database_atomic(tmp.path(), &rel, &db).unwrap();

        let db_file = tmp.path().join(format!("{}{}", rel, HNOTESDB_EXT));
        let meta = crate::databases::sidecar::read_sidecar(&db_file).unwrap();
        assert_eq!(meta.name, "Renamed");
    }

    #[test]
    fn test_list_databases_uses_sidecar_when_present() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Cached", None).unwrap();
        // The sidecar exists after create. Hand-edit it to a clearly
        // different name; if the listing reads the sidecar (as it should)
        // it'll surface the edited name, not the SQLite truth. This is
        // the cheap way to prove the fast-path runs without timing.
        let db_file = tmp.path().join("cached.hnotesdb");
        crate::databases::sidecar::write_sidecar(&db_file, "From Sidecar").unwrap();

        let result = list_databases(tmp.path()).unwrap();
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.entries[0].name, "From Sidecar");
    }

    #[test]
    fn test_list_databases_falls_back_and_populates_sidecar() {
        let tmp = TempDir::new().unwrap();
        create_database(tmp.path(), "Lazy", None).unwrap();
        // Simulate a pre-sidecar workspace: remove the just-written sidecar.
        let db_file = tmp.path().join("lazy.hnotesdb");
        let sidecar = crate::databases::sidecar::sidecar_path(&db_file);
        fs::remove_file(&sidecar).unwrap();
        assert!(!sidecar.exists());

        // First listing opens the SQLite file as fallback AND writes a
        // sidecar so the next listing won't need to.
        let result = list_databases(tmp.path()).unwrap();
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.entries[0].name, "Lazy");
        assert!(sidecar.exists(), "sidecar should be lazy-populated");
    }

    #[test]
    fn test_list_databases_reports_corrupt_files_in_skipped() {
        let tmp = TempDir::new().unwrap();
        // A valid DB to anchor the test.
        create_database(tmp.path(), "Good", None).unwrap();

        // A `.hnotesdb` file that isn't valid SQLite and has no sidecar.
        let bogus = tmp.path().join("bogus.hnotesdb");
        fs::write(&bogus, b"not a database").unwrap();

        let result = list_databases(tmp.path()).unwrap();
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.entries[0].name, "Good");
        assert_eq!(result.skipped.len(), 1);
        assert_eq!(result.skipped[0].path, "bogus.hnotesdb");
        assert!(
            result.skipped[0].reason.contains("Cannot"),
            "reason should mention the failure, got: {}",
            result.skipped[0].reason,
        );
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

/// Low-level SQLite layer for `.hnotesdb` files.
///
/// Each `.hnotesdb` file is a SQLite database with three internal tables:
/// - `_hnotesdb_meta`: key/value metadata (database name, default_view, sort/filters JSON, timestamps)
/// - `_hnotesdb_columns`: ordered column definitions (id, display name, type, options, position)
/// - `data`: one user-facing row per record. `col_<uuid>` columns are added dynamically
///   via `ALTER TABLE` as the schema grows.
///
/// Connections are opened per-call (no pool); SQLite + WAL handles the rest.
use rusqlite::{Connection, OpenFlags};
use std::io;
use std::path::Path;

use super::ColumnType;

/// Current on-disk format version. Bumped if/when the table layout changes incompatibly.
pub const FORMAT_VERSION: i64 = 1;

/// Bootstrap SQL for a fresh `.hnotesdb` file. Idempotent — `IF NOT EXISTS` guards every table.
const BOOTSTRAP_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS _hnotesdb_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS _hnotesdb_columns (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    type     TEXT NOT NULL,
    options  TEXT,
    position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS data (
    _row_id     TEXT PRIMARY KEY,
    _created_at TEXT NOT NULL,
    _updated_at TEXT NOT NULL,
    _position   INTEGER NOT NULL
);
"#;

/// Open (or create) an `.hnotesdb` SQLite file for read/write access.
/// Sets WAL + foreign_keys, runs the bootstrap schema if absent.
pub fn open_db(path: &Path) -> io::Result<Connection> {
    let conn = Connection::open(path).map_err(rusqlite_to_io)?;
    apply_pragmas(&conn).map_err(rusqlite_to_io)?;
    conn.execute_batch(BOOTSTRAP_SQL).map_err(rusqlite_to_io)?;
    Ok(conn)
}

/// Open an `.hnotesdb` file in read-only mode for embed queries.
///
/// Layered safety:
/// 1. `SQLITE_OPEN_READ_ONLY` — file is opened RO at the OS level.
/// 2. SQLite authorizer — denies anything that isn't a `SELECT` / `READ` /
///    `FUNCTION` / `RECURSIVE`. Even if a malicious payload slipped past the
///    sqlparser whitelist in `query.rs`, SQLite itself refuses to run it.
pub fn open_db_readonly(path: &Path) -> io::Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(rusqlite_to_io)?;
    install_readonly_authorizer(&conn)?;
    Ok(conn)
}

fn install_readonly_authorizer(conn: &Connection) -> io::Result<()> {
    use rusqlite::hooks::{AuthAction, Authorization};
    const SAFE_FUNCTIONS: &[&str] = &[
        "count",
        "sum",
        "avg",
        "min",
        "max",
        "total",
        "abs",
        "coalesce",
        "ifnull",
        "iif",
        "nullif",
        "typeof",
        "length",
        "substr",
        "substring",
        "replace",
        "trim",
        "ltrim",
        "rtrim",
        "lower",
        "upper",
        "hex",
        "unicode",
        "char",
        "like",
        "glob",
        "between",
        "date",
        "time",
        "datetime",
        "julianday",
        "strftime",
        "unixepoch",
        "json_array",
        "json_object",
        "json_extract",
        "json_type",
        "json_quote",
        "json_insert",
        "json_replace",
        "json_set",
        "json_remove",
        "json_patch",
        "group_concat",
        "string_agg",
        "round",
        "floor",
        "ceil",
        "ceiling",
        "sign",
        "mod",
        "pow",
        "power",
        "sqrt",
        "random",
        "randomblob",
        "zeroblob",
        "instr",
        "printf",
        "format",
        "changes",
        "total_changes",
        "last_insert_rowid",
    ];
    conn.authorizer(Some(
        move |ctx: rusqlite::hooks::AuthContext<'_>| match ctx.action {
            AuthAction::Select | AuthAction::Read { .. } | AuthAction::Recursive => {
                Authorization::Allow
            }
            AuthAction::Function { function_name, .. } => {
                let name_lower = function_name.to_lowercase();
                if SAFE_FUNCTIONS
                    .iter()
                    .any(|f| f.eq_ignore_ascii_case(&name_lower))
                {
                    Authorization::Allow
                } else {
                    Authorization::Deny
                }
            }
            _ => Authorization::Deny,
        },
    ))
    .map_err(rusqlite_to_io)?;
    Ok(())
}

fn apply_pragmas(conn: &Connection) -> rusqlite::Result<()> {
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    Ok(())
}

/// Convert any `rusqlite::Error` into an `io::Error` for the storage layer's `io::Result` API.
pub fn rusqlite_to_io(e: rusqlite::Error) -> io::Error {
    io::Error::other(e)
}

/// Map a logical column type to its SQLite affinity for `ALTER TABLE ADD COLUMN`.
pub fn sqlite_affinity(ct: &ColumnType) -> &'static str {
    match ct {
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

/// Serialize a `ColumnType` to the string stored in `_hnotesdb_columns.type`.
pub fn column_type_str(ct: &ColumnType) -> &'static str {
    match ct {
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

/// Parse the string from `_hnotesdb_columns.type` back into a `ColumnType`.
pub fn column_type_from_str(s: &str) -> io::Result<ColumnType> {
    match s {
        "text" => Ok(ColumnType::Text),
        "number" => Ok(ColumnType::Number),
        "select" => Ok(ColumnType::Select),
        "multi_select" => Ok(ColumnType::MultiSelect),
        "date" => Ok(ColumnType::Date),
        "checkbox" => Ok(ColumnType::Checkbox),
        "url" => Ok(ColumnType::Url),
        "note_link" => Ok(ColumnType::NoteLink),
        other => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Unknown column type in database: '{}'", other),
        )),
    }
}

/// Encode a JSON cell value into a `rusqlite` parameter for binding to a typed column.
///
/// - `MultiSelect` arrays are JSON-stringified into a TEXT column.
/// - `Checkbox` booleans become INTEGER 0/1.
/// - `Number` falls back to NULL if the value isn't numeric.
/// - All other types become TEXT (or NULL).
pub fn encode_cell(value: &serde_json::Value, ct: &ColumnType) -> rusqlite::types::Value {
    use rusqlite::types::Value as V;
    match (ct, value) {
        (_, serde_json::Value::Null) => V::Null,
        (ColumnType::Checkbox, serde_json::Value::Bool(b)) => V::Integer(if *b { 1 } else { 0 }),
        (ColumnType::Checkbox, _) => V::Integer(0),
        (ColumnType::Number, serde_json::Value::Number(n)) => match n.as_f64() {
            Some(f) => V::Real(f),
            None => V::Null,
        },
        (ColumnType::Number, _) => V::Null,
        (ColumnType::MultiSelect, serde_json::Value::Array(_)) => V::Text(value.to_string()),
        (ColumnType::MultiSelect, _) => V::Text("[]".to_string()),
        (_, serde_json::Value::String(s)) => V::Text(s.clone()),
        (_, other) => V::Text(other.to_string()),
    }
}

/// Decode a cell when the logical column type isn't known (the result of an
/// arbitrary expression in an embed query, e.g. `1 + col_x`). Maps SQLite
/// affinity directly to JSON without applying multi_select/checkbox semantics.
pub fn decode_cell_untyped(
    row: &rusqlite::Row<'_>,
    idx: usize,
) -> rusqlite::Result<serde_json::Value> {
    use rusqlite::types::ValueRef;
    let raw = row.get_ref(idx)?;
    Ok(match raw {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(i) => serde_json::json!(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        ValueRef::Text(bytes) => {
            serde_json::Value::String(String::from_utf8_lossy(bytes).into_owned())
        }
        ValueRef::Blob(_) => serde_json::Value::Null,
    })
}

/// Decode a SQLite cell back into a JSON value, given the logical column type.
pub fn decode_cell(
    row: &rusqlite::Row<'_>,
    idx: usize,
    ct: &ColumnType,
) -> rusqlite::Result<serde_json::Value> {
    use rusqlite::types::ValueRef;
    let raw = row.get_ref(idx)?;
    Ok(match (ct, raw) {
        (_, ValueRef::Null) => serde_json::Value::Null,
        (ColumnType::Checkbox, ValueRef::Integer(i)) => serde_json::Value::Bool(i != 0),
        (ColumnType::Number, ValueRef::Integer(i)) => serde_json::json!(i),
        (ColumnType::Number, ValueRef::Real(f)) => serde_json::Number::from_f64(f)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        (ColumnType::MultiSelect, ValueRef::Text(bytes)) => {
            let s = std::str::from_utf8(bytes).unwrap_or("[]");
            serde_json::from_str(s).unwrap_or_else(|_| serde_json::Value::Array(Vec::new()))
        }
        (_, ValueRef::Text(bytes)) => {
            let s = std::str::from_utf8(bytes).unwrap_or("");
            serde_json::Value::String(s.to_string())
        }
        (_, ValueRef::Integer(i)) => serde_json::json!(i),
        (_, ValueRef::Real(f)) => serde_json::Number::from_f64(f)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        (_, ValueRef::Blob(_)) => serde_json::Value::Null,
    })
}

/// Quote a SQLite identifier for safe use in dynamic SQL (`ALTER TABLE`, projections).
/// Wraps in double quotes and escapes embedded quotes per SQL standard.
pub fn quote_ident(s: &str) -> String {
    let escaped = s.replace('"', "\"\"");
    format!("\"{}\"", escaped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn open_db_creates_file_and_tables() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("test.hnotesdb");
        let conn = open_db(&path).unwrap();
        assert!(path.exists());

        let tables: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert!(tables.contains(&"_hnotesdb_meta".to_string()));
        assert!(tables.contains(&"_hnotesdb_columns".to_string()));
        assert!(tables.contains(&"data".to_string()));
    }

    #[test]
    fn open_db_is_idempotent() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("test.hnotesdb");
        {
            let _ = open_db(&path).unwrap();
        }
        // Reopening should not error or wipe the file.
        let conn = open_db(&path).unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='data'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn quote_ident_handles_quotes() {
        assert_eq!(quote_ident("col_abc"), "\"col_abc\"");
        assert_eq!(quote_ident("weird\"name"), "\"weird\"\"name\"");
    }

    #[test]
    fn column_type_str_roundtrip() {
        let cases = [
            ColumnType::Text,
            ColumnType::Number,
            ColumnType::Select,
            ColumnType::MultiSelect,
            ColumnType::Date,
            ColumnType::Checkbox,
            ColumnType::Url,
            ColumnType::NoteLink,
        ];
        for ct in &cases {
            let s = column_type_str(ct);
            let back = column_type_from_str(s).unwrap();
            assert_eq!(&back, ct);
        }
    }

    #[test]
    fn sqlite_affinity_maps_correctly() {
        assert_eq!(sqlite_affinity(&ColumnType::Number), "REAL");
        assert_eq!(sqlite_affinity(&ColumnType::Checkbox), "INTEGER");
        assert_eq!(sqlite_affinity(&ColumnType::Text), "TEXT");
        assert_eq!(sqlite_affinity(&ColumnType::MultiSelect), "TEXT");
    }
}

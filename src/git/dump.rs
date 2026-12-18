//! §62 — deterministic SQL dump of a `.hnotesdb` SQLite database, so binary
//! databases get real, diffable, git-trackable history.
//!
//! `export_db_to_sql` produces a stable text representation (schema objects
//! ordered by name, rows ordered by rowid, canonical value literals) — the
//! same DB always dumps to the same bytes, so git diffs are meaningful.
//! `import_sql_to_db` rebuilds the binary from a dump.
//!
//! Superseded by §78 text twins (`databases::twin`): hnotes no longer writes
//! dumps, but still reads them from older repos (`repo::sync_databases`). The
//! export half is kept for the round-trip tests.

use std::io;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
#[cfg(test)]
use rusqlite::OpenFlags;

use crate::databases::sqlite::rusqlite_to_io;

#[cfg(test)]
/// Dump-file path for a database file: `<db>.sql`.
pub fn dump_path_for(db_path: &Path) -> PathBuf {
    let mut s = db_path.as_os_str().to_os_string();
    s.push(".sql");
    PathBuf::from(s)
}

#[cfg(test)]
/// Export a SQLite database to a deterministic SQL script.
pub fn export_db_to_sql(db_path: &Path) -> io::Result<String> {
    let conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(rusqlite_to_io)?;

    let mut out = String::new();
    out.push_str("PRAGMA foreign_keys=OFF;\n");
    out.push_str("BEGIN TRANSACTION;\n");

    // Tables (excluding sqlite internal), ordered by name — CREATE + rows.
    let tables = schema_objects(&conn, "table")?;
    for (name, create_sql) in &tables {
        if name.starts_with("sqlite_") {
            continue;
        }
        out.push_str(create_sql);
        out.push_str(";\n");
        append_table_rows(&conn, name, &mut out)?;
    }

    // Indexes / triggers / views (with an explicit CREATE sql), ordered by name.
    for kind in ["index", "trigger", "view"] {
        for (name, create_sql) in schema_objects(&conn, kind)? {
            if name.starts_with("sqlite_") {
                continue; // autoindexes have no CREATE sql anyway
            }
            out.push_str(&create_sql);
            out.push_str(";\n");
        }
    }

    out.push_str("COMMIT;\n");
    Ok(out)
}

/// Rebuild a binary database from a dump, replacing any existing file. Used by
/// the §62 restore path (and rebuild-on-clone: a fresh checkout has the `.sql`
/// dumps but not the git-ignored binaries).
pub fn import_sql_to_db(sql: &str, db_path: &Path) -> io::Result<()> {
    // Remove the existing db + WAL sidecars so the rebuild is clean.
    for suffix in ["", "-wal", "-shm"] {
        let mut s = db_path.as_os_str().to_os_string();
        s.push(suffix);
        let _ = std::fs::remove_file(PathBuf::from(s));
    }
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(db_path).map_err(rusqlite_to_io)?;
    conn.execute_batch(sql).map_err(rusqlite_to_io)?;
    Ok(())
}

#[cfg(test)]
/// `(name, create_sql)` for every schema object of `kind`, ordered by name,
/// skipping objects with no stored SQL (e.g. autoindexes).
fn schema_objects(conn: &Connection, kind: &str) -> io::Result<Vec<(String, String)>> {
    let mut stmt = conn
        .prepare("SELECT name, sql FROM sqlite_master WHERE type = ? AND sql IS NOT NULL ORDER BY name")
        .map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map([kind], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(rusqlite_to_io)?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(rusqlite_to_io)?);
    }
    Ok(out)
}

#[cfg(test)]
/// Append `INSERT` statements for every row of `table`, ordered by rowid for
/// determinism (falls back to unordered for WITHOUT ROWID tables).
fn append_table_rows(conn: &Connection, table: &str, out: &mut String) -> io::Result<()> {
    let quoted = quote_ident(table);
    // Prefer rowid ordering; WITHOUT ROWID tables have no rowid, so retry plain.
    let sql_ordered = format!("SELECT * FROM {} ORDER BY rowid", quoted);
    let sql_plain = format!("SELECT * FROM {}", quoted);
    let mut stmt = match conn.prepare(&sql_ordered) {
        Ok(s) => s,
        Err(_) => conn.prepare(&sql_plain).map_err(rusqlite_to_io)?,
    };
    let col_count = stmt.column_count();
    let mut rows = stmt.query([]).map_err(rusqlite_to_io)?;
    while let Some(row) = rows.next().map_err(rusqlite_to_io)? {
        out.push_str("INSERT INTO ");
        out.push_str(&quoted);
        out.push_str(" VALUES(");
        for i in 0..col_count {
            if i > 0 {
                out.push(',');
            }
            let vr = row.get_ref(i).map_err(rusqlite_to_io)?;
            out.push_str(&value_literal(vr));
        }
        out.push_str(");\n");
    }
    Ok(())
}

#[cfg(test)]
/// Canonical SQL literal for a SQLite value.
fn value_literal(v: rusqlite::types::ValueRef<'_>) -> String {
    use rusqlite::types::ValueRef;
    match v {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => {
            if f.is_finite() {
                // Rust's shortest round-trippable float formatting; ensure it
                // reads back as REAL (has a '.' or exponent).
                let s = format!("{}", f);
                if s.contains(['.', 'e', 'E', 'n', 'N']) {
                    s
                } else {
                    format!("{}.0", s)
                }
            } else {
                "NULL".to_string()
            }
        }
        ValueRef::Text(bytes) => {
            let s = String::from_utf8_lossy(bytes);
            format!("'{}'", s.replace('\'', "''"))
        }
        ValueRef::Blob(bytes) => {
            let mut hex = String::with_capacity(bytes.len() * 2 + 3);
            hex.push_str("X'");
            for b in bytes {
                hex.push_str(&format!("{:02X}", b));
            }
            hex.push('\'');
            hex
        }
    }
}

#[cfg(test)]
/// Double-quote a SQL identifier, escaping embedded quotes.
fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(path: &Path) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL, blob BLOB, opt TEXT);
             INSERT INTO t VALUES (1, 'a''b', 3.5, X'DEADBEEF', NULL);
             INSERT INTO t VALUES (2, 'plain', 10.0, NULL, 'set');
             CREATE INDEX idx_name ON t(name);",
        )
        .unwrap();
    }

    #[test]
    fn export_is_deterministic() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("a.hnotesdb");
        seed(&db);
        let d1 = export_db_to_sql(&db).unwrap();
        let d2 = export_db_to_sql(&db).unwrap();
        assert_eq!(d1, d2);
        assert!(d1.contains("CREATE TABLE t"));
        assert!(d1.contains("INSERT INTO \"t\" VALUES(1,'a''b',3.5,X'DEADBEEF',NULL);"));
        assert!(d1.contains("CREATE INDEX idx_name"));
    }

    #[test]
    fn round_trip_reproduces_the_same_dump() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("a.hnotesdb");
        seed(&db);
        let dump = export_db_to_sql(&db).unwrap();

        let rebuilt = dir.path().join("b.hnotesdb");
        import_sql_to_db(&dump, &rebuilt).unwrap();
        // The rebuilt DB dumps to the identical text.
        assert_eq!(export_db_to_sql(&rebuilt).unwrap(), dump);
    }

    #[test]
    fn dump_path_appends_sql() {
        assert_eq!(
            dump_path_for(Path::new("/w/projects/tracker.hnotesdb")),
            PathBuf::from("/w/projects/tracker.hnotesdb.sql"),
        );
    }
}

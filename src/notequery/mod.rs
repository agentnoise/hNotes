//! Notes-as-Database Queries (§60).
//!
//! Projects the workspace's markdown notes into an **in-memory SQLite `notes`
//! table** (one row per note: implicit metadata columns + a `fm` JSON column of
//! all frontmatter keys), then runs a validated read-only `SELECT` over it.
//! Frontmatter predicates use SQLite's `json_extract` (already whitelisted by
//! the read-only authorizer). Built on-query — every run re-scans, so results
//! are always live; a persisted incremental index is a future perf step.
//!
//! The frontend translates the `notequery` fence's YAML config into the SQL;
//! the backend is a thin "project + run SQL" layer reusing the dbquery engine's
//! validation (`analyze_select_no_inject`) and read-only authorizer.

use std::io;
use std::path::Path;

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{Map, Value};

use crate::frontmatter::{find_frontmatter_bounds, parse_frontmatter, parse_frontmatter_raw};

/// Result of a notequery: ordered column names + the matching rows.
#[derive(Debug, serde::Serialize)]
pub struct NoteQueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Map<String, Value>>,
}

const CREATE_TABLE: &str = "CREATE TABLE notes (\
    path TEXT, name TEXT, folder TEXT, \
    created INTEGER, modified INTEGER, word_count INTEGER, \
    tags TEXT, fm TEXT)";

/// Walk every `.md` note under `root` and project it into a fresh in-memory
/// `notes` table. Notes that fail to read are skipped (best-effort index).
fn project_notes(root: &Path) -> io::Result<Connection> {
    let conn = Connection::open_in_memory().map_err(crate::databases::sqlite::rusqlite_to_io)?;
    conn.execute_batch(CREATE_TABLE)
        .map_err(crate::databases::sqlite::rusqlite_to_io)?;

    let mut records: Vec<NoteRecord> = Vec::new();
    crate::storage::helpers::walk_md_files(root, root, |abs, rel, meta| {
        if let Ok(content) = std::fs::read_to_string(abs) {
            records.push(NoteRecord::from_note(rel, &content, meta));
        }
    })?;

    {
        let mut stmt = conn
            .prepare(
                "INSERT INTO notes (path, name, folder, created, modified, word_count, tags, fm) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(crate::databases::sqlite::rusqlite_to_io)?;
        for r in &records {
            stmt.execute(rusqlite::params![
                r.path,
                r.name,
                r.folder,
                r.created,
                r.modified,
                r.word_count,
                r.tags,
                r.fm,
            ])
            .map_err(crate::databases::sqlite::rusqlite_to_io)?;
        }
    }

    Ok(conn)
}

struct NoteRecord {
    path: String,
    name: String,
    folder: String,
    created: Option<i64>,
    modified: Option<i64>,
    word_count: i64,
    tags: String,
    fm: String,
}

impl NoteRecord {
    fn from_note(rel: &Path, content: &str, meta: Option<std::fs::Metadata>) -> Self {
        let path = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        let name = rel
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let folder = path.rsplit_once('/').map(|(f, _)| f.to_string()).unwrap_or_default();

        // Body word count (frontmatter stripped).
        let body = match find_frontmatter_bounds(content) {
            Some((_, _, body_start)) => &content[body_start..],
            None => content,
        };
        let word_count = body.split_whitespace().count() as i64;

        // Tags as a comma-joined string (queryable via LIKE).
        let tags = parse_frontmatter(content)
            .tags
            .map(|t| t.join(","))
            .unwrap_or_default();

        // All other frontmatter keys as a flat JSON object.
        let fm_map = parse_frontmatter_raw(content);
        let fm = Value::Object(
            fm_map.into_iter().map(|(k, v)| (k, Value::String(v))).collect(),
        )
        .to_string();

        let (created, modified) = meta
            .map(|m| {
                let modified = system_time_millis(m.modified().ok());
                let created = system_time_millis(m.created().ok()).or(modified);
                (created, modified)
            })
            .unwrap_or((None, None));

        NoteRecord {
            path,
            name,
            folder,
            created,
            modified,
            word_count,
            tags,
            fm,
        }
    }
}

fn system_time_millis(t: Option<std::time::SystemTime>) -> Option<i64> {
    t.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
}

fn value_ref_to_json(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Value::from(f),
        ValueRef::Text(t) => Value::from(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(_) => Value::Null,
    }
}

/// Run a notequery: validate `sql` as a safe single `SELECT`, project the
/// workspace's notes into an in-memory table, and execute read-only.
///
/// `sql` is expected to target the `notes` table (the frontend builds it from
/// the fence's YAML config); frontmatter columns are accessed via
/// `json_extract(fm, '$.<key>')`.
pub fn run(root: &Path, sql: &str) -> Result<NoteQueryResult, String> {
    // Validate before doing any work — single SELECT, no statement injection.
    let validated = crate::databases::query::analyze_select_no_inject(sql)?;

    let conn = project_notes(root).map_err(|e| format!("Failed to index notes: {e}"))?;
    // Lock the connection read-only (also whitelists json_extract) for the
    // user-supplied SELECT — applied AFTER the projection writes.
    crate::databases::sqlite::install_readonly_authorizer(&conn)
        .map_err(|e| format!("Failed to secure query: {e}"))?;

    let mut stmt = conn.prepare(&validated).map_err(|e| e.to_string())?;
    let columns: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let col_count = columns.len();

    let mapped = stmt
        .query_map([], |row| {
            let mut map = Map::new();
            for (i, name) in columns.iter().enumerate().take(col_count) {
                map.insert(name.clone(), value_ref_to_json(row.get_ref(i)?));
            }
            Ok(map)
        })
        .map_err(|e| e.to_string())?;

    let mut rows = Vec::new();
    for r in mapped {
        rows.push(r.map_err(|e| e.to_string())?);
    }

    Ok(NoteQueryResult {
        columns: stmt.column_names().iter().map(|s| s.to_string()).collect(),
        rows,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(dir: &Path, rel: &str, content: &str) {
        let p = dir.join(rel);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(p, content).unwrap();
    }

    fn temp_vault() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, "a.md", "---\nstatus: draft\nauthor: me\n---\nHello world here");
        write(root, "b.md", "---\nstatus: published\n---\nBody");
        write(root, "sub/c.md", "---\nstatus: draft\n---\nMore words in c");
        write(root, "plain.md", "no frontmatter at all");
        dir
    }

    #[test]
    fn projects_and_filters_by_frontmatter() {
        let vault = temp_vault();
        let res = run(
            vault.path(),
            "SELECT name FROM notes WHERE json_extract(fm, '$.status') = 'draft' ORDER BY name",
        )
        .unwrap();
        let names: Vec<&str> = res
            .rows
            .iter()
            .map(|r| r["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, vec!["a", "c"]);
    }

    #[test]
    fn exposes_implicit_columns() {
        let vault = temp_vault();
        let res = run(
            vault.path(),
            "SELECT path, name, folder, word_count FROM notes WHERE name = 'c'",
        )
        .unwrap();
        assert_eq!(res.rows.len(), 1);
        let row = &res.rows[0];
        assert_eq!(row["path"].as_str().unwrap(), "sub/c.md");
        assert_eq!(row["folder"].as_str().unwrap(), "sub");
        assert_eq!(row["word_count"].as_i64().unwrap(), 4);
    }

    #[test]
    fn notes_without_frontmatter_dont_match_predicates() {
        let vault = temp_vault();
        let res = run(
            vault.path(),
            "SELECT name FROM notes WHERE json_extract(fm, '$.status') IS NOT NULL",
        )
        .unwrap();
        assert!(!res.rows.iter().any(|r| r["name"].as_str() == Some("plain")));
    }

    #[test]
    fn rejects_non_select() {
        let vault = temp_vault();
        assert!(run(vault.path(), "DELETE FROM notes").is_err());
    }
}

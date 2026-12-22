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
use serde_json::Value;

use crate::frontmatter::{find_frontmatter_bounds, parse_frontmatter, parse_frontmatter_raw};

// Results are returned in the same JSON shape as `databases::query_database`
// (`{ columns: [{name, col_id, type, options}], rows: [[...]], editable }`) so
// the unified §67 `/query` endpoint + renderer treat notes and databases
// identically. Notes are read-only and carry no per-column metadata.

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
pub fn run(root: &Path, sql: &str) -> Result<Value, String> {
    // Validate before doing any work — single SELECT, no statement injection.
    let validated = crate::databases::query::analyze_select_no_inject(sql)?;

    let conn = project_notes(root).map_err(|e| format!("Failed to index notes: {e}"))?;
    execute(&conn, &validated)
}

/// Run a validated SELECT over a freshly projected in-memory table, read-only.
fn execute(conn: &Connection, validated: &str) -> Result<Value, String> {
    // Lock the connection read-only (also whitelists json_extract) for the
    // user-supplied SELECT — applied AFTER the projection writes.
    crate::databases::sqlite::install_readonly_authorizer(conn)
        .map_err(|e| format!("Failed to secure query: {e}"))?;

    let mut stmt = conn.prepare(validated).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let col_count = names.len();
    // Notes carry no per-column DB metadata (no col_id / type / options).
    let columns: Vec<Value> = names
        .iter()
        .map(|n| serde_json::json!({ "name": n, "col_id": Value::Null, "type": Value::Null, "options": [] }))
        .collect();

    let mapped = stmt
        .query_map([], |row| {
            let mut arr = Vec::with_capacity(col_count);
            for i in 0..col_count {
                arr.push(value_ref_to_json(row.get_ref(i)?));
            }
            Ok(Value::Array(arr))
        })
        .map_err(|e| e.to_string())?;

    let mut rows: Vec<Value> = Vec::new();
    for r in mapped {
        rows.push(r.map_err(|e| e.to_string())?);
    }

    Ok(serde_json::json!({
        "columns": columns,
        "rows": rows,
        "editable": false,
        "injected_row_id": false,
        "sources": [],
        "skipped": [],
    }))
}

// ---- `$tasks`: every task, from notes and task databases -------------------

const CREATE_TASKS: &str = "CREATE TABLE tasks (\
    id INTEGER PRIMARY KEY, text TEXT, done INTEGER, path TEXT, line_number INTEGER, tags TEXT, \
    note_modified INTEGER, source TEXT, status TEXT, due TEXT, row_id TEXT, folder TEXT)";

/// One task for the `$tasks` table.
struct TaskRecord {
    text: String,
    done: bool,
    path: String,
    line_number: Option<i64>,
    tags: String,
    modified: i64,
    database: bool,
    status: Option<String>,
    due: Option<String>,
    row_id: Option<String>,
}

/// The `$tasks` table: the §53 index's checkbox tasks (`source = 'markdown'`)
/// and every row of every task database (§71, `source = 'database'`: `done`
/// from its status, `note_modified` = the row's last change, `line_number`
/// and `tags` empty). `folder` is the containing folder of either.
fn project_tasks(root: &Path) -> io::Result<Connection> {
    use crate::databases::sqlite::{open_db_readonly, rusqlite_to_io};
    let mut records: Vec<TaskRecord> = Vec::new();

    let sidecar = crate::tasks::storage::sidecar_path_for_root(root);
    if sidecar.is_file() {
        let conn = open_db_readonly(&sidecar)?;
        let mut stmt = conn
            .prepare("SELECT text, done, path, line_number, tags, note_modified FROM tasks")
            .map_err(rusqlite_to_io)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TaskRecord {
                    text: r.get(0)?,
                    done: r.get::<_, i64>(1)? != 0,
                    path: r.get(2)?,
                    line_number: Some(r.get(3)?),
                    tags: r.get(4)?,
                    modified: r.get(5)?,
                    database: false,
                    status: None,
                    due: None,
                    row_id: None,
                })
            })
            .map_err(rusqlite_to_io)?;
        for r in rows {
            records.push(r.map_err(rusqlite_to_io)?);
        }
    }

    let canonical = crate::storage::path_util::canonicalize(root)?;
    let mut db_files: Vec<(std::path::PathBuf, String)> = Vec::new();
    let _ = crate::storage::helpers::walk_workspace(&canonical, &canonical, |abs, rel, _| {
        if abs.extension().and_then(|e| e.to_str()) == Some(crate::databases::HNOTESDB_EXT_BARE) {
            let rel = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
            db_files.push((abs.to_path_buf(), rel));
        }
        std::ops::ControlFlow::Continue(())
    })?;
    for (abs, rel) in db_files {
        // Unreadable databases are skipped, like everywhere else tasks are listed.
        let Ok(conn) = open_db_readonly(&abs) else { continue };
        let Ok(Some(rows)) = crate::databases::task_rows::read_task_rows(&conn) else { continue };
        for t in rows {
            let modified = chrono::DateTime::parse_from_rfc3339(&t.updated_at).map(|d| d.timestamp()).unwrap_or(0);
            records.push(TaskRecord {
                text: t.title,
                done: t.done,
                path: rel.clone(),
                line_number: None,
                tags: "[]".into(),
                modified,
                database: true,
                status: t.status,
                due: t.due,
                row_id: Some(t.row_id),
            });
        }
    }

    let conn = Connection::open_in_memory().map_err(rusqlite_to_io)?;
    conn.execute_batch(CREATE_TASKS).map_err(rusqlite_to_io)?;
    {
        let mut stmt = conn
            .prepare(
                "INSERT INTO tasks (text, done, path, line_number, tags, note_modified, source, status, due, row_id, folder) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            )
            .map_err(rusqlite_to_io)?;
        for r in &records {
            let folder = r.path.rsplit_once('/').map(|(f, _)| f).unwrap_or("");
            stmt.execute(rusqlite::params![
                r.text,
                r.done as i64,
                r.path,
                r.line_number,
                r.tags,
                r.modified,
                if r.database { "database" } else { "markdown" },
                r.status,
                r.due,
                r.row_id,
                folder,
            ])
            .map_err(rusqlite_to_io)?;
        }
    }
    Ok(conn)
}

/// Run a `from: $tasks` query over [`project_tasks`]'s `tasks` table.
pub fn run_tasks(root: &Path, sql: &str) -> Result<Value, String> {
    let validated = crate::databases::query::analyze_select_no_inject(sql)?;
    let conn = project_tasks(root).map_err(|e| format!("Failed to collect tasks: {e}"))?;
    execute(&conn, &validated)
}

/// §67 unified query, routed by `from`: `notes` projects the note vault,
/// `$tasks` aliases the task sidecar, anything else is a database path. Returns
/// the shared `{ columns, rows, editable, source, ... }` shape with `source`
/// filled in. Shared by the `/query` handler and the §69 `hnotes_query` plugin
/// host function so they can't drift. Synchronous.
pub fn run_unified(root: &Path, from: &str, sql: &str) -> Result<Value, String> {
    let is_notes = from == "notes";
    let mut result = if is_notes {
        run(root, sql)?
    } else if from == "$tasks" {
        run_tasks(root, sql)?
    } else {
        let analysis = crate::databases::query::analyze_select(sql)?;
        crate::databases::storage::query_database(root, from, &analysis)
            .map_err(|e| e.to_string())?
    };

    let source = if is_notes { "notes" } else { "database" };
    if let Some(obj) = result.as_object_mut() {
        obj.insert("source".into(), Value::String(source.into()));
    }
    Ok(result)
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

    /// Index of a result column by name.
    fn col_idx(res: &Value, name: &str) -> usize {
        res["columns"]
            .as_array()
            .unwrap()
            .iter()
            .position(|c| c["name"].as_str() == Some(name))
            .unwrap()
    }

    /// All values of a named column across the result rows.
    fn column<'a>(res: &'a Value, name: &str) -> Vec<&'a Value> {
        let idx = col_idx(res, name);
        res["rows"].as_array().unwrap().iter().map(|r| &r[idx]).collect()
    }

    #[test]
    fn projects_and_filters_by_frontmatter() {
        let vault = temp_vault();
        let res = run(
            vault.path(),
            "SELECT name FROM notes WHERE json_extract(fm, '$.status') = 'draft' ORDER BY name",
        )
        .unwrap();
        let names: Vec<&str> = column(&res, "name").iter().map(|v| v.as_str().unwrap()).collect();
        assert_eq!(names, vec!["a", "c"]);
        assert_eq!(res["editable"], serde_json::json!(false));
    }

    #[test]
    fn exposes_implicit_columns() {
        let vault = temp_vault();
        let res = run(
            vault.path(),
            "SELECT path, name, folder, word_count FROM notes WHERE name = 'c'",
        )
        .unwrap();
        assert_eq!(res["rows"].as_array().unwrap().len(), 1);
        assert_eq!(column(&res, "path")[0].as_str().unwrap(), "sub/c.md");
        assert_eq!(column(&res, "folder")[0].as_str().unwrap(), "sub");
        assert_eq!(column(&res, "word_count")[0].as_i64().unwrap(), 4);
    }

    #[test]
    fn notes_without_frontmatter_dont_match_predicates() {
        let vault = temp_vault();
        let res = run(
            vault.path(),
            "SELECT name FROM notes WHERE json_extract(fm, '$.status') IS NOT NULL",
        )
        .unwrap();
        assert!(!column(&res, "name").iter().any(|v| v.as_str() == Some("plain")));
    }

    #[test]
    fn rejects_non_select() {
        let vault = temp_vault();
        assert!(run(vault.path(), "DELETE FROM notes").is_err());
    }

    /// A vault with a note of checkboxes (indexed into the §53 sidecar) and a
    /// task database with an open and a done row.
    fn task_vault() -> tempfile::TempDir {
        use crate::databases::{generate_id, ColumnDef, ColumnType, COL_ID_PREFIX};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, "Projects/Lamp/Notes.md", "- [ ] buy bulb\n- [x] pick shade\n");
        crate::tasks::storage::build_from_workspace_root(root).unwrap();
        let col = |name: &str, t: ColumnType, o: &[&str]| ColumnDef {
            id: generate_id(COL_ID_PREFIX),
            name: name.into(),
            column_type: t,
            options: o.iter().map(|s| s.to_string()).collect(),
        };
        let cols = vec![
            col("Task", ColumnType::Text, &[]),
            col("Status", ColumnType::Select, &["To Do", "Done"]),
            col("Due Date", ColumnType::Date, &[]),
        ];
        let ids: Vec<String> = cols.iter().map(|c| c.id.clone()).collect();
        crate::databases::storage::create_database_with_columns(root, "Task", Some("Projects/Lamp"), Some(cols)).unwrap();
        for (task, status, due) in [("Wire socket", "To Do", Some("2026-12-20")), ("Sand base", "Done", None)] {
            let mut f = serde_json::Map::new();
            f.insert(ids[0].clone(), serde_json::json!(task));
            f.insert(ids[1].clone(), serde_json::json!(status));
            if let Some(d) = due {
                f.insert(ids[2].clone(), serde_json::json!(d));
            }
            crate::databases::storage::create_row(root, "Projects/Lamp/task", Some(f)).unwrap();
        }
        // A database that isn't a task database adds nothing.
        crate::databases::storage::create_database_with_columns(root, "Parts", Some("Projects/Lamp"), None).unwrap();
        dir
    }

    #[test]
    fn tasks_include_database_rows() {
        let vault = task_vault();
        let res = run_unified(
            vault.path(),
            "$tasks",
            "SELECT text, source, status, due, folder, line_number FROM tasks WHERE done = 0 ORDER BY text",
        )
        .unwrap();
        assert_eq!(
            res["rows"],
            serde_json::json!([
                ["Wire socket", "database", "To Do", "2026-12-20", "Projects/Lamp", null],
                ["buy bulb", "markdown", null, null, "Projects/Lamp", 1],
            ])
        );
        assert_eq!(res["editable"], serde_json::json!(false));

        let done = run_unified(vault.path(), "$tasks", "SELECT text, path, row_id IS NOT NULL FROM tasks WHERE done = 1 ORDER BY text").unwrap();
        assert_eq!(
            done["rows"],
            serde_json::json!([["Sand base", "Projects/Lamp/task.hnotesdb", 1], ["pick shade", "Projects/Lamp/Notes.md", 0]])
        );
        // Recent changes sort across both kinds.
        let n = run_unified(vault.path(), "$tasks", "SELECT COUNT(*) FROM tasks WHERE note_modified > 0").unwrap();
        assert_eq!(n["rows"][0][0], 4);
    }

    #[test]
    fn tasks_without_a_sidecar_or_databases_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let res = run_unified(dir.path(), "$tasks", "SELECT text FROM tasks").unwrap();
        assert_eq!(res["rows"], serde_json::json!([]));
        assert!(run_unified(dir.path(), "$tasks", "DELETE FROM tasks").is_err());
    }

}

//! §53 Task index — the per-workspace sidecar SQLite database at
//! `<root>/.hnotes/tasks.hnotesdb`.
//!
//! Built via `databases::sqlite::open_db`, so the file already carries the
//! standard `_hnotesdb_meta` / `_hnotesdb_columns` / `data` tables (created
//! `IF NOT EXISTS`). We add a fixed-schema `tasks` table on top. Because
//! `_hnotesdb_columns` is empty, the existing `query_database` path reads it
//! transparently and the results come back non-editable — exactly what we want
//! for a derived projection. Markdown stays the source of truth; this index is
//! rewritten on every note save.

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{params, Connection};

use crate::databases::sqlite::{open_db, rusqlite_to_io};

/// Raise it when [`super::extractor`] reads notes differently: an index made by
/// another version is rebuilt on startup. (2: not in code blocks.)
const SCHEMA_VERSION: &str = "2";
/// Re-walk the whole workspace if the last full walk is older than this.
const FULL_WALK_MAX_AGE_SECS: i64 = 7 * 24 * 60 * 60;

const TASKS_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS tasks (
    id            INTEGER PRIMARY KEY,
    path          TEXT NOT NULL,
    line_number   INTEGER NOT NULL,
    text          TEXT NOT NULL,
    done          INTEGER NOT NULL,
    tags          TEXT NOT NULL,
    note_modified INTEGER NOT NULL,
    UNIQUE(path, line_number)
);
CREATE INDEX IF NOT EXISTS idx_tasks_done ON tasks(done);
CREATE INDEX IF NOT EXISTS idx_tasks_path ON tasks(path);
"#;

/// `<root>/.hnotes/tasks.hnotesdb`.
pub fn sidecar_path_for_root(root: &Path) -> PathBuf {
    root.join(".hnotes").join("tasks.hnotesdb")
}

/// Open (creating if needed) the sidecar with the `tasks` schema in place.
fn open_sidecar(sidecar: &Path) -> io::Result<Connection> {
    if let Some(parent) = sidecar.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = open_db(sidecar)?; // WAL + the standard _hnotesdb_* tables.
    conn.busy_timeout(Duration::from_secs(5)).map_err(rusqlite_to_io)?;
    conn.execute_batch(TASKS_SCHEMA).map_err(rusqlite_to_io)?;
    Ok(conn)
}

fn set_meta(conn: &Connection, key: &str, value: &str) -> io::Result<()> {
    conn.execute(
        "INSERT INTO _hnotesdb_meta (key, value) VALUES (?, ?) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(rusqlite_to_io)?;
    Ok(())
}

fn get_meta(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT value FROM _hnotesdb_meta WHERE key = ?",
        params![key],
        |row| row.get::<_, String>(0),
    )
    .ok()
}

fn tags_json(tags: &[String]) -> String {
    serde_json::to_string(tags).unwrap_or_else(|_| "[]".to_string())
}

/// Re-extract `note_path`'s tasks and replace its rows (delete-then-insert) in
/// one transaction. `note_path` is relative to the workspace root.
pub fn upsert_for_note(
    sidecar: &Path,
    note_path: &str,
    content: &str,
    tags: &[String],
    note_modified: i64,
) -> io::Result<()> {
    let rows = super::extractor::extract_tasks(content);
    let tags = tags_json(tags);
    let mut conn = open_sidecar(sidecar)?;
    let tx = conn.transaction().map_err(rusqlite_to_io)?;
    tx.execute("DELETE FROM tasks WHERE path = ?", params![note_path])
        .map_err(rusqlite_to_io)?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO tasks (path, line_number, text, done, tags, note_modified) \
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .map_err(rusqlite_to_io)?;
        for r in &rows {
            stmt.execute(params![
                note_path,
                r.line_number as i64,
                r.text,
                r.done as i64,
                tags,
                note_modified
            ])
            .map_err(rusqlite_to_io)?;
        }
    }
    tx.commit().map_err(rusqlite_to_io)?;
    Ok(())
}

/// Remove rows for a path and everything beneath it (single note or folder).
pub fn remove_prefix(sidecar: &Path, dir: &str) -> io::Result<()> {
    if !sidecar.exists() {
        return Ok(());
    }
    let dir = dir.trim_end_matches('/');
    let like = format!("{}/%", dir);
    let conn = open_sidecar(sidecar)?;
    conn.execute(
        "DELETE FROM tasks WHERE path = ? OR path LIKE ?",
        params![dir, like],
    )
    .map_err(rusqlite_to_io)?;
    Ok(())
}

/// Rewrite `old` → `new` for a moved note OR folder (content is unchanged by a
/// move, so line numbers stay valid). Handles the exact path and any
/// descendants under `old/`.
pub fn rename_path(sidecar: &Path, old: &str, new: &str) -> io::Result<()> {
    if !sidecar.exists() {
        return Ok(());
    }
    let conn = open_sidecar(sidecar)?;
    conn.execute(
        "UPDATE OR REPLACE tasks SET path = ? WHERE path = ?",
        params![new, old],
    )
    .map_err(rusqlite_to_io)?;
    let old_prefix = format!("{}/", old.trim_end_matches('/'));
    let new_prefix = format!("{}/", new.trim_end_matches('/'));
    conn.execute(
        "UPDATE OR REPLACE tasks SET path = ? || substr(path, ?) WHERE path LIKE ?",
        params![new_prefix, old_prefix.len() as i64 + 1, format!("{}%", old_prefix)],
    )
    .map_err(rusqlite_to_io)?;
    Ok(())
}

/// True when the sidecar is missing or its last full walk is stale.
pub fn needs_full_walk(sidecar: &Path) -> bool {
    if !sidecar.exists() {
        return true;
    }
    let conn = match open_sidecar(sidecar) {
        Ok(c) => c,
        Err(_) => return true,
    };
    if get_meta(&conn, "schema_version").as_deref() != Some(SCHEMA_VERSION) {
        return true;
    }
    match get_meta(&conn, "last_full_walk").and_then(|s| s.parse::<i64>().ok()) {
        Some(ts) => now_secs() - ts > FULL_WALK_MAX_AGE_SECS,
        None => true,
    }
}

/// Walk every `.md` file under `root` and rebuild the task index from scratch.
pub fn build_from_workspace_root(root: &Path) -> io::Result<()> {
    let sidecar = sidecar_path_for_root(root);
    let mut conn = open_sidecar(&sidecar)?;
    let tx = conn.transaction().map_err(rusqlite_to_io)?;
    tx.execute("DELETE FROM tasks", []).map_err(rusqlite_to_io)?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO tasks (path, line_number, text, done, tags, note_modified) \
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .map_err(rusqlite_to_io)?;
        let mut md_files = Vec::new();
        collect_markdown(root, root, &mut md_files);
        for (rel_path, abs_path) in md_files {
            let content = match std::fs::read_to_string(&abs_path) {
                Ok(c) => c,
                Err(_) => continue,
            };
            let tags = crate::frontmatter::parse_frontmatter(&content)
                .tags
                .unwrap_or_default();
            let tj = tags_json(&tags);
            let modified = file_modified_secs(&abs_path);
            for r in super::extractor::extract_tasks(&content) {
                stmt.execute(params![
                    rel_path,
                    r.line_number as i64,
                    r.text,
                    r.done as i64,
                    tj,
                    modified
                ])
                .map_err(rusqlite_to_io)?;
            }
        }
    }
    set_meta(&tx, "schema_version", SCHEMA_VERSION)?;
    set_meta(&tx, "last_full_walk", &now_secs().to_string())?;
    tx.commit().map_err(rusqlite_to_io)?;
    Ok(())
}

/// Recursively collect `(relative_path, absolute_path)` for `.md` files,
/// skipping dot-directories (`.hnotes`, `.trash`, `.assets`, …).
fn collect_markdown(base: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_markdown(base, &path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("md") {
            if let Ok(rel) = path.strip_prefix(base) {
                out.push((rel.to_string_lossy().replace('\\', "/"), path.clone()));
            }
        }
    }
}

fn file_modified_secs(path: &Path) -> i64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, rel: &str, content: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, content).unwrap();
    }

    fn count_open(sidecar: &Path) -> i64 {
        let conn = open_sidecar(sidecar).unwrap();
        conn.query_row("SELECT COUNT(*) FROM tasks WHERE done = 0", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn upsert_replaces_rows_for_a_note() {
        let dir = tempfile::tempdir().unwrap();
        let sidecar = sidecar_path_for_root(dir.path());
        upsert_for_note(&sidecar, "a.md", "- [ ] one\n- [ ] two\n", &["t".into()], 100).unwrap();
        assert_eq!(count_open(&sidecar), 2);
        // Re-save with fewer tasks → old rows replaced, not accumulated.
        upsert_for_note(&sidecar, "a.md", "- [x] one\n", &[], 200).unwrap();
        assert_eq!(count_open(&sidecar), 0);
    }

    #[test]
    fn full_walk_indexes_all_markdown_and_records_timestamp() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", "---\ntags: [x]\n---\n- [ ] alpha\n");
        write(dir.path(), "sub/b.md", "- [x] beta\n- [ ] gamma\n");
        write(dir.path(), ".hnotes/ignore.md", "- [ ] should be skipped\n");
        build_from_workspace_root(dir.path()).unwrap();
        let sidecar = sidecar_path_for_root(dir.path());
        let conn = open_sidecar(&sidecar).unwrap();
        let total: i64 = conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0)).unwrap();
        assert_eq!(total, 3); // alpha, beta, gamma — not the dot-dir one
        assert!(get_meta(&conn, "last_full_walk").is_some());
        assert!(!needs_full_walk(&sidecar));

        // An index from a version that read notes differently is rebuilt, also
        // after a note was saved into it.
        set_meta(&open_sidecar(&sidecar).unwrap(), "schema_version", "1").unwrap();
        upsert_for_note(&sidecar, "x.md", "- [ ] x", &[], 0).unwrap();
        assert!(needs_full_walk(&sidecar));
    }

    #[test]
    fn rename_rewrites_note_and_folder_paths() {
        let dir = tempfile::tempdir().unwrap();
        let sidecar = sidecar_path_for_root(dir.path());
        upsert_for_note(&sidecar, "old/a.md", "- [ ] x\n", &[], 1).unwrap();
        rename_path(&sidecar, "old", "new").unwrap();
        let conn = open_sidecar(&sidecar).unwrap();
        let path: String = conn
            .query_row("SELECT path FROM tasks LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(path, "new/a.md");
    }
}

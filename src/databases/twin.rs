//! §78 Text twins: a readable JSON Lines copy of each `.hnotesdb` beside it
//! (`<name>.hnotesdb.jsonl`), tracked in git while the SQLite file stays
//! git-ignored as the working copy.
//!
//! Format, one JSON object per line:
//!
//! ```text
//! {"hnotesdb":1,"meta":{"default_view":"kanban","name":"Task",…}}
//! {"column":"col_a","name":"Task","type":"text","options":[],"position":0}
//! {"row":"row_1","position":0,"created":"…","updated":"…","fields":{"Status":"To Do","Task":"Wire it"}}
//! ```
//!
//! Columns in position order, rows sorted by row id (so a row keeps its line
//! and two devices editing different rows merge cleanly), fields keyed by
//! column name (by column id when two columns share a name). It mirrors the
//! SQLite tables (`_hnotesdb_meta`, `_hnotesdb_columns`, `data`) value for
//! value, so a rebuild gives back the same database.
//!
//! - In a git workspace (`<root>/.git` exists) every save through
//!   `databases::storage` rewrites the twin ([`after_write`]), and a commit
//!   re-exports all of them ([`export_all`]), which also replaces the older
//!   `.hnotesdb.sql` dumps.
//! - The database records the hash of the twin it matches (meta key
//!   `twin_hash`, never exported). When a twin's text no longer matches (a
//!   pull, a restore, a fresh clone with no database yet), [`sync_from_text`]
//!   rebuilds the database from it: on startup, after a pull and after a
//!   restore. A twin that doesn't parse is left alone and logged.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine;
use rusqlite::types::ValueRef;
use rusqlite::{params, Connection, OpenFlags};
use serde_json::{json, Map, Value};

use super::sqlite::{column_type_from_str, open_db, quote_ident, rusqlite_to_io};

/// Appended to the database's file name.
pub const TWIN_SUFFIX: &str = ".jsonl";
/// Meta key holding the hash of the twin the database matches.
const HASH_KEY: &str = "twin_hash";
const FORMAT: u64 = 1;

/// One export or rebuild at a time, so a slower export can't write an older
/// state over a newer one.
static LOCK: Mutex<()> = Mutex::new(());

fn invalid(msg: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.into())
}

/// `<db>.jsonl`.
pub fn twin_path(db: &Path) -> PathBuf {
    let mut s = db.as_os_str().to_os_string();
    s.push(TWIN_SUFFIX);
    PathBuf::from(s)
}

/// Whether `root` is a git workspace (twins are only kept there).
pub fn is_git_workspace(root: &Path) -> bool {
    root.join(".git").exists()
}

/// FNV-1a 64: stable across builds, enough to notice a changed file.
fn hash(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn to_json(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => json!(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => json!({ "$base64": base64::engine::general_purpose::STANDARD.encode(b) }),
    }
}

fn to_sql(v: &Value) -> io::Result<rusqlite::types::Value> {
    use rusqlite::types::Value as V;
    Ok(match v {
        Value::Null => V::Null,
        Value::Bool(b) => V::Integer(i64::from(*b)),
        Value::Number(n) => match n.as_i64() {
            Some(i) => V::Integer(i),
            None => V::Real(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => V::Text(s.clone()),
        Value::Object(o) => match o.get("$base64").and_then(Value::as_str) {
            Some(b) => V::Blob(
                base64::engine::general_purpose::STANDARD.decode(b).map_err(|_| invalid("bad $base64 value"))?,
            ),
            None => V::Text(Value::Object(o.clone()).to_string()),
        },
        Value::Array(_) => V::Text(v.to_string()),
    })
}

/// A JSON object with its keys in the order given (serde_json's map sorts them).
fn ordered(pairs: &[(&str, Value)]) -> String {
    let body: Vec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{}:{}", Value::String((*k).to_string()), v))
        .collect();
    format!("{{{}}}", body.join(","))
}

struct Col {
    id: String,
    name: String,
    kind: String,
    options: Option<String>,
    position: i64,
}

/// The database as text.
pub fn to_text(db: &Path) -> io::Result<String> {
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(rusqlite_to_io)?;
    to_text_conn(&conn)
}

fn to_text_conn(conn: &Connection) -> io::Result<String> {
    let q = |e| rusqlite_to_io(e);
    let mut meta = BTreeMap::new();
    {
        let mut stmt = conn.prepare("SELECT key, value FROM _hnotesdb_meta").map_err(q)?;
        let mut rows = stmt.query([]).map_err(q)?;
        while let Some(r) = rows.next().map_err(q)? {
            let k: String = r.get(0).map_err(q)?;
            if k != HASH_KEY {
                meta.insert(k, to_json(r.get_ref(1).map_err(q)?));
            }
        }
    }
    let mut cols = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, name, type, options, position FROM _hnotesdb_columns ORDER BY position, id")
            .map_err(q)?;
        let mut rows = stmt.query([]).map_err(q)?;
        while let Some(r) = rows.next().map_err(q)? {
            cols.push(Col {
                id: r.get(0).map_err(q)?,
                name: r.get(1).map_err(q)?,
                kind: r.get(2).map_err(q)?,
                options: r.get(3).map_err(q)?,
                position: r.get(4).map_err(q)?,
            });
        }
    }
    // Data-table columns, in table order.
    let mut data_cols = Vec::new();
    {
        let mut stmt = conn.prepare("PRAGMA table_info(data)").map_err(q)?;
        let mut rows = stmt.query([]).map_err(q)?;
        while let Some(r) = rows.next().map_err(q)? {
            data_cols.push(r.get::<_, String>(1).map_err(q)?);
        }
    }
    let known: HashSet<&str> = cols.iter().map(|c| c.id.as_str()).collect();
    let system = ["_row_id", "_created_at", "_updated_at", "_position"];
    let extra: Vec<&String> = data_cols.iter().filter(|c| !system.contains(&c.as_str()) && !known.contains(c.as_str())).collect();

    let mut name_count: HashMap<&str, usize> = HashMap::new();
    for c in &cols {
        *name_count.entry(c.name.as_str()).or_default() += 1;
    }
    let key_of: HashMap<&str, &str> = cols
        .iter()
        .map(|c| {
            let unique = name_count[c.name.as_str()] == 1 && !known.contains(c.name.as_str()) || c.name == c.id;
            (c.id.as_str(), if unique { c.name.as_str() } else { c.id.as_str() })
        })
        .collect();

    let mut out = String::new();
    let mut head: Vec<(&str, Value)> = vec![("hnotesdb", json!(FORMAT)), ("meta", Value::Object(meta.into_iter().collect()))];
    if !extra.is_empty() {
        head.push(("extra_columns", json!(extra)));
    }
    out.push_str(&ordered(&head));
    out.push('\n');
    for c in &cols {
        let mut line: Vec<(&str, Value)> = vec![("column", json!(c.id)), ("name", json!(c.name)), ("type", json!(c.kind))];
        if let Some(raw) = &c.options {
            match serde_json::from_str::<Value>(raw) {
                Ok(v) if serde_json::to_string(&v).ok().as_deref() == Some(raw.as_str()) => line.push(("options", v)),
                _ => line.push(("options_raw", json!(raw))),
            }
        }
        line.push(("position", json!(c.position)));
        out.push_str(&ordered(&line));
        out.push('\n');
    }

    let mut stmt = conn.prepare("SELECT * FROM data ORDER BY _row_id").map_err(q)?;
    let names: Vec<String> = (0..stmt.column_count()).map(|i| stmt.column_name(i).unwrap_or("").to_string()).collect();
    let mut rows = stmt.query([]).map_err(q)?;
    // Fields in column order, then extra columns.
    let order: Vec<&str> = cols.iter().map(|c| c.id.as_str()).chain(extra.iter().map(|s| s.as_str())).collect();
    while let Some(r) = rows.next().map_err(q)? {
        let mut values: HashMap<&str, Value> = HashMap::new();
        for (i, n) in names.iter().enumerate() {
            values.insert(n.as_str(), to_json(r.get_ref(i).map_err(q)?));
        }
        let mut fields: Vec<(&str, Value)> = Vec::new();
        for id in &order {
            if let Some(v) = values.remove(id) {
                if !v.is_null() {
                    fields.push((key_of.get(id).copied().unwrap_or(id), v));
                }
            }
        }
        let line = format!(
            "{{\"row\":{},\"position\":{},\"created\":{},\"updated\":{},\"fields\":{}}}",
            values.remove("_row_id").unwrap_or(Value::Null),
            values.remove("_position").unwrap_or(Value::Null),
            values.remove("_created_at").unwrap_or(Value::Null),
            values.remove("_updated_at").unwrap_or(Value::Null),
            ordered(&fields),
        );
        out.push_str(&line);
        out.push('\n');
    }
    Ok(out)
}

/// Build a database at `db` from `text`, replacing what is there.
pub fn from_text(text: &str, db: &Path) -> io::Result<()> {
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let head: Value = serde_json::from_str(lines.next().ok_or_else(|| invalid("empty database text"))?)
        .map_err(|e| invalid(format!("bad first line: {e}")))?;
    if head.get("hnotesdb").and_then(Value::as_u64) != Some(FORMAT) {
        return Err(invalid("not an hnotesdb text file (or a newer format)"));
    }
    let mut cols: Vec<Map<String, Value>> = Vec::new();
    let mut rows: Vec<Map<String, Value>> = Vec::new();
    for (n, l) in lines.enumerate() {
        let v: Value = serde_json::from_str(l).map_err(|e| invalid(format!("line {}: {e}", n + 2)))?;
        let Value::Object(o) = v else { return Err(invalid(format!("line {}: not an object", n + 2))) };
        if o.contains_key("column") {
            cols.push(o);
        } else if o.contains_key("row") {
            rows.push(o);
        } else {
            return Err(invalid(format!("line {}: neither a column nor a row", n + 2)));
        }
    }

    let tmp = {
        let mut s = db.as_os_str().to_os_string();
        s.push(".rebuild");
        PathBuf::from(s)
    };
    let side = |p: &Path, suffix: &str| {
        let mut s = p.as_os_str().to_os_string();
        s.push(suffix);
        PathBuf::from(s)
    };
    for p in [tmp.clone(), side(&tmp, "-wal"), side(&tmp, "-shm")] {
        let _ = std::fs::remove_file(p);
    }
    let build = || -> io::Result<()> {
        let mut conn = open_db(&tmp)?;
        let q = |e| rusqlite_to_io(e);
        let tx = conn.transaction().map_err(q)?;
        if let Some(Value::Object(meta)) = head.get("meta") {
            for (k, v) in meta {
                let value = match v {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                tx.execute("INSERT OR REPLACE INTO _hnotesdb_meta (key, value) VALUES (?, ?)", params![k, value])
                    .map_err(q)?;
            }
        }
        let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
        let mut ids: HashSet<String> = HashSet::new();
        for c in &cols {
            let id = c["column"].as_str().ok_or_else(|| invalid("a column has no id"))?.to_string();
            let name = c.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            let kind = c.get("type").and_then(Value::as_str).unwrap_or("text").to_string();
            let options = match (c.get("options"), c.get("options_raw")) {
                (_, Some(Value::String(raw))) => Some(raw.clone()),
                (Some(v), _) if !v.is_null() => Some(v.to_string()),
                _ => None,
            };
            let position = c.get("position").and_then(Value::as_i64).unwrap_or(0);
            tx.execute(
                "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?, ?, ?, ?, ?)",
                params![id, name, kind, options, position],
            )
            .map_err(q)?;
            let affinity = column_type_from_str(&kind).map(|t| t.sqlite_affinity()).unwrap_or("TEXT");
            tx.execute(&format!("ALTER TABLE data ADD COLUMN {} {}", quote_ident(&id), affinity), []).map_err(q)?;
            by_name.entry(name).or_default().push(id.clone());
            ids.insert(id);
        }
        if let Some(Value::Array(extra)) = head.get("extra_columns") {
            for e in extra.iter().filter_map(Value::as_str) {
                if !ids.contains(e) {
                    tx.execute(&format!("ALTER TABLE data ADD COLUMN {}", quote_ident(e)), []).map_err(q)?;
                    ids.insert(e.to_string());
                }
            }
        }
        for r in &rows {
            let mut names = vec!["_row_id".to_string(), "_created_at".into(), "_updated_at".into(), "_position".into()];
            let mut values = vec![
                to_sql(r.get("row").unwrap_or(&Value::Null))?,
                to_sql(r.get("created").unwrap_or(&json!("")))?,
                to_sql(r.get("updated").unwrap_or(&json!("")))?,
                to_sql(r.get("position").unwrap_or(&json!(0)))?,
            ];
            if let Some(Value::Object(fields)) = r.get("fields") {
                for (k, v) in fields {
                    let id = match by_name.get(k) {
                        Some(list) if list.len() == 1 => list[0].clone(),
                        _ if ids.contains(k) => k.clone(),
                        _ => return Err(invalid(format!("row {}: no column \"{k}\"", r["row"]))),
                    };
                    names.push(id);
                    values.push(to_sql(v)?);
                }
            }
            let cols_sql: Vec<String> = names.iter().map(|n| quote_ident(n)).collect();
            let marks = vec!["?"; names.len()].join(", ");
            tx.execute(
                &format!("INSERT INTO data ({}) VALUES ({marks})", cols_sql.join(", ")),
                rusqlite::params_from_iter(values.iter()),
            )
            .map_err(q)?;
        }
        tx.execute(
            "INSERT OR REPLACE INTO _hnotesdb_meta (key, value) VALUES (?, ?)",
            params![HASH_KEY, hash(text.as_bytes())],
        )
        .map_err(q)?;
        tx.commit().map_err(q)?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").map_err(q)?;
        Ok(())
    };
    if let Err(e) = build() {
        for p in [tmp.clone(), side(&tmp, "-wal"), side(&tmp, "-shm")] {
            let _ = std::fs::remove_file(p);
        }
        return Err(e);
    }
    for p in [side(db, "-wal"), side(db, "-shm"), side(&tmp, "-wal"), side(&tmp, "-shm")] {
        let _ = std::fs::remove_file(p);
    }
    std::fs::rename(&tmp, db)
}

fn recorded_hash(db: &Path) -> Option<String> {
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    conn.query_row("SELECT value FROM _hnotesdb_meta WHERE key = ?", [HASH_KEY], |r| r.get::<_, String>(0)).ok()
}

/// Write `db`'s twin if its text changed. Returns whether it was written.
pub fn export(db: &Path) -> io::Result<bool> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let text = to_text(db)?;
    let twin = twin_path(db);
    let h = hash(text.as_bytes());
    let changed = std::fs::read(&twin).map(|old| old != text.as_bytes()).unwrap_or(true);
    if changed {
        crate::storage::helpers::atomic_write_bytes(&twin, text.as_bytes())?;
    }
    if recorded_hash(db).as_deref() != Some(h.as_str()) {
        let conn = open_db(db)?;
        super::storage::upsert_meta(&conn, HASH_KEY, &h).map_err(rusqlite_to_io)?;
    }
    Ok(changed)
}

/// After a save through `databases::storage`: refresh the twin in a git
/// workspace. A failure is logged; the save itself stands.
pub fn after_write(root: &Path, db: &Path) {
    if is_git_workspace(root) {
        if let Err(e) = export(db) {
            tracing::warn!(db = %db.display(), error = %e, "§78 database text export failed");
        }
    }
}

/// User files under `root` ending in `suffix`, skipping dot-folders.
fn collect(dir: &Path, suffix: &str, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let p = e.path();
        if p.is_dir() {
            collect(&p, suffix, out);
        } else if name.ends_with(suffix) {
            out.push(p);
        }
    }
}

/// Export every user database's twin, and remove the older `.hnotesdb.sql`
/// dump beside each one exported. Per-file failures are logged and skipped.
pub fn export_all(root: &Path) -> io::Result<usize> {
    let mut dbs = Vec::new();
    collect(root, super::HNOTESDB_EXT, &mut dbs);
    let mut written = 0;
    for db in dbs {
        match export(&db) {
            Ok(changed) => {
                written += usize::from(changed);
                let mut legacy = db.as_os_str().to_os_string();
                legacy.push(".sql");
                let _ = std::fs::remove_file(PathBuf::from(legacy));
            }
            Err(e) => tracing::warn!(db = %db.display(), error = %e, "§78 database text export failed; skipping"),
        }
    }
    Ok(written)
}

/// Rebuild one database from its twin if the twin's text isn't what the
/// database was last matched with (or the database is missing).
pub fn sync_one(twin: &Path) -> io::Result<bool> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let db = PathBuf::from(twin.as_os_str().to_string_lossy().trim_end_matches(TWIN_SUFFIX));
    let text = std::fs::read_to_string(twin)?;
    if db.is_file() && recorded_hash(&db).as_deref() == Some(hash(text.as_bytes()).as_str()) {
        return Ok(false);
    }
    from_text(&text, &db)?;
    Ok(true)
}

/// Rebuild every database whose twin changed under `root`. Per-file failures
/// are logged and leave that database as it was. Returns how many were rebuilt.
pub fn sync_from_text(root: &Path) -> usize {
    let mut twins = Vec::new();
    collect(root, &format!("{}{TWIN_SUFFIX}", super::HNOTESDB_EXT), &mut twins);
    let mut rebuilt = 0;
    for t in twins {
        match sync_one(&t) {
            Ok(true) => rebuilt += 1,
            Ok(false) => {}
            Err(e) => tracing::warn!(twin = %t.display(), error = %e, "§78 rebuilding a database from its text failed; left as it was"),
        }
    }
    rebuilt
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::databases::storage::{create_database_with_columns, create_row, get_database, update_row};
    use crate::databases::{ColumnDef, ColumnType};

    fn ws() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir(d.path().join(".git")).unwrap();
        d
    }

    fn col(id: &str, name: &str, t: ColumnType, opts: &[&str]) -> ColumnDef {
        ColumnDef { id: id.into(), name: name.into(), column_type: t, options: opts.iter().map(|s| s.to_string()).collect() }
    }

    fn task_db(root: &Path) -> String {
        let cols = vec![
            col("col_t", "Task", ColumnType::Text, &[]),
            col("col_s", "Status", ColumnType::Select, &["To Do", "Done"]),
            col("col_n", "Hours", ColumnType::Number, &[]),
            col("col_x", "Status", ColumnType::Text, &[]),
        ];
        let (_, p) = create_database_with_columns(root, "Task", Some("Lamp"), Some(cols)).unwrap();
        for (t, s, h) in [("Wire it", "To Do", json!(1.5)), ("Buy shade", "Done", json!(2))] {
            let mut f = Map::new();
            f.insert("col_t".into(), json!(t));
            f.insert("col_s".into(), json!(s));
            f.insert("col_n".into(), h);
            create_row(root, &p, Some(f)).unwrap();
        }
        p
    }

    #[test]
    fn saves_write_a_readable_twin() {
        let d = ws();
        let p = task_db(d.path());
        let twin = std::fs::read_to_string(d.path().join("Lamp/task.hnotesdb.jsonl")).unwrap();
        let lines: Vec<&str> = twin.lines().collect();
        assert_eq!(lines.len(), 1 + 4 + 2, "{twin}");
        assert!(lines[0].starts_with(r#"{"hnotesdb":1,"meta":{"#) && lines[0].contains(r#""name":"Task""#));
        assert!(!twin.contains(HASH_KEY));
        assert_eq!(lines[2], r#"{"column":"col_s","name":"Status","type":"select","options":["To Do","Done"],"position":1}"#);
        // Unique names are the keys; the two "Status" columns fall back to their ids.
        let wire = lines.iter().find(|l| l.contains("Wire it")).unwrap();
        assert!(wire.contains(r#""fields":{"Task":"Wire it","col_s":"To Do","Hours":1.5,"col_x":""}"#), "{wire}");

        // An edit rewrites it.
        let db = get_database(d.path(), &p).unwrap();
        let row = db.rows.iter().find(|r| r.fields["col_t"] == json!("Wire it")).unwrap();
        let mut f = Map::new();
        f.insert("col_s".into(), json!("Done"));
        update_row(d.path(), &p, &row.id, f).unwrap();
        let twin2 = std::fs::read_to_string(d.path().join("Lamp/task.hnotesdb.jsonl")).unwrap();
        assert!(twin2.contains(r#""fields":{"Task":"Wire it","col_s":"Done","Hours":1.5,"col_x":""}"#));
    }

    #[test]
    fn no_twin_outside_git() {
        let d = tempfile::tempdir().unwrap();
        task_db(d.path());
        assert!(!d.path().join("Lamp/task.hnotesdb.jsonl").exists());
    }

    #[test]
    fn rebuild_gives_back_the_same_database() {
        let d = ws();
        let p = task_db(d.path());
        let db_file = d.path().join("Lamp/task.hnotesdb");
        let before = get_database(d.path(), &p).unwrap();
        let text = to_text(&db_file).unwrap();
        // Fresh clone: only the text.
        std::fs::remove_file(&db_file).unwrap();
        assert_eq!(sync_from_text(d.path()), 1);
        let after = get_database(d.path(), &p).unwrap();
        assert_eq!(serde_json::to_value(&before).unwrap(), serde_json::to_value(&after).unwrap());
        assert_eq!(to_text(&db_file).unwrap(), text);
        // Nothing changed: nothing rebuilt.
        assert_eq!(sync_from_text(d.path()), 0);
    }

    #[test]
    fn a_changed_twin_wins_and_a_broken_one_is_ignored() {
        let d = ws();
        let p = task_db(d.path());
        let twin = d.path().join("Lamp/task.hnotesdb.jsonl");
        // A pull changed a row.
        let text = std::fs::read_to_string(&twin).unwrap().replace("Buy shade", "Buy brass shade");
        std::fs::write(&twin, &text).unwrap();
        assert_eq!(sync_from_text(d.path()), 1);
        let db = get_database(d.path(), &p).unwrap();
        assert!(db.rows.iter().any(|r| r.fields["col_t"] == json!("Buy brass shade")));

        // A broken twin leaves the database alone.
        std::fs::write(&twin, "<<<<<<< HEAD\n").unwrap();
        assert_eq!(sync_from_text(d.path()), 0);
        assert_eq!(get_database(d.path(), &p).unwrap().rows.len(), 2);
    }

    #[test]
    fn export_all_replaces_sql_dumps() {
        let d = ws();
        task_db(d.path());
        std::fs::remove_file(d.path().join("Lamp/task.hnotesdb.jsonl")).unwrap();
        std::fs::write(d.path().join("Lamp/task.hnotesdb.sql"), "old dump").unwrap();
        assert_eq!(export_all(d.path()).unwrap(), 1);
        assert!(d.path().join("Lamp/task.hnotesdb.jsonl").exists());
        assert!(!d.path().join("Lamp/task.hnotesdb.sql").exists());
        assert_eq!(export_all(d.path()).unwrap(), 0);
    }
}

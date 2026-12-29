//! Tasks stored in databases (§71).
//!
//! A database is a *task database* when it has a status column whose options
//! include a done option. No setup: the rule matches the kanban view, which
//! groups by the first select column unless told otherwise.
//!
//! - Status column: the select column named `Status` (any case), else the
//!   first select column.
//! - Done options: `done`, `complete`, `completed`, `finished`, `cancelled`,
//!   `canceled`, `won't do` (any case, trimmed).
//! - Title: the text column named `Task`/`Name`/`Title`, else the first text
//!   column.
//! - Due date: the first date column, if any.
//! - A row is open when its status is not a done option; rows with no status
//!   are open (the kanban shows them as Uncategorized).
//! - Rows with an empty title are not tasks (blank rows left in the table or
//!   kanban) and are skipped. A database with no title column has no tasks.
//! - The user can say that a database's rows aren't tasks (`schema.tasks`).
//!
//! Reading: callers pass a connection from `open_db_readonly`.
//! Ticking: [`set_row_done`] sets a row's status to the done option (or back
//! to an open one), for Today's checkboxes and the MCP `set_task_done` tool.

use std::io;

use rusqlite::Connection;

use super::sqlite::{quote_ident, rusqlite_to_io};
use super::storage::{read_columns, read_tasks_setting};
use super::{ColumnDef, ColumnType, DatabaseSchema};

const DONE_OPTIONS: &[&str] = &["done", "complete", "completed", "finished", "cancelled", "canceled", "won't do"];
const TITLE_NAMES: &[&str] = &["task", "name", "title"];

/// Which columns of a task database hold what.
#[derive(Debug, Clone, PartialEq)]
pub struct TaskColumns {
    pub status: String,
    pub title: Option<String>,
    pub due: Option<String>,
}

/// One row of a task database.
#[derive(Debug, Clone, PartialEq)]
pub struct TaskRow {
    pub row_id: String,
    pub title: String,
    /// Status as stored; `None` when the cell is empty.
    pub status: Option<String>,
    /// The due-date cell as stored (ISO `YYYY-MM-DD`), when set.
    pub due: Option<String>,
    /// The row's `_updated_at` (RFC 3339).
    pub updated_at: String,
    pub done: bool,
}

/// Whether a status value counts as done.
pub fn is_done_option(value: &str) -> bool {
    let v = value.trim().to_lowercase();
    DONE_OPTIONS.contains(&v.as_str())
}

/// Apply the detection rule to a database's columns. `None` = not a task database.
pub fn detect(columns: &[ColumnDef]) -> Option<TaskColumns> {
    let selects: Vec<&ColumnDef> = columns.iter().filter(|c| c.column_type == ColumnType::Select).collect();
    let status = selects
        .iter()
        .find(|c| c.name.trim().eq_ignore_ascii_case("status"))
        .or_else(|| selects.first())?;
    if !status.options.iter().any(|o| is_done_option(o)) {
        return None;
    }
    let texts: Vec<&ColumnDef> = columns.iter().filter(|c| c.column_type == ColumnType::Text).collect();
    let title = texts
        .iter()
        .find(|c| TITLE_NAMES.iter().any(|n| c.name.trim().eq_ignore_ascii_case(n)))
        .or_else(|| texts.first())
        .map(|c| c.id.clone());
    let due = columns.iter().find(|c| c.column_type == ColumnType::Date).map(|c| c.id.clone());
    Some(TaskColumns { status: status.id.clone(), title, due })
}

/// [`detect`], unless the user turned tasks off for this database.
pub fn columns_of(schema: &DatabaseSchema) -> Option<TaskColumns> {
    schema.tasks.then(|| detect(&schema.columns)).flatten()
}

/// The option a ticked task gets: `Done` if there is one, else the first done option.
pub fn done_option(col: &ColumnDef) -> Option<String> {
    col.options
        .iter()
        .find(|o| o.trim().eq_ignore_ascii_case("done"))
        .or_else(|| col.options.iter().find(|o| is_done_option(o)))
        .cloned()
}

/// The option an un-ticked task gets: the first one that isn't done.
pub fn first_open_option(col: &ColumnDef) -> Option<String> {
    col.options.iter().find(|o| !is_done_option(o)).cloned()
}

/// What [`set_row_done`] changed.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct StatusChange {
    pub status: String,
    /// The status before, `None` when the cell was empty.
    pub previous: Option<String>,
}

/// Tick a task-database row done (`done`), or open it again. `status`, when
/// given, is set instead (any option of the status column, e.g. to undo a
/// tick back to "In Progress").
///
/// # Errors
/// `InvalidInput` when the database isn't a task database, the status column
/// has no fitting option or `status` isn't one; `NotFound` for a missing row
/// or database.
pub fn set_row_done(
    root: &std::path::Path,
    db_path: &str,
    row_id: &str,
    done: bool,
    status: Option<&str>,
) -> io::Result<StatusChange> {
    let invalid = |m: String| io::Error::new(io::ErrorKind::InvalidInput, m);
    let db = super::storage::get_database(root, db_path)?;
    let cols = columns_of(&db.schema)
        .ok_or_else(|| invalid("Not a task database (it needs a Status column with a Done option)".into()))?;
    let col = db.schema.columns.iter().find(|c| c.id == cols.status).expect("detected column exists");
    let row = db
        .rows
        .iter()
        .find(|r| r.id == row_id)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "No such row"))?;
    let previous = row.fields.get(&col.id).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string);
    let value = match status {
        Some(s) => col
            .options
            .iter()
            .find(|o| o.eq_ignore_ascii_case(s.trim()))
            .cloned()
            .ok_or_else(|| invalid(format!("\"{s}\" isn't an option of {}", col.name)))?,
        None if done => done_option(col).ok_or_else(|| invalid("The status column has no done option".into()))?,
        None => first_open_option(col).ok_or_else(|| invalid("The status column has no open option".into()))?,
    };
    let mut fields = serde_json::Map::new();
    fields.insert(col.id.clone(), serde_json::Value::String(value.clone()));
    super::storage::update_row(root, db_path, row_id, fields)?;
    Ok(StatusChange { status: value, previous })
}

/// Every titled row of `conn`'s database as a task, or `None` when it is not a
/// task database. Rows with an empty title are skipped.
///
/// # Errors
/// SQLite errors reading the columns or rows.
pub fn read_task_rows(conn: &Connection) -> io::Result<Option<Vec<TaskRow>>> {
    if !read_tasks_setting(conn)? {
        return Ok(None);
    }
    let Some(cols) = detect(&read_columns(conn)?) else {
        return Ok(None);
    };
    let text_or_null = |id: &Option<String>| id.as_deref().map_or_else(|| "NULL".to_string(), quote_ident);
    let sql = format!(
        "SELECT _row_id, {title}, {status}, {due}, _updated_at FROM data ORDER BY _position, _row_id",
        title = text_or_null(&cols.title),
        status = quote_ident(&cols.status),
        due = text_or_null(&cols.due),
    );
    let mut stmt = conn.prepare(&sql).map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map([], |r| {
            let non_empty = |s: Option<String>| s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            let status = non_empty(r.get::<_, Option<String>>(2)?);
            Ok(TaskRow {
                row_id: r.get(0)?,
                title: non_empty(r.get::<_, Option<String>>(1)?).unwrap_or_default(),
                done: status.as_deref().is_some_and(is_done_option),
                status,
                due: non_empty(r.get::<_, Option<String>>(3)?),
                updated_at: r.get(4)?,
            })
        })
        .map_err(rusqlite_to_io)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(rusqlite_to_io)?;
    Ok(Some(rows.into_iter().filter(|r| !r.title.is_empty()).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::databases::sqlite::open_db;

    fn col(id: &str, name: &str, t: ColumnType, options: &[&str]) -> ColumnDef {
        ColumnDef {
            id: id.into(),
            name: name.into(),
            column_type: t,
            options: options.iter().map(|s| s.to_string()).collect(),
        }
    }

    fn task_columns() -> Vec<ColumnDef> {
        vec![
            col("col_t", "Task", ColumnType::Text, &[]),
            col("col_s", "Status", ColumnType::Select, &["To Do", "In Progress", "Done"]),
            col("col_d", "Desc", ColumnType::Text, &[]),
            col("col_due", "Due Date", ColumnType::Date, &[]),
        ]
    }

    #[test]
    fn detects_the_usual_task_database() {
        assert_eq!(
            detect(&task_columns()),
            Some(TaskColumns { status: "col_s".into(), title: Some("col_t".into()), due: Some("col_due".into()) })
        );
    }

    #[test]
    fn falls_back_to_the_first_select_and_text_columns() {
        let cols = vec![
            col("col_a", "Summary", ColumnType::Text, &[]),
            col("col_x", "Priority", ColumnType::Select, &["Low", "Completed"]),
            col("col_y", "Other", ColumnType::Select, &["Done"]),
        ];
        let d = detect(&cols).unwrap();
        assert_eq!((d.status.as_str(), d.title.as_deref(), d.due), ("col_x", Some("col_a"), None));
    }

    #[test]
    fn prefers_a_column_named_status_in_any_case() {
        let cols = vec![
            col("col_x", "Select", ColumnType::Select, &["A", "Done"]),
            col("col_s", " STATUS ", ColumnType::Select, &["todo", " finished "]),
        ];
        assert_eq!(detect(&cols).unwrap().status, "col_s");
    }

    #[test]
    fn needs_a_done_option() {
        let cols = vec![col("col_s", "Status", ColumnType::Select, &["Open", "Closed"])];
        assert_eq!(detect(&cols), None);
        assert_eq!(detect(&[col("col_t", "Task", ColumnType::Text, &[])]), None);
        // A multi-select is not a status column.
        assert_eq!(detect(&[col("col_m", "Status", ColumnType::MultiSelect, &["Done"])]), None);
    }

    #[test]
    fn reads_rows_with_done_flags() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Task.hnotesdb");
        let conn = open_db(&path).unwrap();
        for (i, c) in task_columns().iter().enumerate() {
            conn.execute(
                "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![c.id, c.name, c.column_type.storage_name(), serde_json::to_string(&c.options).unwrap(), i as i64],
            )
            .unwrap();
            conn.execute(&format!("ALTER TABLE data ADD COLUMN {} TEXT", quote_ident(&c.id)), []).unwrap();
        }
        let rows = [
            ("r1", Some("Cut panels"), Some("Done"), Some("2026-10-01")),
            ("r2", Some("Glue up"), Some("In Progress"), Some("2026-10-24")),
            ("r3", Some("Finish"), None, None),
            ("r4", None, Some(" "), None),
            // Blank rows (no title) are not tasks, whatever their status.
            ("r5", Some("  "), Some("To Do"), None),
            ("r6", None, Some("To Do"), Some("2026-10-24")),
        ];
        for (i, (id, t, s, d)) in rows.iter().enumerate() {
            conn.execute(
                "INSERT INTO data (_row_id, _created_at, _updated_at, _position, col_t, col_s, col_due) VALUES (?1, 'c', 'u', ?2, ?3, ?4, ?5)",
                rusqlite::params![id, i as i64, t, s, d],
            )
            .unwrap();
        }
        let got = read_task_rows(&conn).unwrap().unwrap();
        let summary: Vec<_> = got
            .iter()
            .map(|r| (r.row_id.as_str(), r.title.as_str(), r.status.as_deref(), r.due.as_deref(), r.done))
            .collect();
        assert_eq!(
            summary,
            [
                ("r1", "Cut panels", Some("Done"), Some("2026-10-01"), true),
                ("r2", "Glue up", Some("In Progress"), Some("2026-10-24"), false),
                ("r3", "Finish", None, None, false),
            ]
        );
    }

    #[test]
    fn rows_are_not_tasks_when_the_user_says_so() {
        use crate::databases::storage::{create_database_with_columns, create_row, get_database, write_database_atomic};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = create_database_with_columns(root, "Orders", None, Some(task_columns())).unwrap().1;
        create_row(root, &path, Some(serde_json::Map::from_iter([("col_t".to_string(), "Screws".into())]))).unwrap();
        let read = || read_task_rows(&open_db(&root.join("orders.hnotesdb")).unwrap()).unwrap();
        assert_eq!(read().unwrap().len(), 1);

        for on in [false, true] {
            let mut db = get_database(root, &path).unwrap();
            db.schema.tasks = on;
            write_database_atomic(root, &path, &db).unwrap();
            let db = get_database(root, &path).unwrap();
            assert_eq!(db.schema.tasks, on);
            assert_eq!(columns_of(&db.schema).is_some(), on);
            assert_eq!(read().is_some(), on);
        }
    }

    #[test]
    fn a_plain_database_is_not_read() {
        let dir = tempfile::tempdir().unwrap();
        let conn = open_db(&dir.path().join("Parts.hnotesdb")).unwrap();
        assert_eq!(read_task_rows(&conn).unwrap(), None);
    }
}

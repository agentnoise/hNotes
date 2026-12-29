//! §72 phase 2 — MCP write tools.
//!
//! Only listed and callable when the API key has `write` (or `admin`). They
//! add and change; nothing here moves, renames or deletes for good.
//! `move_to_trash` takes one file at a time, never a folder, and only the
//! user can empty the trash. Database tools
//! create databases and add columns and select options, never remove or
//! rename them.
//!
//! Notes are written through the same `notes::create_note` /
//! `notes::update_note` handlers as the app, so the tag, search, task and
//! embedding indexes and plugin events all follow. Every edit of an existing
//! note reads it, changes the text, and writes back with `expected_modified`:
//! a note that changed in between (the user typing in the app) is refused
//! instead of overwritten, and the app's own next save of a note an AI changed
//! gets its usual conflict prompt. Database rows go through the same storage
//! functions as the row endpoints.

use axum::extract::{Path, Query, State};
use axum::Json;
use serde_json::{json, Map, Value};

use super::{err_text, opt_str, req_str, tool, visible_path};
use crate::api::helpers::WorkspaceQuery;
use crate::api::state::{blocking, AppState};
use crate::databases::task_rows;
use crate::mdtext::append_text;
use crate::databases::{ColumnDef, ColumnType, HnotesDatabase};

pub const WRITE_TOOLS: &[&str] = &[
    "create_note",
    "append_to_note",
    "edit_note",
    "add_task",
    "set_task_done",
    "add_database_row",
    "update_database_row",
    "delete_database_rows",
    "create_database",
    "add_database_column",
    "add_select_options",
    "log_to_project",
    "move_to_trash",
];

/// Rows `delete_database_rows` takes in one call.
const MAX_DELETED_ROWS: usize = 50;

/// Column types a tool may ask for.
const COLUMN_TYPES: &[&str] = &["text", "number", "select", "multi_select", "date", "checkbox", "url", "note_link"];

fn annotated(mut t: Value, destructive: bool, idempotent: bool) -> Value {
    t["annotations"]["readOnlyHint"] = json!(false);
    t["annotations"]["destructiveHint"] = json!(destructive);
    t["annotations"]["idempotentHint"] = json!(idempotent);
    t
}

const HEADING_DESC: &str = "Optional. Add at the end of the section under this heading (text of the heading, without '#') instead of the end of the note.";

pub fn tool_list() -> Vec<Value> {
    vec![
        annotated(
            tool(
                "create_note",
                "Create a note",
                "Create a new markdown note. Folders in the path are created as needed. Fails if the note exists \
                 (use append_to_note or edit_note to change it). '.md' is added when the path has no extension.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "e.g. 'Projects/Lamp/Wiring.md'" },
                        "content": { "type": "string", "description": "Markdown; may start with YAML frontmatter" },
                    },
                    "required": ["path", "content"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "append_to_note",
                "Append to a note",
                "Add markdown to the end of an existing note, or to the end of one of its sections.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "text": { "type": "string", "description": "Markdown to add" },
                        "under_heading": { "type": "string", "description": HEADING_DESC },
                    },
                    "required": ["path", "text"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "edit_note",
                "Edit a note",
                "Replace one exact piece of a note's text (frontmatter included) with new text. old_text must occur \
                 exactly once; read the note first and copy it exactly. An empty new_text deletes old_text.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "old_text": { "type": "string" },
                        "new_text": { "type": "string" },
                    },
                    "required": ["path", "old_text", "new_text"],
                }),
            ),
            true,
            false,
        ),
        annotated(
            tool(
                "add_task",
                "Add a task",
                "Add an open task. For a note, adds a '- [ ]' checkbox line. For a task database (.hnotesdb with a \
                 Status column), adds a row with the first not-done status, or 'status' if given, and an optional \
                 due date.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "A note or a task database" },
                        "text": { "type": "string", "description": "The task, one line" },
                        "under_heading": { "type": "string", "description": format!("Notes only. {HEADING_DESC}") },
                        "due": { "type": "string", "description": "Databases only. YYYY-MM-DD" },
                        "status": { "type": "string", "description": "Databases only. One of the Status options" },
                    },
                    "required": ["path", "text"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "set_task_done",
                "Mark a task done",
                "Tick a task done (or, with done=false, open it again). For a note give line_number; for a task \
                 database give row_id. Both come from open_tasks and query.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "line_number": { "type": "integer", "minimum": 1, "description": "Notes: 1-based line of the checkbox" },
                        "row_id": { "type": "string", "description": "Task databases: the row's id" },
                        "done": { "type": "boolean", "description": "Default true" },
                    },
                    "required": ["path"],
                }),
            ),
            false,
            true,
        ),
        annotated(
            tool(
                "add_database_row",
                "Add a database row",
                "Add a row to a database. 'fields' maps column names to values: text, number, true/false for \
                 checkboxes, YYYY-MM-DD for dates, one option for select, a list of options for multi-select. \
                 read_database lists the columns and options.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "fields": { "type": "object", "description": "Column name → value" },
                    },
                    "required": ["path", "fields"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "update_database_row",
                "Update a database row",
                "Change cells in one database row. 'fields' maps column names to new values (null clears a cell); \
                 other cells are left as they are.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "row_id": { "type": "string" },
                        "fields": { "type": "object", "description": "Column name → value" },
                    },
                    "required": ["path", "row_id", "fields"],
                }),
            ),
            true,
            true,
        ),
        annotated(
            tool(
                "delete_database_rows",
                "Delete database rows",
                "Delete rows from a database for good: they don't go to the trash, and the user can't undo it. Only \
                 do this when the user asked for these rows to be deleted. Read them first (read_database) for \
                 their row ids. If one id doesn't exist, nothing is deleted. Returns the deleted rows: tell the \
                 user which they were.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "row_ids": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": MAX_DELETED_ROWS },
                    },
                    "required": ["path", "row_ids"],
                }),
            ),
            true,
            false,
        ),
        annotated(
            tool(
                "create_database",
                "Create a database",
                "Create a database (.hnotesdb table) in a folder. Give its columns, or preset 'tasks' for a project \
                 task database (Task, Status To Do / In Progress / Done, Description, Due Date) that Today and \
                 open_tasks pick up; columns given with the preset are added after its own. The file name is the \
                 name in lowercase ('Task' → task.hnotesdb). Fails if that file exists.",
                json!({
                    "type": "object",
                    "properties": {
                        "folder": { "type": "string", "description": "Folder for the database, e.g. 'Projects/Active/Lamp'; empty for the top level. Created if missing." },
                        "name": { "type": "string", "description": "Database name, e.g. 'Task' or 'Parts'" },
                        "preset": { "type": "string", "enum": ["tasks"] },
                        "columns": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "name": { "type": "string" },
                                    "type": { "type": "string", "enum": COLUMN_TYPES },
                                    "options": { "type": "array", "items": { "type": "string" }, "description": "For select and multi_select" },
                                },
                                "required": ["name", "type"],
                            },
                        },
                    },
                    "required": ["name"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "add_database_column",
                "Add a database column",
                "Add a column to the end of a database. Existing rows leave it empty.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "e.g. 'Projects/Active/Lamp/task.hnotesdb'" },
                        "name": { "type": "string" },
                        "type": { "type": "string", "enum": COLUMN_TYPES },
                        "options": { "type": "array", "items": { "type": "string" }, "description": "For select and multi_select" },
                    },
                    "required": ["path", "name", "type"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "add_select_options",
                "Add select options",
                "Add options to a select or multi-select column, after its existing ones. Options it already has are skipped.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "column": { "type": "string", "description": "Column name" },
                        "options": { "type": "array", "items": { "type": "string" } },
                    },
                    "required": ["path", "column", "options"],
                }),
            ),
            false,
            true,
        ),
        annotated(
            tool(
                "log_to_project",
                "Log to a project",
                "Add a dated entry to a project's build log: the text goes under a '## YYYY-MM-DD' heading in \
                 '<project>/Log.md' (created on first use, days kept in date order). When that day has a daily \
                 note, the entry links to it and the daily note gets a line linking to the entry.",
                json!({
                    "type": "object",
                    "properties": {
                        "project": { "type": "string", "description": "A project's folder name (e.g. 'Lamp', looked up in the Today page's projects folder) or its folder path" },
                        "text": { "type": "string", "description": "Markdown to log" },
                        "date": { "type": "string", "description": "YYYY-MM-DD; default today" },
                    },
                    "required": ["project", "text"],
                }),
            ),
            false,
            false,
        ),
        annotated(
            tool(
                "move_to_trash",
                "Move to trash",
                "Delete one file (a note, database, whiteboard, handwritten note or PDF) by moving it to the trash. \
                 The user can restore it from Trash in hnotes; you can't. Only do this when the user asked for \
                 that file to be deleted or replaced. Folders are refused. Give the full path with its extension.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "e.g. 'Projects/Lamp/Old wiring.md'" },
                    },
                    "required": ["path"],
                }),
            ),
            true,
            false,
        ),
    ]
}

pub async fn call(state: &AppState, root: &str, name: &str, args: &Value) -> Result<Value, String> {
    let root = Some(root.to_string());
    match name {
        "create_note" => {
            let path = note_path(&req_str(args, "path")?, true)?;
            let content = args.get("content").and_then(Value::as_str).unwrap_or("").to_string();
            let (_, Json(resp)) = crate::api::notes::create_note(
                State(state.clone()),
                Query(WorkspaceQuery { root }),
                Json(crate::api::notes::CreateNoteRequest { path, content: Some(content), is_folder: false }),
            )
            .await
            .map_err(err_text)?;
            Ok(json!({ "path": resp.path, "created": true }))
        }
        "append_to_note" => {
            let path = note_path(&req_str(args, "path")?, false)?;
            let text = req_str(args, "text")?;
            let heading = opt_str(args, "under_heading").filter(|h| !h.is_empty());
            edit(state, &root, &path, |c| append_text(c, &text, heading.as_deref())).await
        }
        "edit_note" => {
            let path = note_path(&req_str(args, "path")?, false)?;
            let old = args.get("old_text").and_then(Value::as_str).unwrap_or("");
            let new = args.get("new_text").and_then(Value::as_str).unwrap_or("");
            if old.is_empty() {
                return Err("Missing required argument: old_text".into());
            }
            edit(state, &root, &path, |c| replace_once(c, old, new)).await
        }
        "add_task" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let text = single_line(&req_str(args, "text")?);
            if is_database(&path) {
                let db = load_db(state, &root, &path).await?;
                let cols = task_columns(&db, &path)?;
                let title = cols
                    .title
                    .ok_or_else(|| format!("{path} has no text column for the task"))?;
                let status = match opt_str(args, "status").filter(|s| !s.is_empty()) {
                    Some(s) => encode_value(column(&db, &cols.status), &json!(s))?,
                    None => json!(task_rows::first_open_option(column(&db, &cols.status))
                        .ok_or("The Status column has no open option")?),
                };
                let mut fields = Map::new();
                fields.insert(title, json!(text));
                fields.insert(cols.status, status);
                if let Some(due) = opt_str(args, "due").filter(|d| !d.is_empty()) {
                    let col = cols.due.ok_or_else(|| format!("{path} has no date column for a due date"))?;
                    fields.insert(col.clone(), encode_value(column(&db, &col), &json!(due))?);
                }
                create_row(state, &root_dir(&root), &path, fields, &db).await
            } else {
                let path = note_path(&path, false)?;
                let heading = opt_str(args, "under_heading").filter(|h| !h.is_empty());
                let line = format!("- [ ] {text}");
                edit(state, &root, &path, |c| append_text(c, &line, heading.as_deref())).await
            }
        }
        "set_task_done" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let done = args.get("done").and_then(Value::as_bool).unwrap_or(true);
            if is_database(&path) {
                let row_id = req_str(args, "row_id")?;
                let db = load_db(state, &root, &path).await?;
                let cols = task_columns(&db, &path)?;
                let status_col = column(&db, &cols.status);
                let value = if done { task_rows::done_option(status_col) } else { task_rows::first_open_option(status_col) }
                    .ok_or("The Status column has no matching option")?;
                let mut fields = Map::new();
                fields.insert(cols.status, json!(value));
                update_row(state, &root_dir(&root), &path, &row_id, fields, &db).await
            } else {
                let path = note_path(&path, false)?;
                let line = args
                    .get("line_number")
                    .and_then(Value::as_u64)
                    .ok_or("Missing required argument: line_number (or row_id for a database)")?
                    as usize;
                edit(state, &root, &path, |c| set_checkbox(c, line, done)).await
            }
        }
        "add_database_row" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let db = load_db(state, &root, &path).await?;
            let fields = encode_fields(&db, args.get("fields"))?;
            create_row(state, &root_dir(&root), &path, fields, &db).await
        }
        "update_database_row" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let row_id = req_str(args, "row_id")?;
            let db = load_db(state, &root, &path).await?;
            let fields = encode_fields(&db, args.get("fields"))?;
            if fields.is_empty() {
                return Err("'fields' is empty".into());
            }
            update_row(state, &root_dir(&root), &path, &row_id, fields, &db).await
        }
        "delete_database_rows" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let ids: Vec<String> = args
                .get("row_ids")
                .and_then(Value::as_array)
                .and_then(|a| a.iter().map(|v| v.as_str().map(String::from)).collect())
                .ok_or("'row_ids' must be a list of row ids")?;
            if ids.is_empty() || ids.len() > MAX_DELETED_ROWS {
                return Err(format!("Give 1 to {MAX_DELETED_ROWS} row ids"));
            }
            let db = load_db(state, &root, &path).await?;
            if let Some(id) = ids.iter().find(|id| !db.rows.iter().any(|r| r.id == **id)) {
                return Err(format!("No row {id} in {path}. Nothing was deleted"));
            }
            let deleted = crate::api::databases::delete_rows(state, root_dir(&root), db_rel(&path), ids, Some("mcp"))
                .await
                .map_err(err_text)?;
            let rows: Vec<Value> = deleted
                .iter()
                .map(|d| {
                    let mut row = row_json(&db, &path, &d.row);
                    if let Some(o) = row.as_object_mut() {
                        o.remove("path");
                    }
                    row
                })
                .collect();
            Ok(json!({ "path": format!("{}.hnotesdb", db_rel(&path)), "deleted": rows }))
        }
        "create_database" => {
            let name = req_str(args, "name")?;
            let folder = match opt_str(args, "folder").map(|f| f.trim_matches('/').to_string()) {
                Some(f) if !f.is_empty() => Some(visible_path(&f)?),
                _ => None,
            };
            let mut columns = match opt_str(args, "preset").filter(|p| !p.is_empty()).as_deref() {
                None => vec![],
                Some("tasks") => task_preset(),
                Some(other) => return Err(format!("Unknown preset \"{other}\". Presets: tasks")),
            };
            if let Some(cols) = args.get("columns").filter(|c| !c.is_null()) {
                let cols = cols.as_array().ok_or("'columns' must be a list")?;
                for c in cols {
                    columns.push(column_spec(c)?);
                }
            }
            if columns.is_empty() {
                return Err("Give 'columns' or preset 'tasks'".into());
            }
            check_new_columns(&[], &columns)?;
            let slug = crate::databases::slug_from_name(&name);
            let file = match &folder {
                Some(f) => format!("{f}/{slug}.hnotesdb"),
                None => format!("{slug}.hnotesdb"),
            };
            if !slug.is_empty() && root_dir(&root).join(&file).exists() {
                return Err(format!("{file} already exists; use add_database_row or add_database_column"));
            }
            let body: crate::api::databases::CreateDatabaseRequest = serde_json::from_value(json!({
                "name": name,
                "path": folder,
                "columns": columns,
            }))
            .map_err(|e| e.to_string())?;
            let (_, Json(made)) = crate::api::databases::create_database(
                State(state.clone()),
                Query(WorkspaceQuery { root: root.clone() }),
                Json(body),
            )
            .await
            .map_err(err_text)?;
            Ok(schema_json(&made.database, &format!("{}.hnotesdb", made.path)))
        }
        "add_database_column" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let db = load_db(state, &root, &path).await?;
            let col = column_spec(args)?;
            check_new_columns(&db.schema.columns, std::slice::from_ref(&col))?;
            let db = update_schema(state, &root, &path, json!({ "add_columns": [col] })).await?;
            Ok(schema_json(&db, &path))
        }
        "add_select_options" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let name = req_str(args, "column")?;
            let db = load_db(state, &root, &path).await?;
            let col = db
                .schema
                .columns
                .iter()
                .find(|c| c.name.eq_ignore_ascii_case(&name))
                .ok_or_else(|| format!("No column \"{name}\". Columns: {}", column_names(&db)))?;
            if !matches!(col.column_type, ColumnType::Select | ColumnType::MultiSelect) {
                return Err(format!("\"{}\" isn't a select or multi-select column", col.name));
            }
            let new = string_list(args.get("options"), "options")?;
            if new.is_empty() {
                return Err("'options' is empty".into());
            }
            let mut options = col.options.clone();
            for o in new {
                if !options.iter().any(|x| x.eq_ignore_ascii_case(&o)) {
                    options.push(o);
                }
            }
            if options.len() == col.options.len() {
                return Ok(json!({ "changed": false, "column": col.name, "options": options }));
            }
            let id = col.id.clone();
            let db = update_schema(state, &root, &path, json!({ "update_columns": { id: { "options": options } } })).await?;
            let col = db.schema.columns.iter().find(|c| c.name.eq_ignore_ascii_case(&name)).expect("column kept");
            Ok(json!({ "changed": true, "column": col.name, "options": col.options }))
        }
        "log_to_project" => {
            let project = resolve_project(&root, &req_str(args, "project")?).await?;
            let text = req_str(args, "text")?;
            let date = opt_str(args, "date").filter(|d| !d.is_empty());
            let day = match &date {
                Some(d) => chrono::NaiveDate::parse_from_str(d.trim(), "%Y-%m-%d").map_err(|_| "The date must be YYYY-MM-DD".to_string())?,
                None => chrono::Local::now().date_naive(),
            };
            let daily = daily_note_for(state, &root, day).await;
            let log = crate::api::project_log::write_log(
                state,
                &root,
                crate::api::project_log::LogRequest { project, text: text.clone(), date: Some(day.to_string()), source: daily.clone() },
            )
            .await
            .map_err(err_text)?;
            let mut linked = false;
            if let Some(path) = &daily {
                let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
                let mut gist: String = first.chars().take(80).collect();
                if gist.len() < first.len() {
                    gist.push('…');
                }
                let line = format!("Logged to [[{}|{}]]: {gist}", log.link, log.project_name);
                linked = edit(state, &root, path, |c| append_text(c, &line, None)).await.is_ok();
            }
            Ok(json!({
                "log_path": log.log_path,
                "date": log.date,
                "link": log.link,
                "created": log.created,
                "daily_note": if linked { json!(daily) } else { Value::Null },
            }))
        }
        "move_to_trash" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let full = root_dir(&root).join(&path);
            let is_folder = blocking(move || full.is_dir()).await.map_err(err_text)?;
            if is_folder {
                return Err(format!("{path} is a folder. Only single files can be moved to the trash here"));
            }
            let Json(entry) = crate::api::notes::delete_note(
                State(state.clone()),
                Path(path),
                Query(WorkspaceQuery { root }),
            )
            .await
            .map_err(err_text)?;
            Ok(json!({ "path": entry.original_path, "trashed": true, "trash_id": entry.id }))
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

// ---- database schemas -------------------------------------------------------

/// The `tasks` preset: the columns `task_rows::detect` recognises.
fn task_preset() -> Vec<Value> {
    vec![
        json!({ "name": "Task", "type": "text", "options": [] }),
        json!({ "name": "Status", "type": "select", "options": ["To Do", "In Progress", "Done"] }),
        json!({ "name": "Description", "type": "text", "options": [] }),
        json!({ "name": "Due Date", "type": "date", "options": [] }),
    ]
}

/// A `{name, type, options}` column from the tool's arguments, checked.
pub(crate) fn column_spec(v: &Value) -> Result<Value, String> {
    let name = v.get("name").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if name.is_empty() {
        return Err("Every column needs a name".into());
    }
    let ty = v.get("type").and_then(Value::as_str).map(|t| t.trim().to_ascii_lowercase()).unwrap_or_default();
    if !COLUMN_TYPES.contains(&ty.as_str()) {
        return Err(format!("Column \"{name}\": type must be one of {}", COLUMN_TYPES.join(", ")));
    }
    let options = string_list(v.get("options"), "options")?;
    if !options.is_empty() && ty != "select" && ty != "multi_select" {
        return Err(format!("Column \"{name}\": only select and multi_select columns have options"));
    }
    let mut seen: Vec<String> = vec![];
    for o in &options {
        if seen.iter().any(|s| s.eq_ignore_ascii_case(o)) {
            return Err(format!("Column \"{name}\": option \"{o}\" is listed twice"));
        }
        seen.push(o.clone());
    }
    Ok(json!({ "name": name, "type": ty, "options": options }))
}

/// Column names must be unique (case aside), among the new ones and against the database's.
pub(crate) fn check_new_columns(existing: &[ColumnDef], new: &[Value]) -> Result<(), String> {
    let mut names: Vec<String> = existing.iter().map(|c| c.name.to_lowercase()).collect();
    for c in new {
        let n = c["name"].as_str().unwrap_or("");
        if names.contains(&n.to_lowercase()) {
            return Err(format!("There's already a column \"{n}\""));
        }
        names.push(n.to_lowercase());
    }
    Ok(())
}

/// A list of non-empty, trimmed strings (missing → empty).
fn string_list(v: Option<&Value>, key: &str) -> Result<Vec<String>, String> {
    match v {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| x.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or_else(|| format!("'{key}' must be a list of text")))
            .collect(),
        _ => Err(format!("'{key}' must be a list of text")),
    }
}

fn column_names(db: &HnotesDatabase) -> String {
    db.schema.columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(", ")
}

fn schema_json(db: &HnotesDatabase, path: &str) -> Value {
    let cols: Vec<Value> = db
        .schema
        .columns
        .iter()
        .map(|c| {
            let mut v = json!({ "name": c.name, "type": c.column_type });
            if !c.options.is_empty() {
                v["options"] = json!(c.options);
            }
            v
        })
        .collect();
    json!({
        "path": format!("{}.hnotesdb", db_rel(path)),
        "name": db.schema.name,
        "columns": cols,
        "task_database": task_rows::columns_of(&db.schema).is_some(),
    })
}

/// Change a database's schema through the app's own PUT handler.
async fn update_schema(state: &AppState, root: &Option<String>, path: &str, body: Value) -> Result<HnotesDatabase, String> {
    let body: crate::api::databases::UpdateDatabaseRequest = serde_json::from_value(body).map_err(|e| e.to_string())?;
    let Json(v) = crate::api::databases::update_database(
        State(state.clone()),
        Path(db_rel(path)),
        Query(WorkspaceQuery { root: root.clone() }),
        Json(body),
    )
    .await
    .map_err(err_text)?;
    serde_json::from_value(v).map_err(|e| e.to_string())
}

// ---- notes ----------------------------------------------------------------

/// A note path: visible, and `.md` (added on create when there's no extension).
fn note_path(path: &str, creating: bool) -> Result<String, String> {
    let p = visible_path(path)?;
    let file = p.rsplit('/').next().unwrap_or(&p);
    if file.to_ascii_lowercase().ends_with(".md") {
        Ok(p)
    } else if creating && !file.contains('.') {
        Ok(format!("{p}.md"))
    } else {
        Err(format!("Only markdown notes (.md) can be written: {p}"))
    }
}

/// Read a note, change its text, write it back only if nobody changed it
/// meanwhile. An unchanged result writes nothing.
async fn edit(
    state: &AppState,
    root: &Option<String>,
    path: &str,
    change: impl FnOnce(&str) -> Result<String, String>,
) -> Result<Value, String> {
    let resp = crate::api::notes::get_note(
        State(state.clone()),
        Path(path.to_string()),
        Query(WorkspaceQuery { root: root.clone() }),
    )
    .await
    .map_err(err_text)?;
    let modified = resp
        .headers()
        .get("X-Modified-Time")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .map_err(|_| "Could not read the note".to_string())?;
    let before = String::from_utf8(bytes.to_vec())
        .map_err(|_| "This note isn't valid UTF-8 text, so it can't be edited here".to_string())?;
    let after = change(&before)?;
    if after == before {
        return Ok(json!({ "path": path, "changed": false }));
    }
    let Json(resp) = crate::api::notes::update_note(
        State(state.clone()),
        Path(path.to_string()),
        Query(WorkspaceQuery { root: root.clone() }),
        Json(crate::api::notes::UpdateNoteRequest { content: after, expected_modified: modified }),
    )
    .await
    .map_err(err_text)?;
    Ok(json!({ "path": resp.path, "changed": true, "modified": resp.modified }))
}

/// The project folder for `log_to_project`: a path as given, or a folder
/// name looked up in the Today page's projects folder (default
/// `Projects/Active`, then `Projects`).
async fn resolve_project(root: &Option<String>, project: &str) -> Result<String, String> {
    let project = project.trim().trim_matches('/');
    if project.contains('/') {
        return visible_path(project);
    }
    visible_path(project)?;
    let dir = root_dir(root);
    let wanted = project.to_string();
    blocking(move || -> std::io::Result<Result<String, String>> {
        let docs = crate::storage::workspace_config::read_all(&dir)?;
        let setting = docs
            .get("today")
            .and_then(|t| t.get("projectsFolder"))
            .and_then(Value::as_str)
            .map(|s| s.trim().trim_matches('/').to_string())
            .filter(|s| !s.is_empty());
        let folders = match setting {
            Some(s) => vec![s],
            None => vec!["Projects/Active".to_string(), "Projects".to_string()],
        };
        let mut seen = Vec::new();
        for folder in folders {
            let Ok(entries) = std::fs::read_dir(dir.join(&folder)) else { continue };
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') || !e.path().is_dir() {
                    continue;
                }
                if name.eq_ignore_ascii_case(&wanted) {
                    return Ok(Ok(format!("{folder}/{name}")));
                }
                seen.push(name);
            }
            seen.sort();
            let list = if seen.is_empty() { "none".to_string() } else { seen.join(", ") };
            return Ok(Err(format!("No project named \"{wanted}\" in {folder}. Projects: {list}")));
        }
        Ok(Err(format!("No projects folder found; give the project's folder path instead of \"{wanted}\"")))
    })
    .await
    .map_err(err_text)?
    .map_err(|e| e.to_string())?
}

/// The workspace's daily note for `day`, if there is one.
async fn daily_note_for(state: &AppState, root: &Option<String>, day: chrono::NaiveDate) -> Option<String> {
    let root = root.clone()?;
    let config = state.workspace_manager.config().await;
    let folder = config
        .workspaces
        .iter()
        .find(|w| w.root_path == root)
        .and_then(|w| w.settings.get(crate::workspaces::starter::DAILY_NOTE_FOLDER_KEY).cloned())
        .unwrap_or_else(|| "Daily".to_string());
    let want = day.format("%Y-%m-%d").to_string();
    let (notes, _) = blocking(move || crate::daily::scan(std::path::Path::new(&root), &folder)).await.ok()?.ok()?;
    notes.into_iter().find(|n| n.date == want).map(|n| n.path)
}

fn single_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn replace_once(content: &str, old: &str, new: &str) -> Result<String, String> {
    match content.matches(old).count() {
        0 => Err("old_text was not found in the note. Read the note again and copy the text exactly.".into()),
        1 => Ok(content.replacen(old, new, 1)),
        n => Err(format!("old_text occurs {n} times; include more of the surrounding text so it occurs once")),
    }
}

/// Tick (or untick) the checkbox on 1-based `line`.
pub(crate) fn set_checkbox(content: &str, line: usize, done: bool) -> Result<String, String> {
    let mut parts: Vec<&str> = content.split_inclusive('\n').collect();
    let Some(target) = line.checked_sub(1).and_then(|i| parts.get(i)) else {
        return Err(format!("The note has no line {line}"));
    };
    let body = target.trim_end_matches(['\n', '\r']);
    let ending = &target[body.len()..];
    let t = body.trim_start();
    let indent = &body[..body.len() - t.len()];
    let bullet_len = if t.starts_with("- ") || t.starts_with("* ") || t.starts_with("+ ") { 2 } else { 0 };
    let rest = &t[bullet_len..];
    let box_ok = bullet_len > 0
        && rest.len() >= 4
        && rest.starts_with('[')
        && matches!(&rest[1..2], " " | "x" | "X")
        && rest[2..].starts_with("] ");
    if !box_ok {
        return Err(format!("Line {line} isn't a checkbox task: \"{}\"", body.trim()));
    }
    let mark = if done { "x" } else { " " };
    let new_line = format!("{indent}{}[{mark}]{}{ending}", &t[..bullet_len], &rest[3..]);
    parts[line - 1] = &new_line;
    Ok(parts.concat())
}

// ---- databases ------------------------------------------------------------

fn is_database(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".hnotesdb")
}

fn db_rel(path: &str) -> String {
    path.strip_suffix(".hnotesdb").unwrap_or(path).to_string()
}

fn root_dir(root: &Option<String>) -> std::path::PathBuf {
    std::path::PathBuf::from(root.clone().unwrap_or_default())
}

async fn load_db(state: &AppState, root: &Option<String>, path: &str) -> Result<HnotesDatabase, String> {
    let Json(db) = crate::api::databases::get_database(
        State(state.clone()),
        Path(db_rel(path)),
        Query(WorkspaceQuery { root: root.clone() }),
    )
    .await
    .map_err(err_text)?;
    Ok(db)
}

fn column<'a>(db: &'a HnotesDatabase, id: &str) -> &'a ColumnDef {
    db.schema.columns.iter().find(|c| c.id == id).expect("detected column exists")
}

fn task_columns(db: &HnotesDatabase, path: &str) -> Result<task_rows::TaskColumns, String> {
    task_rows::columns_of(&db.schema).ok_or_else(|| {
        if !db.schema.tasks {
            return format!("The user has set {path}'s rows not to count as tasks; use add_database_row / update_database_row");
        }
        format!("{path} isn't a task database (it needs a Status select column with a Done option); use add_database_row / update_database_row")
    })
}

/// Check a value against a column's type and turn it into what the store keeps.
pub(crate) fn encode_value(col: &ColumnDef, v: &Value) -> Result<Value, String> {
    let bad = |want: &str| format!("Column \"{}\" takes {want}", col.name);
    if v.is_null() {
        return Ok(Value::Null);
    }
    let pick = |s: &str| -> Result<String, String> {
        col.options
            .iter()
            .find(|o| o.eq_ignore_ascii_case(s.trim()))
            .cloned()
            .ok_or_else(|| format!("\"{s}\" isn't an option of \"{}\". Options: {}", col.name, col.options.join(", ")))
    };
    Ok(match col.column_type {
        ColumnType::Text | ColumnType::Url | ColumnType::NoteLink => match v {
            Value::String(s) => json!(s),
            Value::Number(n) => json!(n.to_string()),
            _ => return Err(bad("text")),
        },
        ColumnType::Number => match v {
            Value::Number(_) => v.clone(),
            Value::String(s) => s
                .trim()
                .parse::<f64>()
                .ok()
                .and_then(serde_json::Number::from_f64)
                .map(Value::Number)
                .ok_or_else(|| bad("a number"))?,
            _ => return Err(bad("a number")),
        },
        ColumnType::Checkbox => match v {
            Value::Bool(_) => v.clone(),
            Value::String(s) if s.eq_ignore_ascii_case("true") => json!(true),
            Value::String(s) if s.eq_ignore_ascii_case("false") => json!(false),
            _ => return Err(bad("true or false")),
        },
        ColumnType::Date => match v {
            Value::String(s) if s.trim().is_empty() => Value::Null,
            Value::String(s) => {
                chrono::NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").map_err(|_| bad("a date as YYYY-MM-DD"))?;
                json!(s.trim())
            }
            _ => return Err(bad("a date as YYYY-MM-DD")),
        },
        ColumnType::Select => match v {
            Value::String(s) if s.trim().is_empty() => Value::Null,
            Value::String(s) => json!(pick(s)?),
            _ => return Err(bad("one of its options")),
        },
        ColumnType::MultiSelect => {
            let items: Vec<&str> = match v {
                Value::String(s) => vec![s.as_str()],
                Value::Array(a) => a.iter().map(|x| x.as_str().ok_or_else(|| bad("a list of its options"))).collect::<Result<_, _>>()?,
                _ => return Err(bad("a list of its options")),
            };
            json!(items.into_iter().map(pick).collect::<Result<Vec<_>, _>>()?)
        }
    })
}

/// `{column name: value}` → `{column id: stored value}`, every name and value checked.
fn encode_fields(db: &HnotesDatabase, fields: Option<&Value>) -> Result<Map<String, Value>, String> {
    let Some(obj) = fields.and_then(Value::as_object) else {
        return Err("'fields' must be an object of column name → value".into());
    };
    let mut out = Map::new();
    for (name, v) in obj {
        let col = db
            .schema
            .columns
            .iter()
            .find(|c| c.name.eq_ignore_ascii_case(name.trim()))
            .ok_or_else(|| {
                let names: Vec<&str> = db.schema.columns.iter().map(|c| c.name.as_str()).collect();
                format!("No column \"{name}\". Columns: {}", names.join(", "))
            })?;
        out.insert(col.id.clone(), encode_value(col, v)?);
    }
    Ok(out)
}

fn row_json(db: &HnotesDatabase, path: &str, row: &crate::databases::DatabaseRow) -> Value {
    let mut cells = Map::new();
    for c in &db.schema.columns {
        if let Some(v) = row.fields.get(&c.id).filter(|v| !v.is_null()) {
            cells.insert(c.name.clone(), v.clone());
        }
    }
    json!({ "path": format!("{}.hnotesdb", db_rel(path)), "row_id": row.id, "fields": cells })
}

async fn create_row(
    state: &AppState,
    root: &std::path::Path,
    path: &str,
    fields: Map<String, Value>,
    db: &HnotesDatabase,
) -> Result<Value, String> {
    let (root_c, rel) = (root.to_path_buf(), db_rel(path));
    let row = blocking(move || crate::databases::storage::create_row(&root_c, &rel, Some(fields)))
        .await
        .map_err(err_text)?
        .map_err(|e| err_text(e.into()))?;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent::row("database.row_created", &crate::databases::storage::ensure_hnotesdb_ext(&db_rel(path)), &row.id)
            .with_row(&row)
            .by("mcp"),
        Some(root.to_path_buf()),
    );
    Ok(row_json(db, path, &row))
}

async fn update_row(
    state: &AppState,
    root: &std::path::Path,
    path: &str,
    row_id: &str,
    fields: Map<String, Value>,
    db: &HnotesDatabase,
) -> Result<Value, String> {
    let (root_c, rel, id) = (root.to_path_buf(), db_rel(path), row_id.to_string());
    let row = blocking(move || crate::databases::storage::update_row(&root_c, &rel, &id, fields))
        .await
        .map_err(err_text)?
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                format!("No row {row_id} in {path}")
            } else {
                err_text(e.into())
            }
        })?;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent::row("database.row_updated", &crate::databases::storage::ensure_hnotesdb_ext(&db_rel(path)), row_id)
            .with_row(&row)
            .by("mcp"),
        Some(root.to_path_buf()),
    );
    Ok(row_json(db, path, &row))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_at_the_end_with_a_blank_line() {
        assert_eq!(append_text("# A\n\nText.\n", "More.", None).unwrap(), "# A\n\nText.\n\nMore.\n");
        assert_eq!(append_text("", "First.", None).unwrap(), "First.\n");
    }

    #[test]
    fn list_items_join_a_list() {
        assert_eq!(
            append_text("# Todo\n- [ ] a\n\n", "- [ ] b", None).unwrap(),
            "# Todo\n- [ ] a\n- [ ] b\n"
        );
    }

    #[test]
    fn appends_under_a_heading() {
        let md = "# Log\n\n## Monday\n- a\n\n## Tuesday\n- c\n";
        assert_eq!(
            append_text(md, "- b", Some("monday")).unwrap(),
            "# Log\n\n## Monday\n- a\n- b\n\n## Tuesday\n- c\n"
        );
        // A section that runs to the end of the note.
        assert_eq!(append_text(md, "- d", Some("## Tuesday")).unwrap(), "# Log\n\n## Monday\n- a\n\n## Tuesday\n- c\n- d\n");
        // A heading with nothing under it yet.
        assert_eq!(append_text("## Empty\n## Next\n", "x", Some("Empty")).unwrap(), "## Empty\nx\n\n## Next\n");
    }

    #[test]
    fn heading_search_skips_code_and_frontmatter() {
        let md = "---\ntitle: x\n---\n```\n# Fake\n```\n## Real\n";
        let err = append_text(md, "y", Some("Fake")).unwrap_err();
        assert!(err.contains("Headings: Real"), "{err}");
    }

    #[test]
    fn replace_once_needs_a_unique_match() {
        assert_eq!(replace_once("a b c", "b", "B").unwrap(), "a B c");
        assert!(replace_once("a a", "a", "b").unwrap_err().contains("2 times"));
        assert!(replace_once("a", "z", "b").is_err());
    }

    #[test]
    fn ticks_and_unticks_a_checkbox() {
        let md = "# T\r\n  - [ ] one\r\n- [x] two\n";
        assert_eq!(set_checkbox(md, 2, true).unwrap(), "# T\r\n  - [x] one\r\n- [x] two\n");
        assert_eq!(set_checkbox(md, 3, false).unwrap(), "# T\r\n  - [ ] one\r\n- [ ] two\n");
        assert!(set_checkbox(md, 1, true).unwrap_err().contains("isn't a checkbox"));
        assert!(set_checkbox(md, 9, true).is_err());
    }

    #[test]
    fn note_paths() {
        assert_eq!(note_path("Ideas/Lamp", true).unwrap(), "Ideas/Lamp.md");
        assert!(note_path("Ideas/Lamp", false).is_err());
        assert!(note_path("a.whiteboard", true).is_err());
        assert!(note_path(".hnotes/x.md", true).is_err());
    }

    #[test]
    fn values_are_checked_against_the_column() {
        let col = |t: ColumnType, opts: &[&str]| ColumnDef {
            id: "c".into(),
            name: "C".into(),
            column_type: t,
            options: opts.iter().map(|s| s.to_string()).collect(),
        };
        let sel = col(ColumnType::Select, &["To Do", "Done"]);
        assert_eq!(encode_value(&sel, &json!("done")).unwrap(), json!("Done"));
        assert!(encode_value(&sel, &json!("Later")).unwrap_err().contains("Options: To Do, Done"));
        let multi = col(ColumnType::MultiSelect, &["a", "b"]);
        assert_eq!(encode_value(&multi, &json!(["A", "b"])).unwrap(), json!(["a", "b"]));
        let date = col(ColumnType::Date, &[]);
        assert_eq!(encode_value(&date, &json!("2026-12-20")).unwrap(), json!("2026-12-20"));
        assert!(encode_value(&date, &json!("tomorrow")).is_err());
        assert_eq!(encode_value(&col(ColumnType::Number, &[]), &json!("2.5")).unwrap(), json!(2.5));
        assert_eq!(encode_value(&col(ColumnType::Checkbox, &[]), &json!("TRUE")).unwrap(), json!(true));
        assert_eq!(encode_value(&sel, &Value::Null).unwrap(), Value::Null);
    }
}

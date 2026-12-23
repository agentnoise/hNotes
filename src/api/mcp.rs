//! §72 — MCP server. Read tools for any key with `read`; write tools
//! (`mcp/write.rs`) only for keys with `write`.
//!
//! `POST /api/v1/mcp` speaks the Model Context Protocol over Streamable HTTP
//! (stateless: every request is a single JSON-RPC message, every reply a
//! single `application/json` body, no SSE stream and no session id), so any
//! MCP client — Claude Desktop/Code, or any other vendor's — can search and
//! read a workspace.
//!
//! **Auth.** A `Authorization: Bearer <api key>` header is required (§35
//! keys); a session cookie alone is refused, which also closes the
//! DNS-rebinding / cross-site route the MCP spec warns about. The endpoint
//! needs the key's `read` permission (`permission_guard` maps this POST to
//! `Read`, see `middleware.rs`); the write tools are listed and callable only
//! when the key also has `write`, checked here per call.
//!
//! **Workspace.** `?workspace=<name or id>` on the endpoint URL picks the
//! workspace; without it the app's active workspace is used.
//!
//! **Tools are thin adapters over the HTTP handlers** (search, notes, tags,
//! §67 query, databases, folder overview, §51 related notes), so behaviour
//! stays identical to the app's. Paths with a hidden segment (`.hnotes/…`,
//! `.ai-config.json`, overview notes) are refused: the tools only reach the
//! user's own notes and databases.

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::auth::AuthInfo;
use super::error::AppError;
use super::helpers::WorkspaceQuery;
use super::state::AppState;
use crate::auth::Permission;

mod write;

/// Protocol revisions this server speaks. A client asking for one of these
/// gets it back; any other request is answered with the newest.
const PROTOCOL_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// Rows returned by `read_database` unless the caller asks for more.
const DEFAULT_DB_ROWS: usize = 200;
const MAX_DB_ROWS: usize = 1000;
/// Entries returned by `list_folder`.
const MAX_LIST_ENTRIES: usize = 500;

const INSTRUCTIONS: &str = "hnotes is a markdown notebook. Notes are .md files in folders; \
databases are .hnotesdb tables (projects keep their tasks in one). Paths are relative to the \
workspace root and use '/'. Start with search_notes or list_folder, then read_note. Use \
open_tasks for what is outstanding and query for questions over many notes. This server \
is read-only unless the API key has write permission; then it can also create notes, \
append to and edit them, add and tick off tasks, add, change or delete database rows, create \
databases and add columns and select options to them, and move a file to the trash, where the \
user can restore it. Deleted rows are gone for good: they don't go to the trash. Nothing else is \
deleted for good, moved or renamed. Read a note before editing or trashing it, and rows before \
deleting them.";

#[derive(Debug, Deserialize, Default)]
pub struct McpQuery {
    /// Workspace name or id. Defaults to the active workspace.
    pub workspace: Option<String>,
}

/// GET is for a server-to-client SSE stream, which this stateless server
/// doesn't offer; the spec says answer 405.
pub async fn mcp_get() -> Response {
    (StatusCode::METHOD_NOT_ALLOWED, "This MCP endpoint takes POST only").into_response()
}

pub async fn mcp_post(
    State(state): State<AppState>,
    Query(q): Query<McpQuery>,
    auth: Option<Extension<AuthInfo>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let bearer = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.len() > 7 && v[..7].eq_ignore_ascii_case("bearer "));
    if !bearer {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "MCP needs an API key: send Authorization: Bearer <key>" })),
        )
            .into_response();
    }
    let perms = auth.map(|Extension(info)| info.permissions).unwrap_or_default();
    let can_read = super::auth::require_permission(&perms, Permission::Read);
    let can_write = super::auth::require_permission(&perms, Permission::Write);
    if !can_read {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "This API key lacks the read permission" })),
        )
            .into_response();
    }

    let msg: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => return rpc_reply(rpc_error(Value::Null, -32700, "Parse error")),
    };
    if msg.is_array() {
        return rpc_reply(rpc_error(Value::Null, -32600, "Batched requests are not supported"));
    }
    let Some(method) = msg.get("method").and_then(Value::as_str) else {
        // A JSON-RPC response from the client (we never send requests) or junk.
        return match msg.get("id") {
            Some(id) if msg.get("result").is_none() && msg.get("error").is_none() => {
                rpc_reply(rpc_error(id.clone(), -32600, "Invalid request"))
            }
            _ => StatusCode::ACCEPTED.into_response(),
        };
    };
    // Notifications (no id) get 202 and no body.
    let Some(id) = msg.get("id").cloned() else {
        return StatusCode::ACCEPTED.into_response();
    };
    let params = msg.get("params").cloned().unwrap_or(Value::Null);

    let reply = match method {
        "initialize" => rpc_result(id, initialize(&params)),
        "ping" => rpc_result(id, json!({})),
        "tools/list" => rpc_result(id, json!({ "tools": tools_for(can_write) })),
        "tools/call" => match resolve_root(&state, q.workspace.as_deref()).await {
            Ok(root) => {
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                if write::WRITE_TOOLS.contains(&name) {
                    let r = if can_write {
                        write::call(&state, &root, name, &args).await
                    } else {
                        Err("This API key is read-only. Create a key with Write permission in \
                             hnotes (Settings → API Keys) to let an AI change notes."
                            .to_string())
                    };
                    rpc_result(id, tool_result(r))
                } else if !tool_list().iter().any(|t| t["name"] == name) {
                    rpc_error(id, -32602, &format!("Unknown tool: {name}"))
                } else {
                    rpc_result(id, tool_result(call_tool(&state, &root, name, &args).await))
                }
            }
            Err(e) => rpc_result(id, tool_result(Err(e))),
        },
        other => rpc_error(id, -32601, &format!("Method not found: {other}")),
    };
    rpc_reply(reply)
}

fn initialize(params: &Value) -> Value {
    let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
    let version = PROTOCOL_VERSIONS
        .iter()
        .find(|v| **v == asked)
        .copied()
        .unwrap_or(PROTOCOL_VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": { "listChanged": false } },
        "serverInfo": { "name": "hnotes", "title": "hnotes", "version": env!("CARGO_PKG_VERSION") },
        "instructions": INSTRUCTIONS,
    })
}

fn rpc_result(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn rpc_reply(v: Value) -> Response {
    (StatusCode::OK, Json(v)).into_response()
}

/// A tool outcome as MCP `CallToolResult`: JSON text for every client, plus
/// `structuredContent` for clients that read it. Failures are tool errors
/// (`isError`), which the model sees and can correct, not protocol errors.
fn tool_result(r: Result<Value, String>) -> Value {
    match r {
        Ok(v) => {
            let text = serde_json::to_string_pretty(&v).unwrap_or_default();
            let mut out = json!({ "content": [{ "type": "text", "text": text }], "isError": false });
            if v.is_object() {
                out["structuredContent"] = v;
            }
            out
        }
        Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
    }
}

// ---- workspace ------------------------------------------------------------

async fn resolve_root(state: &AppState, wanted: Option<&str>) -> Result<String, String> {
    let config = state.workspace_manager.config().await;
    let names = || {
        config
            .workspaces
            .iter()
            .map(|w| w.name.clone())
            .collect::<Vec<_>>()
            .join(", ")
    };
    let ws = match wanted.map(str::trim).filter(|w| !w.is_empty()) {
        Some(w) => config
            .workspaces
            .iter()
            .find(|ws| ws.id == w || ws.name.eq_ignore_ascii_case(w))
            .ok_or_else(|| format!("No workspace named \"{w}\". Workspaces: {}", names()))?,
        None => config
            .active_workspace_id
            .as_deref()
            .and_then(|id| config.workspaces.iter().find(|ws| ws.id == id))
            .or_else(|| (config.workspaces.len() == 1).then(|| &config.workspaces[0]))
            .ok_or_else(|| {
                format!(
                    "No active workspace. Add ?workspace=<name> to the MCP URL. Workspaces: {}",
                    names()
                )
            })?,
    };
    Ok(ws.root_path.clone())
}

// ---- tools ----------------------------------------------------------------

fn tool(name: &str, title: &str, description: &str, schema: Value) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": schema,
        "annotations": { "title": title, "readOnlyHint": true, "openWorldHint": false },
    })
}

fn path_schema(description: &str) -> Value {
    json!({
        "type": "object",
        "properties": { "path": { "type": "string", "description": description } },
        "required": ["path"],
    })
}

/// The tools a key may use: the read tools, plus the write tools for a key
/// with `write`.
fn tools_for(can_write: bool) -> Vec<Value> {
    let mut tools = tool_list();
    if can_write {
        tools.extend(write::tool_list());
    }
    tools
}

/// The read-only tools.
pub fn tool_list() -> Vec<Value> {
    vec![
        tool(
            "search_notes",
            "Search notes",
            "Search the notebook, PDFs included. Returns matching notes with path, title, a snippet and why each \
             matched; a PDF match also has its page. \
             'hybrid' (default) combines matching words with similar meaning; 'semantic' finds notes about \
             the same idea in other words; 'keyword' only matches the words given. Semantic modes fall back \
             to keyword when semantic search is off for the workspace.",
            json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "What to look for" },
                    "mode": { "type": "string", "enum": ["hybrid", "semantic", "keyword"] },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "description": "Default 10" },
                },
                "required": ["query"],
            }),
        ),
        tool(
            "read_note",
            "Read a note",
            "Read a markdown note's full text, including its YAML frontmatter (tags and attributes).",
            path_schema("Note path, e.g. 'Projects/Lamp/Notes.md'"),
        ),
        tool(
            "list_folder",
            "List a folder",
            "List the notes, databases, whiteboards and subfolders in a folder. Use '' for the top level. \
             'recursive' lists everything below the folder.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Folder path; '' for the top level" },
                    "recursive": { "type": "boolean", "description": "Default false" },
                },
            }),
        ),
        tool(
            "list_tags",
            "List tags",
            "List every tag in the notebook with how many notes carry it.",
            json!({ "type": "object", "properties": {} }),
        ),
        tool(
            "notes_with_tag",
            "Notes with a tag",
            "List the notes that carry a tag.",
            json!({
                "type": "object",
                "properties": { "tag": { "type": "string", "description": "Tag, without '#'" } },
                "required": ["tag"],
            }),
        ),
        tool(
            "open_tasks",
            "Open tasks",
            "Counts of open and done tasks in a folder (or the whole notebook), with the most pressing open \
             ones: database tasks overdue or due within a week first, then the most recently changed. Covers \
             markdown checkboxes and task databases. Follows the user's Today page settings (which folders \
             tasks come from or are left out, and whether archived folders are skipped), so it matches what \
             they see; 'filters' in the result says what was applied. Set use_today_settings=false to see \
             every task except archived ones. For every task use query with from='$tasks'.",
            json!({
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "Folder path; omit for everything" },
                    "use_today_settings": { "type": "boolean", "description": "Default true" },
                },
            }),
        ),
        tool(
            "read_database",
            "Read a database",
            "Read a database (.hnotesdb): its columns and rows, each row keyed by column name.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Database path, with or without .hnotesdb" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": MAX_DB_ROWS, "description": "Rows to return, default 200" },
                },
                "required": ["path"],
            }),
        ),
        tool(
            "query",
            "Query notes or a database",
            "Run one read-only SQL SELECT (SQLite). from='notes': table `notes` with columns path, name, \
             folder, created, modified (unix seconds), word_count, tags (JSON array) and fm (frontmatter as \
             JSON; use json_extract(fm, '$.status')). from='$tasks': table `tasks` of markdown checkbox tasks \
             with path, line_number, text, done (0/1), tags, note_modified (unix seconds). \
             from='<database path>': table `data`, columns written in square brackets by name, e.g. \
             SELECT [Task], [Due Date] FROM data WHERE [Status] != 'Done' (read_database shows the names).",
            json!({
                "type": "object",
                "properties": {
                    "from": { "type": "string", "description": "'notes', '$tasks' or a database path" },
                    "sql": { "type": "string", "description": "A single SELECT statement" },
                },
                "required": ["from", "sql"],
            }),
        ),
        tool(
            "related_notes",
            "Related notes",
            "Notes most similar in meaning to a given note. Empty when semantic search is off for the workspace.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Note path" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 20, "description": "Default 5" },
                },
                "required": ["path"],
            }),
        ),
    ]
}

async fn call_tool(state: &AppState, root: &str, name: &str, args: &Value) -> Result<Value, String> {
    let root = Some(root.to_string());
    match name {
        "search_notes" => {
            let query = req_str(args, "query")?;
            let mode = match opt_str(args, "mode").as_deref() {
                Some("semantic") => "semantic",
                Some("keyword") | Some("lexical") => "lexical",
                _ => "hybrid",
            };
            let limit = opt_usize(args, "limit").unwrap_or(10).clamp(1, 50);
            let (_, Json(resp)) = super::search::search_notes(
                State(state.clone()),
                Query(super::search::SearchQuery {
                    q: Some(query),
                    root,
                    mode: Some(mode.to_string()),
                    limit: Some(limit),
                }),
            )
            .await
            .map_err(err_text)?;
            to_value(resp)
        }
        "read_note" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let resp = super::notes::get_note(
                State(state.clone()),
                Path(path.clone()),
                Query(WorkspaceQuery { root }),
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
            Ok(json!({
                "path": path,
                "modified": modified,
                "content": String::from_utf8_lossy(&bytes),
            }))
        }
        "list_folder" => {
            let folder = opt_str(args, "path").unwrap_or_default();
            let folder = folder.trim_matches('/').to_string();
            if !folder.is_empty() {
                visible_path(&folder)?;
            }
            let recursive = args.get("recursive").and_then(Value::as_bool).unwrap_or(false);
            let Json(tree) = super::files::get_file_tree(
                State(state.clone()),
                Query(WorkspaceQuery { root }),
            )
            .await
            .map_err(err_text)?;
            list_folder(&tree, &folder, recursive)
        }
        "list_tags" => {
            let Json(tags) = super::tags::list_tags(State(state.clone()), Query(WorkspaceQuery { root }))
                .await
                .map_err(err_text)?;
            Ok(json!({ "tags": tags }))
        }
        "notes_with_tag" => {
            let tag = req_str(args, "tag")?;
            let tag = tag.trim_start_matches('#').to_string();
            let (_, Json(notes)) = super::tags::get_notes_for_tag(
                State(state.clone()),
                Path(tag.clone()),
                Query(WorkspaceQuery { root }),
            )
            .await
            .map_err(err_text)?;
            Ok(json!({ "tag": tag, "notes": notes }))
        }
        "open_tasks" => {
            let folder = opt_str(args, "folder").unwrap_or_default();
            let folder = folder.trim_matches('/').to_string();
            if !folder.is_empty() {
                visible_path(&folder)?;
            }
            let filters = if args.get("use_today_settings").and_then(Value::as_bool).unwrap_or(true) {
                let dir = std::path::PathBuf::from(root.clone().unwrap_or_default());
                let docs = super::blocking(move || crate::storage::workspace_config::read_all(&dir))
                    .await
                    .map_err(err_text)?
                    .unwrap_or_default();
                TaskFilters::from_today(docs.get("today"))
            } else {
                TaskFilters::default()
            };
            let list = |v: &[String]| (!v.is_empty()).then(|| v.join("\n"));
            let Json(overview) = super::folder_overview::get_folder_overview(
                State(state.clone()),
                Query(super::folder_overview::FolderOverviewQuery {
                    path: Some(folder.clone()),
                    root,
                    skip_archived_tasks: filters.skip_archived,
                    task_folders: list(&filters.only_from),
                    skip_task_folders: list(&filters.leave_out),
                }),
            )
            .await
            .map_err(err_text)?;
            Ok(json!({ "folder": folder, "filters": filters.to_json(), "tasks": overview.tasks }))
        }
        "read_database" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let path = path.strip_suffix(".hnotesdb").unwrap_or(&path).to_string();
            let limit = opt_usize(args, "limit").unwrap_or(DEFAULT_DB_ROWS).clamp(1, MAX_DB_ROWS);
            let Json(db) = super::databases::get_database(
                State(state.clone()),
                Path(path.clone()),
                Query(WorkspaceQuery { root }),
            )
            .await
            .map_err(err_text)?;
            Ok(database_json(&path, &db, limit))
        }
        "query" => {
            let from = req_str(args, "from")?;
            if from != "notes" && from != "$tasks" {
                visible_path(&from)?;
            }
            let from = from.strip_suffix(".hnotesdb").unwrap_or(&from).to_string();
            let sql = req_str(args, "sql")?;
            let (_, Json(result)) = super::notequery::post_query(
                State(state.clone()),
                Query(WorkspaceQuery { root }),
                Json(super::notequery::UnifiedQueryRequest { from, sql }),
            )
            .await
            .map_err(err_text)?;
            Ok(query_json(&result))
        }
        "related_notes" => {
            let path = visible_path(&req_str(args, "path")?)?;
            let limit = opt_usize(args, "limit").unwrap_or(5).clamp(1, 20);
            let (_, Json(resp)) = super::embeddings::embeddings_related(
                State(state.clone()),
                Query(super::embeddings::RelatedQuery { root, path: Some(path), limit: Some(limit) }),
            )
            .await
            .map_err(err_text)?;
            to_value(resp)
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

// ---- helpers --------------------------------------------------------------

/// Which tasks `open_tasks` counts: the Today page's settings
/// (`.hnotes/config/today.json`, written by `todayPrefs.svelte.ts`), or the
/// plain default (everything but archived folders).
#[derive(Debug, PartialEq)]
struct TaskFilters {
    only_from: Vec<String>,
    leave_out: Vec<String>,
    skip_archived: bool,
    from_today: bool,
}

impl Default for TaskFilters {
    fn default() -> Self {
        Self { only_from: vec![], leave_out: vec![], skip_archived: true, from_today: false }
    }
}

impl TaskFilters {
    /// Read the Today settings; a missing or malformed document, or a
    /// malformed entry, falls back to the frontend's defaults. Hidden
    /// folders are dropped, as everywhere in MCP.
    fn from_today(doc: Option<&Value>) -> Self {
        let Some(doc) = doc.filter(|d| d.is_object()) else {
            return Self::default();
        };
        let folders = |key: &str| -> Vec<String> {
            doc.get(key)
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(|s| s.trim().trim_matches('/').to_string())
                        .filter(|s| !s.is_empty() && visible_path(s).is_ok())
                        .collect()
                })
                .unwrap_or_default()
        };
        Self {
            only_from: folders("taskFolders"),
            leave_out: folders("skipTaskFolders"),
            skip_archived: doc.get("skipArchivedTasks").and_then(Value::as_bool).unwrap_or(true),
            from_today: true,
        }
    }

    fn to_json(&self) -> Value {
        json!({
            "source": if self.from_today { "Today settings" } else { "default" },
            "only_from": self.only_from,
            "leave_out": self.leave_out,
            "skip_archived": self.skip_archived,
        })
    }
}

fn req_str(args: &Value, key: &str) -> Result<String, String> {
    match args.get(key).and_then(Value::as_str) {
        Some(s) if !s.trim().is_empty() => Ok(s.trim().to_string()),
        _ => Err(format!("Missing required argument: {key}")),
    }
}

fn opt_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(|s| s.trim().to_string())
}

fn opt_usize(args: &Value, key: &str) -> Option<usize> {
    args.get(key).and_then(Value::as_u64).map(|n| n as usize)
}

fn to_value<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// Refuse paths with a hidden segment: app internals and secrets live in
/// dot-files and dot-folders (`.hnotes/`, `.ai-config.json`, `.sessions.json`).
fn visible_path(path: &str) -> Result<String, String> {
    let p = path.trim().trim_start_matches('/');
    if p.split('/').any(|seg| seg.starts_with('.')) {
        return Err(format!("Not available over MCP: {p}"));
    }
    Ok(p.to_string())
}

/// The user-facing message of an `AppError`: its own message for 4xx errors,
/// a generic line for internal ones (never leak internals to a client).
fn err_text(e: AppError) -> String {
    match e.message {
        Some(m) => m,
        None if e.error.kind() == std::io::ErrorKind::NotFound => "Not found".to_string(),
        None if e.error.kind() == std::io::ErrorKind::AlreadyExists => {
            "That already exists".to_string()
        }
        None if crate::storage::is_write_conflict(&e.error) => {
            "The note changed while this edit was being made (probably in the app). Read it again and retry."
                .to_string()
        }
        None if matches!(e.error.kind(), std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidData) => {
            "Invalid request".to_string()
        }
        None => "Something went wrong reading the notebook".to_string(),
    }
}

fn kind_of(node: &crate::storage::FileNode) -> &'static str {
    if node.is_dir {
        return "folder";
    }
    let name = node.name.to_ascii_lowercase();
    match name.rsplit_once('.').map(|(_, ext)| ext) {
        Some("md") => "note",
        Some("hnotesdb") => "database",
        Some("whiteboard") => "whiteboard",
        Some("wnote") => "handwritten note",
        Some("pdf") => "pdf",
        _ => "file",
    }
}

fn list_folder(
    tree: &[crate::storage::FileNode],
    folder: &str,
    recursive: bool,
) -> Result<Value, String> {
    let mut children: &[crate::storage::FileNode] = tree;
    if !folder.is_empty() {
        for seg in folder.split('/') {
            let next = children
                .iter()
                .find(|n| n.is_dir && n.name == seg)
                .ok_or_else(|| format!("No folder \"{folder}\""))?;
            children = next.children.as_deref().unwrap_or(&[]);
        }
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    fn walk(
        nodes: &[crate::storage::FileNode],
        recursive: bool,
        out: &mut Vec<Value>,
        truncated: &mut bool,
    ) {
        for n in nodes {
            if n.name.starts_with('.') {
                continue;
            }
            if out.len() >= MAX_LIST_ENTRIES {
                *truncated = true;
                return;
            }
            let mut e = Map::new();
            e.insert("path".into(), json!(n.path));
            e.insert("kind".into(), json!(kind_of(n)));
            if let Some(m) = n.modified {
                e.insert("modified".into(), json!(m));
            }
            out.push(Value::Object(e));
            if recursive && n.is_dir {
                walk(n.children.as_deref().unwrap_or(&[]), recursive, out, truncated);
            }
        }
    }
    walk(children, recursive, &mut entries, &mut truncated);
    Ok(json!({ "folder": folder, "entries": entries, "truncated": truncated }))
}

/// Reshape a §67 query result (UI-oriented: column descriptors + row
/// arrays + editing flags) into rows keyed by column name. The `_row_id`
/// the engine injects for in-app editing is dropped.
fn query_json(result: &Value) -> Value {
    const MAX_ROWS: usize = 500;
    let injected = result["injected_row_id"].as_bool().unwrap_or(false);
    let names: Vec<String> = result["columns"]
        .as_array()
        .map(|cols| {
            cols.iter()
                .map(|c| c["name"].as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default();
    let skip = usize::from(injected && names.first().is_some_and(|n| n == "_row_id"));
    let all = result["rows"].as_array().cloned().unwrap_or_default();
    let rows: Vec<Value> = all
        .iter()
        .take(MAX_ROWS)
        .map(|row| {
            let mut obj = Map::new();
            if let Some(cells) = row.as_array() {
                for (name, cell) in names.iter().zip(cells).skip(skip) {
                    obj.insert(name.clone(), cell.clone());
                }
            }
            Value::Object(obj)
        })
        .collect();
    json!({
        "columns": names.iter().skip(skip).collect::<Vec<_>>(),
        "rows": rows,
        "row_count": all.len(),
        "truncated": all.len() > MAX_ROWS,
    })
}

fn database_json(path: &str, db: &crate::databases::HnotesDatabase, limit: usize) -> Value {
    let names: std::collections::HashMap<&str, &str> = db
        .schema
        .columns
        .iter()
        .map(|c| (c.id.as_str(), c.name.as_str()))
        .collect();
    let columns: Vec<Value> = db
        .schema
        .columns
        .iter()
        .map(|c| {
            let mut col = json!({ "name": c.name, "type": c.column_type });
            if !c.options.is_empty() {
                col["options"] = json!(c.options);
            }
            col
        })
        .collect();
    let rows: Vec<Value> = db
        .rows
        .iter()
        .take(limit)
        .map(|r| {
            let mut obj = Map::new();
            for c in &db.schema.columns {
                if let Some(v) = r.fields.get(&c.id) {
                    if !v.is_null() {
                        obj.insert(names[c.id.as_str()].to_string(), v.clone());
                    }
                }
            }
            Value::Object(obj)
        })
        .collect();
    json!({
        "path": format!("{path}.hnotesdb"),
        "name": db.schema.name,
        "columns": columns,
        "row_count": db.rows.len(),
        "rows": rows,
        "truncated": db.rows.len() > limit,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::AiManager;
    use crate::auth::{self, ApiKey};
    use crate::databases::{ColumnDef, ColumnType};
    use crate::plugins::PluginRuntime;
    use crate::search::SearchIndex;
    use crate::storage::StorageEngine;
    use crate::tags::TagIndex;
    use crate::themes::ThemeManager;
    use crate::workspaces::{Workspace, WorkspaceManager, WorkspacesConfig};
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use std::sync::Arc;
    use tokio::sync::RwLock;
    use tower::util::ServiceExt;

    struct Fixture {
        app: axum::Router,
        read_key: String,
        write_key: String,
        rw_key: String,
        root: std::path::PathBuf,
        _data: tempfile::TempDir,
        _ws: tempfile::TempDir,
    }

    fn add_key(root: &std::path::Path, perms: Vec<Permission>) -> String {
        let mut config = auth::load_api_keys(root).unwrap_or_default();
        let (raw, key_hash, key_prefix) = auth::generate_api_key();
        config.keys.push(ApiKey {
            id: uuid::Uuid::new_v4().to_string(),
            label: "mcp test".into(),
            key_hash,
            key_prefix,
            permissions: perms,
            created_at: chrono::Utc::now(),
            expires_at: None,
        });
        auth::save_api_keys(root, &config).unwrap();
        raw
    }

    fn fixture() -> Fixture {
        let data = tempfile::tempdir().unwrap();
        let ws = tempfile::tempdir().unwrap();
        let root = ws.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("Projects/Lamp")).unwrap();
        std::fs::create_dir_all(root.join(".hnotes")).unwrap();
        std::fs::write(
            root.join("Projects/Lamp/Notes.md"),
            "---\ntags: [lamp]\nstatus: active\n---\n# Lamp\n\nBrass shade.\n",
        )
        .unwrap();
        std::fs::write(root.join("Inbox.md"), "# Inbox\n").unwrap();
        std::fs::write(root.join(".ai-config.json"), "{\"key\":\"secret\"}").unwrap();
        let cols = vec![
            ColumnDef { id: "col_task".into(), name: "Task".into(), column_type: ColumnType::Text, options: vec![] },
            ColumnDef {
                id: "col_status".into(),
                name: "Status".into(),
                column_type: ColumnType::Select,
                options: vec!["To Do".into(), "Done".into()],
            },
        ];
        let (_, db_path) =
            crate::databases::storage::create_database_with_columns(&root, "Tasks", Some("Projects/Lamp"), Some(cols))
                .unwrap();
        for (t, s) in [("Wire socket", "To Do"), ("Buy shade", "Done")] {
            let mut f = serde_json::Map::new();
            f.insert("col_task".into(), json!(t));
            f.insert("col_status".into(), json!(s));
            crate::databases::storage::create_row(&root, &db_path, Some(f)).unwrap();
        }

        let workspaces = WorkspacesConfig {
            workspaces: vec![Workspace {
                id: "ws1".into(),
                name: "Workshop".into(),
                root_path: root.to_string_lossy().into_owned(),
                settings: Default::default(),
                created_at: 0,
                open_tabs: None,
                active_tab: None,
            }],
            active_workspace_id: Some("ws1".into()),
        };
        let dir = data.path().to_path_buf();
        let state = AppState::new(
            Arc::new(StorageEngine::new(dir.clone())),
            Arc::new(RwLock::new(TagIndex::new())),
            Arc::new(SearchIndex::new()),
            ThemeManager::from_config(dir.clone(), Default::default(), Default::default()),
            WorkspaceManager::from_config(dir.clone(), workspaces),
            AiManager::from_config(dir.clone(), Default::default()),
            crate::git::GitCredStore::for_test(),
            Arc::new(PluginRuntime::new().unwrap()),
            720,
            5,
            30,
            vec![],
        );
        Fixture {
            app: crate::api::router(state),
            read_key: add_key(&dir, vec![Permission::Read]),
            write_key: add_key(&dir, vec![Permission::Write]),
            rw_key: add_key(&dir, vec![Permission::Read, Permission::Write]),
            root,
            _data: data,
            _ws: ws,
        }
    }

    async fn post(app: &axum::Router, key: Option<&str>, uri: &str, body: Value) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method("POST")
            .uri(uri)
            .header("content-type", "application/json");
        if let Some(k) = key {
            req = req.header("authorization", format!("Bearer {k}"));
        }
        let resp = app
            .clone()
            .oneshot(req.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn call(f: &Fixture, name: &str, args: Value) -> Value {
        call_with(f, &f.read_key, name, args).await
    }

    async fn call_with(f: &Fixture, key: &str, name: &str, args: Value) -> Value {
        let (status, body) = post(
            &f.app,
            Some(key),
            "/api/v1/mcp",
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": args } }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        body["result"].clone()
    }

    #[tokio::test]
    async fn initialize_negotiates_the_protocol_version() {
        let f = fixture();
        let init = |v: &str| json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": v } });
        let (_, body) = post(&f.app, Some(&f.read_key), "/api/v1/mcp", init("2025-06-18")).await;
        assert_eq!(body["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(body["result"]["serverInfo"]["name"], "hnotes");
        assert!(body["result"]["capabilities"]["tools"].is_object());
        let (_, body) = post(&f.app, Some(&f.read_key), "/api/v1/mcp", init("1999-01-01")).await;
        assert_eq!(body["result"]["protocolVersion"], PROTOCOL_VERSIONS[0]);
    }

    #[tokio::test]
    async fn notifications_get_202_and_unknown_methods_an_error() {
        let f = fixture();
        let (status, _) = post(
            &f.app,
            Some(&f.read_key),
            "/api/v1/mcp",
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let (_, body) =
            post(&f.app, Some(&f.read_key), "/api/v1/mcp", json!({ "jsonrpc": "2.0", "id": 4, "method": "nope" })).await;
        assert_eq!(body["error"]["code"], -32601);
        assert_eq!(body["id"], 4);
    }

    #[tokio::test]
    async fn every_tool_is_read_only() {
        let f = fixture();
        let (_, body) =
            post(&f.app, Some(&f.read_key), "/api/v1/mcp", json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })).await;
        let tools = body["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 9);
        assert!(tools.iter().all(|t| t["annotations"]["readOnlyHint"] == true));
    }

    #[tokio::test]
    async fn needs_a_read_key() {
        let f = fixture();
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        let (status, _) = post(&f.app, None, "/api/v1/mcp", list.clone()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, _) = post(&f.app, Some(&f.write_key), "/api/v1/mcp", list).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn read_note_returns_markdown_and_refuses_hidden_files() {
        let f = fixture();
        let r = call(&f, "read_note", json!({ "path": "Projects/Lamp/Notes.md" })).await;
        assert_eq!(r["isError"], false);
        assert!(r["structuredContent"]["content"].as_str().unwrap().contains("Brass shade."));
        for path in [".ai-config.json", "Projects/../.ai-config.json", ".hnotes/tasks.hnotesdb"] {
            let r = call(&f, "read_note", json!({ "path": path })).await;
            assert_eq!(r["isError"], true, "{path}");
            assert!(!r["content"][0]["text"].as_str().unwrap().contains("secret"));
        }
        let r = call(&f, "read_note", json!({ "path": "Missing.md" })).await;
        assert_eq!(r["isError"], true);
    }

    #[tokio::test]
    async fn list_folder_hides_dot_entries() {
        let f = fixture();
        let r = call(&f, "list_folder", json!({ "path": "", "recursive": true })).await;
        let paths: Vec<&str> = r["structuredContent"]["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["path"].as_str().unwrap())
            .collect();
        assert!(paths.contains(&"Inbox.md"));
        assert!(paths.contains(&"Projects/Lamp/Notes.md"));
        assert!(paths.contains(&"Projects/Lamp/tasks.hnotesdb"));
        assert!(paths.iter().all(|p| !p.split('/').any(|s| s.starts_with('.'))), "{paths:?}");
        let r = call(&f, "list_folder", json!({ "path": "Nope" })).await;
        assert_eq!(r["isError"], true);
    }

    #[tokio::test]
    async fn database_rows_are_keyed_by_column_name() {
        let f = fixture();
        let r = call(&f, "read_database", json!({ "path": "Projects/Lamp/tasks.hnotesdb" })).await;
        let db = &r["structuredContent"];
        assert_eq!(db["row_count"], 2);
        assert_eq!(db["columns"][1]["options"], json!(["To Do", "Done"]));
        assert!(db["rows"].as_array().unwrap().contains(&json!({ "Task": "Wire socket", "Status": "To Do" })));

        let r = call(
            &f,
            "query",
            json!({ "from": "Projects/Lamp/tasks", "sql": "SELECT [Task] FROM data WHERE [Status] != 'Done'" }),
        )
        .await;
        assert_eq!(r["structuredContent"]["columns"], json!(["Task"]));
        assert_eq!(r["structuredContent"]["rows"], json!([{ "Task": "Wire socket" }]));
    }

    #[tokio::test]
    async fn query_over_notes_and_refusing_writes() {
        let f = fixture();
        let r = call(
            &f,
            "query",
            json!({ "from": "notes", "sql": "SELECT name FROM notes WHERE json_extract(fm, '$.status') = 'active'" }),
        )
        .await;
        assert_eq!(r["structuredContent"]["rows"], json!([{ "name": "Notes" }]));
        let r = call(&f, "query", json!({ "from": "notes", "sql": "DELETE FROM notes" })).await;
        assert_eq!(r["isError"], true);
    }

    #[tokio::test]
    async fn open_tasks_include_database_tasks() {
        let f = fixture();
        let r = call(&f, "open_tasks", json!({ "folder": "Projects" })).await;
        let tasks = &r["structuredContent"]["tasks"];
        assert_eq!(tasks["open"], 1);
        assert_eq!(tasks["open_items"][0]["text"], "Wire socket");
    }

    #[tokio::test]
    async fn workspace_is_picked_by_name_from_the_url() {
        let f = fixture();
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "list_tags", "arguments": {} } });
        let (_, ok) = post(&f.app, Some(&f.read_key), "/api/v1/mcp?workspace=workshop", body.clone()).await;
        assert_eq!(ok["result"]["isError"], false);
        let (_, bad) = post(&f.app, Some(&f.read_key), "/api/v1/mcp?workspace=Other", body).await;
        assert_eq!(bad["result"]["isError"], true);
        assert!(bad["result"]["content"][0]["text"].as_str().unwrap().contains("Workshop"));
    }

    async fn write(f: &Fixture, name: &str, args: Value) -> Value {
        let r = call_with(f, &f.rw_key, name, args).await;
        assert_eq!(r["isError"], false, "{name}: {}", r["content"][0]["text"]);
        r["structuredContent"].clone()
    }

    async fn write_err(f: &Fixture, name: &str, args: Value) -> String {
        let r = call_with(f, &f.rw_key, name, args).await;
        assert_eq!(r["isError"], true, "{name} should fail");
        r["content"][0]["text"].as_str().unwrap().to_string()
    }

    fn note(f: &Fixture, rel: &str) -> String {
        std::fs::read_to_string(f.root.join(rel)).unwrap()
    }

    #[tokio::test]
    async fn write_tools_only_for_write_keys() {
        let f = fixture();
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        let (_, ro) = post(&f.app, Some(&f.read_key), "/api/v1/mcp", list.clone()).await;
        let (_, rw) = post(&f.app, Some(&f.rw_key), "/api/v1/mcp", list).await;
        assert_eq!(ro["result"]["tools"].as_array().unwrap().len(), 9);
        let rw_tools = rw["result"]["tools"].as_array().unwrap();
        assert_eq!(rw_tools.len(), 22);
        assert!(rw_tools.iter().any(|t| t["name"] == "edit_note" && t["annotations"]["destructiveHint"] == true));

        let r = call(&f, "create_note", json!({ "path": "New.md", "content": "x" })).await;
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"].as_str().unwrap().contains("read-only"));
        assert!(!f.root.join("New.md").exists());
    }

    #[tokio::test]
    async fn create_note_indexes_it_and_refuses_overwrites() {
        let f = fixture();
        let r = write(&f, "create_note", json!({ "path": "Ideas/Kiln", "content": "# Kiln\n\n- [ ] Find a kiln\n" })).await;
        assert_eq!(r["path"], "Ideas/Kiln.md");
        assert!(note(&f, "Ideas/Kiln.md").contains("Find a kiln"));
        // Task index followed the write.
        let t = call(&f, "open_tasks", json!({ "folder": "Ideas" })).await;
        assert_eq!(t["structuredContent"]["tasks"]["open"], 1);
        assert!(write_err(&f, "create_note", json!({ "path": "Ideas/Kiln.md", "content": "y" })).await.len() > 0);
        assert!(note(&f, "Ideas/Kiln.md").contains("Find a kiln"));
        write_err(&f, "create_note", json!({ "path": ".hnotes/x.md", "content": "y" })).await;
    }

    #[tokio::test]
    async fn move_to_trash_takes_one_file_and_unindexes_it() {
        let f = fixture();
        write(&f, "create_note", json!({ "path": "Ideas/Kiln.md", "content": "- [ ] Find a kiln\n" })).await;
        for bad in ["Ideas", ".hnotes/config", "Ideas/Missing.md", "../x.md"] {
            write_err(&f, "move_to_trash", json!({ "path": bad })).await;
        }
        assert!(f.root.join("Ideas/Kiln.md").exists());

        let r = write(&f, "move_to_trash", json!({ "path": "Ideas/Kiln.md" })).await;
        assert_eq!(r["trashed"], true);
        assert!(!f.root.join("Ideas/Kiln.md").exists());
        let t = call(&f, "open_tasks", json!({ "folder": "Ideas" })).await;
        assert_ne!(t["structuredContent"]["tasks"]["open"], 1);
        // The name is free again.
        write(&f, "create_note", json!({ "path": "Ideas/Kiln.md", "content": "new" })).await;

        let r = call(&f, "move_to_trash", json!({ "path": "Ideas/Kiln.md" })).await;
        assert_eq!(r["isError"], true, "a read-only key can't");
        assert!(f.root.join("Ideas/Kiln.md").exists());
    }

    #[tokio::test]
    async fn append_edit_and_tasks_in_a_note() {
        let f = fixture();
        let p = "Projects/Lamp/Notes.md";
        write(&f, "append_to_note", json!({ "path": p, "text": "## Log\nWired it." })).await;
        write(&f, "add_task", json!({ "path": p, "text": "Test the  dimmer", "under_heading": "Log" })).await;
        assert!(note(&f, p).ends_with("## Log\nWired it.\n\n- [ ] Test the dimmer\n"), "{}", note(&f, p));
        let e = write_err(&f, "append_to_note", json!({ "path": p, "text": "x", "under_heading": "Nope" })).await;
        assert!(e.contains("Headings: Lamp, Log"), "{e}");

        write(&f, "edit_note", json!({ "path": p, "old_text": "Brass shade.", "new_text": "Copper shade." })).await;
        assert!(note(&f, p).contains("Copper shade.") && !note(&f, p).contains("Brass"));
        write_err(&f, "edit_note", json!({ "path": p, "old_text": "Brass", "new_text": "x" })).await;

        let line = note(&f, p).lines().position(|l| l.contains("dimmer")).unwrap() + 1;
        let r = write(&f, "set_task_done", json!({ "path": p, "line_number": line })).await;
        assert_eq!(r["changed"], true);
        assert!(note(&f, p).contains("- [x] Test the dimmer"));
        let r = write(&f, "set_task_done", json!({ "path": p, "line_number": line })).await;
        assert_eq!(r["changed"], false);
        write_err(&f, "set_task_done", json!({ "path": p, "line_number": 1 })).await;
    }

    #[tokio::test]
    async fn tasks_and_rows_in_a_database() {
        let f = fixture();
        let db = "Projects/Lamp/tasks.hnotesdb";
        let r = write(&f, "add_task", json!({ "path": db, "text": "Fit bulb" })).await;
        assert_eq!(r["fields"], json!({ "Task": "Fit bulb", "Status": "To Do" }));
        let row = r["row_id"].as_str().unwrap().to_string();

        let r = write(&f, "set_task_done", json!({ "path": db, "row_id": row })).await;
        assert_eq!(r["fields"]["Status"], "Done");
        let r = write(&f, "set_task_done", json!({ "path": db, "row_id": row, "done": false })).await;
        assert_eq!(r["fields"]["Status"], "To Do");

        let r = write(&f, "update_database_row", json!({ "path": db, "row_id": row, "fields": { "status": "done" } })).await;
        assert_eq!(r["fields"]["Status"], "Done");
        let e = write_err(&f, "update_database_row", json!({ "path": db, "row_id": row, "fields": { "Status": "Later" } })).await;
        assert!(e.contains("Options: To Do, Done"), "{e}");
        let e = write_err(&f, "add_database_row", json!({ "path": db, "fields": { "Owner": "me" } })).await;
        assert!(e.contains("Columns: Task, Status"), "{e}");
        write_err(&f, "update_database_row", json!({ "path": db, "row_id": "row_missing", "fields": { "Task": "x" } })).await;
        // The database has no date column.
        write_err(&f, "add_task", json!({ "path": db, "text": "x", "due": "2026-12-20" })).await;

        let r = write(&f, "add_database_row", json!({ "path": db, "fields": { "Task": "Sand base", "Status": "To Do" } })).await;
        assert_eq!(r["fields"]["Task"], "Sand base");
        let all = call(&f, "read_database", json!({ "path": db })).await;
        assert_eq!(all["structuredContent"]["row_count"], 4);

        // Deleting: all or nothing, and it says what went.
        let other = r["row_id"].as_str().unwrap();
        let e = write_err(&f, "delete_database_rows", json!({ "path": db, "row_ids": [row, "row_missing"] })).await;
        assert!(e.contains("Nothing was deleted"), "{e}");
        write_err(&f, "delete_database_rows", json!({ "path": db, "row_ids": [] })).await;
        write_err(&f, "delete_database_rows", json!({ "path": db, "row_ids": vec!["x"; 51] })).await;
        let r = write(&f, "delete_database_rows", json!({ "path": db, "row_ids": [row, other] })).await;
        assert_eq!(r["deleted"][0]["fields"], json!({ "Task": "Fit bulb", "Status": "Done" }));
        assert_eq!(r["deleted"][1]["row_id"], *other);
        let all = call(&f, "read_database", json!({ "path": db })).await;
        assert_eq!(all["structuredContent"]["row_count"], 2);
    }

    #[tokio::test]
    async fn open_tasks_follow_the_today_settings() {
        let f = fixture();
        write(&f, "create_note", json!({ "path": "Ideas/Later.md", "content": "- [ ] Someday\n" })).await;
        let open = |r: &Value| r["structuredContent"]["tasks"]["open"].clone();

        // No today.json yet: everything but archived folders.
        let r = call(&f, "open_tasks", json!({})).await;
        assert_eq!(open(&r), 2);
        assert_eq!(r["structuredContent"]["filters"]["source"], "default");

        std::fs::create_dir_all(f.root.join(".hnotes/config")).unwrap();
        std::fs::write(
            f.root.join(".hnotes/config/today.json"),
            r#"{"taskFolders":[],"skipTaskFolders":["Ideas/"],"skipArchivedTasks":true}"#,
        )
        .unwrap();
        let r = call(&f, "open_tasks", json!({})).await;
        assert_eq!(open(&r), 1);
        assert_eq!(r["structuredContent"]["filters"]["leave_out"], json!(["Ideas"]));
        assert_eq!(r["structuredContent"]["tasks"]["open_items"][0]["text"], "Wire socket");

        let r = call(&f, "open_tasks", json!({ "use_today_settings": false })).await;
        assert_eq!(open(&r), 2);

        std::fs::write(f.root.join(".hnotes/config/today.json"), r#"{"taskFolders":["Ideas"]}"#).unwrap();
        let r = call(&f, "open_tasks", json!({})).await;
        assert_eq!(open(&r), 1);
        assert_eq!(r["structuredContent"]["tasks"]["open_items"][0]["text"], "Someday");
    }

    #[test]
    fn today_filters_fall_back_to_defaults() {
        assert_eq!(TaskFilters::from_today(None), TaskFilters::default());
        assert_eq!(TaskFilters::from_today(Some(&json!("junk"))), TaskFilters::default());
        let f = TaskFilters::from_today(Some(&json!({
            "taskFolders": ["/Projects/Active/", "", 3, ".hnotes"],
            "skipArchivedTasks": false
        })));
        assert_eq!(f.only_from, vec!["Projects/Active"]);
        assert!(f.leave_out.is_empty());
        assert!(!f.skip_archived && f.from_today);
    }

    #[test]
    fn visible_path_rejects_hidden_segments() {
        assert_eq!(visible_path("/Projects/a.md").unwrap(), "Projects/a.md");
        assert!(visible_path(".hnotes/config/x.json").is_err());
        assert!(visible_path("a/../.sessions.json").is_err());
        assert!(visible_path("Projects/.projects.md").is_err());
    }

    #[tokio::test]
    async fn create_a_task_database_and_grow_its_schema() {
        let f = fixture();
        let r = write(&f, "create_database", json!({ "folder": "Projects/Kiln", "name": "Task", "preset": "tasks" })).await;
        assert_eq!(r["path"], "Projects/Kiln/task.hnotesdb");
        assert_eq!(r["task_database"], true);
        assert_eq!(r["columns"][1], json!({ "name": "Status", "type": "select", "options": ["To Do", "In Progress", "Done"] }));
        let db = "Projects/Kiln/task.hnotesdb";
        // It works with the task tools and shows up in open_tasks.
        write(&f, "add_task", json!({ "path": db, "text": "Order bricks", "due": "2026-12-30" })).await;
        let open = call(&f, "open_tasks", json!({ "use_today_settings": false })).await;
        assert!(open["content"][0]["text"].as_str().unwrap().contains("Order bricks"));

        let e = write_err(&f, "create_database", json!({ "folder": "Projects/Kiln", "name": "task", "preset": "tasks" })).await;
        assert!(e.contains("already exists"), "{e}");

        let r = write(&f, "add_database_column", json!({ "path": db, "name": "Cost", "type": "number" })).await;
        assert_eq!(r["columns"][4], json!({ "name": "Cost", "type": "number" }));
        let e = write_err(&f, "add_database_column", json!({ "path": db, "name": "status", "type": "text" })).await;
        assert!(e.contains("already a column"), "{e}");
        let e = write_err(&f, "add_database_column", json!({ "path": db, "name": "Size", "type": "number", "options": ["a"] })).await;
        assert!(e.contains("only select"), "{e}");

        let r = write(&f, "add_select_options", json!({ "path": db, "column": "status", "options": ["Stalled", "done"] })).await;
        assert_eq!(r, json!({ "changed": true, "column": "Status", "options": ["To Do", "In Progress", "Done", "Stalled"] }));
        let r = write(&f, "add_select_options", json!({ "path": db, "column": "Status", "options": ["Stalled"] })).await;
        assert_eq!(r["changed"], false);
        write_err(&f, "add_select_options", json!({ "path": db, "column": "Cost", "options": ["x"] })).await;
        // The row survives the schema changes.
        let all = call(&f, "read_database", json!({ "path": db })).await;
        assert_eq!(all["structuredContent"]["rows"][0]["Task"], "Order bricks");
    }

    #[tokio::test]
    async fn create_database_with_columns_and_refusals() {
        let f = fixture();
        let r = write(&f, "create_database", json!({ "name": "Parts", "columns": [
            { "name": "Part", "type": "text" },
            { "name": "Kind", "type": "multi_select", "options": ["Wood", "Metal"] },
            { "name": "Bought", "type": "checkbox" },
        ] })).await;
        assert_eq!(r["path"], "parts.hnotesdb");
        assert_eq!(r["task_database"], false);
        write(&f, "add_database_row", json!({ "path": "parts.hnotesdb", "fields": { "Part": "Hinge", "Kind": ["metal"], "Bought": true } })).await;

        for (args, want) in [
            (json!({ "name": "X" }), "Give 'columns'"),
            (json!({ "name": "X", "preset": "crm" }), "Unknown preset"),
            (json!({ "name": "X", "columns": [{ "name": "A", "type": "colour" }] }), "type must be"),
            (json!({ "name": "X", "columns": [{ "name": "A", "type": "text" }, { "name": "a", "type": "date" }] }), "already a column"),
            (json!({ "name": "X", "columns": [{ "name": "A", "type": "select", "options": ["P", "p"] }] }), "listed twice"),
            (json!({ "name": "X", "folder": ".hnotes", "columns": [{ "name": "A", "type": "text" }] }), "Not available"),
        ] {
            let e = write_err(&f, "create_database", args).await;
            assert!(e.contains(want), "{e} / {want}");
        }
        assert!(!f.root.join(".hnotes/x.hnotesdb").exists());
        // Read-only keys can't.
        let r = call(&f, "create_database", json!({ "name": "Y", "preset": "tasks" })).await;
        assert_eq!(r["isError"], true);
        assert!(!f.root.join("y.hnotesdb").exists());
    }


    #[tokio::test]
    async fn log_to_project_writes_the_log_and_links_the_daily_note() {
        let f = fixture();
        std::fs::create_dir_all(f.root.join("Daily")).unwrap();
        std::fs::write(f.root.join("Daily/2026-12-18.md"), "Shop day.\n").unwrap();
        let r = write(&f, "log_to_project", json!({ "project": "lamp", "text": "Glued the base.", "date": "2026-12-18" })).await;
        assert_eq!(r["log_path"], "Projects/Lamp/Log.md");
        assert_eq!(r["link"], "Projects/Lamp/Log#2026-12-18");
        assert_eq!(r["created"], true);
        assert_eq!(r["daily_note"], "Daily/2026-12-18.md");
        assert_eq!(
            note(&f, "Projects/Lamp/Log.md"),
            "# Lamp log\n\n## 2026-12-18\n\nGlued the base. (from [[Daily/2026-12-18|2026-12-18]])\n"
        );
        assert_eq!(
            note(&f, "Daily/2026-12-18.md"),
            "Shop day.\n\nLogged to [[Projects/Lamp/Log#2026-12-18|Lamp]]: Glued the base.\n"
        );

        // An earlier day, with no daily note: goes before, no link.
        let r = write(&f, "log_to_project", json!({ "project": "Projects/Lamp", "text": "Cut parts.", "date": "2026-12-01" })).await;
        assert_eq!(r["created"], false);
        assert!(r["daily_note"].is_null());
        assert_eq!(
            note(&f, "Projects/Lamp/Log.md"),
            "# Lamp log\n\n## 2026-12-01\n\nCut parts.\n\n## 2026-12-18\n\nGlued the base. (from [[Daily/2026-12-18|2026-12-18]])\n"
        );

        assert!(write_err(&f, "log_to_project", json!({ "project": "Kiln", "text": "x" })).await.contains("Lamp"));
        assert!(write_err(&f, "log_to_project", json!({ "project": "Lamp", "text": "x", "date": "18/12" })).await.contains("YYYY-MM-DD"));
        assert!(write_err(&f, "log_to_project", json!({ "project": "Nope/Kiln", "text": "x" })).await.contains("No project folder"));
        let r = call(&f, "log_to_project", json!({ "project": "Lamp", "text": "x" })).await;
        assert!(r["content"][0]["text"].as_str().unwrap().contains("read-only"));

        // The REST endpoint the editor uses.
        let log_uri = format!(
            "/api/v1/project-log?root={}",
            percent_encoding::utf8_percent_encode(&f.root.to_string_lossy(), percent_encoding::NON_ALPHANUMERIC)
        );
        let (status, body) = post(
            &f.app,
            Some(&f.rw_key),
            &log_uri,
            json!({ "project": "Projects/Lamp", "text": "Wired it.", "date": "2026-12-18", "source": "Daily/2026-12-18.md" }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["link"], "Projects/Lamp/Log#2026-12-18");
        assert!(note(&f, "Projects/Lamp/Log.md").ends_with(
            "Glued the base. (from [[Daily/2026-12-18|2026-12-18]])\n\nWired it. (from [[Daily/2026-12-18|2026-12-18]])\n"
        ));
        for bad in [
            json!({ "project": "Projects/Lamp", "text": " " }),
            json!({ "project": ".hnotes", "text": "x" }),
            json!({ "project": "Projects/Lamp", "text": "x", "source": "../etc/passwd" }),
        ] {
            let (status, _) = post(&f.app, Some(&f.rw_key), &log_uri, bad).await;
            assert!(status.is_client_error(), "{status}");
        }
    }
}

use crate::ai::provider::{ToolCall, ToolResult};
use crate::frontmatter::{
    parse_frontmatter, parse_frontmatter_raw, remove_frontmatter_key, set_frontmatter_key,
    set_tags_in_frontmatter,
};
use crate::search::SearchIndex;
use crate::storage::{PathUtil, StorageEngine};
use crate::tags::TagIndex;
use serde_json;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;

/// Frontmatter keys that have dedicated tooling and must not be set via
/// `update_note_attributes`. `tags` has `update_note_tags`; `banner` is owned
/// by the banner picker flow on the frontend.
const RESERVED_ATTRIBUTE_KEYS: &[&str] = &["tags", "banner"];

pub fn tool_definitions() -> Vec<serde_json::Value> {
    vec![
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "create_note",
                "description": "Create a new note in the workspace",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative path for the note" },
                        "content": { "type": "string", "description": "Markdown content" }
                    },
                    "required": ["path", "content"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "update_note",
                "description": "Update an existing note's content",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative path of the note" },
                        "content": { "type": "string", "description": "New full markdown content" }
                    },
                    "required": ["path", "content"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "search_workspace",
                "description": "Search the workspace for notes matching a query",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Search query" }
                    },
                    "required": ["query"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "update_note_tags",
                "description": "Add or remove tags on a note. Use `add_tags` to add new tags and `remove_tags` to remove existing tags. Both are optional — send only what you need. Tags are stored in the note's YAML frontmatter as `tags: [tag1, tag2]`. Adding a tag that already exists is safe (no duplicate). Returns the note's updated tag list.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Note path relative to the workspace root" },
                        "add_tags": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "Tags to add (no-op for tags already present)"
                        },
                        "remove_tags": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "Tags to remove (no-op for tags not present)"
                        }
                    },
                    "required": ["path"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "update_note_attributes",
                "description": "Set or remove key-value attributes on a note's frontmatter. Use `set` to add or update attributes (values must be strings) and `remove` to delete attributes by key. Cannot modify `tags` (use `update_note_tags`) or `banner` (use `update_note`). Returns the note's updated attributes.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Note path relative to the workspace root" },
                        "set": {
                            "type": "object",
                            "description": "Key-value pairs to set. Values are stored as strings.",
                            "additionalProperties": { "type": "string" }
                        },
                        "remove": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "Attribute keys to remove"
                        }
                    },
                    "required": ["path"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "get_note_info",
                "description": "Get a note's metadata: its tags and frontmatter attributes. Returns the note's tags (as an array) and all other frontmatter key-value pairs (excluding banner). Useful for understanding a note's structure before modifying it.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Note path relative to the workspace root" }
                    },
                    "required": ["path"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "list_folder_notes",
                "description": "List notes in a folder with their metadata (tags and attributes). Set `recursive` to false to only include notes directly in the folder, or true (default) to include notes in subfolders. Useful for understanding what notes exist before making bulk changes.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Folder path relative to the workspace root. Empty string lists from the root." },
                        "recursive": {
                            "type": "boolean",
                            "description": "Include notes in subfolders (default: true)"
                        }
                    },
                    "required": ["path"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "batch_update_tags",
                "description": "Add or remove tags on all notes in a folder. Use `add_tags` to add tags and `remove_tags` to remove tags from every note in the folder. Set `recursive` to false to only modify notes directly in the folder. Returns lists of updated, failed, and skipped notes. Useful for bulk tagging operations.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "folder_path": { "type": "string", "description": "Folder path relative to the workspace root" },
                        "add_tags": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "Tags to add to each note"
                        },
                        "remove_tags": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "Tags to remove from each note"
                        },
                        "recursive": {
                            "type": "boolean",
                            "description": "Include notes in subfolders (default: true)"
                        }
                    },
                    "required": ["folder_path"]
                }
            }
        }),
    ]
}

fn extract_string_arg(args: &serde_json::Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

pub async fn execute_tool(
    call: &ToolCall,
    storage: &StorageEngine,
    search_index: &SearchIndex,
    tag_index: &Arc<RwLock<TagIndex>>,
    root: Option<&std::path::Path>,
) -> ToolResult {
    let (success, result) = match call.function.name.as_str() {
        "create_note" => execute_create_note(call, storage, root),
        "update_note" => execute_update_note(call, storage, root),
        "search_workspace" => execute_search(call, search_index, root),
        "update_note_tags" => {
            execute_update_note_tags(call, storage, search_index, tag_index, root).await
        }
        "update_note_attributes" => {
            execute_update_note_attributes(call, storage, search_index, tag_index, root).await
        }
        "get_note_info" => execute_get_note_info(call, root),
        "list_folder_notes" => execute_list_folder_notes(call, storage, root),
        "batch_update_tags" => {
            execute_batch_update_tags(call, storage, search_index, tag_index, root).await
        }
        other => (
            false,
            serde_json::json!({ "error": format!("Unknown tool: {}", other) }),
        ),
    };
    ToolResult {
        name: call.function.name.clone(),
        success,
        result,
    }
}

fn execute_create_note(
    call: &ToolCall,
    storage: &StorageEngine,
    root: Option<&std::path::Path>,
) -> (bool, serde_json::Value) {
    let path = match extract_string_arg(&call.function.arguments, "path") {
        Some(p) => p,
        None => {
            return (
                false,
                serde_json::json!({ "error": "Missing required argument: path" }),
            )
        }
    };

    if let Err(e) = validate_tool_path(&path) {
        return (
            false,
            serde_json::json!({ "error": e }),
        );
    }

    let content = match extract_string_arg(&call.function.arguments, "content") {
        Some(c) => c,
        None => {
            return (
                false,
                serde_json::json!({ "error": "Missing required argument: content" }),
            )
        }
    };

    let root_path = root.unwrap_or_else(|| std::path::Path::new("/"));
    match storage.write_note_at(root_path, &path, &content, None) {
        Ok(_) => (true, serde_json::json!({ "path": path })),
        Err(e) => (
            false,
            serde_json::json!({ "error": format!("Failed to create note: {}", e) }),
        ),
    }
}

fn execute_update_note(
    call: &ToolCall,
    storage: &StorageEngine,
    root: Option<&std::path::Path>,
) -> (bool, serde_json::Value) {
    let path = match extract_string_arg(&call.function.arguments, "path") {
        Some(p) => p,
        None => {
            return (
                false,
                serde_json::json!({ "error": "Missing required argument: path" }),
            )
        }
    };

    if let Err(e) = validate_tool_path(&path) {
        return (
            false,
            serde_json::json!({ "error": e }),
        );
    }

    let content = match extract_string_arg(&call.function.arguments, "content") {
        Some(c) => c,
        None => {
            return (
                false,
                serde_json::json!({ "error": "Missing required argument: content" }),
            )
        }
    };

    let root_path = root.unwrap_or_else(|| std::path::Path::new("/"));
    match storage.write_note_at(root_path, &path, &content, None) {
        Ok(_) => (true, serde_json::json!({ "path": path })),
        Err(e) => (
            false,
            serde_json::json!({ "error": format!("Failed to update note: {}", e) }),
        ),
    }
}

fn execute_search(
    call: &ToolCall,
    search_index: &SearchIndex,
    root: Option<&std::path::Path>,
) -> (bool, serde_json::Value) {
    let query = match extract_string_arg(&call.function.arguments, "query") {
        Some(q) => q,
        None => {
            return (
                false,
                serde_json::json!({ "error": "Missing required argument: query" }),
            )
        }
    };

    let root_str = root.map(|r| r.to_string_lossy().to_string());
    let results = search_index.search(&query, root_str.as_deref(), 10);
    let results_json: Vec<serde_json::Value> = results
        .iter()
        .map(|r| {
            serde_json::json!({
                "path": r.path,
                "title": r.title,
                "score": r.score,
            })
        })
        .collect();

    (true, serde_json::json!({ "results": results_json }))
}

// ---- helpers -------------------------------------------------------------

/// Reject paths that contain traversal sequences, null bytes, or are absolute
/// — same rules `api::helpers::validate_path` enforces at the HTTP layer.
fn validate_tool_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.trim().is_empty() {
        return Err("Path cannot be empty".to_string());
    }
    if path.split('/').any(|s| s == "..") || path.split('\\').any(|s| s == "..") {
        return Err("Invalid path: traversal not allowed".to_string());
    }
    if path.contains('\\') {
        return Err("Invalid path: backslashes not allowed".to_string());
    }
    if path.contains('\0') {
        return Err("Invalid path: null bytes not allowed".to_string());
    }
    if path.starts_with('/') || path.starts_with('\\') {
        return Err("Invalid path: must be relative to workspace root".to_string());
    }
    Ok(())
}

/// Read a note's content from `root + path` using a sanitized filesystem path.
/// Returns the content on success, or `(false, error_json)` on failure shaped
/// like a tool result.
fn read_note_for_tool(
    root: &Path,
    path: &str,
) -> Result<String, serde_json::Value> {
    let safe_path = match PathUtil::sanitize_path(root, path) {
        Ok(p) => p,
        Err(e) => {
            return Err(serde_json::json!({
                "error": format!("Invalid path: {}", e),
            }))
        }
    };
    if !safe_path.is_file() {
        return Err(serde_json::json!({ "error": format!("Note not found: {}", path) }));
    }
    std::fs::read_to_string(&safe_path).map_err(|e| {
        serde_json::json!({ "error": format!("Failed to read note: {}", e) })
    })
}

/// Update search and tag indexes after a note has been written. Errors are
/// logged but do not propagate — index drift is non-fatal and can be
/// reconciled by the next full rebuild.
async fn refresh_indexes(
    search_index: &SearchIndex,
    tag_index: &Arc<RwLock<TagIndex>>,
    relative_path: &str,
    new_content: &str,
) {
    search_index.update_note(relative_path, new_content);
    let mut idx = tag_index.write().await;
    idx.update_note(relative_path, new_content);
}

fn extract_string_array(args: &serde_json::Value, key: &str) -> Option<Vec<String>> {
    args.get(key).and_then(|v| v.as_array()).map(|arr| {
        arr.iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect()
    })
}

fn extract_string_map(args: &serde_json::Value, key: &str) -> Option<HashMap<String, String>> {
    args.get(key).and_then(|v| v.as_object()).map(|obj| {
        obj.iter()
            .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
            .collect()
    })
}

fn extract_bool_arg(args: &serde_json::Value, key: &str) -> Option<bool> {
    args.get(key).and_then(|v| v.as_bool())
}

/// Compute the new tag list for a note given its current tags and the
/// `add`/`remove` deltas. Adds are deduplicated against the existing list and
/// each other. Removes match case-sensitively. Returns the new list and a
/// `changed` flag indicating whether anything actually moved.
fn apply_tag_delta(
    current: &[String],
    add_tags: &[String],
    remove_tags: &[String],
) -> (Vec<String>, bool) {
    let mut result: Vec<String> = current.to_vec();
    let remove_set: std::collections::HashSet<&str> = remove_tags.iter().map(|s| s.as_str()).collect();
    let mut changed = false;
    if !remove_set.is_empty() {
        let before = result.len();
        result.retain(|t| !remove_set.contains(t.as_str()));
        if result.len() != before {
            changed = true;
        }
    }
    for t in add_tags {
        if !result.iter().any(|x| x == t) {
            result.push(t.clone());
            changed = true;
        }
    }
    (result, changed)
}

// ---- new tool handlers ---------------------------------------------------

async fn execute_update_note_tags(
    call: &ToolCall,
    storage: &StorageEngine,
    search_index: &SearchIndex,
    tag_index: &Arc<RwLock<TagIndex>>,
    root: Option<&Path>,
) -> (bool, serde_json::Value) {
    let path = match extract_string_arg(&call.function.arguments, "path") {
        Some(p) => p,
        None => return (false, serde_json::json!({ "error": "Missing required argument: path" })),
    };
    if let Err(e) = validate_tool_path(&path) {
        return (false, serde_json::json!({ "error": e }));
    }
    let add_tags = extract_string_array(&call.function.arguments, "add_tags").unwrap_or_default();
    let remove_tags =
        extract_string_array(&call.function.arguments, "remove_tags").unwrap_or_default();
    if add_tags.is_empty() && remove_tags.is_empty() {
        return (
            false,
            serde_json::json!({
                "error": "Must provide at least one of add_tags or remove_tags"
            }),
        );
    }

    let root_path = root.unwrap_or_else(|| Path::new("/"));
    let content = match read_note_for_tool(root_path, &path) {
        Ok(c) => c,
        Err(e) => return (false, e),
    };

    let existing_tags = parse_frontmatter(&content).tags.unwrap_or_default();
    let (new_tags, _changed) = apply_tag_delta(&existing_tags, &add_tags, &remove_tags);
    let new_content = set_tags_in_frontmatter(&content, &new_tags);

    match storage.write_note_at(root_path, &path, &new_content, None) {
        Ok(_) => {
            refresh_indexes(search_index, tag_index, &path, &new_content).await;
            (
                true,
                serde_json::json!({
                    "path": path,
                    "tags": new_tags,
                }),
            )
        }
        Err(e) => (
            false,
            serde_json::json!({ "error": format!("Failed to write note: {}", e) }),
        ),
    }
}

async fn execute_update_note_attributes(
    call: &ToolCall,
    storage: &StorageEngine,
    search_index: &SearchIndex,
    tag_index: &Arc<RwLock<TagIndex>>,
    root: Option<&Path>,
) -> (bool, serde_json::Value) {
    let path = match extract_string_arg(&call.function.arguments, "path") {
        Some(p) => p,
        None => return (false, serde_json::json!({ "error": "Missing required argument: path" })),
    };
    if let Err(e) = validate_tool_path(&path) {
        return (false, serde_json::json!({ "error": e }));
    }
    let set_map = extract_string_map(&call.function.arguments, "set").unwrap_or_default();
    let remove_list =
        extract_string_array(&call.function.arguments, "remove").unwrap_or_default();
    if set_map.is_empty() && remove_list.is_empty() {
        return (
            false,
            serde_json::json!({
                "error": "Must provide at least one of set or remove"
            }),
        );
    }

    // Block reserved keys — tags has update_note_tags; banner has its own flow.
    for k in set_map.keys().chain(remove_list.iter()) {
        if RESERVED_ATTRIBUTE_KEYS.contains(&k.as_str()) {
            return (
                false,
                serde_json::json!({
                    "error": format!(
                        "Cannot modify reserved key '{}' via update_note_attributes — use update_note_tags for tags, or update_note for banner",
                        k
                    )
                }),
            );
        }
    }

    let root_path = root.unwrap_or_else(|| Path::new("/"));
    let mut content = match read_note_for_tool(root_path, &path) {
        Ok(c) => c,
        Err(e) => return (false, e),
    };

    // `remove` takes precedence over `set` for keys present in both — matches
    // the documented contract so the caller can express "wipe X and start
    // over" in a single call.
    let remove_set: std::collections::HashSet<&str> =
        remove_list.iter().map(|s| s.as_str()).collect();
    for (k, v) in set_map.iter() {
        if remove_set.contains(k.as_str()) {
            continue;
        }
        content = set_frontmatter_key(&content, k, v);
    }
    for k in &remove_list {
        content = remove_frontmatter_key(&content, k);
    }

    match storage.write_note_at(root_path, &path, &content, None) {
        Ok(_) => {
            refresh_indexes(search_index, tag_index, &path, &content).await;
            let updated_attrs = parse_frontmatter_raw(&content);
            (
                true,
                serde_json::json!({
                    "path": path,
                    "attributes": updated_attrs,
                }),
            )
        }
        Err(e) => (
            false,
            serde_json::json!({ "error": format!("Failed to write note: {}", e) }),
        ),
    }
}

fn execute_get_note_info(
    call: &ToolCall,
    root: Option<&Path>,
) -> (bool, serde_json::Value) {
    let path = match extract_string_arg(&call.function.arguments, "path") {
        Some(p) => p,
        None => return (false, serde_json::json!({ "error": "Missing required argument: path" })),
    };
    if let Err(e) = validate_tool_path(&path) {
        return (false, serde_json::json!({ "error": e }));
    }

    let root_path = root.unwrap_or_else(|| Path::new("/"));
    let content = match read_note_for_tool(root_path, &path) {
        Ok(c) => c,
        Err(e) => return (false, e),
    };

    let fm = parse_frontmatter(&content);
    let tags = fm.tags.unwrap_or_default();
    let attributes = parse_frontmatter_raw(&content);

    (
        true,
        serde_json::json!({
            "path": path,
            "tags": tags,
            "attributes": attributes,
        }),
    )
}

fn note_info_for_path(
    root: &Path,
    relative_path: &str,
) -> Result<serde_json::Value, serde_json::Value> {
    let content = read_note_for_tool(root, relative_path)?;
    let fm = parse_frontmatter(&content);
    let tags = fm.tags.unwrap_or_default();
    let attributes = parse_frontmatter_raw(&content);
    Ok(serde_json::json!({
        "path": relative_path,
        "tags": tags,
        "attributes": attributes,
    }))
}

fn execute_list_folder_notes(
    call: &ToolCall,
    storage: &StorageEngine,
    root: Option<&Path>,
) -> (bool, serde_json::Value) {
    let folder = match extract_string_arg(&call.function.arguments, "path") {
        Some(p) => p,
        None => return (false, serde_json::json!({ "error": "Missing required argument: path" })),
    };
    // Empty folder = list from root, which we treat as valid input.
    if !folder.is_empty() {
        if let Err(e) = validate_tool_path(&folder) {
            return (false, serde_json::json!({ "error": e }));
        }
    }
    let recursive = extract_bool_arg(&call.function.arguments, "recursive").unwrap_or(true);
    let root_path = root.unwrap_or_else(|| Path::new("/"));

    let paths = match storage.list_md_files_at(root_path, &folder, recursive) {
        Ok(p) => p,
        Err(e) => {
            return (
                false,
                serde_json::json!({ "error": format!("Failed to list folder: {}", e) }),
            )
        }
    };

    let mut notes = Vec::new();
    for p in paths {
        // Skip individual unreadable notes rather than failing the whole call.
        if let Ok(info) = note_info_for_path(root_path, &p) {
            notes.push(info);
        }
    }

    (
        true,
        serde_json::json!({
            "folder": folder,
            "notes": notes,
        }),
    )
}

async fn execute_batch_update_tags(
    call: &ToolCall,
    storage: &StorageEngine,
    search_index: &SearchIndex,
    tag_index: &Arc<RwLock<TagIndex>>,
    root: Option<&Path>,
) -> (bool, serde_json::Value) {
    let folder = match extract_string_arg(&call.function.arguments, "folder_path") {
        Some(p) => p,
        None => {
            return (
                false,
                serde_json::json!({ "error": "Missing required argument: folder_path" }),
            )
        }
    };
    if !folder.is_empty() {
        if let Err(e) = validate_tool_path(&folder) {
            return (false, serde_json::json!({ "error": e }));
        }
    }
    let add_tags = extract_string_array(&call.function.arguments, "add_tags").unwrap_or_default();
    let remove_tags =
        extract_string_array(&call.function.arguments, "remove_tags").unwrap_or_default();
    if add_tags.is_empty() && remove_tags.is_empty() {
        return (
            false,
            serde_json::json!({
                "error": "Must provide at least one of add_tags or remove_tags"
            }),
        );
    }
    let recursive = extract_bool_arg(&call.function.arguments, "recursive").unwrap_or(true);
    let root_path = root.unwrap_or_else(|| Path::new("/"));

    let paths = match storage.list_md_files_at(root_path, &folder, recursive) {
        Ok(p) => p,
        Err(e) => {
            return (
                false,
                serde_json::json!({ "error": format!("Failed to list folder: {}", e) }),
            )
        }
    };

    let mut updated: Vec<String> = Vec::new();
    let mut failed: Vec<serde_json::Value> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();

    for p in &paths {
        // Read existing content; failure goes into `failed`.
        let content = match read_note_for_tool(root_path, p) {
            Ok(c) => c,
            Err(err_json) => {
                failed.push(serde_json::json!({
                    "path": p,
                    "error": err_json.get("error").cloned().unwrap_or(serde_json::Value::Null),
                }));
                continue;
            }
        };
        let existing_tags = parse_frontmatter(&content).tags.unwrap_or_default();
        let (new_tags, changed) = apply_tag_delta(&existing_tags, &add_tags, &remove_tags);
        if !changed {
            skipped.push(p.clone());
            continue;
        }
        let new_content = set_tags_in_frontmatter(&content, &new_tags);
        match storage.write_note_at(root_path, p, &new_content, None) {
            Ok(_) => {
                refresh_indexes(search_index, tag_index, p, &new_content).await;
                updated.push(p.clone());
            }
            Err(e) => failed.push(serde_json::json!({
                "path": p,
                "error": format!("Failed to write note: {}", e),
            })),
        }
    }

    (
        true,
        serde_json::json!({
            "updated": updated,
            "failed": failed,
            "skipped": skipped,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::ai::provider::ToolCallFunction;
    use tempfile::TempDir;

    /// Spin up a temp StorageEngine + empty indexes + a workspace dir for use
    /// across the new-tool tests.
    fn make_test_env() -> (TempDir, Arc<StorageEngine>, Arc<SearchIndex>, Arc<RwLock<TagIndex>>) {
        let tmp = TempDir::new().unwrap();
        let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
        let search = Arc::new(SearchIndex::new());
        let tags = Arc::new(RwLock::new(TagIndex::new()));
        (tmp, storage, search, tags)
    }

    fn make_call(name: &str, args: serde_json::Value) -> ToolCall {
        ToolCall {
            id: None,
            function: ToolCallFunction {
                name: name.to_string(),
                arguments: args,
            },
        }
    }

    fn write_note(root: &Path, path: &str, body: &str) {
        let full = root.join(path);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(full, body).unwrap();
    }

    fn read_note(root: &Path, path: &str) -> String {
        std::fs::read_to_string(root.join(path)).unwrap()
    }

    #[test]
    fn test_tool_definitions_count() {
        let defs = tool_definitions();
        assert_eq!(defs.len(), 8);
    }

    #[test]
    fn test_tool_definitions_names() {
        let defs = tool_definitions();
        let names: Vec<&str> = defs
            .iter()
            .filter_map(|d| {
                d.get("function")
                    .and_then(|f| f.get("name"))
                    .and_then(|n| n.as_str())
            })
            .collect();
        assert!(names.contains(&"create_note"));
        assert!(names.contains(&"update_note"));
        assert!(names.contains(&"search_workspace"));
        assert!(names.contains(&"update_note_tags"));
        assert!(names.contains(&"update_note_attributes"));
        assert!(names.contains(&"get_note_info"));
        assert!(names.contains(&"list_folder_notes"));
        assert!(names.contains(&"batch_update_tags"));
    }

    // ---- validate_tool_path --------------------------------------------------

    #[test]
    fn validate_tool_path_rejects_traversal_and_absolute() {
        assert!(validate_tool_path("../etc/passwd").is_err());
        assert!(validate_tool_path("foo/../bar").is_err());
        assert!(validate_tool_path("/etc/passwd").is_err());
        assert!(validate_tool_path("foo\0bar").is_err());
        assert!(validate_tool_path("").is_err());
        assert!(validate_tool_path("folder\\file.md").is_err());
        // ".." inside a segment is OK ("..hidden")
        assert!(validate_tool_path("..hidden.md").is_ok());
        assert!(validate_tool_path("notes/file.md").is_ok());
    }

    // ---- apply_tag_delta ------------------------------------------------------

    #[test]
    fn apply_tag_delta_adds_new_skips_duplicates() {
        let existing = vec!["a".to_string(), "b".to_string()];
        let (new, changed) = apply_tag_delta(&existing, &["b".to_string(), "c".to_string()], &[]);
        assert_eq!(new, vec!["a", "b", "c"]);
        assert!(changed);
    }

    #[test]
    fn apply_tag_delta_idempotent_when_no_change() {
        let existing = vec!["a".to_string()];
        let (new, changed) = apply_tag_delta(&existing, &["a".to_string()], &["x".to_string()]);
        assert_eq!(new, vec!["a"]);
        assert!(!changed);
    }

    #[test]
    fn apply_tag_delta_removes_then_adds() {
        // If a tag is in both remove and add, the net effect is "present".
        let existing = vec!["a".to_string(), "b".to_string()];
        let (new, changed) = apply_tag_delta(&existing, &["b".to_string()], &["b".to_string()]);
        assert_eq!(new, vec!["a", "b"]);
        assert!(changed); // removed then re-added → changed sequence
    }

    // ---- update_note_tags ----------------------------------------------------

    #[tokio::test]
    async fn update_note_tags_adds_tags_idempotently() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "---\ntags: [a]\n---\nbody");

        let call = make_call(
            "update_note_tags",
            serde_json::json!({ "path": "n.md", "add_tags": ["a", "b"] }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success, "should succeed: {:?}", result.result);
        let returned = result.result["tags"].as_array().unwrap();
        let names: Vec<&str> = returned.iter().filter_map(|v| v.as_str()).collect();
        assert_eq!(names, vec!["a", "b"]); // existing preserved, new added once

        // Re-run — should be a no-op for "a", "b".
        let call2 = make_call(
            "update_note_tags",
            serde_json::json!({ "path": "n.md", "add_tags": ["a", "b"] }),
        );
        let result2 = execute_tool(&call2, &storage, &search, &tags, Some(root)).await;
        assert!(result2.success);
        let body = read_note(root, "n.md");
        assert!(body.contains("[a, b]"));
    }

    #[tokio::test]
    async fn update_note_tags_removes_tags() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "---\ntags: [keep, drop]\n---\nbody");

        let call = make_call(
            "update_note_tags",
            serde_json::json!({ "path": "n.md", "remove_tags": ["drop"] }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let body = read_note(root, "n.md");
        assert!(body.contains("[keep]"));
        assert!(!body.contains("drop"));
    }

    #[tokio::test]
    async fn update_note_tags_creates_frontmatter_if_missing() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "Just body, no fm");

        let call = make_call(
            "update_note_tags",
            serde_json::json!({ "path": "n.md", "add_tags": ["new"] }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let body = read_note(root, "n.md");
        assert!(body.starts_with("---\ntags: [new]\n---\n"));
    }

    #[tokio::test]
    async fn update_note_tags_rejects_path_traversal() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        let call = make_call(
            "update_note_tags",
            serde_json::json!({ "path": "../etc/passwd", "add_tags": ["x"] }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(!result.success);
        assert!(result.result["error"].as_str().unwrap().contains("traversal"));
    }

    #[tokio::test]
    async fn update_note_tags_rejects_missing_inputs() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "body");
        let call = make_call(
            "update_note_tags",
            serde_json::json!({ "path": "n.md" }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(!result.success);
    }

    // ---- update_note_attributes ----------------------------------------------

    #[tokio::test]
    async fn update_note_attributes_sets_and_removes_keys() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "---\ntitle: Old\nstatus: draft\n---\nbody");

        let call = make_call(
            "update_note_attributes",
            serde_json::json!({
                "path": "n.md",
                "set": { "title": "New", "priority": "high" },
                "remove": ["status"],
            }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success, "{:?}", result.result);
        let attrs = result.result["attributes"].as_object().unwrap();
        assert_eq!(attrs.get("title").and_then(|v| v.as_str()), Some("New"));
        assert_eq!(attrs.get("priority").and_then(|v| v.as_str()), Some("high"));
        assert!(!attrs.contains_key("status"));
    }

    #[tokio::test]
    async fn update_note_attributes_rejects_reserved_keys() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "body");

        let cases = vec![
            serde_json::json!({ "path": "n.md", "set": { "tags": "a" } }),
            serde_json::json!({ "path": "n.md", "set": { "banner": "x.jpg" } }),
            serde_json::json!({ "path": "n.md", "remove": ["tags"] }),
            serde_json::json!({ "path": "n.md", "remove": ["banner"] }),
        ];
        for args in cases {
            let call = make_call("update_note_attributes", args);
            let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
            assert!(!result.success);
            assert!(result.result["error"].as_str().unwrap().contains("reserved"));
        }
    }

    #[tokio::test]
    async fn update_note_attributes_remove_overrides_set_for_same_key() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "---\nstatus: draft\n---\nbody");

        let call = make_call(
            "update_note_attributes",
            serde_json::json!({
                "path": "n.md",
                "set": { "status": "published" },
                "remove": ["status"],
            }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let attrs = result.result["attributes"].as_object().unwrap();
        assert!(!attrs.contains_key("status"));
    }

    // ---- get_note_info -------------------------------------------------------

    #[tokio::test]
    async fn get_note_info_returns_tags_and_attributes_excluding_banner() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(
            root,
            "n.md",
            "---\nbanner: img.jpg\ntags: [rust]\ntitle: T\n---\nbody",
        );

        let call = make_call("get_note_info", serde_json::json!({ "path": "n.md" }));
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let returned_tags: Vec<&str> = result.result["tags"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(returned_tags, vec!["rust"]);
        let attrs = result.result["attributes"].as_object().unwrap();
        assert_eq!(attrs.get("title").and_then(|v| v.as_str()), Some("T"));
        assert!(!attrs.contains_key("banner"), "banner must be excluded");
        assert!(!attrs.contains_key("tags"), "tags must be excluded from attrs");
    }

    #[tokio::test]
    async fn get_note_info_returns_empty_for_note_without_frontmatter() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "n.md", "Just body content");

        let call = make_call("get_note_info", serde_json::json!({ "path": "n.md" }));
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        assert_eq!(result.result["tags"].as_array().unwrap().len(), 0);
        assert_eq!(result.result["attributes"].as_object().unwrap().len(), 0);
    }

    // ---- list_folder_notes ---------------------------------------------------

    #[tokio::test]
    async fn list_folder_notes_recursive_with_metadata() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "a.md", "---\ntags: [x]\n---\nA");
        write_note(root, "sub/b.md", "---\ntitle: B\n---\nB");

        let call = make_call(
            "list_folder_notes",
            serde_json::json!({ "path": "", "recursive": true }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let notes = result.result["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 2);
        let a = notes.iter().find(|n| n["path"] == "a.md").unwrap();
        assert_eq!(a["tags"].as_array().unwrap().len(), 1);
        let b = notes.iter().find(|n| n["path"] == "sub/b.md").unwrap();
        assert_eq!(b["attributes"]["title"], "B");
    }

    #[tokio::test]
    async fn list_folder_notes_non_recursive_skips_subfolders() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        write_note(root, "a.md", "A");
        write_note(root, "sub/b.md", "B");

        let call = make_call(
            "list_folder_notes",
            serde_json::json!({ "path": "", "recursive": false }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let notes = result.result["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0]["path"], "a.md");
    }

    #[tokio::test]
    async fn list_folder_notes_missing_folder_errors() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        let call = make_call(
            "list_folder_notes",
            serde_json::json!({ "path": "nope" }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(!result.success);
    }

    // ---- batch_update_tags ---------------------------------------------------

    #[tokio::test]
    async fn batch_update_tags_partial_success() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        // Two notes: one without the tag (will update), one already has it (skipped).
        write_note(root, "folder/n1.md", "---\ntags: [old]\n---\nN1");
        write_note(root, "folder/n2.md", "---\ntags: [old, target]\n---\nN2");

        let call = make_call(
            "batch_update_tags",
            serde_json::json!({
                "folder_path": "folder",
                "add_tags": ["target"],
                "recursive": false,
            }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result.success);
        let updated: Vec<&str> = result.result["updated"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        let skipped: Vec<&str> = result.result["skipped"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(updated, vec!["folder/n1.md"]);
        assert_eq!(skipped, vec!["folder/n2.md"]);
        // Running again should produce zero updates (idempotency).
        let result2 = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(result2.success);
        assert_eq!(result2.result["updated"].as_array().unwrap().len(), 0);
        assert_eq!(result2.result["skipped"].as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn batch_update_tags_rejects_missing_inputs() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        let call = make_call(
            "batch_update_tags",
            serde_json::json!({ "folder_path": "f" }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(!result.success);
    }

    #[tokio::test]
    async fn batch_update_tags_rejects_traversal_in_folder_path() {
        let (tmp, storage, search, tags) = make_test_env();
        let root = tmp.path();
        let call = make_call(
            "batch_update_tags",
            serde_json::json!({
                "folder_path": "../etc",
                "add_tags": ["x"],
            }),
        );
        let result = execute_tool(&call, &storage, &search, &tags, Some(root)).await;
        assert!(!result.success);
        assert!(result.result["error"].as_str().unwrap().contains("traversal"));
    }
}

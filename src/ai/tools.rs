use crate::ai::provider::{ToolCall, ToolResult};
use crate::search::SearchIndex;
use crate::storage::StorageEngine;
use serde_json;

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
    ]
}

fn extract_string_arg(args: &serde_json::Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

pub fn execute_tool(
    call: &ToolCall,
    storage: &StorageEngine,
    search_index: &SearchIndex,
    root: Option<&std::path::Path>,
) -> ToolResult {
    match call.function.name.as_str() {
        "create_note" => {
            let (success, result) = execute_create_note(call, storage, root);
            ToolResult {
                name: call.function.name.clone(),
                success,
                result,
            }
        }
        "update_note" => {
            let (success, result) = execute_update_note(call, storage, root);
            ToolResult {
                name: call.function.name.clone(),
                success,
                result,
            }
        }
        "search_workspace" => {
            let (success, result) = execute_search(call, search_index, root);
            ToolResult {
                name: call.function.name.clone(),
                success,
                result,
            }
        }
        _ => ToolResult {
            name: call.function.name.clone(),
            success: false,
            result: serde_json::json!({ "error": format!("Unknown tool: {}", call.function.name) }),
        },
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

    if path.contains("..") || path.contains('\0') {
        return (
            false,
            serde_json::json!({ "error": "Invalid path: path traversal or null bytes not allowed" }),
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

    if path.contains("..") || path.contains('\0') {
        return (
            false,
            serde_json::json!({ "error": "Invalid path: path traversal or null bytes not allowed" }),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tool_definitions_count() {
        let defs = tool_definitions();
        assert_eq!(defs.len(), 3);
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
    }
}

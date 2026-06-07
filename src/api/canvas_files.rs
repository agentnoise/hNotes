//! Shared storage helpers, types, and HTTP handlers for JSON "canvas" files.
//!
//! A canvas file is a plain JSON document carrying a top-level `"kind"`
//! discriminator (e.g. `"whiteboard"`, `"diagram"`) so the backend can
//! validate the file type without parsing its internal schema. Whiteboards
//! (Fabric.js) and diagrams (Svelte Flow) both use these helpers; only the
//! file extension, the expected `kind`, and the empty-document template
//! differ.
//!
//! Both `whiteboards.rs` and `diagrams.rs` are thin spec + delegation
//! modules: each defines its `CanvasSpec` constant and three handler
//! functions that delegate to `handle_create` / `handle_get` /
//! `handle_update` here. File management (rename, move, trash, delete)
//! reuses the note CRUD endpoints since they operate on any path
//! regardless of extension.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use axum::{
    http::{header, StatusCode},
    response::Response,
    Json,
};
use serde::{Deserialize, Serialize};

use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;

pub use crate::storage::slug_from_name;

// ─── Per-type configuration ───────────────────────────────────────────────────

/// Per-canvas-type configuration consumed by the shared handlers. Each
/// canvas-style file format (whiteboard, diagram, and future mindmap)
/// owns a `'static CanvasSpec` constant in its module.
pub struct CanvasSpec {
    /// File extension without the dot, e.g. `"whiteboard"`.
    pub ext: &'static str,
    /// Expected value of the top-level `kind` field inside the JSON.
    pub kind: &'static str,
    /// Capitalised display name used in error messages, e.g. `"Whiteboard"`.
    pub friendly: &'static str,
    /// Default name when the create request omits one. Should include the
    /// friendly word, e.g. `"Untitled Whiteboard"`.
    pub default_name: &'static str,
    /// JSON document written to disk when a new canvas is created. Must
    /// pass `validate_canvas_json(template, kind)`.
    pub empty_template: &'static str,
}

// ─── Request / Response types ─────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct CanvasCreateRequest {
    /// Human-readable name. Defaults to `spec.default_name` when empty/absent.
    #[serde(default)]
    pub name: Option<String>,
    /// Folder path relative to workspace root. Defaults to root.
    #[serde(default)]
    pub parent_path: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CanvasCreateResponse {
    /// Relative path to the created file, including extension.
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct CanvasUpdateRequest {
    /// Raw canvas JSON string. Must parse and carry the expected `kind`.
    pub data: String,
}

#[derive(Debug, Deserialize, Default)]
pub struct CanvasQuery {
    /// Optional workspace root for scoping.
    pub root: Option<String>,
}

// ─── Low-level file primitives ────────────────────────────────────────────────

/// Build a unique `<base_slug>.<ext>` path under `parent_dir`, appending
/// `-N` (2..=99) before the extension if a file already exists.
///
/// **TOCTOU note:** This function checks `!candidate.exists()` then returns
/// the path. The caller subsequently writes to it. There is a race window
/// where another request could create the same file between the exists check
/// and the write. For canvas files, the window is small and the worst case
/// is a 409 conflict on the write (which the caller should handle). For
/// stronger atomicity, the caller can use `write_canvas_atomic` (which uses
/// `create_new(true)`) and retry with the next suffix on `AlreadyExists`.
pub fn unique_canvas_path(parent_dir: &Path, base_slug: &str, ext: &str) -> io::Result<PathBuf> {
    let candidate = parent_dir.join(format!("{}.{}", base_slug, ext));
    if !candidate.exists() {
        return Ok(candidate);
    }
    for i in 2..=99 {
        let candidate = parent_dir.join(format!("{}-{}.{}", base_slug, i, ext));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        format!("Cannot create unique name for '{}.{}'", base_slug, ext),
    ))
}

/// Validate that `data` parses as JSON and its top-level `"kind"` field
/// equals `expected_kind`.
pub fn validate_canvas_json(data: &str, expected_kind: &str) -> io::Result<()> {
    let v: serde_json::Value = serde_json::from_str(data)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("Invalid JSON: {}", e)))?;
    match v.get("kind").and_then(|k| k.as_str()) {
        Some(k) if k == expected_kind => Ok(()),
        _ => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "JSON does not contain expected \"kind\":\"{}\" field",
                expected_kind
            ),
        )),
    }
}

/// Atomically write `data` to `path` by writing a sibling temp file and
/// renaming it over the target. The temp file is the target path with a
/// `.tmp` suffix, so it stays on the same filesystem as the destination.
pub fn write_canvas_atomic(path: &Path, data: &str) -> io::Result<()> {
    let tmp_path = path.with_extension("tmp");
    {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(data.as_bytes())?;
        file.sync_all()?;
    }
    std::fs::rename(&tmp_path, path)?;
    Ok(())
}

// ─── Shared HTTP handlers ─────────────────────────────────────────────────────

/// POST /api/v1/<canvas-type> — create a new canvas file of `spec.ext`.
///
/// Each canvas module (whiteboards/diagrams) wraps this with a thin
/// adapter that passes its own `&'static CanvasSpec`. The body is the
/// shared [`CanvasCreateRequest`]; the response is the shared
/// [`CanvasCreateResponse`].
pub async fn handle_create(
    spec: &'static CanvasSpec,
    state: AppState,
    query: CanvasQuery,
    req: CanvasCreateRequest,
) -> Result<(StatusCode, Json<CanvasCreateResponse>), AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let name = req
        .name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| spec.default_name.to_string());
    let parent = req.parent_path.unwrap_or_default();

    let response = blocking(move || -> io::Result<CanvasCreateResponse> {
        let base_slug = slug_from_name(&name);
        if base_slug.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{} name produces an empty slug", spec.friendly),
            ));
        }

        // Resolve and validate the parent directory
        let parent_dir = if parent.trim().is_empty() {
            effective_root.clone()
        } else {
            crate::storage::PathUtil::sanitize_path(&effective_root, &parent)?
        };

        if !parent_dir.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Parent directory '{}' does not exist", parent),
            ));
        }

        let file_path = unique_canvas_path(&parent_dir, &base_slug, spec.ext)?;
        write_canvas_atomic(&file_path, spec.empty_template)?;

        // Build relative path from effective_root
        let rel = file_path
            .strip_prefix(&effective_root)
            .unwrap_or(&file_path)
            .to_string_lossy()
            .into_owned();

        Ok(CanvasCreateResponse { path: rel })
    })
    .await??;

    Ok((StatusCode::CREATED, Json(response)))
}

/// GET /api/v1/<canvas-type>/*path — return the raw canvas JSON.
///
/// Validates the file exists, has the expected extension, and parses as
/// JSON (catches corruption early without committing to a schema). Sets
/// `Cache-Control: no-store` so an in-flight save doesn't fight with a
/// CDN cache.
pub async fn handle_get(
    spec: &'static CanvasSpec,
    state: AppState,
    query: CanvasQuery,
    path: String,
) -> Result<Response, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let data = blocking(move || -> io::Result<String> {
        let file_path = crate::storage::PathUtil::sanitize_path(&effective_root, &path)?;

        if !file_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("{} not found", spec.friendly),
            ));
        }
        if file_path.extension().and_then(|s| s.to_str()) != Some(spec.ext) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Path does not point to a .{} file", spec.ext),
            ));
        }

        // Read and validate the JSON to catch corrupt files early
        let content = std::fs::read_to_string(&file_path)?;
        let _: serde_json::Value = serde_json::from_str(&content).map_err(|e| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Corrupt {} JSON: {}", spec.kind, e),
            )
        })?;
        Ok(content)
    })
    .await??;

    Response::builder()
        .status(StatusCode::OK)
        .header(
            header::CONTENT_TYPE,
            header::HeaderValue::from_static("application/json"),
        )
        .header(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        )
        .body(data.into())
        .map_err(|e| {
            AppError::new(std::io::Error::other(format!(
                "Failed to build response: {}",
                e
            )))
        })
}

/// PUT /api/v1/<canvas-type>/*path — overwrite the canvas with validated JSON.
///
/// The body's `data` field must parse as JSON and carry the expected
/// `kind`; write_canvas_atomic ensures partial writes don't surface to a
/// concurrent reader.
pub async fn handle_update(
    spec: &'static CanvasSpec,
    state: AppState,
    query: CanvasQuery,
    path: String,
    req: CanvasUpdateRequest,
) -> Result<StatusCode, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    blocking(move || -> io::Result<()> {
        let file_path = crate::storage::PathUtil::sanitize_path(&effective_root, &path)?;

        if file_path.extension().and_then(|s| s.to_str()) != Some(spec.ext) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Path does not point to a .{} file", spec.ext),
            ));
        }

        validate_canvas_json(&req.data, spec.kind)?;
        write_canvas_atomic(&file_path, &req.data)?;
        Ok(())
    })
    .await??;

    Ok(StatusCode::NO_CONTENT)
}

// ─── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_unique_canvas_path_no_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = unique_canvas_path(dir.path(), "my-board", "whiteboard").unwrap();
        assert_eq!(path, dir.path().join("my-board.whiteboard"));
    }

    #[test]
    fn test_unique_canvas_path_with_conflict() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("my-board.whiteboard"), "{}").unwrap();
        let path = unique_canvas_path(dir.path(), "my-board", "whiteboard").unwrap();
        assert_eq!(path, dir.path().join("my-board-2.whiteboard"));
    }

    #[test]
    fn test_validate_canvas_json_valid() {
        assert!(validate_canvas_json(r#"{"kind":"whiteboard","version":1}"#, "whiteboard").is_ok());
        assert!(validate_canvas_json(r#"{"kind":"diagram","nodes":[]}"#, "diagram").is_ok());
    }

    #[test]
    fn test_validate_canvas_json_invalid() {
        // Not JSON
        assert!(validate_canvas_json("not json", "whiteboard").is_err());
        // Wrong kind
        assert!(validate_canvas_json(r#"{"kind":"diagram"}"#, "whiteboard").is_err());
        // Missing kind
        assert!(validate_canvas_json(r#"{"version":1}"#, "whiteboard").is_err());
        // Empty object
        assert!(validate_canvas_json("{}", "whiteboard").is_err());
    }

    #[test]
    fn test_write_canvas_atomic() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("test.whiteboard");
        write_canvas_atomic(&file, r#"{"kind":"whiteboard"}"#).unwrap();
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            r#"{"kind":"whiteboard"}"#
        );
        // No temp file left behind
        assert!(!dir.path().join("test.whiteboard.tmp").exists());
    }
}

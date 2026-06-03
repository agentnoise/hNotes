//! Shared storage helpers for JSON "canvas" files.
//!
//! A canvas file is a plain JSON document carrying a top-level `"kind"`
//! discriminator (e.g. `"whiteboard"`, `"diagram"`) so the backend can
//! validate the file type without parsing its internal schema. Whiteboards
//! (Fabric.js) and diagrams (Svelte Flow) both use these helpers; only the
//! file extension and the expected `kind` differ.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub use crate::storage::slug_from_name;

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

//! Workspace marker sidecar — `.hnotes-workspace`.
//!
//! Each registered workspace root carries a small JSON marker file at its
//! root. The marker is the user's explicit "this directory is an hnotes
//! workspace" consent: workspace registration only accepts a path when the
//! marker exists, OR when the request asks to initialize one (which the UI
//! does after the user has gone through the choose-folder + name + create
//! flow).
//!
//! The marker also catches the API-key abuse / fat-finger case: a script
//! that doesn't pass `initialize: true` will be rejected with a structured
//! error code rather than silently registering `/etc` as a workspace root.

use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};

/// Sidecar filename written at the workspace root.
pub const MARKER_FILENAME: &str = ".hnotes-workspace";

/// Current schema version for the marker file. Bump when the JSON shape
/// changes incompatibly; readers should ignore unknown fields and tolerate
/// older versions.
pub const MARKER_VERSION: u32 = 1;

/// On-disk representation of the marker sidecar.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Marker {
    /// Schema version. Bumped on incompatible changes.
    pub version: u32,
    /// Workspace UUID this directory is registered under.
    pub workspace_id: String,
    /// Marker creation timestamp (Unix epoch seconds).
    pub created_at: u64,
}

/// The full path to the marker file for a workspace rooted at `root`.
pub fn marker_path(root: &Path) -> PathBuf {
    root.join(MARKER_FILENAME)
}

/// True iff a marker file already exists at the workspace root.
pub fn has_marker(root: &Path) -> bool {
    marker_path(root).exists()
}

/// Read and parse the marker at `root`. Returns `None` if the file is
/// missing or unreadable; callers that need to distinguish "missing" from
/// "corrupt" should use `has_marker` first.
pub fn read_marker(root: &Path) -> Option<Marker> {
    let bytes = std::fs::read(marker_path(root)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Atomically write a marker for `workspace_id` at `root`. If the marker
/// already exists it is overwritten (used by the startup migration to
/// reconcile when a workspace's ID changes — though in practice IDs are
/// immutable, so this is a no-op in steady state).
pub fn write_marker(root: &Path, workspace_id: &str) -> io::Result<()> {
    let marker = Marker {
        version: MARKER_VERSION,
        workspace_id: workspace_id.to_string(),
        created_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    };
    crate::storage::atomic_write_json(&marker_path(root), &marker)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marker_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_marker(dir.path()));
        write_marker(dir.path(), "workspace-abc").unwrap();
        assert!(has_marker(dir.path()));

        let read = read_marker(dir.path()).expect("marker should parse");
        assert_eq!(read.version, MARKER_VERSION);
        assert_eq!(read.workspace_id, "workspace-abc");
        assert!(read.created_at > 0);
    }

    #[test]
    fn read_marker_returns_none_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_marker(dir.path()).is_none());
    }

    #[test]
    fn read_marker_returns_none_when_corrupt() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(marker_path(dir.path()), "not json").unwrap();
        // has_marker is a presence check — corrupt files still count.
        assert!(has_marker(dir.path()));
        assert!(read_marker(dir.path()).is_none());
    }

    #[test]
    fn write_marker_is_atomic_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        write_marker(dir.path(), "id-1").unwrap();
        write_marker(dir.path(), "id-2").unwrap();
        let read = read_marker(dir.path()).unwrap();
        assert_eq!(read.workspace_id, "id-2");
    }
}

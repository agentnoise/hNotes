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

    /// Parse the marker file directly from disk for assertions. Used
    /// only by tests; production code calls `has_marker` (existence
    /// check is the only thing the workspace registration flow needs).
    fn parse_marker_for_test(root: &Path) -> Option<Marker> {
        let bytes = std::fs::read(marker_path(root)).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    #[test]
    fn marker_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_marker(dir.path()));
        write_marker(dir.path(), "workspace-abc").unwrap();
        assert!(has_marker(dir.path()));

        let parsed = parse_marker_for_test(dir.path()).expect("marker should parse");
        assert_eq!(parsed.version, MARKER_VERSION);
        assert_eq!(parsed.workspace_id, "workspace-abc");
        assert!(parsed.created_at > 0);
    }

    #[test]
    fn has_marker_false_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_marker(dir.path()));
    }

    #[test]
    fn has_marker_true_for_corrupt_file() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(marker_path(dir.path()), "not json").unwrap();
        // has_marker is a presence check — corrupt files still count.
        // This guarantees workspace registration doesn't silently
        // re-init over a corrupted marker.
        assert!(has_marker(dir.path()));
    }

    #[test]
    fn write_marker_is_atomic_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        write_marker(dir.path(), "id-1").unwrap();
        write_marker(dir.path(), "id-2").unwrap();
        let parsed = parse_marker_for_test(dir.path()).unwrap();
        assert_eq!(parsed.workspace_id, "id-2");
    }
}

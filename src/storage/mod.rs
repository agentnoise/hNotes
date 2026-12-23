use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

pub mod crud;
pub mod helpers;
pub mod managed;
pub mod path_util;
pub mod pdf_sidecar;
#[cfg(test)]
mod tests;
pub mod trash;
pub mod tree;
pub mod types;
pub mod folder_overview;
pub mod workspace_config;

// Only items actually consumed through `storage::*` are re-exported.
// Submodule-path consumers (`storage::helpers::*`, `storage::types::*`)
// don't need a shortcut and the unused re-exports just confused the
// dead-code lint after §60's marker sweep.
pub use helpers::{
    atomic_write_bytes, atomic_write_json, is_write_conflict, slug_from_name, walk_workspace,
};
pub use path_util::PathUtil;
pub use types::{FileNode, TrashEntry, NOTE_EXT, WHITEBOARD_EXT, WNOTE_EXT};
// Storage tests reach these constants through `storage::*`; production
// code uses them via `storage::types::*` directly.
#[cfg(test)]
pub use types::{TRASH_DIR_NAME, TRASH_METADATA_FILE};

/// StorageEngine handles the mapping of the filesystem to the application's note tree.
pub struct StorageEngine {
    /// Root data directory. Visible within the crate for path stripping.
    pub(crate) root_dir: PathBuf,
    /// Mutex lock to serialize metadata load-modify-save sequences in trash operations.
    metadata_lock: Mutex<()>,
}

impl StorageEngine {
    pub fn root_dir(&self) -> &std::path::Path {
        &self.root_dir
    }

    /// Creates a new StorageEngine, ensuring the root directory exists.
    pub fn new(root_dir: PathBuf) -> Self {
        if !root_dir.exists() {
            fs::create_dir_all(&root_dir)
                .unwrap_or_else(|e| {
                    tracing::error!(path = %root_dir.display(), error = %e, "Failed to create root directory");
                });
        }
        Self {
            root_dir,
            metadata_lock: Mutex::new(()),
        }
    }

    /// Test-only shortcut that converts an absolute filesystem path to a
    /// relative path from the engine's own `root_dir`. Production code
    /// passes an explicit base via `relative_path_from`.
    #[cfg(test)]
    pub fn relative_path(&self, abs_path: &std::path::Path) -> String {
        self.relative_path_from(abs_path, &self.root_dir)
    }

    /// Converts an absolute filesystem path to a relative path from the given base.
    /// Returns the original path if stripping the prefix fails.
    /// Canonicalizes both paths before comparison. `/`-separated on every platform.
    pub fn relative_path_from(&self, abs_path: &std::path::Path, base: &std::path::Path) -> String {
        if let Ok(canonical_base) = base.canonicalize() {
            if let Ok(canonical_path) = abs_path.canonicalize() {
                if let Ok(stripped) = canonical_path.strip_prefix(&canonical_base) {
                    return crate::storage::path_util::to_slash(stripped);
                }
            }
        }
        crate::storage::path_util::to_slash(abs_path.strip_prefix(base).unwrap_or(abs_path))
    }
}

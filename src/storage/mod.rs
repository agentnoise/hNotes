use std::path::PathBuf;
use std::sync::Mutex;
use std::fs;

pub mod types;
pub mod path_util;
pub mod helpers;
pub mod tree;
pub mod crud;
pub mod trash;
#[cfg(test)]
mod tests;

// Re-export public items for backward compatibility
// Some re-exports are used by downstream consumers or tests;
// suppress unused-import warnings at the module level.
#[allow(unused_imports)]
pub use types::{FileNode, TrashEntry, TRASH_DIR_NAME, TRASH_METADATA_FILE, WRITE_CONFLICT_PREFIX, EXDEV_ERROR_CODE};
#[allow(unused_imports)]
pub use path_util::PathUtil;
#[allow(unused_imports)]
pub use helpers::{is_write_conflict, rename_with_fallback, rename_exclusive, copy_dir_recursive};

/// StorageEngine handles the mapping of the filesystem to the application's note tree.
pub struct StorageEngine {
    /// Root data directory. Visible within the crate for path stripping.
    pub(crate) root_dir: PathBuf,
    /// Mutex lock to serialize metadata load-modify-save sequences in trash operations.
    metadata_lock: Mutex<()>,
}

impl StorageEngine {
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

    /// Converts an absolute filesystem path to a relative path from root_dir.
    /// Returns the original path if stripping the prefix fails.
    /// Handles the case where root_dir is relative but abs_path is absolute
    /// (or vice versa) by canonicalizing both paths before comparison.
    pub fn relative_path(&self, abs_path: &std::path::Path) -> String {
        if let Ok(canonical_root) = self.root_dir.canonicalize() {
            if let Ok(canonical_path) = abs_path.canonicalize() {
                if let Ok(stripped) = canonical_path.strip_prefix(&canonical_root) {
                    return stripped.to_string_lossy().into_owned();
                }
            }
        }
        // Fallback: try direct prefix strip
        abs_path
            .strip_prefix(&self.root_dir)
            .unwrap_or(abs_path)
            .to_string_lossy()
            .into_owned()
    }
}

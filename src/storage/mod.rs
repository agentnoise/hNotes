use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

pub mod crud;
pub mod helpers;
pub mod managed;
pub mod path_util;
#[cfg(test)]
mod tests;
pub mod trash;
pub mod tree;
pub mod types;

// Re-export public items for backward compatibility
// Some re-exports are used by downstream consumers or tests;
// suppress unused-import warnings at the module level.
#[allow(unused_imports)]
pub use helpers::{
    atomic_write_bytes, atomic_write_bytes_unique, atomic_write_json, copy_dir_recursive,
    is_write_conflict, overview_note_name, prefix_path_for_index, rename_exclusive,
    rename_with_fallback, slug_from_name, walk_md_files, walk_md_files_in_dir, walk_workspace,
};
#[allow(unused_imports)]
pub use path_util::PathUtil;
#[allow(unused_imports)]
pub use types::{
    FileNode, TrashEntry, DIAGRAM_EXT, EXDEV_ERROR_CODE, NOTE_EXT, NOTEBOOK_EXT,
    TRASH_DIR_NAME, TRASH_METADATA_FILE, WHITEBOARD_EXT, WRITE_CONFLICT_PREFIX,
};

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

    /// Converts an absolute filesystem path to a relative path from root_dir.
    /// Returns the original path if stripping the prefix fails.
    /// Handles the case where root_dir is relative but abs_path is absolute
    /// (or vice versa) by canonicalizing both paths before comparison.
    #[allow(dead_code)]
    pub fn relative_path(&self, abs_path: &std::path::Path) -> String {
        self.relative_path_from(abs_path, &self.root_dir)
    }

    /// Converts an absolute filesystem path to a relative path from the given base.
    /// Returns the original path if stripping the prefix fails.
    /// Canonicalizes both paths before comparison.
    pub fn relative_path_from(&self, abs_path: &std::path::Path, base: &std::path::Path) -> String {
        if let Ok(canonical_base) = base.canonicalize() {
            if let Ok(canonical_path) = abs_path.canonicalize() {
                if let Ok(stripped) = canonical_path.strip_prefix(&canonical_base) {
                    return stripped.to_string_lossy().into_owned();
                }
            }
        }
        abs_path
            .strip_prefix(base)
            .unwrap_or(abs_path)
            .to_string_lossy()
            .into_owned()
    }
}

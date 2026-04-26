use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::time::SystemTime;

use super::helpers::{rename_exclusive, rename_with_fallback};
use super::path_util::PathUtil;
use super::types::WRITE_CONFLICT_PREFIX;
use super::StorageEngine;

impl StorageEngine {
    pub fn create_note(&self, user_path: &str) -> io::Result<PathBuf> {
        let safe_path = PathUtil::sanitize_path(&self.root_dir, user_path)?;
        let mut final_path = safe_path;
        if final_path.extension().and_then(|s| s.to_str()) != Some("md") {
            final_path.set_extension("md");
        }
        if final_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Note already exists",
            ));
        }
        if let Some(parent) = final_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::File::create(&final_path)?;
        Ok(final_path)
    }

    pub fn create_folder(&self, user_path: &str) -> io::Result<PathBuf> {
        let safe_path = PathUtil::sanitize_path(&self.root_dir, user_path)?;
        if safe_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Folder already exists",
            ));
        }
        fs::create_dir_all(&safe_path)?;

        // Auto-create the overview note inside the new folder.
        // The overview note follows the pattern <folder_path>/.<folder_name>.md
        // e.g., "projects" → "projects/.projects.md"
        // Idempotent-safe: if the file already exists, do not overwrite it.
        if let Some(dir_name) = safe_path.file_name().and_then(|n| n.to_str()) {
            let overview_name = format!(".{}.md", dir_name);
            let overview_path = safe_path.join(&overview_name);
            if !overview_path.exists() {
                // Create an empty overview note
                if let Err(e) = fs::File::create(&overview_path) {
                    tracing::warn!(
                        path = %overview_path.display(),
                        error = %e,
                        "Failed to create overview note for folder"
                    );
                    // Non-fatal: the folder was created successfully,
                    // the overview note is optional.
                }
            }
        }

        Ok(safe_path)
    }

    /// Returns the content and modification time of a folder's overview note.
    ///
    /// The overview note is named `.<folder_name>.md` and lives inside the folder.
    /// Returns `NotFound` if the folder has no overview note.
    pub fn get_folder_overview(&self, folder_path: &str) -> io::Result<(String, SystemTime)> {
        let safe_path = PathUtil::sanitize_path(&self.root_dir, folder_path)?;

        if !safe_path.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "Folder not found",
            ));
        }

        let dir_name = safe_path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| io::Error::new(
                io::ErrorKind::InvalidInput,
                "Cannot determine folder name",
            ))?;

        let overview_name = format!(".{}.md", dir_name);
        let overview_path = safe_path.join(&overview_name);

        if !overview_path.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Overview note '{}' not found in folder", overview_name),
            ));
        }

        let content = fs::read_to_string(&overview_path)?;
        let metadata = fs::metadata(&overview_path)?;
        let modified = metadata.modified()?;

        Ok((content, modified))
    }

    /// Opens a note file for streaming, returning the file handle, modification
    /// time, and file size in bytes.
    ///
    /// The file is opened synchronously within the same call that validates the path
    /// and reads metadata, eliminating the TOCTOU race window between validation and
    /// async file opening. The returned `std::fs::File` handle can be converted to
    /// `tokio::fs::File` via `tokio::fs::File::from_std()` for async streaming.
    ///
    /// The file size is obtained from the same `metadata()` call as the modification
    /// time, avoiding a redundant syscall (M16).
    pub fn open_note(&self, user_path: &str) -> io::Result<(std::fs::File, SystemTime, u64)> {
        let safe_path = PathUtil::sanitize_path(&self.root_dir, user_path)?;
        if !safe_path.is_file() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "Note not found"));
        }
        let file = std::fs::File::open(&safe_path)?;
        let metadata = file.metadata()?;
        let modified = metadata.modified()?;
        let size = metadata.len();
        Ok((file, modified, size))
    }

    /// Moves or renames a file/folder. Used by the PUT /api/notes/move endpoint.
    ///
    /// For files (non-directories), the `.md` extension is enforced on the
    /// destination path, matching the behavior of `create_note` and `write_note`.
    /// For directories, the destination path is used as-is.
    ///
    /// Uses `rename_exclusive` to avoid TOCTOU races on the destination check.
    pub fn move_or_rename(&self, old_user_path: &str, new_user_path: &str) -> io::Result<PathBuf> {
        let old_safe_path = PathUtil::sanitize_path(&self.root_dir, old_user_path)?;
        let mut new_safe_path = PathUtil::sanitize_path(&self.root_dir, new_user_path)?;
        if !old_safe_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "Source path not found",
            ));
        }
        // P2-009: Enforce .md extension for files (non-directories) at destination
        if !old_safe_path.is_dir()
            && new_safe_path.extension().and_then(|s| s.to_str()) != Some("md")
        {
            new_safe_path.set_extension("md");
        }
        // P2-010: Use rename_exclusive to avoid TOCTOU race on destination exists check
        if let Some(parent) = new_safe_path.parent() {
            fs::create_dir_all(parent)?;
        }
        rename_exclusive(&old_safe_path, &new_safe_path)?;

        // Rename the overview note inside a renamed directory.
        // If a folder "projects" has ".projects.md" inside it, and it's renamed
        // to "work-projects", the overview note should become ".work-projects.md".
        if new_safe_path.is_dir() {
            let old_dir_name = old_safe_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            let new_dir_name = new_safe_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");

            if !old_dir_name.is_empty() && !new_dir_name.is_empty() && old_dir_name != new_dir_name {
                let old_overview_name = format!(".{}.md", old_dir_name);
                let new_overview_name = format!(".{}.md", new_dir_name);
                let old_overview_path = new_safe_path.join(&old_overview_name);
                let new_overview_path = new_safe_path.join(&new_overview_name);

                // Only rename if the old overview note exists and the new name doesn't
                if old_overview_path.exists() && !new_overview_path.exists() {
                    if let Err(e) = fs::rename(&old_overview_path, &new_overview_path) {
                        tracing::warn!(
                            old_path = %old_overview_path.display(),
                            new_path = %new_overview_path.display(),
                            error = %e,
                            "Failed to rename overview note during folder rename"
                        );
                        // Non-fatal: the folder rename succeeded, but the overview
                        // note keeps its old name. The file tree will show
                        // overview_path: null for this folder.
                    }
                }
            }
        }

        Ok(new_safe_path)
    }

    /// Writes note content atomically using a temporary file.
    ///
    /// # Optimistic Concurrency Control
    ///
    /// If `expected_modified` is `Some(timestamp)`, the method checks that the file's
    /// current modification time matches the expected value before writing. If the file
    /// was modified by another process since the last read, a write conflict error is
    /// returned. Use `is_write_conflict()` to detect this error at the API layer.
    ///
    /// Pass `None` to skip the concurrency check (unconditional write).
    pub fn write_note(
        &self,
        user_path: &str,
        content: &str,
        expected_modified: Option<SystemTime>,
    ) -> io::Result<PathBuf> {
        let safe_path = PathUtil::sanitize_path(&self.root_dir, user_path)?;

        // Ensure .md extension
        let mut final_path = safe_path;
        if final_path.extension().and_then(|s| s.to_str()) != Some("md") {
            final_path.set_extension("md");
        }

        // Optimistic concurrency check
        // Compare at second-level precision since the client sends epoch seconds
        // and SystemTime has nanosecond resolution. Truncating both avoids false
        // conflicts from sub-second differences (OCC precision fix).
        if let Some(expected) = expected_modified {
            if final_path.exists() {
                let current_modified = fs::metadata(&final_path)?.modified()?;
                let current_secs = current_modified
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let expected_secs = expected
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                if current_secs != expected_secs {
                    return Err(io::Error::other(format!(
                        "{} file modified since last read: {}",
                        WRITE_CONFLICT_PREFIX, user_path
                    )));
                }
            } else {
                // File was deleted since the read — also a conflict
                return Err(io::Error::other(format!(
                    "{} file deleted since last read: {}",
                    WRITE_CONFLICT_PREFIX, user_path
                )));
            }
        }

        // Create a temporary file in the same directory as the target file
        let parent_dir = final_path.parent().unwrap_or(&self.root_dir);
        let temp_file_name = format!(".tmp_{}.md", uuid::Uuid::new_v4());
        let temp_path = parent_dir.join(temp_file_name);

        // Write content to temp file
        {
            let mut file = fs::File::create(&temp_path)?;
            file.write_all(content.as_bytes())?;
            file.sync_all()?;
        }

        // Atomic swap: replace target file with temporary file
        rename_with_fallback(&temp_path, &final_path)?;

        Ok(final_path)
    }
}

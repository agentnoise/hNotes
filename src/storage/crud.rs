use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use super::helpers::{atomic_write_bytes_unique, overview_note_name, rename_exclusive};
use super::path_util::PathUtil;
use super::types::{NOTE_EXT, WRITE_CONFLICT_PREFIX};
use crate::databases::HNOTESDB_EXT_BARE;
use super::StorageEngine;

impl StorageEngine {
    #[cfg(test)]
    pub fn create_note(&self, user_path: &str) -> io::Result<PathBuf> {
        self.create_note_at(&self.root_dir, user_path)
    }

    /// Create a note relative to a specified root directory (for workspace scoping).
    pub fn create_note_at(&self, root: &Path, user_path: &str) -> io::Result<PathBuf> {
        let safe_path = PathUtil::sanitize_path(root, user_path)?;
        let mut final_path = safe_path;
        if final_path.extension().and_then(|s| s.to_str()) != Some(NOTE_EXT) {
            final_path.set_extension(NOTE_EXT);
        }
        if let Some(parent) = final_path.parent() {
            fs::create_dir_all(parent)?;
        }
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&final_path)
        {
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "Note already exists",
                ));
            }
            Err(e) => return Err(e),
        }
        Ok(final_path)
    }

    #[cfg(test)]
    pub fn create_folder(&self, user_path: &str) -> io::Result<PathBuf> {
        self.create_folder_at(&self.root_dir, user_path)
    }

    /// Create a folder relative to a specified root directory (for workspace scoping).
    pub fn create_folder_at(&self, root: &Path, user_path: &str) -> io::Result<PathBuf> {
        let safe_path = PathUtil::sanitize_path(root, user_path)?;
        if safe_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Folder already exists",
            ));
        }
        fs::create_dir_all(&safe_path)?;

        if let Some(dir_name) = safe_path.file_name().and_then(|n| n.to_str()) {
            let overview_name = overview_note_name(dir_name);
            let overview_path = safe_path.join(&overview_name);
            if !overview_path.exists() {
                if let Err(e) = fs::File::create(&overview_path) {
                    tracing::warn!(
                        path = %overview_path.display(),
                        error = %e,
                        "Failed to create overview note for folder"
                    );
                }
            }
        }

        Ok(safe_path)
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
    ///
    /// **Note**: Not currently called from API handlers (get_note reads bytes directly
    /// for frontmatter parsing). Retained for unit tests and potential future streaming use.
    #[cfg(test)]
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
    #[cfg(test)]
    pub fn move_or_rename(&self, old_user_path: &str, new_user_path: &str) -> io::Result<PathBuf> {
        self.move_or_rename_at(&self.root_dir, old_user_path, new_user_path)
    }

    /// Move or rename relative to a specified root directory (for workspace scoping).
    pub fn move_or_rename_at(
        &self,
        root: &Path,
        old_user_path: &str,
        new_user_path: &str,
    ) -> io::Result<PathBuf> {
        let old_safe_path = PathUtil::sanitize_path(root, old_user_path)?;
        let mut new_safe_path = PathUtil::sanitize_path(root, new_user_path)?;
        if !old_safe_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "Source path not found",
            ));
        }
        if !old_safe_path.is_dir() {
            // A file keeps its type: a PDF or handwritten note renamed to
            // `x.md` would no longer open. Names without an extension get it.
            let new_ext = new_safe_path.extension().and_then(|s| s.to_str());
            match old_safe_path.extension().and_then(|s| s.to_str()) {
                Some(ext) if !new_ext.is_some_and(|n| n.eq_ignore_ascii_case(ext)) => {
                    new_safe_path.set_extension(ext);
                }
                None if new_ext != Some(NOTE_EXT) => {
                    new_safe_path.set_extension(NOTE_EXT);
                }
                _ => {}
            }
        }
        if let Some(parent) = new_safe_path.parent() {
            fs::create_dir_all(parent)?;
        }
        rename_exclusive(&old_safe_path, &new_safe_path)?;
        super::pdf_sidecar::follow_move(root, &old_safe_path, &new_safe_path);

        // §78 a database's text twin moves with it, or it would be rebuilt
        // at the old path.
        if new_safe_path.extension().and_then(|e| e.to_str()) == Some(HNOTESDB_EXT_BARE) {
            let (old_twin, new_twin) = (
                crate::databases::twin::twin_path(&old_safe_path),
                crate::databases::twin::twin_path(&new_safe_path),
            );
            if old_twin.exists() && !new_twin.exists() {
                if let Err(e) = fs::rename(&old_twin, &new_twin) {
                    tracing::warn!(error = %e, "Failed to move a database's text twin");
                }
            }
        }

        if new_safe_path.is_dir() {
            let old_dir_name = old_safe_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            let new_dir_name = new_safe_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");

            if !old_dir_name.is_empty() && !new_dir_name.is_empty() && old_dir_name != new_dir_name
            {
                let old_overview_name = overview_note_name(old_dir_name);
                let new_overview_name = overview_note_name(new_dir_name);
                let old_overview_path = new_safe_path.join(&old_overview_name);
                let new_overview_path = new_safe_path.join(&new_overview_name);

                if old_overview_path.exists() && !new_overview_path.exists() {
                    if let Err(e) = fs::rename(&old_overview_path, &new_overview_path) {
                        tracing::warn!(
                            old_path = %old_overview_path.display(),
                            new_path = %new_overview_path.display(),
                            error = %e,
                            "Failed to rename overview note during folder rename"
                        );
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
    #[cfg(test)]
    pub fn write_note(
        &self,
        user_path: &str,
        content: &str,
        expected_modified: Option<SystemTime>,
    ) -> io::Result<PathBuf> {
        self.write_note_at(&self.root_dir, user_path, content, expected_modified)
    }

    /// Write note content relative to a specified root directory (for workspace scoping).
    pub fn write_note_at(
        &self,
        root: &Path,
        user_path: &str,
        content: &str,
        expected_modified: Option<SystemTime>,
    ) -> io::Result<PathBuf> {
        let safe_path = PathUtil::sanitize_path(root, user_path)?;

        let mut final_path = safe_path;
        if final_path.extension().and_then(|s| s.to_str()) != Some(NOTE_EXT) {
            final_path.set_extension(NOTE_EXT);
        }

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
                return Err(io::Error::other(format!(
                    "{} file deleted since last read: {}",
                    WRITE_CONFLICT_PREFIX, user_path
                )));
            }
        }

        atomic_write_bytes_unique(&final_path, content.as_bytes())?;

        Ok(final_path)
    }

    /// List `.md` files inside `folder_user_path` (relative to `root`),
    /// returning forward-slash paths relative to `root`.
    ///
    /// - `recursive = true` walks subfolders.
    /// - Dot-prefixed files and directories are skipped — same rule used by
    ///   `build_tree`, hiding `.trash`, `.assets`, overview notes, etc.
    /// - Returns `NotFound` if the folder doesn't exist.
    /// - An empty `folder_user_path` lists from `root` itself.
    pub fn list_md_files_at(
        &self,
        root: &Path,
        folder_user_path: &str,
        recursive: bool,
    ) -> io::Result<Vec<String>> {
        let folder_path = if folder_user_path.is_empty() || folder_user_path == "." {
            root.to_path_buf()
        } else {
            PathUtil::sanitize_path(root, folder_user_path)?
        };
        if !folder_path.exists() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "Folder not found"));
        }
        if !folder_path.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Path is not a directory",
            ));
        }

        let canonical_root = crate::storage::path_util::canonicalize(root)?;
        let mut out = Vec::new();
        walk_md_files(&folder_path, &canonical_root, recursive, &mut out)?;
        out.sort();
        Ok(out)
    }
}

/// Collect `.md` file paths under `dir`, returning paths relative
/// to `canonical_root` with forward-slash separators. Dispatches between
/// the two canonical walkers in `storage::helpers` based on `recursive`;
/// both arms apply the same dot-entry skip + `.md` filter (the helpers
/// own that policy).
fn walk_md_files(
    dir: &Path,
    canonical_root: &Path,
    recursive: bool,
    out: &mut Vec<String>,
) -> io::Result<()> {
    let mut collect = |abs_path: &Path, fallback: &Path| {
        let canonical_path = crate::storage::path_util::canonicalize(abs_path)
            .unwrap_or_else(|_| abs_path.to_path_buf());
        out.push(forward_slash_relative(
            &canonical_path,
            canonical_root,
            fallback,
        ));
    };
    if recursive {
        crate::storage::helpers::walk_md_files(dir, canonical_root, |abs_path, _rel, _meta| {
            collect(abs_path, abs_path);
        })
    } else {
        crate::storage::helpers::walk_md_files_in_dir(dir, |abs_path| {
            let fallback = abs_path.strip_prefix(dir).unwrap_or(abs_path);
            collect(abs_path, fallback);
        })
    }
}

/// Convert `canonical_path` to a forward-slash relative path under
/// `canonical_root`. If `strip_prefix` fails (because the canonical path
/// is on a different volume or symlink chain than the root), fall back
/// to `fallback` — the recursive walker uses the original absolute path,
/// the non-recursive lister uses the dir-relative path. Either way the
/// caller gets a stable, OS-portable forward-slash string.
fn forward_slash_relative(canonical_path: &Path, canonical_root: &Path, fallback: &Path) -> String {
    let rel: &Path = canonical_path
        .strip_prefix(canonical_root)
        .unwrap_or(fallback);
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

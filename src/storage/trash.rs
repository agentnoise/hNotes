use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use chrono::Utc;

use super::helpers::rename_with_fallback;
use super::path_util::PathUtil;
use super::types::{TrashEntry, TRASH_DIR_NAME, TRASH_METADATA_FILE};
use super::StorageEngine;

/// SQLite WAL-mode sidecar extensions paired with `.hnotesdb` databases.
/// `with_extension("hnotesdb-wal")` on `foo.hnotesdb` produces
/// `foo.hnotesdb-wal`, which matches what SQLite writes alongside the main
/// database file.
const SIDECAR_EXTS: &[&str] = &["hnotesdb-wal", "hnotesdb-shm"];

/// Yields the WAL/SHM sidecar paths a `.hnotesdb` file could have, whether
/// or not they currently exist. Callers filter on `.exists()` and decide
/// the action (move / restore / delete).
fn sidecar_paths(base: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    SIDECAR_EXTS.iter().map(move |ext| base.with_extension(ext))
}

impl StorageEngine {
    /// Returns the path to the .trash directory.
    fn trash_dir(&self) -> PathBuf {
        self.root_dir.join(TRASH_DIR_NAME)
    }

    /// Returns the canonical path to the .trash directory.
    /// If .trash doesn't exist yet, canonicalizes root_dir and appends .trash.
    fn canonical_trash_dir(&self) -> io::Result<PathBuf> {
        let trash = self.trash_dir();
        if trash.exists() {
            trash.canonicalize()
        } else {
            Ok(self.root_dir.canonicalize()?.join(TRASH_DIR_NAME))
        }
    }

    /// Returns the path to the trash metadata file.
    fn trash_metadata_path(&self) -> PathBuf {
        self.trash_dir().join(TRASH_METADATA_FILE)
    }

    /// Ensures the .trash directory exists, creating it if necessary.
    fn ensure_trash_dir(&self) -> io::Result<()> {
        let trash = self.trash_dir();
        if !trash.exists() {
            fs::create_dir_all(&trash)?;
        }
        Ok(())
    }

    /// Loads the trash metadata from disk. Returns an empty vector if the file doesn't exist.
    /// Returns an error if the metadata file exists but contains invalid JSON.
    pub(crate) fn load_trash_metadata(&self) -> io::Result<Vec<TrashEntry>> {
        let metadata_path = self.trash_metadata_path();
        if !metadata_path.exists() {
            return Ok(Vec::new());
        }
        let content = fs::read_to_string(&metadata_path)?;
        let entries: Vec<TrashEntry> = serde_json::from_str(&content).map_err(|e| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!(
                    "Failed to parse trash metadata at {}: {}",
                    metadata_path.display(),
                    e
                ),
            )
        })?;
        Ok(entries)
    }

    /// Persists the trash metadata to disk atomically.
    fn save_trash_metadata(&self, entries: &[TrashEntry]) -> io::Result<()> {
        self.ensure_trash_dir()?;
        let metadata_path = self.trash_metadata_path();
        let content = serde_json::to_string_pretty(entries).map_err(|e| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Failed to serialize trash metadata: {}", e),
            )
        })?;

        // Atomic write: temp file then rename
        let temp_path = metadata_path.with_extension("json.tmp");
        {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp_path)?;
            file.write_all(content.as_bytes())?;
            file.sync_all()?;
        }
        fs::rename(&temp_path, &metadata_path)?;
        Ok(())
    }

    /// Moves a file or folder to the .trash directory and records its original path.
    /// Returns the TrashEntry with the deletion metadata.
    ///
    /// Uses metadata_lock to serialize load-modify-save sequences and
    /// TOCTOU hardening to verify the path still exists immediately before rename.
    #[allow(dead_code)]
    pub fn move_to_trash(&self, user_path: &str) -> io::Result<TrashEntry> {
        self.move_to_trash_at(&self.root_dir, user_path)
    }

    /// Move to trash relative to a specified root directory (for workspace scoping).
    /// The trash directory (`.trash`) is always under the global `data_dir`.
    pub fn move_to_trash_at(
        &self,
        root: &std::path::Path,
        user_path: &str,
    ) -> io::Result<TrashEntry> {
        let safe_path = PathUtil::sanitize_path(root, user_path)?;
        if !safe_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Path not found: {}", user_path),
            ));
        }

        // Prevent deleting the .trash directory or items inside it
        let canonical_trash = self.canonical_trash_dir()?;
        if safe_path == canonical_trash || safe_path.starts_with(&canonical_trash) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                format!(
                    "Cannot delete items inside the trash directory: {}",
                    user_path
                ),
            ));
        }

        // TOCTOU hardening: verify the path identity via symlink_metadata
        // to detect race conditions (e.g., symlink replacement)
        let symlink_meta = fs::symlink_metadata(&safe_path)?;
        let is_dir = symlink_meta.is_dir();

        // Re-verify: canonical path must still resolve and match the expected type
        let re_verified = safe_path.canonicalize();
        if let Ok(re_verified_path) = re_verified {
            let re_meta = fs::symlink_metadata(&re_verified_path)?;
            if re_meta.is_dir() != is_dir {
                return Err(io::Error::other(
                    "Path changed during operation: file type mismatch",
                ));
            }
        } else {
            return Err(io::Error::other(
                "Path changed during operation: path no longer resolves",
            ));
        }

        // Acquire metadata lock for the entire load-modify-save sequence
        let _lock = self.metadata_lock.lock().unwrap_or_else(|e| e.into_inner());

        // Generate a unique trash ID so files with the same name don't collide
        let trash_id = uuid::Uuid::new_v4().to_string();
        let trash_dest = self.trash_dir().join(&trash_id);

        // Compute the relative path from the effective root (workspace root,
        // or data_dir when no workspace is scoped). Using root instead of
        // self.root_dir supports absolute workspace roots outside data_dir.
        let relative_path = safe_path
            .strip_prefix(&root.canonicalize()?)
            .map_err(|_| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Failed to compute relative path from workspace root directory",
                )
            })?
            .to_string_lossy()
            .into_owned();

        self.ensure_trash_dir()?;

        // Move the file/folder into .trash/<uuid> (with EXDEV fallback)
        rename_with_fallback(&safe_path, &trash_dest)?;

        // Move sidecar files alongside the main file if they exist.
        // SQLite WAL-mode databases create .hnotesdb-wal and .hnotesdb-shm files.
        // These must be moved together with the main file for the database to be
        // functional after restoration.
        if !is_dir {
            for (src_sidecar, dst_sidecar) in sidecar_paths(&safe_path).zip(sidecar_paths(&trash_dest)) {
                if !src_sidecar.exists() {
                    continue;
                }
                // Best-effort: if sidecar move fails, log but don't fail
                // the trash operation. The main file is already in trash.
                if let Err(e) = rename_with_fallback(&src_sidecar, &dst_sidecar) {
                    tracing::warn!(
                        path = %src_sidecar.display(),
                        error = %e,
                        "Failed to move sidecar file to trash"
                    );
                }
            }
        }

        // Determine whether we need to store the workspace root.
        // For absolute roots (outside data_dir), we track it so restore can
        // return the file to the correct location. For the data_dir itself,
        // we omit the field (None) for backward compatibility.
        // Canonicalize self.root_dir for comparison since root was already
        // canonicalized by resolve_effective_root.
        let workspace_root = if self.root_dir.canonicalize().ok().as_ref()
            == Some(&root.canonicalize().unwrap_or_default())
        {
            None
        } else {
            Some(root.to_string_lossy().into_owned())
        };

        // Record metadata
        let entry = TrashEntry {
            id: trash_id,
            original_path: relative_path,
            is_dir,
            deleted_at: Utc::now().to_rfc3339(),
            workspace_root,
        };

        let mut metadata = self.load_trash_metadata()?;
        metadata.push(entry.clone());
        self.save_trash_metadata(&metadata)?;

        tracing::info!(path = %user_path, trash_id = %entry.id, "Moved to trash");

        Ok(entry)
    }

    /// Lists all items currently in the trash.
    /// Automatically calls reconcile_trash() first (best-effort) to clean up
    /// any stale entries from crash recovery.
    pub fn list_trash(&self) -> io::Result<Vec<TrashEntry>> {
        // Best-effort reconciliation before listing
        if let Err(e) = self.reconcile_trash() {
            tracing::warn!(error = %e, "Failed to reconcile trash during list_trash");
        }
        self.load_trash_metadata()
    }

    /// Restores a trashed item back to the data directory.
    ///
    /// If `target_path` is `Some`, the item is restored to that path.
    /// If `target_path` is `None`, the item is restored to its original path
    /// (recorded in the trash metadata).
    ///
    /// Returns a tuple of (absolute restore path, effective restore base).
    /// The effective base is the workspace root or data_dir used to resolve the path.
    pub fn restore_from_trash(
        &self,
        trash_id: &str,
        target_path: Option<&str>,
    ) -> io::Result<(PathBuf, PathBuf)> {
        // Acquire metadata lock for the load-modify-save sequence
        let _lock = self.metadata_lock.lock().unwrap_or_else(|e| e.into_inner());

        let mut metadata = self.load_trash_metadata()?;

        // Find the entry by ID
        let entry_index = metadata
            .iter()
            .position(|e| e.id == trash_id)
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::NotFound,
                    format!("Trash entry not found: {}", trash_id),
                )
            })?;

        let entry = metadata[entry_index].clone();
        let trash_item_path = self.trash_dir().join(&entry.id);

        if !trash_item_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Trashed item not found on disk: {}", trash_id),
            ));
        }

        // Determine the restore base: use workspace_root if stored
        // (absolute workspace), otherwise fall back to data_dir
        // (legacy entries without workspace_root or unscoped deletes).
        let restore_base = if let Some(ref ws_root) = entry.workspace_root {
            std::path::PathBuf::from(ws_root)
        } else {
            self.root_dir.clone()
        };

        // Determine restore target: user-specified or original path
        let restore_rel_path = target_path
            .map(|p| p.to_owned())
            .unwrap_or(entry.original_path.clone());

        // Sanitize the restore target against the correct root
        let restore_path = PathUtil::sanitize_path(&restore_base, &restore_rel_path)?;

        // Prevent restoring items inside the .trash directory
        let canonical_trash = self.canonical_trash_dir()?;
        if restore_path == canonical_trash || restore_path.starts_with(&canonical_trash) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                format!(
                    "Cannot restore items inside the trash directory: {}",
                    restore_rel_path
                ),
            ));
        }

        if restore_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!(
                    "Cannot restore: destination already exists: {}",
                    restore_rel_path
                ),
            ));
        }

        // Ensure parent directory exists
        if let Some(parent) = restore_path.parent() {
            fs::create_dir_all(parent)?;
        }

        // Move the item back from trash (with EXDEV fallback)
        rename_with_fallback(&trash_item_path, &restore_path)?;

        // Restore sidecar files alongside the main file if they exist in trash.
        // SQLite WAL-mode databases have .hnotesdb-wal and .hnotesdb-shm sidecars
        // that were moved to trash alongside the main file.
        if !entry.is_dir {
            for (src_sidecar, dst_sidecar) in
                sidecar_paths(&trash_item_path).zip(sidecar_paths(&restore_path))
            {
                if !src_sidecar.exists() {
                    continue;
                }
                // Best-effort: if sidecar restore fails, log but don't fail
                // the restore operation. The main file is already restored.
                if let Err(e) = rename_with_fallback(&src_sidecar, &dst_sidecar) {
                    tracing::warn!(
                        path = %src_sidecar.display(),
                        error = %e,
                        "Failed to restore sidecar file from trash"
                    );
                }
            }
        }

        // Remove the entry from metadata and save
        metadata.remove(entry_index);
        self.save_trash_metadata(&metadata)?;

        tracing::info!(trash_id = %trash_id, restore_path = %restore_rel_path, "Restored from trash");

        Ok((restore_path, restore_base))
    }

    /// Permanently deletes all items in the trash directory and clears the metadata.
    /// Uses metadata lock to prevent concurrent modification.
    pub fn empty_trash(&self) -> io::Result<()> {
        // Acquire metadata lock
        let _lock = self.metadata_lock.lock().unwrap_or_else(|e| e.into_inner());

        let trash_dir = self.trash_dir();

        if !trash_dir.exists() {
            return Ok(()); // Nothing to empty
        }

        // Remove all contents inside .trash (but not .trash itself)
        for entry in fs::read_dir(&trash_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                fs::remove_dir_all(&path)?;
            } else {
                // Skip the metadata file — we'll overwrite it with empty array
                if path.file_name().and_then(|n| n.to_str()) == Some(TRASH_METADATA_FILE) {
                    continue;
                }
                fs::remove_file(&path)?;
            }
        }

        // Save empty metadata
        self.save_trash_metadata(&[])?;

        tracing::info!("Trash emptied");

        Ok(())
    }

    /// Permanently deletes trash entries belonging to a specific workspace root.
    /// Entries from other workspaces are preserved.
    /// Uses metadata lock to prevent concurrent modification.
    pub fn empty_trash_for_workspace(&self, workspace_root: &str) -> io::Result<()> {
        let _lock = self.metadata_lock.lock().unwrap_or_else(|e| e.into_inner());

        let trash_dir = self.trash_dir();
        if !trash_dir.exists() {
            return Ok(());
        }

        let mut metadata = self.load_trash_metadata()?;
        let mut ids_to_remove: Vec<String> = Vec::new();

        for entry in &metadata {
            if entry.workspace_root.as_deref() == Some(workspace_root) {
                ids_to_remove.push(entry.id.clone());
            }
        }

        for id in &ids_to_remove {
            let item_path = trash_dir.join(id);
            if item_path.is_dir() {
                fs::remove_dir_all(&item_path)?;
            } else if item_path.exists() {
                fs::remove_file(&item_path)?;
            }
            // Also remove sidecar files (best-effort; quiet on failure since
            // the metadata entry is about to disappear either way).
            for sidecar in sidecar_paths(&item_path) {
                if sidecar.exists() {
                    let _ = fs::remove_file(&sidecar);
                }
            }
        }

        metadata.retain(|e| e.workspace_root.as_deref() != Some(workspace_root));
        self.save_trash_metadata(&metadata)?;

        tracing::info!(
            workspace_root = %workspace_root,
            removed = ids_to_remove.len(),
            "Emptied workspace-scoped trash"
        );

        Ok(())
    }

    /// Reconciles the trash by removing stale metadata entries whose files
    /// no longer exist on disk and removing orphaned files on disk that are
    /// not referenced in the metadata.
    ///
    /// This method is called automatically at the start of `list_trash()`
    /// for crash recovery purposes.
    pub fn reconcile_trash(&self) -> io::Result<()> {
        // Acquire metadata lock for the load-modify-save sequence
        let _lock = self.metadata_lock.lock().unwrap_or_else(|e| e.into_inner());

        let trash_dir = self.trash_dir();
        if !trash_dir.exists() {
            return Ok(());
        }

        let mut metadata = self.load_trash_metadata()?;
        let mut changed = false;

        // Step 1: Remove metadata entries whose disk files no longer exist
        let original_len = metadata.len();
        metadata.retain(|entry| {
            let entry_path = trash_dir.join(&entry.id);
            if entry_path.exists() {
                true
            } else {
                tracing::warn!(
                    trash_id = %entry.id,
                    original_path = %entry.original_path,
                    "Removing stale trash metadata entry: file missing on disk"
                );
                false
            }
        });
        if metadata.len() != original_len {
            changed = true;
        }

        // Step 2: Scan .trash directory for orphaned items not in metadata
        let known_ids: std::collections::HashSet<String> =
            metadata.iter().map(|e| e.id.clone()).collect();
        for entry in fs::read_dir(&trash_dir)? {
            let entry = entry?;
            let file_name = entry.file_name().into_string().unwrap_or_default();

            // Skip the metadata file itself
            if file_name == TRASH_METADATA_FILE {
                continue;
            }
            // Skip temp metadata files from atomic writes
            if file_name.ends_with(".json.tmp") {
                continue;
            }

            // If the file/directory name is not a known trash ID, check if it's
            // a sidecar file (e.g., "<uuid>.hnotesdb-wal") belonging to a known entry.
            // Sidecar files share the same UUID prefix as the main entry.
            let is_sidecar = known_ids.iter().any(|id| {
                file_name.starts_with(id)
                    && file_name.len() > id.len()
                    && file_name.as_bytes()[id.len()] == b'.'
            });

            if !known_ids.contains(&file_name) && !is_sidecar {
                let orphan_path = entry.path();
                tracing::warn!(
                    path = %orphan_path.display(),
                    "Removing orphaned trash item: not referenced in metadata"
                );
                if orphan_path.is_dir() {
                    if let Err(e) = fs::remove_dir_all(&orphan_path) {
                        tracing::warn!(path = %orphan_path.display(), error = %e, "Failed to remove orphaned directory");
                    }
                } else {
                    if let Err(e) = fs::remove_file(&orphan_path) {
                        tracing::warn!(path = %orphan_path.display(), error = %e, "Failed to remove orphaned file");
                    }
                }
            }
        }

        // Step 3: Save cleaned metadata if changed
        if changed {
            self.save_trash_metadata(&metadata)?;
        }

        Ok(())
    }
}

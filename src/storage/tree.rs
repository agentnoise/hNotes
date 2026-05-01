use std::fs;
use std::io;
use std::path::Path;
use std::time::SystemTime;

use super::helpers::overview_note_name;
use super::types::FileNode;
use super::StorageEngine;

/// Convert a SystemTime to epoch seconds as u64.
/// Returns None if the time is before the epoch or conversion fails.
fn system_time_to_epoch(time: SystemTime) -> Option<u64> {
    time.duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .ok()
}

impl StorageEngine {
    /// Recursively builds the file tree from the root directory.
    /// Returns paths relative to root_dir instead of absolute filesystem paths.
    #[allow(dead_code)]
    pub fn get_file_tree(&self) -> io::Result<Vec<FileNode>> {
        let canonical_root = self.root_dir.canonicalize()?;
        self.build_tree(&self.root_dir, &canonical_root)
    }

    /// Builds the file tree from an already-resolved root path (for workspace scoping).
    /// The tree root is the given path, and all returned FileNode paths are relative
    /// to it. The path should already be validated and canonicalized by the caller.
    /// If the root does not exist, returns an empty tree.
    pub fn get_file_tree_at(&self, root: &std::path::Path) -> io::Result<Vec<FileNode>> {
        if !root.exists() {
            return Ok(Vec::new());
        }
        let canonical_root = root.canonicalize()?;
        self.build_tree(root, &canonical_root)
    }

    /// Recursively builds the file tree scoped to a subdirectory of the data root.
    /// The `root` parameter is a relative path (e.g., "Documents") that specifies
    /// which subdirectory to use as the tree root. Paths in the returned FileNodes
    /// are relative to this subdirectory, not the data root.
    ///
    /// If `root` is empty or "/", returns the full tree from the data root.
    /// If the subdirectory does not exist, it is auto-created (empty workspace scenario).
    /// Returns an error only for path traversal attempts.
    #[allow(dead_code)]
    pub fn get_file_tree_scoped(&self, root: &str) -> io::Result<Vec<FileNode>> {
        let scoped_path = self.root_dir.join(root);
        let canonical_root = self.root_dir.canonicalize()?;

        // Validate components against path traversal before any filesystem operations
        let sanitized = Path::new(root);
        for component in sanitized.components() {
            match component {
                std::path::Component::ParentDir => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("Path '{}' contains path traversal (..)", root),
                    ));
                }
                std::path::Component::RootDir => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("Path '{}' must be a relative path", root),
                    ));
                }
                _ => {}
            }
        }

        // If scoped_path already exists, validate containment before creating anything
        if scoped_path.exists() {
            let canonical_scoped = scoped_path.canonicalize()?;
            if !canonical_scoped.starts_with(&canonical_root) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("Path '{}' is outside the data root", root),
                ));
            }
            return self.build_tree(&scoped_path, &canonical_scoped);
        }

        // Auto-create the workspace root directory only after validation passes.
        // This handles the empty workspace scenario: a newly created workspace
        // has no directory yet, and the first file tree request should return
        // an empty list, not a 404 error.
        fs::create_dir_all(&scoped_path)?;

        let canonical_scoped = scoped_path.canonicalize()?;
        if !canonical_scoped.starts_with(&canonical_root) {
            let _ = fs::remove_dir(&scoped_path);
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Path '{}' is outside the data root", root),
            ));
        }

        self.build_tree(&scoped_path, &canonical_scoped)
    }

    fn build_tree(&self, current_dir: &Path, canonical_base: &Path) -> io::Result<Vec<FileNode>> {
        let mut nodes = Vec::new();

        for entry in fs::read_dir(current_dir)? {
            let entry = entry?;
            let path = entry.path();
            let file_name = entry.file_name().into_string().unwrap_or_default();

            // Skip all dot-prefixed entries (files and directories).
            // This hides system/internal entries like .trash, .assets, .icons.json,
            // and overview notes (.dirname.md) from the file tree.
            // Overview notes are still accessible via the overview_path field on
            // directory nodes, which is resolved by path construction, not iteration.
            if file_name.starts_with('.') {
                continue;
            }

            if entry.path().is_dir() {
                let children = self.build_tree(&path, canonical_base)?;
                let relative_path = self.relative_path_from(&path, canonical_base);

                // Check for overview note: .<dirname>.md inside the directory.
                // Uses path construction rather than iteration — the dot-file filter
                // above hides it from children, but we still detect it here explicitly.
                let overview_path = {
                    let dir_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    let ov_name = overview_note_name(dir_name);
                    let overview_file = path.join(&ov_name);
                    if overview_file.exists() {
                        Some(format!("{}/{}", relative_path, ov_name))
                    } else {
                        None
                    }
                };

                // Read directory metadata for modified/created times
                let (modified, created) = fs::metadata(&path)
                    .map(|m| {
                        let mod_time = m.modified().ok().and_then(system_time_to_epoch);
                        let cre_time = m.created().ok().and_then(system_time_to_epoch);
                        (mod_time, cre_time)
                    })
                    .unwrap_or((None, None));

                nodes.push(FileNode {
                    name: file_name,
                    path: relative_path,
                    is_dir: true,
                    children: Some(children),
                    modified,
                    created,
                    size: None, // Directories don't have a meaningful size
                    overview_path,
                });
            } else {
                if path.extension().and_then(|s| s.to_str()) == Some("md") {
                    let relative_path = self.relative_path_from(&path, canonical_base);

                    // Read file metadata for modified/created times and size
                    let (modified, created, size) = fs::metadata(&path)
                        .map(|m| {
                            let mod_time = m.modified().ok().and_then(system_time_to_epoch);
                            let cre_time = m.created().ok().and_then(system_time_to_epoch);
                            let file_size = Some(m.len());
                            (mod_time, cre_time, file_size)
                        })
                        .unwrap_or((None, None, None));

                    nodes.push(FileNode {
                        name: file_name,
                        path: relative_path,
                        is_dir: false,
                        children: None,
                        modified,
                        created,
                        size,
                        overview_path: None, // Files never have overview_path
                    });
                }
            }
        }

        nodes.sort_by(|a, b| {
            if a.is_dir != b.is_dir {
                b.is_dir.cmp(&a.is_dir)
            } else {
                a.name.cmp(&b.name)
            }
        });

        Ok(nodes)
    }
}

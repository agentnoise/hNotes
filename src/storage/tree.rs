use std::fs;
use std::io;
use std::path::Path;
use std::time::SystemTime;

use super::types::{FileNode, TRASH_DIR_NAME};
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
    pub fn get_file_tree(&self) -> io::Result<Vec<FileNode>> {
        let canonical_root = self.root_dir.canonicalize()?;
        self.build_tree(&self.root_dir, &canonical_root, &self.root_dir)
    }

    /// Recursively builds the file tree scoped to a subdirectory of the data root.
    /// The `root` parameter is a relative path (e.g., "Documents") that specifies
    /// which subdirectory to use as the tree root. Paths in the returned FileNodes
    /// are relative to this subdirectory, not the data root.
    ///
    /// If `root` is empty or "/", returns the full tree from the data root.
    /// If the subdirectory does not exist, it is auto-created (empty workspace scenario).
    /// Returns an error only for path traversal attempts.
    pub fn get_file_tree_scoped(&self, root: &str) -> io::Result<Vec<FileNode>> {
        let scoped_path = self.root_dir.join(root);

        // Validate against path traversal *before* creating the directory.
        // We check the individual path components (not canonicalize, since the
        // directory may not exist yet). This prevents paths like "../../etc".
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
                    // Absolute paths like "/etc" are not allowed
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("Path '{}' must be a relative path", root),
                    ));
                }
                _ => {} // Normal and CurDir components are fine
            }
        }

        // Auto-create the workspace root directory if it doesn't exist.
        // This handles the empty workspace scenario: a newly created workspace
        // has no directory yet, and the first file tree request should return
        // an empty list, not a 404 error.
        if !scoped_path.exists() {
            fs::create_dir_all(&scoped_path)?;
        }

        let canonical_scoped = scoped_path.canonicalize()?;
        let canonical_root = self.root_dir.canonicalize()?;
        if !canonical_scoped.starts_with(&canonical_root) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Path '{}' is outside the data root", root),
            ));
        }

        self.build_tree(&scoped_path, &canonical_scoped, &scoped_path)
    }

    fn build_tree(
        &self,
        current_dir: &Path,
        canonical_root: &Path,
        tree_root: &Path,
    ) -> io::Result<Vec<FileNode>> {
        let mut nodes = Vec::new();

        for entry in fs::read_dir(current_dir)? {
            let entry = entry?;
            let path = entry.path();
            let file_name = entry.file_name().into_string().unwrap_or_default();

            if entry.path().is_dir() {
                if file_name == TRASH_DIR_NAME {
                    continue;
                }

                let children = self.build_tree(&path, canonical_root, tree_root)?;
                let canonical_path = path.canonicalize()?;
                // Make paths relative to the tree root (workspace scope), not the data root
                let relative_path = canonical_path
                    .strip_prefix(canonical_root)
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_else(|_| {
                        path.strip_prefix(tree_root)
                            .unwrap_or(&path)
                            .to_string_lossy()
                            .into_owned()
                    });

                // Check for overview note: .<dirname>.md inside the directory
                let overview_path = {
                    let dir_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    let overview_name = format!(".{}.md", dir_name);
                    let overview_file = path.join(&overview_name);
                    if overview_file.exists() {
                        // Build the relative path to the overview note
                        // (relative to tree_root, same as the directory's relative_path)
                        Some(format!("{}/{}", relative_path, overview_name))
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
                    // Skip overview notes from the children list — they are represented
                    // via overview_path on their parent directory node, not as standalone files.
                    // An overview note matches the pattern .<dirname>.md inside its parent dir.
                    if file_name.starts_with('.') && file_name.ends_with(".md") {
                        // Check if this is an overview note for the parent directory
                        if let Some(parent_dir_name) =
                            current_dir.file_name().and_then(|n| n.to_str())
                        {
                            let expected_overview = format!(".{}.md", parent_dir_name);
                            if file_name == expected_overview {
                                continue;
                            }
                        }
                    }

                    let canonical_path = path.canonicalize()?;
                    let relative_path = canonical_path
                        .strip_prefix(canonical_root)
                        .map(|p| p.to_string_lossy().into_owned())
                        .unwrap_or_else(|_| {
                            path.strip_prefix(tree_root)
                                .unwrap_or(&path)
                                .to_string_lossy()
                                .into_owned()
                        });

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

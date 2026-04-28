use std::io;
use std::path::{Component, Path, PathBuf};

/// PathUtil provides utilities for system-agnostic path handling
/// and prevents directory traversal attacks.
pub struct PathUtil;

impl PathUtil {
    /// Normalizes a path and ensures it is contained within the specified root directory.
    pub fn sanitize_path(root: &Path, user_path: &str) -> io::Result<PathBuf> {
        let path = Path::new(user_path);
        let full_path = root.join(path);
        let canonical_root = root.canonicalize()?;

        if !full_path.exists() {
            if path.components().any(|c| matches!(c, Component::ParentDir)) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "Directory traversal detected via parent component",
                ));
            }
            if let Some(parent) = full_path.parent() {
                if parent != root && parent.exists() {
                    let canonical_parent = parent.canonicalize()?;
                    if !canonical_parent.starts_with(&canonical_root) {
                        return Err(io::Error::new(
                            io::ErrorKind::PermissionDenied,
                            "Path is outside the allowed data directory",
                        ));
                    }
                }
            }
            return Ok(full_path);
        }

        let canonical_path = full_path.canonicalize()?;
        if canonical_path.starts_with(&canonical_root) {
            Ok(canonical_path)
        } else {
            Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Path is outside the allowed data directory",
            ))
        }
    }
}

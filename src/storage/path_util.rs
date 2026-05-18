use std::io;
use std::path::{Component, Path, PathBuf};

pub struct PathUtil;

/// Validate a user-supplied relative path component before it is joined to a root.
///
/// Checks for: null bytes, `..` traversal (on both `/` and `\` separators), and
/// backslashes. When `allow_empty` is true, an empty or whitespace-only path
/// is accepted (used for folder paths where empty means "root"). When false,
/// empty paths are rejected.
pub fn validate_user_path(path: &str, allow_empty: bool) -> io::Result<()> {
    if path.is_empty() || path.trim().is_empty() {
        if allow_empty {
            return Ok(());
        }
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Path cannot be empty",
        ));
    }
    if path.split('/').any(|s| s == "..") || path.split('\\').any(|s| s == "..") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid path: traversal not allowed",
        ));
    }
    if path.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid path: backslashes not allowed",
        ));
    }
    if path.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Path cannot contain null bytes",
        ));
    }
    Ok(())
}

/// Validate a user-supplied workspace root path (absolute, no `..` segments,
/// no null bytes, no double slashes).
pub fn validate_root_path(root: &str) -> io::Result<()> {
    let root_str = root.trim();
    if root_str.split(&['/', '\\']).any(|segment| segment == "..") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Workspace root path cannot contain '..' path segments",
        ));
    }
    if root_str.contains("//") || root_str.contains("\\\\") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Workspace root path cannot contain empty path segments",
        ));
    }
    if root_str.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Workspace root path cannot contain null bytes",
        ));
    }
    Ok(())
}

impl PathUtil {
    pub fn sanitize_path(root: &Path, user_path: &str) -> io::Result<PathBuf> {
        if user_path.contains('\0') {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Path cannot contain null bytes",
            ));
        }

        let path = Path::new(user_path);
        let full_path = root.join(path);
        let canonical_root = root.canonicalize()?;

        if full_path.exists() {
            let canonical_path = full_path.canonicalize()?;
            if canonical_path.starts_with(&canonical_root) {
                return Ok(canonical_path);
            } else {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Path is outside the allowed data directory",
                ));
            }
        }

        // Path does not exist — validate by walking up to find the nearest
        // existing ancestor and verifying it is inside root.
        if path.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Directory traversal detected via parent component",
            ));
        }

        let mut ancestor = full_path.as_path();
        loop {
            if ancestor == root || ancestor == canonical_root {
                break;
            }
            if let Some(parent) = ancestor.parent() {
                if parent.exists() {
                    let canonical_parent = parent.canonicalize()?;
                    if !canonical_parent.starts_with(&canonical_root) {
                        return Err(io::Error::new(
                            io::ErrorKind::PermissionDenied,
                            "Path is outside the allowed data directory",
                        ));
                    }
                    break;
                }
                ancestor = parent;
            } else {
                break;
            }
        }

        Ok(full_path)
    }
}

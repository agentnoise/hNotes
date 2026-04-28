//! Shared security helpers for API endpoints.
//!
//! Provides consistent input validation for `?root=` and path parameters
//! across all API handlers. These functions implement defense-in-depth
//! checks at the API layer before reaching the storage engine.

use super::error::AppError;
use std::path::PathBuf;

/// Validates a `?root=` query parameter for `..` segments and empty segments.
///
/// This is a quick, purely syntactic check that rejects obviously malicious
/// or malformed root paths without touching the filesystem. It should be
/// called before any filesystem operations on the root parameter.
///
/// Returns `Ok(())` if the root string passes validation, or an `AppError`
/// with `InvalidInput` if it contains `..` segments or empty segments
/// (from double slashes).
pub fn validate_root_path(root: &str) -> Result<(), AppError> {
    let root_str = root.trim();
    // Defense-in-depth: reject path traversal sequences in root path.
    if root_str.split(&['/', '\\']).any(|segment| segment == "..") {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Workspace root path cannot contain '..' path segments",
            ),
            "Workspace root path cannot contain '..' path segments".to_string(),
        ));
    }
    // Also reject empty segments from double slashes
    if root_str.contains("//") || root_str.contains("\\\\") {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Workspace root path cannot contain empty path segments",
            ),
            "Workspace root path cannot contain empty path segments".to_string(),
        ));
    }
    Ok(())
}

/// Resolve the effective root directory, handling optional workspace scoping.
///
/// Validates that the workspace root does not contain path traversal sequences,
/// canonicalizes the path, and verifies the resolved path stays within the
/// `storage_root`. If the optional `root` is `None` or empty, returns
/// `storage_root` unchanged.
///
/// This function performs both syntactic validation (via `validate_root_path`)
/// and filesystem verification (canonicalization + containment check).
pub fn resolve_effective_root(
    storage_root: &std::path::Path,
    root: &Option<String>,
) -> Result<PathBuf, AppError> {
    match root {
        Some(r) if !r.trim().is_empty() => {
            // Syntactic validation first
            validate_root_path(r)?;

            let root_str = r.trim();
            let resolved = storage_root.join(root_str);
            // Canonicalize to verify the path stays within storage_root.
            // If the directory doesn't exist yet, we skip this check (it will
            // be created by the upload handler). For the serve and list handlers,
            // a nonexistent root will simply return 404 or empty list.
            if resolved.exists() {
                let canonical_root = storage_root.canonicalize().map_err(|e| {
                    AppError::new(std::io::Error::other(format!(
                        "Failed to canonicalize storage root: {}",
                        e
                    )))
                })?;
                let canonical_resolved = resolved.canonicalize().map_err(|e| {
                    AppError::new(std::io::Error::other(format!(
                        "Failed to canonicalize workspace root: {}",
                        e
                    )))
                })?;
                if !canonical_resolved.starts_with(&canonical_root) {
                    return Err(AppError::user(
                        std::io::Error::new(
                            std::io::ErrorKind::PermissionDenied,
                            "Workspace root path is outside the allowed data directory",
                        ),
                        "Workspace root path is outside the allowed data directory".to_string(),
                    ));
                }
            }
            Ok(resolved)
        }
        _ => Ok(storage_root.to_path_buf()),
    }
}

/// Join a root path and a relative path with a `/` separator.
///
/// If `root` already ends with `/`, concatenates directly; otherwise,
/// inserts a `/` between them. Replaces raw `format!("{}/{}", root, path)`
/// concatenation with a consistent helper.
pub fn join_root(root: &str, path: &str) -> String {
    if root.ends_with('/') {
        format!("{}{}", root, path)
    } else {
        format!("{}/{}", root, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_root_path_valid() {
        assert!(validate_root_path("Documents").is_ok());
        assert!(validate_root_path("Documents/Notes").is_ok());
        assert!(validate_root_path("").is_ok());
        assert!(validate_root_path("  ").is_ok());
    }

    #[test]
    fn test_validate_root_path_traversal() {
        assert!(validate_root_path("..").is_err());
        assert!(validate_root_path("../etc").is_err());
        assert!(validate_root_path("foo/../bar").is_err());
        assert!(validate_root_path("foo\\..\\bar").is_err());
    }

    #[test]
    fn test_validate_root_path_empty_segments() {
        assert!(validate_root_path("foo//bar").is_err());
        assert!(validate_root_path("foo\\\\bar").is_err());
    }

    #[test]
    fn test_join_root() {
        assert_eq!(join_root("Documents", "notes"), "Documents/notes");
        assert_eq!(join_root("Documents/", "notes"), "Documents/notes");
        assert_eq!(join_root("", "notes"), "/notes");
        assert_eq!(join_root("a/b", "c/d"), "a/b/c/d");
        assert_eq!(join_root("a/b/", "c/d"), "a/b/c/d");
    }

    #[test]
    fn test_resolve_effective_root_none() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &None).unwrap();
        assert_eq!(result, std::path::PathBuf::from("/data"));
    }

    #[test]
    fn test_resolve_effective_root_empty() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some(String::new())).unwrap();
        assert_eq!(result, std::path::PathBuf::from("/data"));
    }

    #[test]
    fn test_resolve_effective_root_whitespace() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some("   ".to_string())).unwrap();
        assert_eq!(result, std::path::PathBuf::from("/data"));
    }

    #[test]
    fn test_resolve_effective_root_traversal() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some("..".to_string()));
        assert!(result.is_err());
    }

    #[test]
    fn test_resolve_effective_root_valid() {
        let tmp = tempfile::tempdir().unwrap();
        let storage_root = tmp.path();
        // Create the workspace directory so canonicalization works
        std::fs::create_dir_all(storage_root.join("Documents")).unwrap();
        let result = resolve_effective_root(storage_root, &Some("Documents".to_string())).unwrap();
        assert!(result.starts_with(storage_root));
    }
}

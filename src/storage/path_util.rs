use std::io;
use std::path::{Component, Path, PathBuf};

pub struct PathUtil;

/// Validate a user-supplied relative path component before it is joined to a root.
///
/// Checks for: null bytes, `..` traversal (on both `/` and `\` separators),
/// backslashes, and absolute paths. When `allow_empty` is true, an empty or
/// whitespace-only path is accepted (used for folder paths where empty means
/// "root"). When false, empty paths are rejected.
///
/// Absolute paths are rejected because `Path::join` lets an absolute argument
/// replace the base — so an entry like `/etc/passwd` in a ZIP would otherwise
/// escape the workspace when joined to the target directory in the import
/// handler (see `api::import::import_single_file`). Both Unix-style
/// (`/foo`) and Windows drive-letter prefixes (`C:`, `c:/foo`) are
/// rejected; backslashed Windows absolute forms (`C:\foo`, `\\server\share`)
/// are already covered by the backslash check below.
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
    if path.starts_with('/') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid path: absolute paths not allowed",
        ));
    }
    // Windows drive-letter prefix: `C:`, `c:foo`, `D:/Windows`, etc.
    let bytes = path.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid path: drive-letter prefixes not allowed",
        ));
    }
    Ok(())
}

/// True when `path` is an absolute workspace-root path.
///
/// Accepts POSIX (`/…`), Windows drive-letter (`C:\…` or `C:/…`), and Windows
/// UNC (`\\server\share`) forms on **all** targets, so a root created by one
/// build — e.g. `C:\Users\You\Notes` from the Windows desktop app — validates
/// identically everywhere. This is the single source of truth for "is this an
/// absolute root"; every `?root=` gate and tag-index keying decision routes
/// through it so their notions of absolute never drift apart. The filesystem
/// remains the final arbiter of whether the path actually exists.
pub fn is_absolute_root(path: &str) -> bool {
    let p = path.trim();
    if p.starts_with('/') || p.starts_with("\\\\") {
        return true;
    }
    // Drive-letter root: `C:\` or `C:/`. Require the separator (a bare `C:` is
    // drive-*relative*, not absolute) so index keys and fs joins stay well-formed.
    let b = p.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'/' || b[2] == b'\\')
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

/// Resolve `path` like [`std::fs::canonicalize`], but in the form users type and
/// workspace configs store. Windows answers with a verbatim path
/// (`\\?\C:\Users\You`), which never equals the configured root
/// (`C:\Users\You`) and which [`validate_root_path`] refuses; the prefix is
/// dropped here. Use this for every canonical path, never the std one, so both
/// sides of a comparison have the same form.
pub fn canonicalize(path: impl AsRef<Path>) -> io::Result<PathBuf> {
    let canonical = std::fs::canonicalize(path)?;
    if cfg!(windows) {
        if let Some(plain) = canonical.to_str().and_then(strip_verbatim) {
            return Ok(PathBuf::from(plain));
        }
    }
    Ok(canonical)
}

/// `\\?\C:\x` → `C:\x` and `\\?\UNC\server\share` → `\\server\share`.
/// `None` for anything else, including verbatim forms with no plain spelling.
fn strip_verbatim(path: &str) -> Option<String> {
    let rest = path.strip_prefix(r"\\?\")?;
    if let Some(unc) = rest.strip_prefix(r"UNC\") {
        return Some(format!(r"\\{unc}"));
    }
    is_absolute_root(rest).then(|| rest.to_string())
}

/// A workspace-relative path as text, `/`-separated on every platform: the form
/// the API, the indexes and the web app use. On Unix a backslash is an ordinary
/// filename character and is kept.
pub fn to_slash(relative: &Path) -> String {
    let text = relative.to_string_lossy();
    if cfg!(windows) {
        text.replace('\\', "/")
    } else {
        text.into_owned()
    }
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
        let canonical_root = canonicalize(root)?;

        if full_path.exists() {
            let canonical_path = canonicalize(&full_path)?;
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
                    let canonical_parent = canonicalize(parent)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn err_kind(path: &str, allow_empty: bool) -> io::ErrorKind {
        validate_user_path(path, allow_empty).unwrap_err().kind()
    }

    #[test]
    fn strips_windows_verbatim_prefixes() {
        assert_eq!(strip_verbatim(r"\\?\C:\Users\You").as_deref(), Some(r"C:\Users\You"));
        assert_eq!(strip_verbatim(r"\\?\UNC\nas\notes").as_deref(), Some(r"\\nas\notes"));
        // No plain spelling, or nothing to strip.
        assert_eq!(strip_verbatim(r"\\?\Volume{b75e2c83}\x"), None);
        assert_eq!(strip_verbatim(r"C:\Users\You"), None);
        assert_eq!(strip_verbatim("/home/you"), None);
    }

    #[test]
    fn canonical_root_is_a_valid_workspace_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = canonicalize(dir.path()).unwrap();
        assert!(validate_root_path(&root.to_string_lossy()).is_ok());
    }

    #[test]
    fn to_slash_joins_with_forward_slashes() {
        let rel: PathBuf = ["Journal", "Daily", "x.md"].iter().collect();
        assert_eq!(to_slash(&rel), "Journal/Daily/x.md");
    }

    // ---- validate_user_path: existing checks ----

    #[test]
    fn validates_simple_relative_paths() {
        assert!(validate_user_path("notes/hello.md", false).is_ok());
        assert!(validate_user_path("a/b/c.md", false).is_ok());
        assert!(validate_user_path("file.md", false).is_ok());
    }

    #[test]
    fn rejects_empty_when_not_allowed() {
        assert_eq!(err_kind("", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("   ", false), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn accepts_empty_when_allowed() {
        assert!(validate_user_path("", true).is_ok());
        assert!(validate_user_path("   ", true).is_ok());
    }

    #[test]
    fn rejects_parent_dir_segments() {
        assert_eq!(err_kind("../foo", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("a/../b", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("a/..", false), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn rejects_backslash_parent_dir() {
        // Even with the global backslash rejection, ".." in a backslashed
        // segment should be caught by the traversal check first.
        assert_eq!(err_kind("a\\..\\b", false), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn rejects_backslashes() {
        assert_eq!(err_kind("a\\b", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("foo\\bar.md", false), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn rejects_null_bytes() {
        assert_eq!(err_kind("foo\0bar", false), io::ErrorKind::InvalidInput);
    }

    // ---- New: absolute path rejection ----

    #[test]
    fn rejects_unix_absolute_paths() {
        // The flagship attack: a ZIP entry like /etc/passwd would, before this
        // fix, pass validate_user_path because no segment equals "..". When
        // joined to the import target with `Path::join`, the absolute arg
        // replaces the base on Unix, escaping the workspace.
        assert_eq!(err_kind("/etc/passwd", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("/tmp/note.md", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("/", false), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn rejects_windows_drive_letter_prefixes() {
        // `C:`, `D:foo`, `c:/Windows` are all rooted on the current drive on
        // Windows. Even on Unix we reject them defensively — they have no
        // legitimate use in a relative user path.
        assert_eq!(err_kind("C:", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("c:foo", false), io::ErrorKind::InvalidInput);
        assert_eq!(err_kind("C:/Windows/foo.md", false), io::ErrorKind::InvalidInput);
        // `C:\Windows\foo` would also be rejected by the backslash check, but
        // the drive-letter check fires earlier.
    }

    #[test]
    fn drive_letter_check_is_alphabetic_only() {
        // The drive-letter rule fires on `<letter>:` prefixes only. A leading
        // digit (e.g. "1:00 meeting.md", a common Unix filename) must still
        // pass — Unix permits ':' in filenames.
        assert!(validate_user_path("1:00 meeting.md", false).is_ok());
    }

    #[test]
    fn rejects_double_slash_unc_prefix() {
        // `//server/share` is a UNC-equivalent on Windows; the leading slash
        // already triggers our absolute-path rule.
        assert_eq!(err_kind("//server/share/foo", false), io::ErrorKind::InvalidInput);
    }

    // ---- validate_root_path ----

    #[test]
    fn validate_root_rejects_traversal() {
        assert!(validate_root_path("/home/../etc").is_err());
        assert!(validate_root_path("c:\\..\\Windows").is_err());
    }

    #[test]
    fn validate_root_rejects_double_slashes() {
        assert!(validate_root_path("/home//user").is_err());
        assert!(validate_root_path("C:\\\\foo").is_err());
    }

    #[test]
    fn validate_root_rejects_null_bytes() {
        assert!(validate_root_path("/home\0/user").is_err());
    }

    #[test]
    fn validate_root_accepts_well_formed_roots() {
        assert!(validate_root_path("/home/user/notes").is_ok());
        assert!(validate_root_path("./relative/path").is_ok());
    }

    // ---- is_absolute_root ----

    #[test]
    fn is_absolute_root_accepts_posix_and_windows() {
        assert!(is_absolute_root("/home/user/notes"));
        assert!(is_absolute_root("C:\\Users\\You\\Notes"));
        assert!(is_absolute_root("c:/Users/You/Notes"));
        assert!(is_absolute_root("\\\\server\\share\\notes"));
        assert!(is_absolute_root("  /home/user  ")); // trims first
    }

    #[test]
    fn is_absolute_root_rejects_relative_and_drive_relative() {
        assert!(!is_absolute_root("notes"));
        assert!(!is_absolute_root("./notes"));
        assert!(!is_absolute_root("../notes"));
        // A bare drive letter is drive-*relative*, not absolute.
        assert!(!is_absolute_root("C:"));
        assert!(!is_absolute_root("C:notes"));
        assert!(!is_absolute_root(""));
    }
}

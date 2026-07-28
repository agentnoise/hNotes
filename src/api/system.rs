use super::blocking;
use super::error::AppError;
use axum::extract::Query;
use axum::Json;
use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};

/// Query params for GET /api/v1/system/list-directory.
#[derive(Debug, Deserialize)]
pub struct ListDirectoryQuery {
    /// Absolute path of the directory to list. When omitted, defaults to
    /// the backend process's HOME (or `/` if HOME isn't set in the env).
    pub path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DirectoryEntry {
    pub name: String,
    pub is_dir: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ListDirectoryResponse {
    /// Canonical absolute path of the directory that was listed.
    pub path: String,
    /// Parent directory, or null when the listed path is the filesystem root.
    pub parent: Option<String>,
    pub entries: Vec<DirectoryEntry>,
}

/// GET /api/v1/system/list-directory?path=/some/dir
///
/// Returns the entries of a directory on the **backend's** filesystem so the
/// browser can render a navigation UI. Replaces the legacy native folder
/// picker, which only worked when backend and browser ran on the same machine.
/// Auth is enforced by the router-level middleware; treat this endpoint as
/// authenticated-user-only filesystem read access.
pub async fn list_directory(
    Query(q): Query<ListDirectoryQuery>,
) -> Result<Json<ListDirectoryResponse>, AppError> {
    let raw = q.path.unwrap_or_else(default_start_path);
    let resp = blocking(move || list_inner(&raw)).await??;
    Ok(Json(resp))
}

fn default_start_path() -> String {
    #[cfg(windows)]
    {
        // Windows has no `HOME`; the user profile is the sensible landing spot.
        // HOMEDRIVE+HOMEPATH is the documented fallback, then the C: root.
        std::env::var("USERPROFILE")
            .or_else(|_| {
                let drive = std::env::var("HOMEDRIVE")?;
                let path = std::env::var("HOMEPATH")?;
                Ok::<String, std::env::VarError>(format!("{drive}{path}"))
            })
            .unwrap_or_else(|_| "C:\\".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("HOME").unwrap_or_else(|_| "/".to_string())
    }
}

/// Turn a canonicalized path into the form the user recognizes and other tools
/// accept. On Windows, `std::fs::canonicalize` yields verbatim paths like
/// `\\?\C:\Users\You`; that prefix breaks path concatenation in the browse UI
/// (the frontend appends `\name`, and verbatim paths don't accept the joined
/// result cleanly) and looks alien to users, so we strip it. On other platforms
/// this is the identity.
fn display_path(p: &Path) -> String {
    let s = p.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }
    s.into_owned()
}

fn list_inner(raw: &str) -> io::Result<ListDirectoryResponse> {
    let canon = std::fs::canonicalize(PathBuf::from(raw))?;
    let meta = std::fs::metadata(&canon)?;
    if !meta.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Not a directory",
        ));
    }

    let mut entries: Vec<DirectoryEntry> = Vec::new();
    let read = std::fs::read_dir(&canon)?;
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = entry
            .file_type()
            .map(|t| t.is_dir())
            // Treat unknown file types as non-directory so they're not
            // accidentally enterable.
            .unwrap_or(false);
        entries.push(DirectoryEntry { name, is_dir });
    }

    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    let canon_str = display_path(&canon);
    let parent = canon.parent().map(display_path);

    Ok(ListDirectoryResponse {
        path: canon_str,
        parent,
        entries,
    })
}

#[derive(Debug, Deserialize)]
pub struct CreateDirectoryRequest {
    pub parent: String,
    pub name: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateDirectoryResponse {
    /// Canonical absolute path of the newly created directory.
    pub path: String,
}

/// POST /api/v1/system/create-directory
///
/// Creates `<parent>/<name>` on the backend's filesystem. `name` must be a
/// single path segment — slashes, `..`, and empty/whitespace are rejected so
/// the request can't traverse outside the parent the caller chose. Auth is
/// enforced by router-level middleware.
pub async fn create_directory(
    Json(req): Json<CreateDirectoryRequest>,
) -> Result<Json<CreateDirectoryResponse>, AppError> {
    let resp = blocking(move || create_inner(&req.parent, &req.name)).await??;
    Ok(Json(resp))
}

fn validate_name(name: &str) -> io::Result<()> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Folder name cannot be empty",
        ));
    }
    if trimmed.len() > 255 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Folder name is too long (max 255 characters)",
        ));
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Folder name cannot contain slashes",
        ));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Folder name cannot be '.' or '..'",
        ));
    }
    if trimmed.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Folder name contains an invalid character",
        ));
    }
    Ok(())
}

fn create_inner(parent: &str, name: &str) -> io::Result<CreateDirectoryResponse> {
    validate_name(name)?;
    let canon_parent = std::fs::canonicalize(PathBuf::from(parent))?;
    if !canon_parent.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Parent is not a directory",
        ));
    }
    let target: &Path = &canon_parent;
    let new_path = target.join(name.trim());
    // `create_dir` (not `_all`) so a typo doesn't silently create intermediate
    // directories, and so we get AlreadyExists when the target collides.
    std::fs::create_dir(&new_path)?;
    Ok(CreateDirectoryResponse {
        path: display_path(&new_path),
    })
}

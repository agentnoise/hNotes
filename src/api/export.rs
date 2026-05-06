/// Export handler for downloading workspace files.
///
/// Provides `GET /api/v1/notes/export` with two modes:
///
/// **ZIP archive** (`?format=zip`):
/// Walks the workspace directory (or a subdirectory) collecting `.md` files,
/// skipping dot-prefixed entries, and streams them as a ZIP archive.
///
/// **Raw markdown** (`?format=md&path=<note_path>`):
/// Returns a single note's raw markdown content with `Content-Type: text/markdown`.
/// The `path` parameter is required for this format and must point to a `.md` file.
///
/// Both modes support workspace scoping via `?root=` and path scoping via `?path=`.
use super::blocking;
use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::notes::validate_path;
use super::state::AppState;
use axum::{
    extract::{Query, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use std::io::Write;
use zip::write::SimpleFileOptions;

/// Query parameters for the export endpoint.
#[derive(Debug, Deserialize, Default)]
pub struct ExportQuery {
    /// Export format: "zip" for archive, "md" for raw markdown.
    /// Defaults to "zip" if omitted.
    pub format: Option<String>,
    /// Optional workspace root path for scoping.
    pub root: Option<String>,
    /// Optional path within the workspace to scope the export.
    /// For ZIP: if a directory, exports all `.md` files under it;
    ///          if a file, exports just that file in a ZIP.
    /// For MD: required — the path to the single note to download.
    /// If omitted for ZIP, the entire workspace is exported.
    pub path: Option<String>,
}

/// GET /api/v1/notes/export?format=zip&root=<workspace>&path=<subpath>
///
/// **ZIP mode** (`format=zip` or format omitted):
/// Streams a ZIP archive of `.md` files. Optional `path` scopes the export
/// to a subdirectory or single file. Dot-prefixed entries are excluded.
/// Directory structure within the ZIP matches relative paths from the scoped root.
///
/// **MD mode** (`format=md`):
/// Returns raw markdown content for a single note. `path` is required.
/// Returns `Content-Type: text/markdown` and `Content-Disposition: attachment`.
///
/// Returns:
/// - 200 with the ZIP archive or markdown content on success.
/// - 400 if `format` is not "zip" or "md", or if `format=md` without a path.
/// - 404 if the workspace root or specified path does not exist.
pub async fn export_notes(
    State(state): State<AppState>,
    Query(query): Query<ExportQuery>,
) -> Result<impl IntoResponse, AppError> {
    let format = query.format.as_deref().unwrap_or("zip");

    match format {
        "zip" => export_zip(state, query).await,
        "md" => export_markdown(state, query).await,
        _ => Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!(
                    "Unsupported export format: '{}'. Supported formats: zip, md",
                    format
                ),
            ),
            format!("Unsupported export format: '{}'. Supported formats: zip, md", format),
        )),
    }
}

/// Handle ZIP export — the original behavior, extended with optional path scoping.
async fn export_zip(state: AppState, query: ExportQuery) -> Result<Response, AppError> {
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    // Validate the path parameter if provided
    let path_scope = match &query.path {
        Some(p) if !p.trim().is_empty() => {
            validate_path(p)?;
            Some(p.trim().to_string())
        }
        _ => None,
    };

    // Clone path_scope for use in the filename after the blocking closure
    let path_scope_for_filename = path_scope.clone();

    // Build the ZIP in a blocking context (filesystem I/O + ZIP creation)
    let zip_data = blocking(move || {
        let scope_dir = match &path_scope {
            Some(p) => {
                let abs_path = crate::storage::PathUtil::sanitize_path(&root_dir, p)
                    .map_err(|e| {
                        AppError::user(e, "Invalid or inaccessible path".to_string())
                    })?;
                if !abs_path.exists() {
                    return Err(AppError::user(
                        std::io::Error::new(
                            std::io::ErrorKind::NotFound,
                            "Specified path not found",
                        ),
                        "Specified path not found".to_string(),
                    ));
                }
                abs_path
            }
            None => root_dir.clone(),
        };

        let zip_data = if path_scope.is_some() && scope_dir.is_file() {
            // Single file export: just this one file in the ZIP
            build_single_file_zip(&scope_dir, &root_dir)?
        } else {
            // Directory (or full workspace) export
            build_zip(&scope_dir)?
        };

        Ok::<Vec<u8>, AppError>(zip_data)
    })
    .await??;

    // Determine a good filename for the ZIP
    let filename = match &path_scope_for_filename {
        Some(p) => {
            // Use the last segment of the path as the filename base
            let name = p.trim_end_matches('/').rsplit('/').next().unwrap_or("export");
            format!("{}-export.zip", name)
        }
        None => "workspace-export.zip".to_string(),
    };

    // Sanitize filename for Content-Disposition header (P1-001 fix)
    // Strip characters that are unsafe in quoted-string per RFC 6266/6265
    let safe_filename: String = filename
        .chars()
        .filter(|c| *c != '"' && *c != '\\' && *c != '\0')
        .collect();
    let content_disposition = format!("attachment; filename=\"{}\"", safe_filename);

    let response = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, HeaderValue::from_static("application/zip"))
        .header(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&content_disposition).map_err(|e| {
                AppError::new(std::io::Error::other(format!(
                    "Invalid header value: {}",
                    e
                )))
            })?,
        )
        .body(axum::body::Body::from(zip_data))
        .map_err(|e| {
            AppError::new(std::io::Error::other(format!("Failed to build response: {}", e)))
        })?;

    Ok(response)
}

/// Handle raw markdown export — returns a single note's content.
async fn export_markdown(state: AppState, query: ExportQuery) -> Result<Response, AppError> {
    let path = query.path.as_deref().unwrap_or("").trim();
    if path.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "The 'path' parameter is required for markdown export",
            ),
            "The 'path' parameter is required for markdown export".to_string(),
        ));
    }

    validate_path(path)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let path_owned = path.to_string();

    let content = blocking(move || {
        let abs_path = crate::storage::PathUtil::sanitize_path(&root_dir, &path_owned)
            .map_err(|e| AppError::user(e, "Invalid or inaccessible path".to_string()))?;

        if !abs_path.exists() {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::NotFound, "File not found"),
                "File not found".to_string(),
            ));
        }

        if !abs_path.is_file() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Path is a directory, not a file — use format=zip for directory export",
                ),
                "Path is a directory, not a file — use format=zip for directory export"
                    .to_string(),
            ));
        }

        // Only allow .md/.markdown files for raw export
        let file_name = abs_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        let file_name_lower = file_name.to_lowercase();
        if !file_name_lower.ends_with(".md") && !file_name_lower.ends_with(".markdown") {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Only markdown files can be exported in raw format",
                ),
                "Only markdown files can be exported in raw format".to_string(),
            ));
        }

        let content = std::fs::read(&abs_path).map_err(|e| {
            AppError::new(std::io::Error::other(format!(
                "Failed to read file: {}",
                e
            )))
        })?;

        Ok::<Vec<u8>, AppError>(content)
    })
    .await??;

    // Use the filename for Content-Disposition
    let filename = path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("note.md");

    // Sanitize filename for Content-Disposition header (P1-001 fix)
    // Strip characters that are unsafe in quoted-string per RFC 6266/6265
    let safe_filename: String = filename
        .chars()
        .filter(|c| *c != '"' && *c != '\\' && *c != '\0')
        .collect();
    let content_disposition = format!("attachment; filename=\"{}\"", safe_filename);

    let response = Response::builder()
        .status(StatusCode::OK)
        .header(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/markdown; charset=utf-8"),
        )
        .header(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&content_disposition).map_err(|e| {
                AppError::new(std::io::Error::other(format!(
                    "Invalid header value: {}",
                    e
                )))
            })?,
        )
        .body(axum::body::Body::from(content))
        .map_err(|e| {
            AppError::new(std::io::Error::other(format!("Failed to build response: {}", e)))
        })?;

    Ok(response)
}

/// Build a ZIP containing a single file.
/// The file path inside the ZIP uses its relative path from `root_dir`.
fn build_single_file_zip(
    file_path: &std::path::Path,
    root_dir: &std::path::Path,
) -> Result<Vec<u8>, AppError> {
    let mut buf = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(&mut buf);

    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o644);

    let relative_path = file_path
        .strip_prefix(root_dir)
        .map_err(|_| {
            AppError::new(std::io::Error::other(
                "Failed to compute relative path for single file export",
            ))
        })?
        .to_string_lossy()
        .to_string()
        .replace('\\', "/");

    let content = std::fs::read(file_path).map_err(|e| {
        AppError::new(std::io::Error::other(format!(
            "Failed to read {}: {}",
            relative_path, e
        )))
    })?;

    writer
        .start_file(&relative_path, options)
        .map_err(|e| {
            AppError::new(std::io::Error::other(format!(
                "Failed to create ZIP entry for {}: {}",
                relative_path, e
            )))
        })?;

    writer.write_all(&content).map_err(|e| {
        AppError::new(std::io::Error::other(format!(
            "Failed to write ZIP entry for {}: {}",
            relative_path, e
        )))
    })?;

    writer
        .finish()
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to finalize ZIP: {}", e))))?;

    Ok(buf.into_inner())
}

/// Walk the workspace directory and collect all `.md` files into a ZIP archive.
/// Skips dot-prefixed entries (files and directories starting with `.`).
/// Returns the ZIP file as a `Vec<u8>`.
fn build_zip(root_dir: &std::path::Path) -> Result<Vec<u8>, AppError> {
    if !root_dir.exists() || !root_dir.is_dir() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Export directory not found"),
            "Export directory not found".to_string(),
        ));
    }

    let mut buf = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(&mut buf);

    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o644);

    let mut md_files = Vec::new();
    collect_md_files(root_dir, root_dir, &mut md_files)?;

    for (relative_path, absolute_path) in &md_files {
        let content = std::fs::read(absolute_path).map_err(|e| {
            AppError::new(std::io::Error::other(format!(
                "Failed to read {}: {}",
                relative_path, e
            )))
        })?;

        writer
            .start_file(relative_path, options)
            .map_err(|e| {
                AppError::new(std::io::Error::other(format!(
                    "Failed to create ZIP entry for {}: {}",
                    relative_path, e
                )))
            })?;

        writer
            .write_all(&content)
            .map_err(|e| {
                AppError::new(std::io::Error::other(format!(
                    "Failed to write ZIP entry for {}: {}",
                    relative_path, e
                )))
            })?;
    }

    writer
        .finish()
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to finalize ZIP: {}", e))))?;

    Ok(buf.into_inner())
}

/// Recursively collect `.md` files, skipping dot-prefixed entries.
/// Returns a list of (relative_path, absolute_path) pairs.
fn collect_md_files(
    current_dir: &std::path::Path,
    root_dir: &std::path::Path,
    results: &mut Vec<(String, std::path::PathBuf)>,
) -> Result<(), AppError> {
    let entries = std::fs::read_dir(current_dir).map_err(|e| {
        AppError::new(std::io::Error::other(format!(
            "Failed to read directory {}: {}",
            current_dir.display(),
            e
        )))
    })?;

    for entry in entries {
        let entry = entry.map_err(|e| {
            AppError::new(std::io::Error::other(format!("Failed to read entry: {}", e)))
        })?;

        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();

        // Skip dot-prefixed entries (same logic as the file tree builder)
        if file_name_str.starts_with('.') {
            continue;
        }

        let path = entry.path();

        if path.is_dir() {
            collect_md_files(&path, root_dir, results)?;
        } else if file_name_str.to_lowercase().ends_with(".md")
            || file_name_str.to_lowercase().ends_with(".markdown")
        {
            let relative = path
                .strip_prefix(root_dir)
                .map_err(|_| {
                    AppError::new(std::io::Error::other("Failed to compute relative path"))
                })?
                .to_string_lossy()
                .to_string();

            // Use forward slashes in ZIP paths for cross-platform compatibility
            let relative = relative.replace('\\', "/");
            results.push((relative, path));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Read;

    #[test]
    fn test_collect_md_files_basic() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        fs::write(root.join("note1.md"), "Hello").unwrap();
        fs::write(root.join("note2.markdown"), "World").unwrap();
        fs::write(root.join("image.png"), "binary").unwrap();
        fs::create_dir_all(root.join("subdir")).unwrap();
        fs::write(root.join("subdir").join("nested.md"), "Nested").unwrap();

        let mut files = Vec::new();
        collect_md_files(root, root, &mut files).unwrap();

        let names: Vec<&str> = files.iter().map(|(name, _)| name.as_str()).collect();
        assert!(names.contains(&"note1.md"), "Should include note1.md");
        assert!(names.contains(&"note2.markdown"), "Should include note2.markdown");
        assert!(names.contains(&"subdir/nested.md"), "Should include subdir/nested.md");
        assert_eq!(files.len(), 3, "Should find exactly 3 .md files");
    }

    #[test]
    fn test_collect_md_files_skips_dot_entries() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        fs::write(root.join("visible.md"), "visible").unwrap();
        fs::write(root.join(".hidden.md"), "hidden").unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian").join("config.json"), "{}").unwrap();
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("notes").join("real.md"), "real").unwrap();

        let mut files = Vec::new();
        collect_md_files(root, root, &mut files).unwrap();

        let names: Vec<&str> = files.iter().map(|(name, _)| name.as_str()).collect();
        assert!(names.contains(&"visible.md"));
        assert!(names.contains(&"notes/real.md"));
        assert!(!names.iter().any(|n| n.contains(".obsidian")));
        assert!(!names.iter().any(|n| n.contains(".hidden")));
        assert_eq!(files.len(), 2);
    }

    #[test]
    fn test_build_zip_returns_valid_zip() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        fs::write(root.join("hello.md"), "# Hello").unwrap();
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("notes").join("world.md"), "# World").unwrap();

        let zip_data = build_zip(root).unwrap();

        // Verify it's a valid ZIP by reading it back
        let reader = std::io::Cursor::new(&zip_data);
        let mut archive = zip::ZipArchive::new(reader).unwrap();

        let mut names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
        names.sort();

        assert!(names.contains(&"hello.md".to_string()));
        assert!(names.contains(&"notes/world.md".to_string()));
        assert_eq!(names.len(), 2);

        // Verify content
        let mut hello_file = archive.by_name("hello.md").unwrap();
        let mut content = String::new();
        hello_file.read_to_string(&mut content).unwrap();
        assert_eq!(content, "# Hello");
    }

    #[test]
    fn test_build_zip_empty_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        let zip_data = build_zip(root).unwrap();
        // Should produce a valid (empty) ZIP
        let reader = std::io::Cursor::new(&zip_data);
        let archive = zip::ZipArchive::new(reader).unwrap();
        assert_eq!(archive.len(), 0);
    }

    #[test]
    fn test_build_zip_excludes_dot_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        fs::write(root.join("real.md"), "real").unwrap();
        fs::write(root.join(".hidden.md"), "hidden").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git").join("config"), "gitconfig").unwrap();

        let zip_data = build_zip(root).unwrap();
        let reader = std::io::Cursor::new(&zip_data);
        let archive = zip::ZipArchive::new(reader).unwrap();

        let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
        assert_eq!(names.len(), 1);
        assert!(names.contains(&"real.md".to_string()));
    }

    #[test]
    fn test_build_single_file_zip() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        fs::create_dir_all(root.join("subdir")).unwrap();
        fs::write(root.join("subdir").join("mynote.md"), "# My Note").unwrap();
        fs::write(root.join("other.md"), "# Other").unwrap();

        let file_path = root.join("subdir").join("mynote.md");
        let zip_data = build_single_file_zip(&file_path, root).unwrap();

        let reader = std::io::Cursor::new(&zip_data);
        let mut archive = zip::ZipArchive::new(reader).unwrap();

        let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
        assert_eq!(names.len(), 1, "Should contain only one file");
        assert!(names.contains(&"subdir/mynote.md".to_string()));

        // Verify content
        let mut file = archive.by_name("subdir/mynote.md").unwrap();
        let mut content = String::new();
        file.read_to_string(&mut content).unwrap();
        assert_eq!(content, "# My Note");
    }

    #[test]
    fn test_build_zip_scoped_to_subdirectory() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        // Create structure: root/a.md, root/project/b.md, root/project/c.md
        fs::write(root.join("a.md"), "A").unwrap();
        fs::create_dir_all(root.join("project")).unwrap();
        fs::write(root.join("project").join("b.md"), "B").unwrap();
        fs::write(root.join("project").join("c.md"), "C").unwrap();

        // Build ZIP scoped to the "project" subdirectory
        let project_dir = root.join("project");
        let zip_data = build_zip(&project_dir).unwrap();

        let reader = std::io::Cursor::new(&zip_data);
        let archive = zip::ZipArchive::new(reader).unwrap();

        let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
        // Should only contain files from the project subdirectory
        assert_eq!(names.len(), 2);
        assert!(names.contains(&"b.md".to_string()));
        assert!(names.contains(&"c.md".to_string()));
        assert!(!names.iter().any(|n| n.contains("a.md")));
    }
}
/// Assets handler module for serving, uploading, and listing image files.
///
/// Provides:
/// - `GET /api/v1/assets/*path` — serve image files from the data directory
/// - `POST /api/v1/assets/upload` — upload an image to the workspace `.assets/images/` directory
/// - `GET /api/v1/assets/list` — list image files in the workspace `.assets/` directory
///
/// All endpoints support workspace scoping via the `?root=` query parameter.
use super::error::AppError;
use super::state::AppState;
use axum::{
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    Json,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Supported image MIME types mapped from file extensions.
const IMAGE_TYPES: &[(&str, &str)] = &[
    (".jpg", "image/jpeg"),
    (".jpeg", "image/jpeg"),
    (".png", "image/png"),
    (".gif", "image/gif"),
    (".webp", "image/webp"),
    (".svg", "image/svg+xml"),
];

/// Maximum upload file size: 10 MB.
const MAX_UPLOAD_SIZE: u64 = 10 * 1024 * 1024;

/// Directory within the workspace root where uploaded assets are stored.
const ASSETS_DIR: &str = ".assets/images";

/// Query parameters for the assets endpoint.
#[derive(Debug, Deserialize, Default)]
pub struct AssetsQuery {
    /// Optional workspace root path. When provided, the asset path is
    /// resolved relative to the workspace directory.
    pub root: Option<String>,
}

/// Response body for a successful upload.
#[derive(Debug, Serialize)]
pub struct UploadResponse {
    /// Relative path from the data root (or workspace root) to the uploaded file.
    /// This path can be used directly in the `banner` frontmatter field.
    pub path: String,
}

/// A single asset entry in the list response.
#[derive(Debug, Serialize)]
pub struct AssetEntry {
    /// Relative path from the data root (or workspace root) to the asset file.
    pub path: String,
    /// File name (last component of the path).
    pub name: String,
    /// File size in bytes.
    pub size: u64,
}

/// Response body for the list endpoint.
#[derive(Debug, Serialize)]
pub struct AssetListResponse {
    /// List of image assets in the workspace `.assets/` directory.
    pub assets: Vec<AssetEntry>,
}

/// Resolve the effective root directory, handling optional workspace scoping.
/// Validates that the workspace root does not contain path traversal sequences.
fn resolve_effective_root(storage_root: &std::path::Path, root: &Option<String>) -> Result<PathBuf, AppError> {
    match root {
        Some(r) if !r.trim().is_empty() => {
            let root_str = r.trim();
            // Defense-in-depth: reject path traversal sequences in root path.
            // The workspace manager already validates this on creation, but
            // we check again here to prevent crafted API requests.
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
            let resolved = storage_root.join(root_str);
            // Canonicalize to verify the path stays within storage_root.
            // If the directory doesn't exist yet, we skip this check (it will
            // be created by the upload handler). For the serve and list handlers,
            // a nonexistent root will simply return 404 or empty list.
            if resolved.exists() {
                let canonical_root = storage_root.canonicalize().map_err(|e| {
                    AppError::new(std::io::Error::other(format!(
                        "Failed to canonicalize storage root: {}", e
                    )))
                })?;
                let canonical_resolved = resolved.canonicalize().map_err(|e| {
                    AppError::new(std::io::Error::other(format!(
                        "Failed to canonicalize workspace root: {}", e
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

/// GET /api/v1/assets/*path - Serve an image file from the data directory.
///
/// The `*path` is a relative path from the data root (or workspace root
/// if `?root=` is provided). The endpoint validates that:
/// - The path does not traverse outside the data directory
/// - The file extension is one of the supported image types
/// - The file exists and is a regular file
///
/// Returns the file contents with the appropriate `Content-Type` header.
/// Returns 404 if the file doesn't exist or is not a supported image type.
/// Returns 400 if the path is invalid or attempts directory traversal.
pub async fn get_asset(
    State(state): State<AppState>,
    Path(path): Path<String>,
    Query(query): Query<AssetsQuery>,
) -> Result<Response, AppError> {
    // Validate the path is not empty
    if path.is_empty() || path.trim().is_empty() {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Asset path cannot be empty",
            ),
            "Asset path cannot be empty".to_string(),
        ));
    }

    // Check file extension is a supported image type
    let extension = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();

    let content_type = IMAGE_TYPES
        .iter()
        .find(|(ext, _)| ext.trim_start_matches('.') == extension)
        .map(|(_, ct)| *ct);

    let content_type = match content_type {
        Some(ct) => ct,
        None => {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("Unsupported image type: .{}", extension),
                ),
                "Unsupported image type. Supported: jpg, jpeg, png, gif, webp, svg".to_string(),
            ));
        }
    };

    // Resolve the effective root: workspace root or global data root (validates path traversal)
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    // Read the file within a spawn_blocking to avoid blocking the async runtime
    let path_clone = path.clone();
    let root_clone = effective_root.clone();
    let result = tokio::task::spawn_blocking(move || {
        // Use PathUtil to sanitize and resolve the path
        let safe_path = crate::storage::PathUtil::sanitize_path(&root_clone, &path_clone)?;

        // Verify it's a regular file
        if !safe_path.is_file() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "Asset not found",
            ));
        }

        // Read the file contents
        let data = std::fs::read(&safe_path)?;
        Ok::<Vec<u8>, std::io::Error>(data)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))??;

    let content_length = result.len().to_string();
    let response = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, HeaderValue::from_static(content_type))
        .header(header::CONTENT_LENGTH, content_length)
        .header(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=86400"),
        )
        // Defense-in-depth: prevent script execution in SVG and other active content types
        .header(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'"),
        )
        .body(Body::from(result))
        .expect("response builder with valid status and headers cannot fail");

    Ok(response)
}

/// POST /api/v1/assets/upload - Upload an image file to the workspace.
///
/// Accepts a multipart form with a `file` field containing the image data.
/// The file is saved to `.assets/images/` within the data root (or workspace root
/// if `?root=` is provided). If a file with the same name already exists, a
/// numeric suffix is appended to avoid overwriting.
///
/// Returns a JSON response with the relative path to the uploaded file.
/// This path can be used directly in the `banner` frontmatter field.
///
/// Supported image types: JPEG, PNG, GIF, WebP, SVG.
/// Maximum file size: 10 MB.
pub async fn upload_asset(
    State(state): State<AppState>,
    Query(query): Query<AssetsQuery>,
    mut multipart: Multipart,
) -> Result<Json<UploadResponse>, AppError> {
    // Find the file field in the multipart form
    let mut file_data: Option<(String, Vec<u8>, String)> = None; // (filename, bytes, content_type)

    while let Some(field) = multipart.next_field().await.map_err(|e| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()),
            "Failed to parse multipart form".to_string(),
        )
    })? {
        let field_name = field.name().unwrap_or("").to_string();
        if field_name != "file" {
            // Skip non-file fields
            continue;
        }

        let filename = field.file_name().unwrap_or("upload").to_string();

        let content_type = field
            .content_type()
            .unwrap_or("application/octet-stream")
            .to_string();

        // Read the file data with size limit
        let data = field.bytes().await.map_err(|e| {
            AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()),
                "Failed to read upload data".to_string(),
            )
        })?;

        // Check size limit
        if data.len() as u64 > MAX_UPLOAD_SIZE {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidData, "File too large"),
                format!(
                    "File size exceeds maximum of {} MB",
                    MAX_UPLOAD_SIZE / (1024 * 1024)
                ),
            ));
        }

        file_data = Some((filename, data.to_vec(), content_type));
        break; // Only process the first file field
    }

    let (filename, data, content_type) = file_data.ok_or_else(|| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "No file field in upload"),
            "No file field found in multipart form. Expected a 'file' field.".to_string(),
        )
    })?;

    // Validate content type is a supported image type
    let extension = validate_image_content_type(&content_type, &filename)?;

    // Resolve the effective root directory (validates path traversal)
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let assets_dir = effective_root.join(ASSETS_DIR);

    // Create the assets directory if it doesn't exist, inside spawn_blocking
    let filename_clone = filename.clone();
    let extension_clone = extension.clone();
    let effective_root_clone = effective_root.clone();
    let relative_path = tokio::task::spawn_blocking(move || {
        // Create .assets/images/ directory
        std::fs::create_dir_all(&assets_dir)?;

        // Generate a safe filename
        let safe_filename = sanitize_filename(&filename_clone, &extension_clone);

        // Create the .assets/images/ directory
        std::fs::create_dir_all(&assets_dir)?;

        // Write the file atomically using create_new(true) to prevent
        // TOCTOU races. Try up to 1000 times with incrementing suffixes.
        let target_path = write_file_atomic(&assets_dir, &safe_filename, &data)?;

        // Compute the relative path from the effective root
        let rel = target_path
            .strip_prefix(&effective_root_clone)
            .map_err(|_| std::io::Error::other("Failed to compute relative path"))?
            .to_string_lossy()
            .to_string();

        Ok::<String, std::io::Error>(rel)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))??;

    // Normalize path separators to forward slashes for cross-platform compatibility
    let relative_path = relative_path.replace('\\', "/");

    Ok(Json(UploadResponse {
        path: relative_path,
    }))
}

/// GET /api/v1/assets/list - List image assets in the workspace `.assets/` directory.
///
/// Returns a JSON array of asset entries with their relative paths, names, and sizes.
/// Only lists files with supported image extensions.
pub async fn list_assets(
    State(state): State<AppState>,
    Query(query): Query<AssetsQuery>,
) -> Result<Json<AssetListResponse>, AppError> {
    let effective_root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let assets_dir = effective_root.join(ASSETS_DIR);

    let effective_root_clone = effective_root.clone();
    let entries = tokio::task::spawn_blocking(move || {
        // If the directory doesn't exist, return empty list
        if !assets_dir.is_dir() {
            return Ok(Vec::new());
        }

        let mut entries = Vec::new();
        visit_dir(&assets_dir, &effective_root_clone, &mut entries)?;
        Ok::<Vec<AssetEntry>, std::io::Error>(entries)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))??;

    // Normalize path separators
    let assets = entries
        .into_iter()
        .map(|mut e| {
            e.path = e.path.replace('\\', "/");
            e
        })
        .collect();

    Ok(Json(AssetListResponse { assets }))
}

/// Recursively visit a directory and collect image file entries.
fn visit_dir(
    dir: &std::path::Path,
    base: &std::path::Path,
    entries: &mut Vec<AssetEntry>,
) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            visit_dir(&path, base, entries)?;
            continue;
        }

        // Check if the file has a supported image extension
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();

        if !IMAGE_TYPES
            .iter()
            .any(|(supported_ext, _)| supported_ext.trim_start_matches('.') == ext)
        {
            continue;
        }

        // Get file metadata for size
        let size = path.metadata().map(|m| m.len()).unwrap_or(0);

        // Compute relative path from base
        let rel_path = path
            .strip_prefix(base)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| path.to_string_lossy().to_string());

        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        entries.push(AssetEntry {
            path: rel_path,
            name,
            size,
        });
    }
    Ok(())
}

/// Validate that the content type (or filename extension) is a supported image type.
/// Returns the canonical extension (e.g., "jpg", "png") for the validated type.
fn validate_image_content_type(content_type: &str, filename: &str) -> Result<String, AppError> {
    // Try matching by content type first
    for (ext, mime) in IMAGE_TYPES {
        if content_type == *mime {
            return Ok(ext.trim_start_matches('.').to_string());
        }
    }

    // Fall back to filename extension
    let file_ext = std::path::Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();

    for (ext, _) in IMAGE_TYPES {
        if ext.trim_start_matches('.') == file_ext {
            return Ok(ext.trim_start_matches('.').to_string());
        }
    }

    Err(AppError::user(
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "Unsupported image type. Content-Type: {}, filename: {}",
                content_type, filename
            ),
        ),
        "Unsupported image type. Supported: jpg, jpeg, png, gif, webp, svg".to_string(),
    ))
}

/// Sanitize a filename to be safe for filesystem storage.
/// Preserves the original name as much as possible but removes/replaces dangerous characters.
fn sanitize_filename(filename: &str, extension: &str) -> String {
    let stem = std::path::Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("upload");

    // Replace characters that are unsafe in filenames
    let safe_stem: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();

    // Don't let the stem be empty or just dots
    let safe_stem = if safe_stem.trim().is_empty() || safe_stem.chars().all(|c| c == '.') {
        "upload".to_string()
    } else {
        safe_stem
    };

    format!("{}.{}", safe_stem, extension)
}

/// Atomically write data to a file in the given directory, handling name collisions
/// by appending numeric suffixes. Uses `create_new(true)` to prevent TOCTOU races.
fn write_file_atomic(
    dir: &std::path::Path,
    filename: &str,
    data: &[u8],
) -> std::io::Result<PathBuf> {
    use std::io::Write;

    let path = std::path::Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("upload");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");

    // Try the original filename first, then with numeric suffixes
    let mut names = Vec::new();
    names.push(filename.to_string());
    for i in 1..1000i32 {
        if ext.is_empty() {
            names.push(format!("{}_{}", stem, i));
        } else {
            names.push(format!("{}_{}.{}", stem, i, ext));
        }
    }

    for name in &names {
        let candidate = dir.join(name);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(mut file) => {
                file.write_all(data)?;
                file.sync_all()?;
                return Ok(candidate);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                // Name collision, try next
                continue;
            }
            Err(e) => {
                return Err(e);
            }
        }
    }

    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "Could not find a unique filename after 1000 attempts",
    ))
}

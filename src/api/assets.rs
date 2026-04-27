/// Assets handler module for serving image and static files.
///
/// Provides `GET /api/v1/assets/*path` to serve image files (JPEG, PNG, GIF,
/// WebP, SVG) from the data directory. Supports workspace scoping via the
/// `?root=` query parameter, consistent with other API endpoints.
use super::error::AppError;
use super::state::AppState;
use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
};
use serde::Deserialize;

/// Supported image MIME types mapped from file extensions.
const IMAGE_TYPES: &[(&str, &str)] = &[
    (".jpg", "image/jpeg"),
    (".jpeg", "image/jpeg"),
    (".png", "image/png"),
    (".gif", "image/gif"),
    (".webp", "image/webp"),
    (".svg", "image/svg+xml"),
];

/// Query parameters for the assets endpoint.
#[derive(Debug, Deserialize, Default)]
pub struct AssetsQuery {
    /// Optional workspace root path. When provided, the asset path is
    /// resolved relative to the workspace directory.
    pub root: Option<String>,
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

    // Resolve the effective root: workspace root or global data root
    let effective_root = if let Some(ref root) = query.root {
        let root_path = root.trim().to_string();
        if root_path.is_empty() {
            state.storage.root_dir.clone()
        } else {
            state.storage.root_dir.join(&root_path)
        }
    } else {
        state.storage.root_dir.clone()
    };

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

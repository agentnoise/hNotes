use crate::storage::is_write_conflict;
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use std::io;

/// Application error type that maps io::Error to appropriate HTTP status codes.
///
/// For 4xx errors, preserves safe user-facing messages when provided via
/// [`AppError::user`]; otherwise falls back to generic sanitized messages
/// that don't leak filesystem paths. For 5xx errors, always uses a generic
/// message and logs the full internal error. Write conflict messages are
/// passed through since they contain useful context (the relative note path)
/// and no absolute filesystem paths.
#[derive(Debug)]
pub struct AppError {
    pub error: io::Error,
    pub message: Option<String>,
}

impl AppError {
    /// Creates a new `AppError` without a user-facing message.
    ///
    /// 4xx responses will use generic sanitized messages (e.g. "Resource not
    /// found", "Invalid request"). This is backward-compatible with the
    /// original `AppError(io::Error)` tuple-struct pattern.
    pub fn new(error: io::Error) -> Self {
        Self {
            error,
            message: None,
        }
    }

    /// Creates an `AppError` with a safe user-facing message for 4xx responses.
    ///
    /// The `message` is included verbatim in the response body for 4xx status
    /// codes, enabling the frontend to distinguish between different error
    /// conditions (e.g., "Workspace name cannot be empty" vs.
    /// "root_path cannot contain '..' path segments"). For 5xx errors,
    /// the message is ignored and a generic response is returned.
    ///
    /// Callers must ensure the message contains no absolute filesystem paths
    /// or other sensitive internal details.
    pub fn user(error: io::Error, message: String) -> Self {
        Self {
            error,
            message: Some(message),
        }
    }
}

impl From<io::Error> for AppError {
    fn from(err: io::Error) -> Self {
        match err.kind() {
            io::ErrorKind::NotFound
            | io::ErrorKind::PermissionDenied
            | io::ErrorKind::AlreadyExists
            | io::ErrorKind::InvalidData
            | io::ErrorKind::InvalidInput => {
                let msg = err.to_string();
                AppError::user(err, msg)
            }
            _ => AppError::new(err),
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match self.error.kind() {
            io::ErrorKind::NotFound => (
                StatusCode::NOT_FOUND,
                self.message
                    .unwrap_or_else(|| "Resource not found".to_string()),
            ),
            io::ErrorKind::PermissionDenied => (
                StatusCode::FORBIDDEN,
                self.message.unwrap_or_else(|| "Access denied".to_string()),
            ),
            io::ErrorKind::AlreadyExists => (
                StatusCode::CONFLICT,
                self.message
                    .unwrap_or_else(|| "Resource already exists".to_string()),
            ),
            io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput => (
                StatusCode::BAD_REQUEST,
                self.message
                    .unwrap_or_else(|| "Invalid request".to_string()),
            ),
            _ => {
                // Check for write conflict (optimistic concurrency)
                if is_write_conflict(&self.error) {
                    (StatusCode::CONFLICT, self.error.to_string())
                } else {
                    tracing::error!(error = %self.error, "Internal server error");
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Internal server error".to_string(),
                    )
                }
            }
        };

        let body = serde_json::json!({
            "error": message
        });

        (status, Json(body)).into_response()
    }
}

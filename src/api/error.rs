use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use std::io;
use crate::storage::is_write_conflict;

/// Application error type that maps io::Error to appropriate HTTP status codes.
#[derive(Debug)]
pub struct AppError(pub io::Error);

impl From<io::Error> for AppError {
    fn from(err: io::Error) -> Self {
        AppError(err)
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        // P2-003: Sanitize error messages for non-500 responses.
        // For 4xx errors, use generic user-safe messages that don't leak
        // filesystem paths. For 5xx, log the full error and return a
        // generic message. Write conflict messages are kept since they
        // contain useful context (the relative note path) and no
        // absolute filesystem paths.
        let (status, message) = match self.0.kind() {
            io::ErrorKind::NotFound => (
                StatusCode::NOT_FOUND,
                "Resource not found".to_string(),
            ),
            io::ErrorKind::PermissionDenied => (
                StatusCode::FORBIDDEN,
                "Access denied".to_string(),
            ),
            io::ErrorKind::AlreadyExists => (
                StatusCode::CONFLICT,
                "Resource already exists".to_string(),
            ),
            io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput => (
                StatusCode::BAD_REQUEST,
                "Invalid request".to_string(),
            ),
            _ => {
                // Check for write conflict (optimistic concurrency)
                if is_write_conflict(&self.0) {
                    (
                        StatusCode::CONFLICT,
                        self.0.to_string(),
                    )
                } else {
                    tracing::error!(error = %self.0, "Internal server error");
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

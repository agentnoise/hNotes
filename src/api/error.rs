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
    /// Optional machine-readable error code embedded in the JSON body as
    /// `"code"`. Lets the frontend disambiguate "this 4xx means X" without
    /// string-matching against the human-readable `message`.
    pub code: Option<&'static str>,
    /// Override the HTTP status code derived from `io::ErrorKind`. Used for
    /// statuses with no matching `ErrorKind` (e.g., 401 Unauthorized). When
    /// `None`, the mapping in [`IntoResponse`] applies.
    pub status: Option<StatusCode>,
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
            code: None,
            status: None,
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
            code: None,
            status: None,
        }
    }

    /// Constructs a 401 Unauthorized response. `io::ErrorKind` has no
    /// `Unauthorized` variant, so this uses a status override; the embedded
    /// error is `PermissionDenied` purely for tracing/logging consistency.
    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self {
            error: io::Error::new(io::ErrorKind::PermissionDenied, "unauthorized"),
            message: Some(message.into()),
            code: None,
            status: Some(StatusCode::UNAUTHORIZED),
        }
    }

    /// Attach a stable machine-readable error code (e.g. `"MARKER_MISSING"`).
    /// The code is serialized into the JSON body alongside `error`, letting
    /// the frontend branch on it without parsing the human-readable message.
    pub fn with_code(mut self, code: &'static str) -> Self {
        self.code = Some(code);
        self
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
        if let Some(status) = self.status {
            let message = self
                .message
                .unwrap_or_else(|| self.error.to_string());
            let mut body = serde_json::json!({ "error": message });
            if let Some(code) = self.code {
                body["code"] = serde_json::Value::String(code.to_string());
            }
            return (status, Json(body)).into_response();
        }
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

        let mut body = serde_json::json!({ "error": message });
        if let Some(code) = self.code {
            body["code"] = serde_json::Value::String(code.to_string());
        }

        (status, Json(body)).into_response()
    }
}

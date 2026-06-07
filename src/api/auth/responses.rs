// Hand-rolled JSON response builders for the auth subsystem's special
// status codes (401, 403, 429). These deliberately bypass `AppError`'s
// stock io::ErrorKind mapping because the wire format here is a public
// contract — the frontend's `parseLoginError` reads
// `retry_after_seconds`, and 401s carry a `WWW-Authenticate` header
// that `AppError` doesn't emit.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

pub(super) fn unauthorized_response(message: &str) -> Response {
    let body = axum::Json(serde_json::json!({ "error": message }));
    (
        StatusCode::UNAUTHORIZED,
        [(
            axum::http::header::WWW_AUTHENTICATE,
            "Bearer realm=\"hnotes\"".to_string(),
        )],
        body,
    )
        .into_response()
}

pub(super) fn forbidden_response(message: &str) -> Response {
    (
        StatusCode::FORBIDDEN,
        axum::Json(serde_json::json!({ "error": message })),
    )
        .into_response()
}

/// 429 Too Many Requests with `Retry-After` header (seconds). Used by
/// `setup_pincode`, `login`, and `change_pincode` once an IP exceeds the
/// rate-limit threshold. The JSON body field is `retry_after_seconds`
/// (not `retry_after`) — the frontend `parseLoginError` reads
/// `retry_after_seconds` to drive its countdown, so the wire format
/// is part of the public contract.
pub(super) fn rate_limited_response(retry_after_secs: u64) -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        [(
            axum::http::header::RETRY_AFTER,
            retry_after_secs.to_string(),
        )],
        axum::Json(serde_json::json!({
            "error": "Too many attempts. Please try again later.",
            "retry_after_seconds": retry_after_secs,
        })),
    )
        .into_response()
}

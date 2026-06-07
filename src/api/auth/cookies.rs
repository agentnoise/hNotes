// Session cookie helpers: build/clear the `hnotes_session` Set-Cookie
// value, and parse an incoming Cookie header to extract the token.

use axum::http::header::COOKIE;

pub(super) const SESSION_COOKIE_NAME: &str = "hnotes_session";

pub(super) fn build_session_cookie(token: &str, remember: bool) -> String {
    let max_age = if remember {
        "; Max-Age=2592000; Secure"
    } else {
        ""
    };
    format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/{}",
        SESSION_COOKIE_NAME, token, max_age
    )
}

pub(super) fn clear_session_cookie() -> String {
    format!(
        "{}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
        SESSION_COOKIE_NAME
    )
}

pub(super) fn extract_session_token(headers: &axum::http::HeaderMap) -> Option<String> {
    let cookie_header = headers.get(COOKIE)?.to_str().ok()?;
    for cookie in cookie_header.split(';') {
        let cookie = cookie.trim();
        if let Some(value) = cookie.strip_prefix(&format!("{}=", SESSION_COOKIE_NAME)) {
            return Some(value.to_string());
        }
    }
    None
}

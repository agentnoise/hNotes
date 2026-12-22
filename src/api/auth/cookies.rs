// Session cookie helpers: build/clear the `hnotes_session` Set-Cookie
// value, and parse an incoming Cookie header to extract the token.

use axum::http::header::{COOKIE, ORIGIN};

pub(super) const SESSION_COOKIE_NAME: &str = "hnotes_session";

/// `remember_hours` keeps the cookie that long; `None` ends it with the browser.
///
/// A remembered cookie is marked `Secure` only on an HTTPS page: over plain
/// HTTP, browsers throw a `Secure` cookie away and the sign-in is lost.
pub(super) fn build_session_cookie(token: &str, remember_hours: Option<i64>, https: bool) -> String {
    let max_age = match remember_hours {
        Some(hours) => format!(
            "; Max-Age={}{}",
            hours.saturating_mul(3600),
            if https { "; Secure" } else { "" }
        ),
        None => String::new(),
    };
    format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/{}",
        SESSION_COOKIE_NAME, token, max_age
    )
}

/// Whether the page that sent this request was loaded over HTTPS. Browsers send
/// `Origin` with every POST, so this needs no help from a reverse proxy.
pub(super) fn from_https_page(headers: &axum::http::HeaderMap) -> bool {
    headers
        .get(ORIGIN)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|origin| origin.starts_with("https://"))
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

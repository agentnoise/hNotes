// Auth subsystem: pincode setup/login/logout/change endpoints, plus the
// session-cookie / Bearer-API-key middleware and the per-IP rate limiter.
//
// Split 2026-06-06 (Pattern 8 backend). The original auth.rs was 707 LOC
// with fat handlers, middleware, types, helpers, and the rate limiter all
// in one file. This module preserves the `crate::api::auth::*` import
// paths used externally — `crate::api::auth::AuthInfo`,
// `crate::api::auth::require_permission`, `crate::api::auth::RateLimiter`,
// and each handler stay reachable as before.
//
// Layout:
//   handlers.rs    — auth_status / setup_pincode / login / logout / change_pincode
//   middleware.rs  — auth_middleware + permission_guard
//   rate_limit.rs  — RateLimiter (per-IP, configurable)
//   cookies.rs     — Set-Cookie build/clear + parse hnotes_session
//   responses.rs   — hand-rolled 401/403/429 JSON builders
//   types.rs       — AuthInfo, AuthSource, request/response structs
//   utils.rs       — require_permission, has_any_auth, get_auth_info

mod cookies;
mod handlers;
mod middleware;
mod rate_limit;
mod responses;
mod types;
mod utils;

pub use handlers::{auth_status, change_pincode, login, logout, setup_pincode};
pub use middleware::{auth_middleware, permission_guard};
pub use rate_limit::RateLimiter;
pub use types::AuthInfo;
#[allow(unused_imports)]
pub use utils::{get_auth_info, has_any_auth, require_permission};

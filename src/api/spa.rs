//! Embedded single-page-app serving (§68, `embed-ui` feature).
//!
//! For the standalone desktop build we fuse the built Svelte SPA into the Rust
//! binary so one executable serves both the UI and the API — no nginx. This
//! module is compiled only under the `embed-ui` feature; the default
//! (container) build keeps nginx as the static/proxy layer and never touches
//! this code.
//!
//! The whole `frontend/dist/` tree is embedded at compile time via
//! `rust-embed`. The fallback handler is mounted at the router root, *below*
//! the `/api` nests, so API routes always win. Requests that match an embedded
//! asset are served with a guessed content-type; everything else falls back to
//! `index.html` so client-side routing (the SPA's own router) works on deep
//! links and refreshes.
//!
//! Because the frontend addresses the API with relative paths
//! (`API_BASE = '/api/v1'`), serving the SPA from the same origin as the API
//! means those calls resolve against this server with no proxy and no frontend
//! change.

use axum::{
    extract::Request,
    http::{header, HeaderName, HeaderValue, StatusCode, Uri},
    middleware::Next,
    response::{IntoResponse, Response},
};
use rust_embed::RustEmbed;

/// Content-Security-Policy for the desktop build. Kept **byte-identical** to the
/// nginx policy in `frontend/nginx.conf` (same pinned FOUC-script SHA-256) so
/// the fused binary enforces the same posture nginx does in the container. If
/// the inline bootstrap script in `frontend/index.html` changes, regenerate the
/// hash per that file's CSP note and update it in *both* places.
const CONTENT_SECURITY_POLICY: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-LBJxUNZtWegdvCvZ/qL0FJjLcscpEAmfkijp9nWr3aU='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const PERMISSIONS_POLICY: &str = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";

/// The built frontend. Path is relative to the crate root (`Cargo.toml`).
/// `frontend/dist/` must exist at build time when the `embed-ui` feature is on
/// (run `npm run build` in `frontend/` first).
#[derive(RustEmbed)]
#[folder = "frontend/dist/"]
struct Assets;

/// Serve an embedded asset by its request path, falling back to `index.html`
/// for anything not found (SPA client-side routes). Mounted as the router
/// `fallback`, so it only runs for requests no API route claimed.
pub async fn serve(uri: Uri) -> Response {
    // Strip the leading '/', map '/' to the index.
    let path = uri.path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };

    match Assets::get(path) {
        Some(content) => {
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            ([(header::CONTENT_TYPE, mime.as_ref())], content.data.into_owned()).into_response()
        }
        // Unknown path → serve the SPA shell so client-side routing can handle
        // it. If index.html itself is missing the dist/ build is broken.
        None => match Assets::get("index.html") {
            Some(index) => (
                [(header::CONTENT_TYPE, "text/html")],
                index.data.into_owned(),
            )
                .into_response(),
            None => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "SPA assets not embedded (frontend/dist/ missing at build time)",
            )
                .into_response(),
        },
    }
}

/// Middleware that stamps the security headers nginx would normally add, onto
/// every response (SPA assets *and* API). Only used in the desktop build where
/// there is no nginx; the container path leaves this to nginx to avoid
/// duplicate/conflicting headers.
pub async fn security_headers(req: Request, next: Next) -> Response {
    let mut resp = next.run(req).await;
    let h = resp.headers_mut();
    // §81: a plugin view sets its own sandbox policy and may be framed by
    // hnotes; keep those instead of the app-wide ones.
    let own_policy = h.contains_key(header::CONTENT_SECURITY_POLICY);
    if !own_policy {
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(CONTENT_SECURITY_POLICY),
        );
    }
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("same-origin"));
    if !own_policy {
        h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    }
    h.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static(PERMISSIONS_POLICY),
    );
    resp
}

/// Attach the SPA fallback and security-header middleware to the top-level
/// router. Called by `router()` only under the `embed-ui` feature; the default
/// build never mounts either.
pub fn attach(router: axum::Router) -> axum::Router {
    router
        .fallback(serve)
        .layer(axum::middleware::from_fn(security_headers))
}

// HTTP handlers for the auth endpoints: GET /auth/status, POST /auth/setup,
// POST /auth/login, POST /auth/logout, POST /auth/change-pincode.
//
// These handlers deliberately use hand-rolled per-`io::ErrorKind` mapping
// and custom JSON bodies instead of the standard `AppError` path —
// the wire format is part of the frontend's `parseLoginError` contract
// (e.g. "Pincode not set", "Invalid pincode", `retry_after_seconds`),
// and the success paths attach Set-Cookie headers and run side effects
// (rate-limiter reset, AI manager unlock/rotate) that don't fit `?`
// propagation. Pattern 7's audit (2026-06-06) documented these as
// intentional outliers.

use crate::api::state::{blocking, AppState};
use crate::auth;
use axum::extract::{ConnectInfo, State};
use axum::http::header::SET_COOKIE;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use std::io;
use std::net::SocketAddr;

use super::cookies::{build_session_cookie, clear_session_cookie, extract_session_token, from_https_page};
use super::responses::rate_limited_response;
use super::types::{
    AuthStatusResponse, ChangePincodeRequest, LoginRequest, LoginResponse, SetupPincodeRequest,
};

pub async fn auth_status(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
) -> impl IntoResponse {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pincode_set = blocking(move || auth::has_pincode_set(&root))
        .await
        .unwrap_or(false);

    // Validate the session cookie the same way the auth middleware does, so the
    // frontend gets a definitive "are you logged in?" answer on mount.
    let authenticated = match extract_session_token(&headers) {
        Some(token) => blocking(move || {
            let config = auth::load_sessions(&root2)?;
            Ok::<bool, io::Error>(auth::is_valid_session(&token, &config))
        })
        .await
        .map(|r| r.unwrap_or(false))
        .unwrap_or(false),
        None => false,
    };

    let short_pin = authenticated && {
        let root = state.storage.root_dir().to_path_buf();
        blocking(move || auth::may_be_short(&root)).await.unwrap_or(false)
    };

    Json(AuthStatusResponse {
        pincode_set,
        authenticated,
        short_pin,
    })
}

pub async fn setup_pincode(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: axum::http::HeaderMap,
    Json(req): Json<SetupPincodeRequest>,
) -> Response {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pin = req.pin.clone();
    // Extra clone kept around so we can unlock the AiManager after the
    // pin is committed to disk. The `pin` binding gets moved into the
    // blocking closure below.
    let pin_for_unlock = req.pin.clone();
    let session_max_age = state.session_max_age_hours as i64;
    let client_ip =
        crate::api::helpers::extract_client_ip(&headers, peer, &state.trusted_proxies);

    // Rate-limit the first-time setup path. Once a pincode is set, subsequent
    // setup calls return 400 AlreadyExists immediately and are not
    // rate-limited (no secret to brute-force).
    if !auth::has_pincode_set(&root) {
        if let Err((_attempts, retry_after)) = state.rate_limiter.check_and_incr(client_ip) {
            return rate_limited_response(retry_after);
        }
    }

    match blocking(move || {
        if auth::has_pincode_set(&root) {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Pincode already set",
            ));
        }
        auth::set_pincode(&pin, &root)
    })
    .await
    {
        Ok(Ok(())) => {
            let remember = false;
            match blocking(move || {
                let session = auth::create_session(remember, session_max_age);
                let token = session.token.clone();
                auth::add_session(session, &root2)?;
                Ok::<String, io::Error>(token)
            })
            .await
            {
                Ok(Ok(token)) => {
                    // Setup succeeded — clear any lockout state for this IP.
                    state.rate_limiter.reset(&client_ip);
                    // Best-effort unlock of the AI key. First-run setup
                    // means there's no existing encrypted blob; this
                    // call just generates the encryption salt and
                    // caches the key for any subsequent update_config.
                    if let Err(e) = state.ai_manager.unlock(&pin_for_unlock).await {
                        tracing::warn!(error = %e, "AI manager unlock failed on setup");
                    }
                    if let Err(e) = state.git_creds.unlock(&pin_for_unlock).await {
                        tracing::warn!(error = %e, "git creds unlock failed on setup");
                    }
                    let cookie = build_session_cookie(&token, None, false);
                    (
                        StatusCode::CREATED,
                        [(SET_COOKIE, cookie)],
                        Json(LoginResponse { ok: true }),
                    )
                        .into_response()
                }
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": "Failed to create session" })),
                )
                    .into_response(),
            }
        }
        Ok(Err(e)) => match e.kind() {
            io::ErrorKind::AlreadyExists => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            io::ErrorKind::InvalidInput => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "Failed to set pincode" })),
            )
                .into_response(),
        },
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Failed to set pincode" })),
        )
            .into_response(),
    }
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: axum::http::HeaderMap,
    Json(req): Json<LoginRequest>,
) -> Response {
    let root = state.storage.root_dir().to_path_buf();
    let root2 = root.clone();
    let pin = req.pin.clone();
    // Extra clone for unlocking the AiManager after the pin verifies.
    // The `pin` binding gets moved into the blocking verify closure.
    let pin_for_unlock = req.pin.clone();
    let remember = req.remember;
    let session_max_age = state.session_max_age_hours as i64;
    let client_ip =
        crate::api::helpers::extract_client_ip(&headers, peer, &state.trusted_proxies);

    // Rate-limit before doing the (expensive) Argon2id verify. The
    // verify is ~100ms; without this check an attacker can burn CPU
    // even on wrong pincodes and still not get rate-limited.
    if let Err((_attempts, retry_after)) = state.rate_limiter.check_and_incr(client_ip) {
        return rate_limited_response(retry_after);
    }

    match blocking(move || auth::verify_pincode(&pin, &root)).await {
        Ok(Ok(true)) => {
            match blocking(move || {
                let session = auth::create_session(remember, session_max_age);
                let token = session.token.clone();
                auth::add_session(session, &root2)?;
                Ok::<String, io::Error>(token)
            })
            .await
            {
                Ok(Ok(token)) => {
                    // Login succeeded — clear the lockout state for this IP.
                    state.rate_limiter.reset(&client_ip);
                    // Best-effort unlock of the AI key with the verified pin.
                    // Failures here (e.g. ai-config has an encrypted blob
                    // under a different pin from an out-of-band edit) are
                    // logged but never block login — the user can still
                    // access notes; only AI is unavailable until re-config.
                    if let Err(e) = state.ai_manager.unlock(&pin_for_unlock).await {
                        tracing::warn!(error = %e, "AI manager unlock failed on login");
                    }
                    if let Err(e) = state.git_creds.unlock(&pin_for_unlock).await {
                        tracing::warn!(error = %e, "git creds unlock failed on login");
                    }
                    let cookie = build_session_cookie(
                        &token,
                        remember.then_some(session_max_age),
                        from_https_page(&headers),
                    );
                    (
                        StatusCode::OK,
                        [(SET_COOKIE, cookie)],
                        Json(LoginResponse { ok: true }),
                    )
                        .into_response()
                }
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": "Failed to create session" })),
                )
                    .into_response(),
            }
        }
        Ok(Ok(false)) => {
            // Wrong pincode — leave the attempt counter ticking.
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "Invalid pincode" })),
            )
                .into_response()
        }
        Ok(Err(e)) => match e.kind() {
            io::ErrorKind::NotFound => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Pincode not set" })),
            )
                .into_response(),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "Verification failed" })),
            )
                .into_response(),
        },
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Verification failed" })),
        )
            .into_response(),
    }
}

pub async fn logout(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
) -> Response {
    if let Some(token) = extract_session_token(&headers) {
        let root = state.storage.root_dir().to_path_buf();
        let _ = blocking(move || auth::delete_session(&token, &root)).await;
    }
    let cookie = clear_session_cookie();
    (
        StatusCode::OK,
        [(SET_COOKIE, cookie)],
        Json(LoginResponse { ok: true }),
    )
        .into_response()
}

pub async fn change_pincode(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: axum::http::HeaderMap,
    Json(req): Json<ChangePincodeRequest>,
) -> Response {
    let client_ip =
        crate::api::helpers::extract_client_ip(&headers, peer, &state.trusted_proxies);

    // Rate-limit before any work — both session lookup and pin verification
    // cost CPU/IO. An attacker shouldn't be able to make us re-hash argon2
    // on every request.
    if let Err((_attempts, retry_after)) = state.rate_limiter.check_and_incr(client_ip) {
        return rate_limited_response(retry_after);
    }

    if let Some(token) = extract_session_token(&headers) {
        let root = state.storage.root_dir().to_path_buf();
        match blocking(move || {
            let config = auth::load_sessions(&root)?;
            Ok::<bool, io::Error>(auth::is_valid_session(&token, &config))
        })
        .await
        {
            Ok(Ok(true)) => {}
            _ => {
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "Invalid session" })),
                )
                    .into_response();
            }
        }
    }

    let root = state.storage.root_dir().to_path_buf();
    let current = req.current_pin.clone();
    let new_pin = req.new_pin.clone();
    // Keep clones for the AI key rotation after the pin changes. The
    // `current`/`new_pin` bindings get moved into the blocking closure.
    let session_token = extract_session_token(&headers);
    let current_for_rotate = req.current_pin.clone();
    let new_for_rotate = req.new_pin.clone();

    match blocking(move || auth::change_pincode(&current, &new_pin, &root)).await {
        Ok(Ok(())) => {
            // Successful change — clear lockout state for this IP.
            state.rate_limiter.reset(&client_ip);
            // Sign out every other device: a leaked PIN shouldn't leave anyone in.
            let root = state.storage.root_dir().to_path_buf();
            match blocking(move || auth::delete_other_sessions(session_token.as_deref(), &root)).await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => tracing::warn!(error = %e, "couldn't sign out other sessions after pincode change"),
                Err(_) => tracing::warn!("couldn't sign out other sessions after pincode change"),
            }
            // Re-encrypt the AI key and git tokens under the new pin. There's a
            // brief cross-file inconsistency window: if one of these writes
            // fails after pincode.json was already updated, that secret stays
            // under the old pin's key, and the user has to enter it again.
            //
            // Unlock with the current pin first: a session that outlived a
            // restart hasn't unlocked anything, and rotating a locked AI
            // manager would save "no key" over the real one.
            if let Err(e) = state.ai_manager.unlock(&current_for_rotate).await {
                tracing::warn!(error = %e, "AI manager unlock failed on pincode change");
            }
            if let Err(e) = state
                .ai_manager
                .rotate(&current_for_rotate, &new_for_rotate)
                .await
            {
                tracing::warn!(
                    error = %e,
                    "AI key rotation failed after pincode change; user may need to re-enter their API key"
                );
            }
            if let Err(e) = state.git_creds.rotate(&current_for_rotate, &new_for_rotate).await {
                tracing::warn!(error = %e, "git token rotation failed after pincode change; user may need to re-enter it");
            }
            (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response()
        }
        Ok(Err(e)) => match e.kind() {
            io::ErrorKind::PermissionDenied => (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            io::ErrorKind::InvalidInput => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response(),
            io::ErrorKind::NotFound => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Pincode not set" })),
            )
                .into_response(),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "Failed to change pincode" })),
            )
                .into_response(),
        },
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Failed to change pincode" })),
        )
            .into_response(),
    }
}

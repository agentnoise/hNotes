use axum::{
    extract::DefaultBodyLimit,
    extract::Path,
    response::Redirect,
    routing::{delete, get, post, put},
    Router,
};
pub mod assets;
pub mod batch;
mod links;
pub mod canvas_files;
pub mod clip;
pub mod databases;
pub mod embeddings;
pub mod git;
pub mod error;
pub mod export;
pub mod files;
pub mod folder_overview;
pub mod helpers;
pub mod icons;
pub mod import;
pub mod daily;
pub mod project_log;
pub mod sources;
pub mod mcp;
pub mod notequery;
pub mod notes;
pub mod pdf_annotations;
pub mod workspace_config;
pub mod search;
/// Embedded SPA serving for the standalone desktop build (§68). Only compiled
/// when the `embed-ui` feature is on; the default container build serves the
/// UI via nginx and never mounts this.
#[cfg(feature = "embed-ui")]
pub mod spa;
pub mod state;
pub mod storage_check;
pub mod system;
pub mod tags;
pub mod templates;
#[cfg(test)]
mod tests;
pub mod themes;
pub mod trash;
pub mod whiteboards;
pub mod written_notes;
pub mod workspaces;
pub mod ai;
pub mod api_keys;
pub mod auth;
pub mod plugin_registry;
pub mod plugins;

// Re-export state for convenience
pub use state::blocking;
pub use state::AppState;

/// Percent-encode a path by splitting on `/`, encoding each segment
/// individually, and rejoining. This preserves `/` separators while encoding
/// special characters in each segment — matching the frontend's encoding
/// convention for URL path parameters.
fn percent_encode_path(path: &str) -> String {
    path.split('/')
        .map(|segment| {
            percent_encoding::utf8_percent_encode(segment, percent_encoding::NON_ALPHANUMERIC)
                .to_string()
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// Maximum upload file size: 10 MB.
/// Shared between the upload handler and the router's body limit layer.
pub const MAX_UPLOAD_SIZE: u64 = 10 * 1024 * 1024;

/// Directory within the workspace root where uploaded assets are stored.
pub const ASSETS_DIR: &str = ".assets/images";

/// Builds the API router with all endpoints mounted under /api/v1/.
///
/// Backward-compatible redirect routes are also registered at the old
/// /api/... paths using 307 Temporary Redirect (preserves method and body)
/// to ease migration for existing clients.
pub fn router(state: AppState) -> Router {
    let v1 = Router::new()
        .route("/health", get(health))
        .route("/version", get(version))
        .route("/files", get(files::get_file_tree))
        .route("/tags", get(tags::list_tags))
        .route("/tags/:tag", get(tags::get_notes_for_tag))
        .route("/notes/move", put(notes::move_note))
        .route("/notes/import", post(import::import_notes))
        .route("/notes/export", get(export::export_notes))
        .route("/search", get(search::search_notes))
        .route("/index/rebuild", post(search::rebuild_indexes))
        .route("/links/incoming", get(links::incoming_links))
        .route("/embeddings/status", get(embeddings::embeddings_status))
        .route("/embeddings/reindex", post(embeddings::embeddings_reindex))
        .route("/embeddings/related", get(embeddings::embeddings_related))
        .route("/query", post(notequery::post_query))
        // §72 read-only MCP server (Streamable HTTP, stateless).
        .route("/mcp", post(mcp::mcp_post).get(mcp::mcp_get))
        .route("/notes/*path", get(notes::get_note))
        .route("/notes/*path", put(notes::update_note))
        .route("/notes/*path", delete(notes::delete_note))
        .route("/notes", post(notes::create_note))
        // §83 web clipper (browser extension).
        .route("/clip", post(clip::clip))
        .route("/themes", get(themes::list_themes))
        .route("/themes", post(themes::create_theme))
        .route("/themes/active", get(themes::get_active_theme))
        .route("/themes/active", put(themes::set_active_theme))
        .route("/themes/scope", put(themes::set_active_theme_scope))
        .route("/themes/preferred", put(themes::set_active_theme_preferred))
        .route("/themes/:id", get(themes::get_theme))
        .route("/themes/:id", put(themes::update_theme))
        .route("/themes/:id", delete(themes::delete_theme))
        .route("/workspaces", get(workspaces::list_workspaces))
        .route("/workspaces", post(workspaces::create_workspace))
        .route("/workspaces/active", get(workspaces::get_active_workspace))
        .route("/workspaces/active", put(workspaces::set_active_workspace))
        .route("/workspaces/:id", put(workspaces::update_workspace))
        .route("/workspaces/:id", delete(workspaces::delete_workspace))
        .route("/trash", get(trash::list_trash))
        .route("/trash/restore", post(trash::restore_trash))
        .route("/trash/empty", delete(trash::empty_trash))
        .route("/batch/trash", post(batch::batch_trash))
        .route("/batch/move", post(batch::batch_move))
        .route("/assets/*path", get(assets::get_asset))
        .route("/assets/upload", post(assets::upload_asset))
        .route("/assets/list", get(assets::list_assets))
        .route("/pdf-annotations", get(pdf_annotations::get_annotations))
        .route("/pdf-annotations", put(pdf_annotations::put_annotations))
        .route("/workspace-config", get(workspace_config::get_all))
        .route("/folder-overview", get(folder_overview::get_folder_overview))
        .route("/workspace-config/:name", put(workspace_config::put_one))
        .route("/git/status", get(git::git_status))
        .route("/git/init", post(git::git_init))
        .route("/git/commit", post(git::git_commit))
        .route("/git/log", get(git::git_log))
        .route("/git/diff", get(git::git_diff))
        .route("/git/restore", post(git::git_restore))
        .route(
            "/git/remote",
            get(git::git_remote_get)
                .post(git::git_remote_set)
                .delete(git::git_remote_delete),
        )
        .route("/git/push", post(git::git_push))
        .route("/git/fetch", post(git::git_fetch))
        .route("/git/pull", post(git::git_pull))
        .route("/databases", post(databases::create_database))
        .route("/database-tasks/done", post(databases::set_task_done))
        // Database CRUD uses wildcard path — row/reorder actions are parsed
        // from the path inside the handlers since Axum doesn't support
        // /databases/*path/rows/:row_id style routes with wildcards.
        .route("/databases/*path", get(databases::get_database))
        .route("/databases/*path", put(databases::update_database))
        .route("/databases/*path", delete(databases::delete_database))
        .route("/databases/*path", post(databases::post_database_subpath))
        .route("/whiteboards", post(whiteboards::create_whiteboard))
        .route("/whiteboards/*path", get(whiteboards::get_whiteboard))
        .route("/whiteboards/*path", put(whiteboards::update_whiteboard))
        .route("/written-notes", post(written_notes::create_written_note))
        .route("/written-notes/*path", get(written_notes::get_written_note))
        .route("/written-notes/*path", put(written_notes::update_written_note))
        .route("/templates", get(templates::list_templates))
        .route("/templates", post(templates::create_template))
        .route("/templates/instantiate", post(templates::instantiate_template))
        .route("/projects", post(templates::create_project))
        .route("/daily-notes", get(daily::list_daily_notes))
        .route("/daily-notes/tidy", get(daily::tidy_plan).post(daily::tidy_apply))
        .route("/project-log", post(project_log::log_to_project))
        .route("/sources", get(sources::list_sources).post(sources::add_source))
        .route("/sources/existing", get(sources::existing_candidates).post(sources::add_existing))
        .route("/templates/*path", delete(templates::delete_template))
        .route("/icons", get(icons::get_all_icons))
        .route("/icons/*path", put(icons::set_icon))
        .route("/icons/*path", delete(icons::remove_icon))
        .route("/ai/config", get(ai::get_config).put(ai::update_config))
        .route("/ai/models", get(ai::list_models))
        .route("/ai/conversations", get(ai::list_conversations).post(ai::create_conversation))
        .route("/ai/conversations/:id", get(ai::get_conversation).put(ai::update_conversation).delete(ai::delete_conversation))
        .route("/ai/chat", post(ai::chat))
        .route("/ai/complete", post(ai::complete))
        .route("/system/list-directory", get(system::list_directory))
        .route("/system/create-directory", post(system::create_directory))
        .route("/system/storage-check", get(storage_check::storage_check))
        .route("/auth/status", get(auth::auth_status))
        .route("/auth/setup", post(auth::setup_pincode))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/change-pincode", post(auth::change_pincode))
        .route("/api-keys", get(api_keys::list_api_keys).post(api_keys::create_api_key))
        .route("/api-keys/:id", delete(api_keys::delete_api_key))
        .route("/plugin-registry", get(plugin_registry::get_registry))
        .route("/plugin-registry/refresh", post(plugin_registry::refresh_registry))
        .route("/plugin-registry/install", post(plugin_registry::install_from_registry))
        .route("/plugins", get(plugins::list_plugins).post(plugins::upload_plugin))
        .route("/plugins/:id", get(plugins::get_plugin_detail).delete(plugins::delete_plugin))
        .route("/plugins/:id/enable", put(plugins::enable_plugin))
        .route("/plugins/:id/disable", put(plugins::disable_plugin))
        .route("/plugins/:id/settings", get(plugins::get_plugin_settings).put(plugins::update_plugin_settings))
        // Plugin client-JS download and WASM endpoint dispatch. Literal
        // routes above always win against these wildcards in axum's matcher.
        .route("/plugins/:id/client/*filename", get(plugins::serve_plugin_client))
        .route("/plugins/:id/*endpoint_path", axum::routing::any(plugins::dispatch_plugin_endpoint))
        // Set a body limit matching MAX_UPLOAD_SIZE for the upload endpoint.
        // Axum's default is 2 MB, which would reject most image uploads before the handler code runs.
        .layer(DefaultBodyLimit::max(MAX_UPLOAD_SIZE as usize))
        .layer(axum::middleware::from_fn(auth::permission_guard))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::auth_middleware,
        ))
        .with_state(state);

    // Backward-compatible redirects from /api/... to /api/v1/...
    // Using 307 Temporary Redirect to preserve HTTP method and body.
    let legacy = Router::new()
        .route(
            "/health",
            get(|| async { Redirect::temporary("/api/v1/health") }),
        )
        .route(
            "/files",
            get(|| async { Redirect::temporary("/api/v1/files") }),
        )
        .route(
            "/notes/move",
            put(|| async { Redirect::temporary("/api/v1/notes/move") }),
        )
        .route(
            "/notes/import",
            post(|| async { Redirect::temporary("/api/v1/notes/import") }),
        )
        .route(
            "/notes/export",
            get(|| async { Redirect::temporary("/api/v1/notes/export") }),
        )
        .route(
            "/notes",
            post(|| async { Redirect::temporary("/api/v1/notes") }),
        )
        .route("/notes/*path", get(redirect_notes_path))
        .route("/notes/*path", put(redirect_notes_path))
        .route("/notes/*path", delete(redirect_notes_path))
        .route(
            "/trash",
            get(|| async { Redirect::temporary("/api/v1/trash") }),
        )
        .route(
            "/trash/restore",
            post(|| async { Redirect::temporary("/api/v1/trash/restore") }),
        )
        .route(
            "/trash/empty",
            delete(|| async { Redirect::temporary("/api/v1/trash/empty") }),
        )
        .route(
            "/workspaces",
            get(|| async { Redirect::temporary("/api/v1/workspaces") }),
        )
        .route(
            "/workspaces",
            post(|| async { Redirect::temporary("/api/v1/workspaces") }),
        )
        .route(
            "/workspaces/active",
            get(|| async { Redirect::temporary("/api/v1/workspaces/active") }),
        )
        .route(
            "/workspaces/active",
            put(|| async { Redirect::temporary("/api/v1/workspaces/active") }),
        )
        .route("/workspaces/*id", put(redirect_workspace_id))
        .route("/workspaces/*id", delete(redirect_workspace_id))
        .route(
            "/search",
            get(|| async { Redirect::temporary("/api/v1/search") }),
        )
        .route(
            "/databases",
            get(|| async { Redirect::temporary("/api/v1/databases") }),
        )
        .route(
            "/databases",
            post(|| async { Redirect::temporary("/api/v1/databases") }),
        )
        .route("/databases/*path", get(redirect_databases_path))
        .route("/databases/*path", put(redirect_databases_path))
        .route("/databases/*path", delete(redirect_databases_path))
        .route("/databases/*path", post(redirect_databases_path))
        .route(
            "/ai/config",
            get(|| async { Redirect::temporary("/api/v1/ai/config") }),
        )
        .route(
            "/ai/models",
            get(|| async { Redirect::temporary("/api/v1/ai/models") }),
        )
        .route(
            "/ai/conversations",
            get(|| async { Redirect::temporary("/api/v1/ai/conversations") }),
        )
        .route(
            "/ai/conversations",
            post(|| async { Redirect::temporary("/api/v1/ai/conversations") }),
        )
        .route("/ai/conversations/*id", get(redirect_ai_conversations_path))
        .route("/ai/conversations/*id", delete(redirect_ai_conversations_path))
        .route(
            "/ai/chat",
            post(|| async { Redirect::temporary("/api/v1/ai/chat") }),
        )
        .route(
            "/ai/complete",
            post(|| async { Redirect::temporary("/api/v1/ai/complete") }),
        );

    let app = Router::new().nest("/api/v1", v1).nest("/api", legacy);

    // Standalone desktop build (§68): serve the embedded SPA as the fallback,
    // below the /api nests so API routes always win. Default build skips this
    // and returns 404 for non-API paths (nginx serves the UI there).
    #[cfg(feature = "embed-ui")]
    let app = spa::attach(app);

    app
}

/// Health check endpoint.
async fn health() -> &'static str {
    "OK"
}

/// Returns the backend's compiled version (from Cargo.toml at build time).
async fn version() -> axum::Json<serde_json::Value> {
    axum::Json(serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

/// Redirect handler for legacy /api/notes/*path routes to /api/v1/notes/*path.
/// URL-encodes the path segments to produce a valid URI-reference in the Location header.
async fn redirect_notes_path(Path(path): Path<String>) -> Redirect {
    Redirect::temporary(&format!("/api/v1/notes/{}", percent_encode_path(&path)))
}

/// Redirect handler for legacy /api/workspaces/*id routes to /api/v1/workspaces/*id.
async fn redirect_workspace_id(Path(id): Path<String>) -> Redirect {
    Redirect::temporary(&format!("/api/v1/workspaces/{}", percent_encode_path(&id)))
}

/// Redirect handler for legacy /api/databases/*path routes to /api/v1/databases/*path.
async fn redirect_databases_path(Path(path): Path<String>) -> Redirect {
    Redirect::temporary(&format!("/api/v1/databases/{}", percent_encode_path(&path)))
}

/// Redirect handler for legacy /api/ai/conversations/*id routes to /api/v1/ai/conversations/*id.
async fn redirect_ai_conversations_path(Path(id): Path<String>) -> Redirect {
    Redirect::temporary(&format!("/api/v1/ai/conversations/{}", percent_encode_path(&id)))
}

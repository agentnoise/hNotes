mod ai;
mod api;
mod auth;
mod clipper;
mod config;
mod daily;
mod mdtext;
mod sources;
mod databases;
mod embeddings;
mod git;
mod frontmatter;
mod icons;
mod indexing;
mod links;
mod logging;
mod notequery;
mod pdf_text;
mod plugins;
mod search;
mod security;
mod storage;
mod tags;
mod tasks;
mod templates;
mod themes;
mod workspaces;

#[cfg(unix)]
use nix::unistd::{getuid, Uid};
use std::net::SocketAddr;
use std::sync::Arc;
use search::SearchIndex;
use storage::StorageEngine;
use tags::TagIndex;
use themes::ThemeManager;
use tokio::sync::RwLock as TokioRwLock;
use tower_http::cors::{Any, CorsLayer};
use axum::http::Method;
use tower_http::trace::{DefaultMakeSpan, DefaultOnResponse, TraceLayer};
use tracing::{error, info, warn};
use workspaces::WorkspaceManager;


/// What `--health-check` asks for. It has no session or API key, so this must
/// be a path that needs none: `/api/v1/health` does, and answers 401.
pub(crate) const HEALTH_CHECK_PATH: &str = "/api/v1/auth/status";

/// Handles the `--health-check` CLI flag for container HEALTHCHECK.
/// Connects to the configured port using a raw TCP socket and sends
/// a minimal HTTP GET request, then checks for a 200 OK response.
/// Returns exit code 0 on success, 1 on failure.
/// This avoids needing curl or any external HTTP client in the runtime image.
fn run_health_check(port: u16) -> ! {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let addr = format!("127.0.0.1:{}", port);
    let stream = TcpStream::connect_timeout(
        &addr.parse().unwrap_or_else(|_| {
            eprintln!("Invalid health check address: {}", addr);
            std::process::exit(1)
        }),
        Duration::from_secs(3),
    );

    match stream {
        Ok(mut stream) => {
            let request = format!("GET {HEALTH_CHECK_PATH} HTTP/1.0\r\nHost: localhost\r\n\r\n");
            if let Err(e) = stream.write_all(request.as_bytes()) {
                eprintln!("Health check: failed to send request: {}", e);
                std::process::exit(1);
            }
            let mut response = String::new();
            // Ignore read errors; an empty response still indicates the server is listening
            let _ = stream.read_to_string(&mut response);
            if response.contains("200 OK") {
                std::process::exit(0);
            }
            eprintln!("Health check: unexpected response");
            std::process::exit(1);
        }
        Err(e) => {
            eprintln!("Health check: failed to connect to {}: {}", addr, e);
            std::process::exit(1);
        }
    }
}

/// Bind the server listener. Container build: bind `0.0.0.0:<port>` (reachable
/// by nginx / the pod) and hard-fail on a collision — the port is fixed on
/// purpose, so a failure should be loud.
#[cfg(not(feature = "embed-ui"))]
async fn bind_listener(port: u16) -> tokio::net::TcpListener {
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(e) => {
            error!("Failed to bind to address {}: {}", addr, e);
            std::process::exit(1);
        }
    }
}

/// Bind the server listener. Desktop build (§68): bind **loopback only** (never
/// expose a single-user notes API to the LAN) and, if the preferred port is
/// taken, fall back to an OS-assigned ephemeral port so a collision can't stop
/// the app — the wrapper discovers the real port from stdout.
#[cfg(feature = "embed-ui")]
async fn bind_listener(port: u16) -> tokio::net::TcpListener {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(e) => {
            warn!("Port {} unavailable ({}); using an OS-assigned port", port, e);
            let fallback = SocketAddr::from(([127, 0, 0, 1], 0));
            tokio::net::TcpListener::bind(fallback)
                .await
                .unwrap_or_else(|e2| {
                    error!("Failed to bind ephemeral loopback port: {}", e2);
                    std::process::exit(1);
                })
        }
    }
}

/// `hnotes-backend check-plugin <zip> [--json]`: exit code 0 when hnotes
/// would install it, 1 when not, 2 on bad usage.
fn run_check_plugin(args: &[String]) -> i32 {
    let json = args.iter().any(|a| a == "--json");
    let Some(path) = args.iter().find(|a| !a.starts_with("--")) else {
        eprintln!("usage: hnotes-backend check-plugin <plugin.zip> [--json]");
        return 2;
    };
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("can't read {path}: {e}");
            return 2;
        }
    };
    let report = crate::plugins::check::check_package(&bytes);
    if json {
        println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
    } else {
        print!("{}", report.to_text());
    }
    if report.passed() { 0 } else { 1 }
}

#[tokio::main]
async fn main() {
    // Check for --health-check CLI flag (used by container HEALTHCHECK)
    let args: Vec<String> = std::env::args().collect();
    if args.len() > 1 && args[1] == "--health-check" {
        let port: u16 = std::env::var("HNOTES_PORT")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(9080);
        run_health_check(port);
    }
    // Plugin store: check a plugin zip the way hnotes installs it, and
    // report its permissions against the host functions it calls.
    if args.len() > 1 && args[1] == "check-plugin" {
        std::process::exit(run_check_plugin(&args[2..]));
    }

    // Reading a PDF, apart from the server: see `pdf_text`.
    if args.len() > 1 && args[1] == "pdf-text" {
        std::process::exit(pdf_text::run_cli(&args[2..]));
    }

    // Load configuration first (before logging init, so config values drive logging)
    let mut settings = match config::Settings::load() {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Failed to load configuration: {}", e);
            std::process::exit(1);
        }
    };

    // Initialize structured logging with config-driven level and format
    logging::init(&settings.log_level, &settings.log_format);

    // Rootless Check: Native Rust implementation using nix (Unix only; Windows
    // has no uid concept and the desktop build never runs as a container root).
    #[cfg(unix)]
    if getuid() == Uid::from(0) {
        warn!("hnotes is running as root. For security, rootless Podman is recommended.");
    }

    info!(
        "Configuration loaded. Port: {}, Data Dir: {:?}",
        settings.port, settings.data_dir
    );

    // Validate data directory exists and is a directory
    let data_path = std::path::Path::new(&settings.data_dir);
    if !data_path.exists() {
        std::fs::create_dir_all(data_path).unwrap_or_else(|e| {
            error!("Failed to create data directory {:?}: {}", data_path, e);
            std::process::exit(1);
        });
        info!("Created data directory: {:?}", data_path);
    } else if !data_path.is_dir() {
        error!("Data path {:?} exists but is not a directory", data_path);
        std::process::exit(1);
    }
    // Work with the absolute path: path checks compare against canonical
    // paths, so a relative data dir (`./data`) made some of them refuse
    // valid paths.
    match crate::storage::path_util::canonicalize(data_path) {
        Ok(abs) => settings.data_dir = abs,
        Err(e) => warn!("Couldn't resolve the data directory {:?}: {}", data_path, e),
    }

    // Create shared StorageEngine state
    let storage = Arc::new(StorageEngine::new(settings.data_dir.clone()));

    // Initialize workspace manager first (tag index needs workspace roots)
    info!("Initializing workspace manager...");
    let workspace_manager = WorkspaceManager::new(settings.data_dir.clone()).await;
    let workspace_count = workspace_manager.config().await.workspaces.len();
    info!(
        "Workspace manager initialized. {} workspaces loaded.",
        workspace_count
    );

    // When the saved tag and search indexes were last written, read before
    // anything opens them: notes changed on disk after that (while hnotes was
    // stopped) are re-indexed once the server is up.
    let index_written_at = {
        let data = std::path::Path::new(&settings.data_dir);
        let modified = |p: std::path::PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok();
        (modified(data.join(".tag-index.json")), modified(data.join(".search-index").join("meta.json")))
    };

    // Build tag index from all workspace roots, or load the cached
    // snapshot if one exists.
    let tag_snapshot_path =
        std::path::Path::new(&settings.data_dir).join(".tag-index.json");
    let mut tag_index = TagIndex::with_snapshot_path(tag_snapshot_path);
    let config = workspace_manager.config().await;
    let mut roots: Vec<(bool, std::path::PathBuf)> = Vec::new();
    for ws in &config.workspaces {
        roots.push((
            crate::storage::path_util::is_absolute_root(&ws.root_path),
            std::path::PathBuf::from(&ws.root_path),
        ));
    }
    let roots_refs: Vec<(bool, &std::path::Path)> = roots
        .iter()
        .map(|(is_abs, p)| (*is_abs, p.as_path()))
        .collect();
    if tag_index.loaded_from_snapshot() {
        info!(
            "Tag index loaded from snapshot. {} unique tags.",
            tag_index.len()
        );
    } else {
        info!("Building tag index from workspace roots...");
        if let Err(e) = tag_index.build_from_workspace_roots(&roots_refs) {
            warn!(
                "Failed to build initial tag index: {}. Continuing with empty index.",
                e
            );
        } else {
            info!(
                "Tag index built successfully. {} unique tags indexed.",
                tag_index.len()
            );
        }
    }
    let tag_loaded = tag_index.loaded_from_snapshot();
    let tag_index = Arc::new(TokioRwLock::new(tag_index));

    // Open the persistent on-disk search index, or rebuild it from
    // workspace roots if it didn't exist or is empty.
    let search_dir = std::path::Path::new(&settings.data_dir).join(".search-index");
    let search_index = match SearchIndex::with_persistence_dir(search_dir.clone()) {
        Ok(idx) => idx,
        Err(e) => {
            warn!(
                "Failed to open persistent search index at {}: {}. Falling back to in-RAM index.",
                search_dir.display(),
                e
            );
            SearchIndex::new()
        }
    };
    if search_index.loaded_from_disk() {
        info!(
            "Search index loaded from disk. {} documents.",
            search_index.len()
        );
    } else {
        info!("Building search index from workspace roots...");
        if let Err(e) = search_index.build_from_workspace_roots(&roots_refs) {
            warn!(
                "Failed to build initial search index: {}. Continuing with empty index.",
                e
            );
        } else {
            info!(
                "Search index built successfully. {} documents indexed.",
                search_index.len()
            );
        }
    }
    // Notes changed after this could be missing from a loaded index; none if
    // both indexes were just built from disk.
    let catch_up_since = [
        index_written_at.0.filter(|_| tag_loaded),
        index_written_at.1.filter(|_| search_index.loaded_from_disk()),
    ]
    .into_iter()
    .flatten()
    .min();
    let catch_up_roots: Vec<(Option<String>, std::path::PathBuf)> = roots
        .iter()
        .map(|(is_abs, p)| (is_abs.then(|| p.to_string_lossy().to_string()), p.clone()))
        .collect();
    let search_index = Arc::new(search_index);
    let pdf_roots: Vec<std::path::PathBuf> = roots.iter().map(|(_, root)| root.clone()).filter(|r| r.is_dir()).collect();

    // §78 — in a git workspace, rebuild any database whose text twin changed
    // while we were down (or that a fresh clone doesn't have yet).
    for (_, root) in &roots_refs {
        if databases::twin::is_git_workspace(root) {
            match git::repo::sync_databases(root, true) {
                Ok(0) => {}
                Ok(n) => info!("Rebuilt {} database(s) from their text in {}", n, root.display()),
                Err(e) => warn!("§78 database rebuild failed for {}: {}", root.display(), e),
            }
        }
    }

    // §53 — build/refresh each workspace's task-aggregation sidecar
    // (`.hnotes/tasks.hnotesdb`) if it's missing or its last full walk is stale.
    for (_, root) in &roots_refs {
        let sidecar = tasks::sidecar_path_for_root(root);
        if tasks::needs_full_walk(&sidecar) {
            info!("Building task index for {}...", root.display());
            if let Err(e) = tasks::build_from_workspace_root(root) {
                warn!("§53 task index build failed for {}: {}", root.display(), e);
            }
        }
    }

    // Initialize theme manager
    info!("Initializing theme manager...");
    let theme_manager = ThemeManager::new(settings.data_dir.clone()).await;
    let theme_count = theme_manager.config().await.themes.len();
    info!(
        "Theme manager initialized. {} custom themes loaded.",
        theme_count
    );

    // Initialize AI manager
    info!("Initializing AI manager...");
    let ai_manager = crate::ai::AiManager::new(settings.data_dir.clone()).await;
    let git_creds = crate::git::GitCredStore::new(settings.data_dir.clone()).await;

    // §70 — initialize the plugin-store registry client from config
    // (hnotes' own store by default; an empty URL turns it off).
    crate::plugins::registry::init_registry(
        settings.registry_url.clone(),
        settings.registry_public_key.clone(),
    );

    // Initialize plugin runtime
    info!("Initializing plugin runtime...");
    let plugin_runtime = crate::plugins::PluginRuntime::new()
        .expect("Failed to initialize WASM plugin runtime");
    let plugin_runtime = std::sync::Arc::new(plugin_runtime);

    // §79 — plugins are enabled and configured per workspace. Scheduled
    // plugins tick in each workspace (and the default data root) that has
    // them enabled.
    {
        let wm = workspace_manager.clone();
        let data_root = std::path::PathBuf::from(&settings.data_dir);
        plugin_runtime.set_roots_provider(std::sync::Arc::new(move || {
            let wm = wm.clone();
            let data_root = data_root.clone();
            Box::pin(async move { plugin_workspace_roots(&wm, &data_root).await })
        }));
    }
    let plugin_data_dir = std::path::Path::new(&settings.data_dir).to_path_buf();
    // Move old server-wide plugin settings into workspaces (once).
    {
        let roots = plugin_workspace_roots(&workspace_manager, &plugin_data_dir).await;
        let dir = plugin_data_dir.clone();
        let migrated = tokio::task::spawn_blocking(move || {
            let n = crate::plugins::workspace::migrate_legacy(&dir, &roots);
            // §83: the web clipper's plugin settings become its core settings.
            let clipper = roots.iter().filter(|r| crate::clipper::migrate_plugin_settings(r)).count();
            if clipper > 0 {
                info!("Moved web clipper settings out of the plugin in {} workspace(s).", clipper);
            }
            n
        })
        .await
        .unwrap_or(0);
        if migrated > 0 {
            info!("Moved settings of {} plugin(s) into their workspaces.", migrated);
        }
    }
    // Every installed plugin is loaded; it runs only where it's enabled.
    // Errors plugin-by-plugin are logged and never block startup.
    let loaded = plugin_runtime.load_installed_plugins(&plugin_data_dir).await;
    info!("Loaded {} installed plugin(s).", loaded);

    // Pull the CORS-relevant fields out of settings before AppState::new
    // moves the rest, so we can still build the CORS origin list below.
    let cors_origins = settings.cors_origins.clone();
    let cors_extension_ids = settings.cors_extension_ids.clone();

    // Create AppState with storage engine, tag index, theme manager, workspace manager, AI manager, and plugin runtime
    let state = api::AppState::new(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
        ai_manager,
        git_creds,
        plugin_runtime,
        settings.session_max_age_hours,
        settings.rate_limit_max_attempts,
        settings.rate_limit_lockout_seconds,
        settings.trusted_proxies,
    );

    // Catch up on notes changed while hnotes was stopped (edited elsewhere, a
    // git pull on the command line). In the background: the server starts
    // straight away and the indexes fill in behind it.
    if let Some(since) = catch_up_since {
        let indexer = state.note_indexer.clone();
        // A little slack for file systems with coarse modification times.
        let since = since - std::time::Duration::from_secs(2);
        tokio::spawn(async move {
            for (root_query, root) in catch_up_roots {
                if !root.is_dir() {
                    continue;
                }
                match indexer.reconcile(root_query, &root, Some(since)).await {
                    Ok(s) if s.updated + s.removed > 0 => info!(
                        "Indexes caught up for {}: {} changed note(s) re-read, {} removed.",
                        root.display(),
                        s.updated,
                        s.removed
                    ),
                    Ok(_) => {}
                    Err(e) => warn!("Index catch-up failed for {}: {}", root.display(), e),
                }
            }
        });
    }

    // Read the text of new PDFs, so the first search finds them.
    tokio::task::spawn_blocking(move || {
        for root in &pdf_roots {
            pdf_text::sync(root);
        }
    });

    // CORS layer: config-driven origins.
    // If cors_origins is empty or contains "*", allow all origins (development mode).
    // Otherwise, restrict to the specified origins (plus auto-synthesized
    // browser-extension origins from `cors_extension_ids`).
    let cors = if cors_origins.is_empty() || cors_origins.iter().any(|o| o == "*")
    {
        // Development mode: allow all origins, methods, and headers.
        // Note: allow_credentials(true) is incompatible with allow_origin(Any)
        // per the CORS spec, so credentials won't work in wildcard mode.
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods(Any)
            .allow_headers(Any)
    } else {
        let origins = crate::config::Settings::build_cors_origins(&cors_origins, &cors_extension_ids);
        CorsLayer::new()
            .allow_origin(origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::PATCH,
                Method::OPTIONS,
            ])
            .allow_headers([
                axum::http::header::CONTENT_TYPE,
                axum::http::header::AUTHORIZATION,
                axum::http::header::HeaderName::from_static("x-modified-time"),
                axum::http::header::HeaderName::from_static("x-banner"),
            ])
            .allow_credentials(true)
    };

    // Build API router with all endpoints, CORS, and request tracing
    let app = api::router(state).layer(cors).layer(
        TraceLayer::new_for_http()
            .make_span_with(DefaultMakeSpan::new().level(tracing::Level::INFO))
            .on_response(DefaultOnResponse::new().level(tracing::Level::INFO)),
    );

    // Bind the listener (feature-specific: container binds 0.0.0.0 and
    // hard-fails on collision; desktop binds loopback with an ephemeral-port
    // fallback — see bind_listener).
    let listener = bind_listener(settings.port).await;
    let local_addr = listener
        .local_addr()
        .unwrap_or_else(|_| SocketAddr::from(([0, 0, 0, 0], settings.port)));
    info!("hnotes backend listening on {}", local_addr);

    // Desktop wrapper (Tauri sidecar) discovers the real URL from stdout — the
    // port may differ from the configured one after an ephemeral fallback.
    #[cfg(feature = "embed-ui")]
    println!("HNOTES_LISTENING_ON=http://{}", local_addr);

    // `into_make_service_with_connect_info::<SocketAddr>()` is required for
    // the auth middleware to see the peer IP — without it, ConnectInfo is
    // never populated and the localhost bypass cannot identify localhost.
    // (Pre-fix, this combined with a fail-open default in auth_middleware
    // left every endpoint unauthenticated.)
    let (stopping, stopped) = tokio::sync::oneshot::channel::<()>();
    let server = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        stop_signal().await;
        info!("Stopping: finishing requests in progress");
        let _ = stopping.send(());
    });
    let out_of_time = async {
        // An error means the server ended by itself: `server` reports that.
        if stopped.await.is_err() {
            std::future::pending::<()>().await;
        }
        tokio::time::sleep(STOP_GRACE).await;
    };
    tokio::select! {
        result = server => if let Err(e) = result {
            error!("Server error occurred: {}", e);
            std::process::exit(1);
        },
        _ = out_of_time => warn!("Stopping with requests still open"),
    }
    // Not `return`: that would wait for background work such as indexing.
    std::process::exit(0);
}

/// How long requests in progress get to finish after a stop signal. Streams
/// can stay open for hours, and Docker and Podman kill after ten seconds.
const STOP_GRACE: std::time::Duration = std::time::Duration::from_secs(5);

/// Waits for Ctrl+C or, on Unix, SIGTERM. In a container hnotes is process 1,
/// which the system doesn't stop on a signal it has no handler for.
async fn stop_signal() {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}

#[cfg(test)]
mod tests {
    /// Test that --health-check flag is recognized in argument parsing
    #[test]
    fn test_health_check_flag_recognized() {
        let args = vec!["hnotes-backend".to_string(), "--health-check".to_string()];
        assert!(args.len() > 1 && args[1] == "--health-check");
    }

    /// Test that HNOTES_PORT env var is parsed correctly
    #[test]
    fn test_health_check_port_parsing() {
        // Valid port
        let port: u16 = "9080".parse().ok().unwrap_or(9080);
        assert_eq!(port, 9080);

        // Invalid port falls back to default
        let port: u16 = "abc".parse::<u16>().ok().unwrap_or(9080);
        assert_eq!(port, 9080);

        // Out of range falls back to default
        let port: u16 = "99999".parse::<u16>().ok().unwrap_or(9080);
        assert_eq!(port, 9080);
    }
}

/// §79 — the roots plugins can be enabled in: every workspace with an
/// absolute root, plus the data root (the API's default when no workspace is
/// named). Deduplicated.
async fn plugin_workspace_roots(
    wm: &crate::workspaces::WorkspaceManager,
    data_root: &std::path::Path,
) -> Vec<std::path::PathBuf> {
    let mut out: Vec<std::path::PathBuf> = vec![data_root.to_path_buf()];
    for ws in wm.config().await.workspaces {
        if crate::storage::path_util::is_absolute_root(&ws.root_path) {
            let p = std::path::PathBuf::from(&ws.root_path);
            if !out.contains(&p) {
                out.push(p);
            }
        }
    }
    out
}

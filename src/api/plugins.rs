use crate::api::error::AppError;
use crate::api::state::blocking;
use crate::api::AppState;
use crate::plugins::{
    self, InstalledPlugin, PluginClientConfig, PluginServerConfig, PluginSettingDef, PluginStatus,
};
use axum::{
    body::Bytes,
    extract::{Multipart, State},
    http::{Method, StatusCode},
    response::IntoResponse,
};
use serde::Serialize;
use std::collections::HashMap;
use std::io;

#[derive(Debug, Serialize)]
pub struct PluginSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub enabled: bool,
    pub status: String,
    pub has_server: bool,
    pub has_client: bool,
}

impl From<&InstalledPlugin> for PluginSummary {
    fn from(p: &InstalledPlugin) -> Self {
        PluginSummary {
            id: p.manifest.id.clone(),
            name: p.manifest.name.clone(),
            version: p.manifest.version.clone(),
            description: p.manifest.description.clone(),
            enabled: p.enabled,
            status: match &p.status {
                PluginStatus::Enabled => "enabled".to_string(),
                PluginStatus::Disabled => "disabled".to_string(),
                PluginStatus::Error(e) => format!("error: {}", e),
            },
            has_server: p.manifest.server.is_some(),
            has_client: p.manifest.client.is_some(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ListPluginsResponse {
    pub plugins: Vec<PluginSummary>,
}

pub async fn list_plugins(
    State(state): State<AppState>,
) -> axum::response::Response {
    match blocking(move || -> std::io::Result<Vec<InstalledPlugin>> {
        let root = state.storage.root_dir();
        plugins::list_plugins(root)
    })
    .await
    {
        Ok(Ok(plugins)) => {
            let summaries: Vec<PluginSummary> = plugins.iter().map(PluginSummary::from).collect();
            (StatusCode::OK, axum::Json(ListPluginsResponse { plugins: summaries })).into_response()
        }
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

#[derive(Debug, Serialize)]
pub struct PluginDetailResponse {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub permissions: Vec<String>,
    pub enabled: bool,
    pub status: String,
    pub has_server: bool,
    pub has_client: bool,
    pub settings: HashMap<String, String>,
    /// Server-side config (WASM path + declared endpoints). None when the
    /// plugin has no server-side. Frontend pluginLoader doesn't currently
    /// use this, but it's served alongside `client` for symmetry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server: Option<PluginServerConfig>,
    /// Client-side config (JS module path + slash commands). The frontend's
    /// `pluginLoader.syncPluginClients()` reads `client.js` to know which
    /// file to import — without this field the loader can't find the
    /// module and the plugin's slash commands never register.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client: Option<PluginClientConfig>,
    /// Setting *definitions* from the manifest (key, label, type, required,
    /// default, options[]). The Settings UI reads this to render an auto-
    /// form when the plugin doesn't provide a custom `registerSettingsPanel`.
    /// Distinct from `settings` above, which is the current key→value bag.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub setting_defs: Vec<PluginSettingDef>,
}

pub async fn get_plugin_detail(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    let state_for_settings = state.clone();
    let result = blocking(move || -> std::io::Result<Option<InstalledPlugin>> {
        let root = state.storage.root_dir();
        plugins::get_plugin(root, &plugin_id)
    })
    .await;

    match result {
        Ok(Ok(Some(plugin))) => {
            let plugin_id_for_settings = plugin.manifest.id.clone();
            let settings = blocking(move || -> std::io::Result<HashMap<String, String>> {
                let root = state_for_settings.storage.root_dir();
                plugins::load_plugin_settings(root, &plugin_id_for_settings)
            })
            .await;
            let settings = match settings {
                Ok(Ok(s)) => s,
                _ => HashMap::new(),
            };
            let detail = PluginDetailResponse {
                id: plugin.manifest.id.clone(),
                name: plugin.manifest.name.clone(),
                version: plugin.manifest.version.clone(),
                description: plugin.manifest.description.clone(),
                permissions: plugin.manifest.permissions.iter().map(|p| format!("{:?}", p).to_lowercase()).collect(),
                enabled: plugin.enabled,
                status: match &plugin.status {
                    PluginStatus::Enabled => "enabled".to_string(),
                    PluginStatus::Disabled => "disabled".to_string(),
                    PluginStatus::Error(e) => format!("error: {}", e),
                },
                has_server: plugin.manifest.server.is_some(),
                has_client: plugin.manifest.client.is_some(),
                settings,
                server: plugin.manifest.server.clone(),
                client: plugin.manifest.client.clone(),
                setting_defs: plugin.manifest.settings.clone(),
            };
            (StatusCode::OK, axum::Json(detail)).into_response()
        }
        Ok(Ok(None)) => not_found_json("Plugin not found"),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn upload_plugin(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> axum::response::Response {
    let mut zip_data: Option<Vec<u8>> = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        if field.name() == Some("file") {
            match field.bytes().await {
                Ok(bytes) => zip_data = Some(bytes.to_vec()),
                Err(e) => {
                    return bad_request_json(&format!("Failed to read file: {}", e));
                }
            }
        }
    }

    let zip_bytes = match zip_data {
        Some(data) => data,
        None => return bad_request_json("No file provided"),
    };

    match blocking(move || -> std::io::Result<InstalledPlugin> {
        let root = state.storage.root_dir();
        plugins::install_plugin(root, &zip_bytes)
    })
    .await
    {
        Ok(Ok(plugin)) => {
            (StatusCode::CREATED, axum::Json(serde_json::json!({
                "id": plugin.manifest.id,
                "name": plugin.manifest.name,
                "version": plugin.manifest.version,
                "enabled": plugin.enabled,
            })))
            .into_response()
        }
        Ok(Err(e)) => {
            let status = match e.kind() {
                std::io::ErrorKind::AlreadyExists => StatusCode::CONFLICT,
                std::io::ErrorKind::InvalidData => StatusCode::BAD_REQUEST,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (status, axum::Json(serde_json::json!({ "error": e.to_string() }))).into_response()
        }
        Err(e) => e.into_response(),
    }
}

pub async fn enable_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    let storage = state.storage.clone();
    let runtime = state.plugin_runtime.clone();

    let plugin_result = {
        let storage = storage.clone();
        let pid = plugin_id.clone();
        blocking(move || -> std::io::Result<InstalledPlugin> {
            let root = storage.root_dir();
            plugins::set_plugin_enabled(root, &pid, true)
        })
        .await
    };

    match plugin_result {
        Ok(Ok(plugin)) => {
            let plugin_id_for_wasm = plugin.manifest.id.clone();
            let has_server = plugin.manifest.server.is_some();
            let perms = plugin.manifest.permissions.clone();
            let root_path = storage.root_dir().to_path_buf();

            if has_server {
                let storage_for_wasm = storage.clone();
                let wasm_bytes_result = blocking(move || -> std::io::Result<Vec<u8>> {
                    let root = storage_for_wasm.root_dir();
                    plugins::get_plugin_wasm_bytes(root, &plugin_id_for_wasm)
                })
                .await;

                match wasm_bytes_result {
                    Ok(Ok(wasm_bytes)) => {
                        let pid = plugin.manifest.id.clone();
                        if let Some(ref server_config) = plugin.manifest.server {
                            let endpoints = server_config.endpoints.clone();

                            let schedule = server_config.schedule.clone();
                            match runtime
                                .load_plugin(&pid, &wasm_bytes, &PluginServerConfig {
                                    wasm: String::new(),
                                    endpoints,
                                    schedule,
                                }, &perms, &root_path)
                                .await
                            {
                                Ok(()) => {
                                    tracing::info!("Plugin '{}' WASM loaded", pid);
                                }
                                Err(e) => {
                                    tracing::warn!("Plugin '{}' WASM load failed: {}", pid, e);
                                }
                            }
                        }
                    }
                    Ok(Err(e)) => {
                        tracing::warn!("Plugin '{}' WASM bytes read failed: {}", plugin.manifest.id, e);
                    }
                    Err(e) => {
                        tracing::warn!("Plugin '{}' WASM retrieval failed: {:?}", plugin.manifest.id, e);
                    }
                }
            }
            (StatusCode::OK, axum::Json(PluginSummary::from(&plugin))).into_response()
        }
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn disable_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    let pid_for_runtime = plugin_id.clone();
    let runtime = state.plugin_runtime.clone();
    let storage = state.storage.clone();

    if let Err(e) = runtime.unload_plugin(&pid_for_runtime).await {
        tracing::debug!("Plugin '{}' unload note: {}", pid_for_runtime, e);
    }

    match blocking(move || -> std::io::Result<InstalledPlugin> {
        let root = storage.root_dir();
        plugins::set_plugin_enabled(root, &plugin_id, false)
    })
    .await
    {
        Ok(Ok(plugin)) => (StatusCode::OK, axum::Json(PluginSummary::from(&plugin))).into_response(),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn delete_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    match blocking(move || -> std::io::Result<()> {
        let root = state.storage.root_dir();
        plugins::remove_plugin(root, &plugin_id)
    })
    .await
    {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(e)) => AppError::user(e, "Plugin not found".to_string()).into_response(),
        Err(e) => e.into_response(),
    }
}

pub async fn get_plugin_settings(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    match blocking(move || -> std::io::Result<HashMap<String, String>> {
        let root = state.storage.root_dir();
        plugins::load_plugin_settings(root, &plugin_id)
    })
    .await
    {
        Ok(Ok(settings)) => (StatusCode::OK, axum::Json(settings)).into_response(),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

#[derive(serde::Deserialize)]
pub struct UpdateSettingsRequest {
    pub settings: HashMap<String, String>,
}

pub async fn update_plugin_settings(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    axum::Json(req): axum::Json<UpdateSettingsRequest>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    let settings = req.settings;
    match blocking(move || -> std::io::Result<()> {
        let root = state.storage.root_dir();
        plugins::save_plugin_settings(root, &plugin_id, &settings)
    })
    .await
    {
        Ok(Ok(())) => (StatusCode::OK, axum::Json(serde_json::json!({ "status": "ok" }))).into_response(),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

/// GET /api/v1/plugins/:id/client/*filename
///
/// Serves the plugin's client JS module so the frontend's pluginLoader
/// can `import()` it. Only the file declared by `manifest.client.js` is
/// served — anything else is 404. Path is canonicalized under the
/// plugin's directory to defeat traversal (`..`, absolute paths).
pub async fn serve_plugin_client(
    State(state): State<AppState>,
    axum::extract::Path((plugin_id, filename)): axum::extract::Path<(String, String)>,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    let pid = plugin_id.clone();
    let storage = state.storage.clone();
    let result = blocking(move || -> io::Result<Option<Vec<u8>>> {
        let root = storage.root_dir();
        let plugin = match plugins::get_plugin(root, &pid)? {
            Some(p) => p,
            None => return Ok(None),
        };
        let declared = match plugin.manifest.client.as_ref() {
            Some(c) => c.js.clone(),
            None => {
                return Err(io::Error::new(
                    io::ErrorKind::NotFound,
                    "Plugin has no client",
                ));
            }
        };
        // Only the manifest's declared client file may be fetched. Plugins
        // can't expose arbitrary in-zip files this way.
        if declared != filename {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "File is not the declared client module",
            ));
        }
        let plugin_dir = root.join(plugins::PLUGINS_DIR).join(&pid);
        let safe = crate::storage::PathUtil::sanitize_path(&plugin_dir, &filename)?;
        let bytes = std::fs::read(&safe)?;
        Ok(Some(bytes))
    })
    .await;

    match result {
        Ok(Ok(Some(bytes))) => (
            StatusCode::OK,
            [
                (
                    axum::http::header::CONTENT_TYPE,
                    "text/javascript; charset=utf-8",
                ),
                (axum::http::header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        Ok(Ok(None)) => not_found_json("Plugin not found"),
        Ok(Err(e)) if e.kind() == io::ErrorKind::NotFound => not_found_json(&e.to_string()),
        Ok(Err(e)) => AppError::new(e).into_response(),
        Err(e) => e.into_response(),
    }
}

/// ANY /api/v1/plugins/:id/*endpoint_path
///
/// Dispatch an HTTP request to the plugin's WASM `handle_request` export.
/// The endpoint segment must appear in the manifest's `server.endpoints`
/// allowlist — undeclared paths 404. The plugin must be enabled (i.e.
/// loaded into the runtime), and the response body from the WASM is
/// returned verbatim as `application/json` (plugin's choice of payload).
///
/// Reserved paths (`enable`, `disable`, `settings`, `client`) never reach
/// this handler because their literal routes win in axum's matcher.
pub async fn dispatch_plugin_endpoint(
    State(state): State<AppState>,
    axum::extract::Path((plugin_id, endpoint_path)): axum::extract::Path<(String, String)>,
    axum::extract::Query(query): axum::extract::Query<super::notes::NoteQuery>,
    method: Method,
    body: Bytes,
) -> axum::response::Response {
    if let Err(e) = plugins::validate_plugin_id(&plugin_id) {
        return bad_request_json(&e);
    }

    // Resolve the workspace root from `?root=` so the plugin's note/file/db
    // host functions operate on the active workspace (where the user's notes
    // live), not the global data dir. Falls back to data dir when no root is
    // given.
    let workspace_root = match super::helpers::resolve_effective_root(
        &state.storage.root_dir,
        &query.root,
    ) {
        Ok(r) => r,
        Err(e) => return e.into_response(),
    };

    let pid = plugin_id.clone();
    let storage = state.storage.clone();
    let result = blocking(move || -> io::Result<Option<InstalledPlugin>> {
        let root = storage.root_dir();
        plugins::get_plugin(root, &pid)
    })
    .await;

    let plugin = match result {
        Ok(Ok(Some(p))) => p,
        Ok(Ok(None)) => return not_found_json("Plugin not found"),
        Ok(Err(e)) => return AppError::new(e).into_response(),
        Err(e) => return e.into_response(),
    };

    if !plugin.enabled {
        return (
            StatusCode::CONFLICT,
            axum::Json(serde_json::json!({ "error": "Plugin is not enabled" })),
        )
            .into_response();
    }
    let server: &PluginServerConfig = match plugin.manifest.server.as_ref() {
        Some(s) => s,
        None => return not_found_json("Plugin has no server-side"),
    };
    if !server.endpoints.iter().any(|e| e == &endpoint_path) {
        return not_found_json(&format!(
            "Endpoint '{}' is not declared in manifest",
            endpoint_path
        ));
    }

    // Body is passed to the WASM as a UTF-8 string. Binary bodies are
    // lossily decoded — plugins that need binary I/O will need a richer
    // ABI than the current ptr-to-null-terminated-string return shape.
    let body_str = String::from_utf8_lossy(&body).to_string();
    let runtime = state.plugin_runtime.clone();
    let http = Some(state.plugin_http_client.clone());
    match runtime
        .call_handle_request(
            &plugin_id,
            method.as_str(),
            &endpoint_path,
            &body_str,
            Some(workspace_root),
            http,
        )
        .await
    {
        Ok(payload) => (
            StatusCode::OK,
            [(
                axum::http::header::CONTENT_TYPE,
                "application/json; charset=utf-8",
            )],
            payload,
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            axum::Json(serde_json::json!({ "error": format!("Plugin call failed: {}", e) })),
        )
            .into_response(),
    }
}

fn bad_request_json(msg: &str) -> axum::response::Response {
    (
        StatusCode::BAD_REQUEST,
        axum::Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}

fn not_found_json(msg: &str) -> axum::response::Response {
    (
        StatusCode::NOT_FOUND,
        axum::Json(serde_json::json!({ "error": msg })),
    )
        .into_response()
}
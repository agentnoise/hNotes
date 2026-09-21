use crate::api::error::AppError;
use crate::api::state::blocking;
use crate::api::AppState;
use crate::plugins::{
    self, InstalledPlugin, PluginClientConfig, PluginServerConfig, PluginSettingDef,
};
use axum::{
    body::Bytes,
    extract::{Multipart, State},
    http::{Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;
use std::collections::HashMap;
use std::io;
use std::sync::Arc;

/// §69 `use_ai` bridge: lets a WASM host function (which runs synchronously on a
/// blocking thread) call the user's configured async provider. The plugin never
/// sees a key or endpoint — the host owns the `AiManager`. `block_on` is safe
/// here because the caller is a `spawn_blocking` thread, not a runtime worker.
struct PluginAiBridge {
    manager: crate::ai::AiManager,
    handle: tokio::runtime::Handle,
}

impl crate::plugins::runtime::PluginAi for PluginAiBridge {
    fn complete(&self, prompt: &str) -> Result<String, String> {
        let manager = self.manager.clone();
        let prompt = prompt.to_string();
        self.handle.block_on(async move {
            let cfg = manager.config().await;
            let model = cfg
                .model
                .clone()
                .filter(|m| !m.trim().is_empty())
                .ok_or_else(|| "AI is not configured".to_string())?;
            // `provider()` fails cleanly when AI isn't set up (respects §51).
            let provider = manager.provider().await.map_err(|e| e.to_string())?;
            let resp = provider
                .complete(crate::ai::provider::CompletionRequest {
                    model,
                    system: None,
                    prompt,
                    options: None,
                })
                .await
                .map_err(|e| e.to_string())?;
            Ok(resp.content)
        })
    }
}

/// Maps `validate_plugin_id`'s `String` error to a 400 AppError.
fn invalid_plugin_id(msg: String) -> AppError {
    AppError::user(
        io::Error::new(io::ErrorKind::InvalidInput, msg.clone()),
        msg,
    )
}

fn not_found(msg: &str) -> AppError {
    AppError::user(
        io::Error::new(io::ErrorKind::NotFound, msg.to_string()),
        msg.to_string(),
    )
}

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
            status: p.status.to_string(),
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
) -> Result<(StatusCode, Json<ListPluginsResponse>), AppError> {
    let plugins = blocking(move || -> io::Result<Vec<InstalledPlugin>> {
        let root = state.storage.root_dir();
        plugins::list_plugins(root)
    })
    .await??;

    let summaries: Vec<PluginSummary> = plugins.iter().map(PluginSummary::from).collect();
    Ok((StatusCode::OK, Json(ListPluginsResponse { plugins: summaries })))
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
) -> Result<(StatusCode, Json<PluginDetailResponse>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let state_for_settings = state.clone();
    let plugin = blocking(move || -> io::Result<Option<InstalledPlugin>> {
        let root = state.storage.root_dir();
        plugins::get_plugin(root, &plugin_id)
    })
    .await??
    .ok_or_else(|| not_found("Plugin not found"))?;

    // Settings are best-effort: a load failure (corrupt JSON, missing file)
    // shouldn't 500 the detail endpoint — the UI degrades gracefully to an
    // empty bag.
    let plugin_id_for_settings = plugin.manifest.id.clone();
    let settings = blocking(move || -> io::Result<HashMap<String, String>> {
        let root = state_for_settings.storage.root_dir();
        plugins::load_plugin_settings(root, &plugin_id_for_settings)
    })
    .await
    .ok()
    .and_then(|r| r.ok())
    .unwrap_or_default();

    let detail = PluginDetailResponse {
        id: plugin.manifest.id.clone(),
        name: plugin.manifest.name.clone(),
        version: plugin.manifest.version.clone(),
        description: plugin.manifest.description.clone(),
        permissions: plugin
            .manifest
            .permissions
            .iter()
            .map(|p| p.to_string())
            .collect(),
        enabled: plugin.enabled,
        status: plugin.status.to_string(),
        has_server: plugin.manifest.server.is_some(),
        has_client: plugin.manifest.client.is_some(),
        settings,
        server: plugin.manifest.server.clone(),
        client: plugin.manifest.client.clone(),
        setting_defs: plugin.manifest.settings.clone(),
    };
    Ok((StatusCode::OK, Json(detail)))
}

pub async fn upload_plugin(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<PluginSummary>), AppError> {
    let mut zip_data: Option<Vec<u8>> = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        if field.name() == Some("file") {
            let bytes = field.bytes().await.map_err(|e| {
                AppError::user(
                    io::Error::new(io::ErrorKind::InvalidInput, e.to_string()),
                    format!("Failed to read file: {}", e),
                )
            })?;
            zip_data = Some(bytes.to_vec());
        }
    }

    let zip_bytes = zip_data.ok_or_else(|| {
        AppError::user(
            io::Error::new(io::ErrorKind::InvalidInput, "no file"),
            "No file provided".to_string(),
        )
    })?;

    // install_plugin's io::ErrorKind already encodes AlreadyExists → 409
    // and InvalidData → 400, which match the previous hand-written mapping.
    let plugin = blocking(move || -> io::Result<InstalledPlugin> {
        let root = state.storage.root_dir();
        plugins::install_plugin(root, &zip_bytes)
    })
    .await??;

    Ok((StatusCode::CREATED, Json(PluginSummary::from(&plugin))))
}

pub async fn enable_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> Result<(StatusCode, Json<PluginSummary>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;
    let plugin = enable_and_load(&state, &plugin_id).await?;
    Ok((StatusCode::OK, Json(PluginSummary::from(&plugin))))
}

/// Mark a plugin enabled and (if it has a server section) load its WASM into
/// the runtime. Shared by `enable_plugin` and the §70 store install/update path
/// so re-enabling after an update actually reloads the module (avoids the
/// "enabled but not loaded until restart" state).
pub(crate) async fn enable_and_load(
    state: &AppState,
    plugin_id: &str,
) -> Result<InstalledPlugin, AppError> {
    let storage = state.storage.clone();
    let runtime = state.plugin_runtime.clone();

    let plugin = {
        let storage = storage.clone();
        let pid = plugin_id.to_string();
        blocking(move || -> io::Result<InstalledPlugin> {
            let root = storage.root_dir();
            plugins::set_plugin_enabled(root, &pid, true)
        })
        .await??
    };

    if plugin.manifest.server.is_some() {
        let plugin_id_for_wasm = plugin.manifest.id.clone();
        let perms = plugin.manifest.permissions.clone();
        let root_path = storage.root_dir().to_path_buf();
        let storage_for_wasm = storage.clone();
        let wasm_bytes_result = blocking(move || -> io::Result<Vec<u8>> {
            let root = storage_for_wasm.root_dir();
            plugins::get_plugin_wasm_bytes(root, &plugin_id_for_wasm)
        })
        .await;

        match wasm_bytes_result {
            Ok(Ok(wasm_bytes)) => {
                let pid = plugin.manifest.id.clone();
                if let Some(ref server_config) = plugin.manifest.server {
                    match runtime
                        .load_plugin(
                            &pid,
                            &wasm_bytes,
                            &server_config.endpoints,
                            server_config.schedule.as_ref(),
                            &perms,
                            &root_path,
                        )
                        .await
                    {
                        Ok(()) => tracing::info!("Plugin '{}' WASM loaded", pid),
                        Err(e) => tracing::warn!("Plugin '{}' WASM load failed: {}", pid, e),
                    }
                }
            }
            Ok(Err(e)) => {
                tracing::warn!(
                    "Plugin '{}' WASM bytes read failed: {}",
                    plugin.manifest.id,
                    e
                );
            }
            Err(e) => {
                tracing::warn!(
                    "Plugin '{}' WASM retrieval failed: {:?}",
                    plugin.manifest.id,
                    e
                );
            }
        }
    }

    Ok(plugin)
}

pub async fn disable_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> Result<(StatusCode, Json<PluginSummary>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let pid_for_runtime = plugin_id.clone();
    let runtime = state.plugin_runtime.clone();
    let storage = state.storage.clone();

    if let Err(e) = runtime.unload_plugin(&pid_for_runtime).await {
        tracing::debug!("Plugin '{}' unload note: {}", pid_for_runtime, e);
    }

    let plugin = blocking(move || -> io::Result<InstalledPlugin> {
        let root = storage.root_dir();
        plugins::set_plugin_enabled(root, &plugin_id, false)
    })
    .await??;

    Ok((StatusCode::OK, Json(PluginSummary::from(&plugin))))
}

pub async fn delete_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> Result<StatusCode, AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    blocking(move || -> io::Result<()> {
        let root = state.storage.root_dir();
        plugins::remove_plugin(root, &plugin_id)
    })
    .await??;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn get_plugin_settings(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> Result<(StatusCode, Json<HashMap<String, String>>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let settings = blocking(move || -> io::Result<HashMap<String, String>> {
        let root = state.storage.root_dir();
        plugins::load_plugin_settings(root, &plugin_id)
    })
    .await??;

    Ok((StatusCode::OK, Json(settings)))
}

#[derive(serde::Deserialize)]
pub struct UpdateSettingsRequest {
    pub settings: HashMap<String, String>,
}

pub async fn update_plugin_settings(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    Json(req): Json<UpdateSettingsRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let settings = req.settings;
    blocking(move || -> io::Result<()> {
        let root = state.storage.root_dir();
        plugins::save_plugin_settings(root, &plugin_id, &settings)
    })
    .await??;

    Ok((StatusCode::OK, Json(serde_json::json!({ "status": "ok" }))))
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
) -> Result<Response, AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let pid = plugin_id.clone();
    let storage = state.storage.clone();
    let bytes = blocking(move || -> io::Result<Option<Vec<u8>>> {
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
    .await??
    .ok_or_else(|| not_found("Plugin not found"))?;

    Ok((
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
        .into_response())
}

/// Resolve the workspace root for a plugin dispatch. See
/// [`PluginDispatchQuery`] for the priority order.
async fn resolve_plugin_root(
    state: &AppState,
    query: &PluginDispatchQuery,
) -> Result<std::path::PathBuf, AppError> {
    if let Some(root) = query.root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return super::helpers::resolve_effective_root(
            &state.storage.root_dir,
            &Some(root.to_string()),
        );
    }
    if let Some(workspace_id) = query
        .workspace
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let config = state.workspace_manager.config().await;
        let workspace = config.workspaces.iter().find(|w| w.id == workspace_id);
        match workspace {
            Some(w) => {
                return super::helpers::resolve_effective_root(
                    &state.storage.root_dir,
                    &Some(w.root_path.clone()),
                );
            }
            None => {
                return Err(AppError::user(
                    io::Error::new(
                        io::ErrorKind::NotFound,
                        format!("Workspace '{}' not found", workspace_id),
                    ),
                    format!("Workspace '{}' not found", workspace_id),
                ));
            }
        }
    }
    Ok(state.storage.root_dir.clone())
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
/// Query params for `dispatch_plugin_endpoint`. Accepts EITHER
/// `?root=<absolute-workspace-path>` OR `?workspace=<uuid>` (the
/// user-facing workspace id from `GET /api/v1/workspaces`). The
/// `workspace` form is what the web-clipper extension sends; it
/// does not know absolute paths. The `root` form is for headless
/// callers (CLI, scripts). `root` wins if both are set.
#[derive(Debug, serde::Deserialize, Default)]
pub struct PluginDispatchQuery {
    root: Option<String>,
    workspace: Option<String>,
}

pub async fn dispatch_plugin_endpoint(
    State(state): State<AppState>,
    axum::extract::Path((plugin_id, endpoint_path)): axum::extract::Path<(String, String)>,
    axum::extract::Query(query): axum::extract::Query<PluginDispatchQuery>,
    method: Method,
    body: Bytes,
) -> Result<Response, AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    // Resolve the workspace root so the plugin's note/file/db host
    // functions operate on the active workspace (where the user's
    // notes live), not the global data dir. Priority:
    //   1. `?root=<absolute-path>` (headless callers)
    //   2. `?workspace=<uuid>` (extension; resolves to root_path
    //      via WorkspaceManager)
    //   3. Falls back to the global data dir.
    let workspace_root = resolve_plugin_root(&state, &query).await?;

    let pid = plugin_id.clone();
    let storage = state.storage.clone();
    let plugin = blocking(move || -> io::Result<Option<InstalledPlugin>> {
        let root = storage.root_dir();
        plugins::get_plugin(root, &pid)
    })
    .await??
    .ok_or_else(|| not_found("Plugin not found"))?;

    if !plugin.enabled {
        return Err(AppError::user(
            io::Error::new(io::ErrorKind::AlreadyExists, "plugin disabled"),
            "Plugin is not enabled".to_string(),
        ));
    }
    let server: &PluginServerConfig = plugin
        .manifest
        .server
        .as_ref()
        .ok_or_else(|| not_found("Plugin has no server-side"))?;
    if !server.endpoints.iter().any(|e| e == &endpoint_path) {
        return Err(not_found(&format!(
            "Endpoint '{}' is not declared in manifest",
            endpoint_path
        )));
    }

    // Body is passed to the WASM as a UTF-8 string. Binary bodies are
    // lossily decoded — plugins that need binary I/O will need a richer
    // ABI than the current ptr-to-null-terminated-string return shape.
    let body_str = String::from_utf8_lossy(&body).to_string();
    let runtime = state.plugin_runtime.clone();
    let http = Some(state.plugin_http_client.clone());
    // §69 use_ai: wire the AI bridge only when the plugin holds the permission,
    // so plugins that don't ask for AI can never reach the provider.
    let ai: Option<Arc<dyn crate::plugins::runtime::PluginAi>> =
        if plugin.manifest.permissions.contains(&plugins::PluginPermission::UseAi) {
            Some(Arc::new(PluginAiBridge {
                manager: state.ai_manager.clone(),
                handle: tokio::runtime::Handle::current(),
            }))
        } else {
            None
        };
    let payload = runtime
        .call_handle_request(
            &plugin_id,
            method.as_str(),
            &endpoint_path,
            &body_str,
            Some(workspace_root),
            http,
            ai,
        )
        .await
        .map_err(|e| {
            AppError::new(io::Error::other(format!("Plugin call failed: {}", e)))
        })?;

    Ok((
        StatusCode::OK,
        [(
            axum::http::header::CONTENT_TYPE,
            "application/json; charset=utf-8",
        )],
        payload,
    )
        .into_response())
}

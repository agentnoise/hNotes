//! Plugin API. §79: a plugin is installed once per server but enabled and
//! configured per workspace — every handler below works on the workspace
//! named by `?root=` (the data root when absent). See `plugins::workspace`.

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::state::blocking;
use crate::api::AppState;
use crate::plugins::{
    self, InstalledPlugin, PluginClientConfig, PluginServerConfig, PluginSettingDef,
};
use crate::plugins::workspace as pws;
use axum::{
    body::Bytes,
    extract::{Multipart, Query, State},
    http::{Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;
use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// The workspace a request is about: `?root=`, else the data root.
fn request_root(state: &AppState, q: &WorkspaceQuery) -> Result<PathBuf, AppError> {
    resolve_effective_root(&state.storage.root_dir, &q.root)
}

/// Overwrite the installed plugin's enabled flag/status with its state in
/// the workspace at `root`.
fn in_workspace(mut p: InstalledPlugin, root: &Path) -> InstalledPlugin {
    p.enabled = pws::is_enabled(root, &p.manifest.id);
    p.status = if p.enabled {
        crate::plugins::manifest::PluginStatus::Enabled
    } else {
        crate::plugins::manifest::PluginStatus::Disabled
    };
    p
}

fn secrets(state: &AppState) -> pws::SecretStore {
    pws::SecretStore::new(state.storage.root_dir())
}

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
    /// §81 — installed before client model A and still relies on client JS,
    /// which is no longer run: the plugin needs an update.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub legacy_client: bool,
    /// §82 — its server WASM was built for the host interface before v1 and
    /// isn't run: the plugin needs an update.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub legacy_server: bool,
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
            legacy_client: p.manifest.has_legacy_client_js(),
            legacy_server: p.manifest.has_legacy_server(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ListPluginsResponse {
    pub plugins: Vec<PluginSummary>,
}

pub async fn list_plugins(
    State(state): State<AppState>,
    Query(q): Query<WorkspaceQuery>,
) -> Result<(StatusCode, Json<ListPluginsResponse>), AppError> {
    let ws = request_root(&state, &q)?;
    let plugins = blocking(move || -> io::Result<Vec<InstalledPlugin>> {
        let root = state.storage.root_dir();
        Ok(plugins::list_plugins(root)?.into_iter().map(|p| in_workspace(p, &ws)).collect())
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
    /// §81 — see [`PluginSummary::legacy_client`].
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub legacy_client: bool,
    /// §82 — see [`PluginSummary::legacy_server`].
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub legacy_server: bool,
    /// The workspace's (non-secret) settings.
    pub settings: HashMap<String, String>,
    /// §79 — names of the secret settings set for this workspace. Secret
    /// values are never sent to the client.
    pub secrets_set: Vec<String>,
    /// Server-side config (WASM path + declared endpoints). None when the
    /// plugin has no server-side. Frontend pluginLoader doesn't currently
    /// use this, but it's served alongside `client` for symmetry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server: Option<PluginServerConfig>,
    /// §81 client config: the slash commands, palette commands, fences and
    /// settings view the plugin declares. The frontend's
    /// `pluginLoader.syncPluginClients()` registers them from this.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client: Option<PluginClientConfig>,
    /// Setting *definitions* from the manifest (key, label, type, required,
    /// default, options[]). The Settings UI reads this to render an auto-
    /// form (§81: including `list` settings and their `fields`).
    /// Distinct from `settings` above, which is the current key→value bag.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub setting_defs: Vec<PluginSettingDef>,
}

pub async fn get_plugin_detail(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    Query(q): Query<WorkspaceQuery>,
) -> Result<(StatusCode, Json<PluginDetailResponse>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;
    let ws = request_root(&state, &q)?;
    let store = secrets(&state);

    let (plugin, settings, secrets_set) = blocking(move || -> io::Result<_> {
        let root = state.storage.root_dir();
        let Some(p) = plugins::get_plugin(root, &plugin_id)? else { return Ok(None) };
        let settings: HashMap<String, String> = pws::settings(&ws, &plugin_id).into_iter().collect();
        let set = store.keys_set(&ws, &plugin_id);
        Ok(Some((in_workspace(p, &ws), settings, set)))
    })
    .await??
    .ok_or_else(|| not_found("Plugin not found"))?;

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
        legacy_client: plugin.manifest.has_legacy_client_js(),
        legacy_server: plugin.manifest.has_legacy_server(),
        settings,
        secrets_set,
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

    // §82: uploading a plugin that's already installed updates it (its
    // workspace settings and secrets stay). InvalidData → 400.
    let st = state.clone();
    let (plugin, replaced) = blocking(move || {
        let root = st.storage.root_dir();
        plugins::storage::install_or_replace_plugin(root, &zip_bytes)
    })
    .await??;
    // Installed plugins are loaded right away (replacing the old version in
    // the runtime); they run only in workspaces that enable them (§79).
    if replaced {
        let _ = state.plugin_runtime.unload_plugin(&plugin.manifest.id).await;
    }
    load_into_runtime(&state, &plugin).await;

    let status = if replaced { StatusCode::OK } else { StatusCode::CREATED };
    Ok((status, Json(PluginSummary::from(&plugin))))
}

pub async fn enable_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    Query(q): Query<WorkspaceQuery>,
) -> Result<(StatusCode, Json<PluginSummary>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;
    let ws = request_root(&state, &q)?;
    let plugin = set_enabled_in(&state, &plugin_id, &ws, true).await?;
    Ok((StatusCode::OK, Json(PluginSummary::from(&plugin))))
}

pub async fn disable_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    Query(q): Query<WorkspaceQuery>,
) -> Result<(StatusCode, Json<PluginSummary>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;
    let ws = request_root(&state, &q)?;
    let plugin = set_enabled_in(&state, &plugin_id, &ws, false).await?;
    Ok((StatusCode::OK, Json(PluginSummary::from(&plugin))))
}

/// Enable or disable a plugin in one workspace. Enabling also makes sure its
/// WASM is loaded (it normally is, from install or startup).
pub(crate) async fn set_enabled_in(
    state: &AppState,
    plugin_id: &str,
    ws: &Path,
    enabled: bool,
) -> Result<InstalledPlugin, AppError> {
    let (st, pid, root) = (state.clone(), plugin_id.to_string(), ws.to_path_buf());
    let plugin = blocking(move || -> io::Result<InstalledPlugin> {
        let p = plugins::get_plugin(st.storage.root_dir(), &pid)?
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("Plugin '{pid}' not found")))?;
        pws::set_enabled(&root, &pid, enabled)?;
        Ok(in_workspace(p, &root))
    })
    .await??;
    if enabled && !state.plugin_runtime.is_loaded(plugin_id).await {
        load_into_runtime(state, &plugin).await;
    }
    Ok(plugin)
}

/// Load a plugin's WASM (if it has a server part) into the runtime. Failures
/// are logged; the plugin just won't answer until it loads.
pub(crate) async fn load_into_runtime(state: &AppState, plugin: &InstalledPlugin) {
    let Some(server_config) = plugin.manifest.server.clone() else { return };
    let pid = plugin.manifest.id.clone();
    if plugin.manifest.has_legacy_server() {
        return tracing::info!("Plugin '{}' was built for the pre-v1 host interface; not loaded", pid);
    }
    let data_dir = state.storage.root_dir().to_path_buf();
    let (dir, id) = (data_dir.clone(), pid.clone());
    let bytes = match blocking(move || plugins::get_plugin_wasm_bytes(&dir, &id)).await {
        Ok(Ok(b)) => b,
        Ok(Err(e)) => return tracing::warn!("Plugin '{}' WASM bytes read failed: {}", pid, e),
        Err(e) => return tracing::warn!("Plugin '{}' WASM retrieval failed: {:?}", pid, e),
    };
    match state
        .plugin_runtime
        .load_plugin(
            &pid,
            &bytes,
            &server_config.endpoints,
            server_config.schedule.as_ref(),
            &plugin.manifest.permissions,
            &data_dir,
        )
        .await
    {
        Ok(()) => tracing::info!("Plugin '{}' WASM loaded", pid),
        Err(e) => tracing::warn!("Plugin '{}' WASM load failed: {}", pid, e),
    }
}

pub async fn delete_plugin(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
) -> Result<StatusCode, AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let _ = state.plugin_runtime.unload_plugin(&plugin_id).await;
    let store = secrets(&state);
    blocking(move || -> io::Result<()> {
        let root = state.storage.root_dir();
        plugins::remove_plugin(root, &plugin_id)?;
        // Its secrets go with it; workspace settings stay (harmless, and
        // they come back if it's reinstalled).
        store.remove_plugin(&plugin_id)
    })
    .await??;

    Ok(StatusCode::NO_CONTENT)
}

/// The workspace's (non-secret) settings for a plugin. Secret values are
/// never returned; `GET /plugins/:id` lists which are set (`secrets_set`).
pub async fn get_plugin_settings(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    Query(q): Query<WorkspaceQuery>,
) -> Result<(StatusCode, Json<HashMap<String, String>>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;
    let ws = request_root(&state, &q)?;
    let settings = blocking(move || -> io::Result<HashMap<String, String>> {
        plugins::get_plugin(state.storage.root_dir(), &plugin_id)?
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Plugin not found"))?;
        Ok(pws::settings(&ws, &plugin_id).into_iter().collect())
    })
    .await??;

    Ok((StatusCode::OK, Json(settings)))
}

#[derive(serde::Deserialize)]
pub struct UpdateSettingsRequest {
    /// The workspace's settings, replaced wholesale. A secret key sent here
    /// with a non-empty value is stored as a secret; with an empty value it
    /// is left unchanged (a blank password field means "keep").
    pub settings: HashMap<String, String>,
    /// §79 — secrets to set (string) or clear (null). Keys must be secret
    /// settings of the manifest (or `<key>:<suffix>` items of one).
    #[serde(default)]
    pub secrets: HashMap<String, Option<String>>,
}

pub async fn update_plugin_settings(
    State(state): State<AppState>,
    axum::extract::Path(plugin_id): axum::extract::Path<String>,
    Query(q): Query<WorkspaceQuery>,
    Json(req): Json<UpdateSettingsRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;
    let ws = request_root(&state, &q)?;
    let store = secrets(&state);

    blocking(move || -> io::Result<()> {
        let plugin = plugins::get_plugin(state.storage.root_dir(), &plugin_id)?
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Plugin not found"))?;
        let m = &plugin.manifest;
        let mut plain = HashMap::new();
        let mut secret_updates = req.secrets;
        for (k, v) in req.settings {
            if pws::is_secret_key(m, &k) {
                if !v.is_empty() {
                    secret_updates.insert(k, Some(v));
                }
            } else {
                plain.insert(k, v);
            }
        }
        if let Some(k) = secret_updates.keys().find(|k| !pws::is_secret_key(m, k)) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("'{k}' is not a secret setting of this plugin"),
            ));
        }
        pws::save_settings(&ws, m, &plain)?;
        for (k, v) in &secret_updates {
            store.set(&ws, &plugin_id, k, v.as_deref())?;
        }
        // §81: drop the secrets of list items that were removed.
        for k in pws::orphaned_list_secrets(m, &plain, &store.keys_set(&ws, &plugin_id)) {
            store.set(&ws, &plugin_id, &k, None)?;
        }
        Ok(())
    })
    .await??;

    Ok((StatusCode::OK, Json(serde_json::json!({ "status": "ok" }))))
}

/// §81 — Content-Security-Policy for a plugin view. `sandbox allow-scripts`
/// gives the view an opaque origin (no hnotes cookies, storage or DOM, even if
/// opened directly), and `default-src 'none'` stops it loading or sending
/// anything: its only way out is `postMessage` to the hnotes page, which
/// checks each request against the plugin's manifest.
pub const PLUGIN_VIEW_CSP: &str = "sandbox allow-scripts; default-src 'none'; \
    script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; \
    font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; \
    frame-ancestors 'self'";

/// GET /api/v1/plugins/:id/client/*filename
///
/// §81 — serves one of the plugin's declared HTML views (`client.settings_view`
/// or a fence's `view`) for the sandboxed frame. Anything not declared is 404,
/// and an install from before §81 serves nothing (its client JS isn't run).
/// Path is canonicalized under the plugin's directory to defeat traversal.
pub async fn serve_plugin_client(
    State(state): State<AppState>,
    axum::extract::Path((plugin_id, filename)): axum::extract::Path<(String, String)>,
) -> Result<Response, AppError> {
    plugins::validate_plugin_id(&plugin_id).map_err(invalid_plugin_id)?;

    let pid = plugin_id.clone();
    let storage = state.storage.clone();
    let bytes = blocking(move || -> io::Result<Option<Vec<u8>>> {
        let root = storage.root_dir();
        let Some(plugin) = plugins::get_plugin(root, &pid)? else { return Ok(None) };
        let declared = !plugin.manifest.has_legacy_client_js()
            && plugin
                .manifest
                .client
                .as_ref()
                .is_some_and(|c| c.view_paths().contains(&filename.as_str()));
        if !declared {
            return Err(io::Error::new(io::ErrorKind::NotFound, "Not a declared plugin view"));
        }
        let plugin_dir = root.join(plugins::PLUGINS_DIR).join(&pid);
        let safe = crate::storage::PathUtil::sanitize_path(&plugin_dir, &filename)?;
        Ok(Some(std::fs::read(&safe)?))
    })
    .await??
    .ok_or_else(|| not_found("Plugin not found"))?;

    Ok((
        StatusCode::OK,
        [
            (axum::http::header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (axum::http::header::CACHE_CONTROL, "no-store"),
            (axum::http::header::CONTENT_SECURITY_POLICY, PLUGIN_VIEW_CSP),
            (axum::http::header::X_FRAME_OPTIONS, "SAMEORIGIN"),
            (axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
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

    let (ws_check, pid_check) = (workspace_root.clone(), plugin_id.clone());
    if !blocking(move || pws::is_enabled(&ws_check, &pid_check)).await? {
        return Err(AppError::user(
            io::Error::new(io::ErrorKind::AlreadyExists, "plugin disabled"),
            "Plugin is not enabled in this workspace".to_string(),
        ));
    }
    if plugin.manifest.has_legacy_server() {
        return Err(AppError::user(
            io::Error::new(io::ErrorKind::AlreadyExists, "pre-v1 plugin"),
            "This plugin was built for an older hnotes and needs an update".to_string(),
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

    // §82: the body reaches the plugin as a string inside the JSON request
    // envelope; a binary body is lossily decoded.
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

    // §82: the plugin may set the status (`set_status`); default 200.
    let status = StatusCode::from_u16(payload.status).unwrap_or(StatusCode::OK);
    Ok((
        status,
        [(
            axum::http::header::CONTENT_TYPE,
            "application/json; charset=utf-8",
        )],
        payload.body,
    )
        .into_response())
}

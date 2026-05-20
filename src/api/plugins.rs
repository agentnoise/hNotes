use crate::api::error::AppError;
use crate::api::state::blocking;
use crate::api::AppState;
use crate::plugins::{self, InstalledPlugin, PluginServerConfig, PluginStatus};
use axum::{
    extract::{Multipart, State},
    http::StatusCode,
    response::IntoResponse,
};
use serde::Serialize;
use std::collections::HashMap;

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
                id: plugin.manifest.id,
                name: plugin.manifest.name,
                version: plugin.manifest.version,
                description: plugin.manifest.description,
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

                            match runtime
                                .load_plugin(&pid, &wasm_bytes, &PluginServerConfig {
                                    wasm: String::new(),
                                    endpoints,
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
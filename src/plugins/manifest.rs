use serde::{Deserialize, Serialize};

/// Minimum allowed scheduling interval in seconds. Floors a misconfigured
/// manifest from accidentally hammering the host with sub-second polls. Real
/// integrations (Moonraker, Home Assistant, etc.) poll at 30s+ intervals
/// anyway. Tests bypass this floor by constructing the runtime with
/// `PluginRuntime::new_with_min_interval`.
pub const SCHEDULE_MIN_SECONDS: u64 = 30;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub permissions: Vec<PluginPermission>,
    pub server: Option<PluginServerConfig>,
    pub client: Option<PluginClientConfig>,
    #[serde(default)]
    pub settings: Vec<PluginSettingDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PluginPermission {
    ReadNotes,
    WriteNotes,
    ReadDatabases,
    WriteDatabases,
    HttpFetch,
    LocalHttpFetch,
    /// §69 — per-plugin private scoped filesystem under
    /// `<workspace>/.hnotes/plugins/<id>/`, via `hnotes_file_*` host fns.
    PluginStorage,
    /// §69 — mediated AI completion (`hnotes_ai_complete`) over the user's
    /// configured provider. The plugin never holds a key or endpoint; the call
    /// fails cleanly when AI isn't configured.
    UseAi,
    /// §69 — observe-only server-side note events (create/save/delete/rename).
    /// The plugin's `handle_request` is invoked with method `EVENT` and a JSON
    /// payload; delivery is best-effort and can't block or fail the operation.
    SubscribeEvents,
    /// §69 — read any file in the workspace (binary-safe), via
    /// `hnotes_read_file`. Path-guarded to the workspace root. Distinct from
    /// `read_notes` so a manifest can express asset access without notes access.
    ReadFiles,
    /// §69 — write any file in the workspace (binary-safe), via
    /// `hnotes_write_file`. Path-guarded to the workspace root.
    WriteFiles,
    /// §69 — run a §67 unified query (`hnotes_query`) over notes/databases,
    /// so a plugin can consume notes-as-data without reimplementing it.
    Query,
}

impl std::fmt::Display for PluginPermission {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let s = match self {
            PluginPermission::ReadNotes => "read_notes",
            PluginPermission::WriteNotes => "write_notes",
            PluginPermission::ReadDatabases => "read_databases",
            PluginPermission::WriteDatabases => "write_databases",
            PluginPermission::HttpFetch => "http_fetch",
            PluginPermission::LocalHttpFetch => "local_http_fetch",
            PluginPermission::PluginStorage => "plugin_storage",
            PluginPermission::UseAi => "use_ai",
            PluginPermission::SubscribeEvents => "subscribe_events",
            PluginPermission::ReadFiles => "read_files",
            PluginPermission::WriteFiles => "write_files",
            PluginPermission::Query => "query",
        };
        f.write_str(s)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginServerConfig {
    pub wasm: String,
    #[serde(default)]
    pub endpoints: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule: Option<PluginScheduleConfig>,
}

/// Manifest-declared scheduled invocation. When set, the runtime spawns a
/// tokio task on plugin enable that calls `handle_request` against the named
/// endpoint every `every_seconds` seconds. The plugin's current settings JSON
/// is passed as the request body each tick.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PluginScheduleConfig {
    pub every_seconds: u64,
    pub endpoint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginClientConfig {
    pub js: String,
    #[serde(default)]
    pub slash_commands: Vec<SlashCommandDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SlashCommandDef {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum PluginSettingType {
    String,
    Number,
    Boolean,
    Select,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginSettingDef {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub setting_type: PluginSettingType,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub default: Option<serde_json::Value>,
    #[serde(default)]
    pub options: Vec<String>,
    /// Kept on the server (encrypted, never in the workspace or git) and
    /// never sent back to the client: tokens, API keys. Keys of the form
    /// `<key>:<suffix>` belong to this setting too (one secret per item of a
    /// list, e.g. per printer).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub secret: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum PluginStatus {
    Enabled,
    Disabled,
    Error(String),
}

impl std::fmt::Display for PluginStatus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PluginStatus::Enabled => f.write_str("enabled"),
            PluginStatus::Disabled => f.write_str("disabled"),
            PluginStatus::Error(e) => write!(f, "error: {}", e),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledPlugin {
    pub manifest: PluginManifest,
    pub enabled: bool,
    pub status: PluginStatus,
}

pub fn validate_manifest(json: &serde_json::Value) -> Result<PluginManifest, String> {
    let id = json
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or("Missing or invalid 'id' field")?;
    validate_plugin_id(id)?;

    let name = json
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or("Missing or invalid 'name' field")?;

    if name.trim().is_empty() {
        return Err("'name' cannot be empty".to_string());
    }

    let version = json
        .get("version")
        .and_then(|v| v.as_str())
        .ok_or("Missing or invalid 'version' field")?;

    if version.trim().is_empty() {
        return Err("'version' cannot be empty".to_string());
    }

    let manifest: PluginManifest = serde_json::from_value(json.clone())
        .map_err(|e| format!("Invalid manifest structure: {}", e))?;

    if let Some(ref server) = manifest.server {
        if server.wasm.trim().is_empty() {
            return Err("'server.wasm' cannot be empty".to_string());
        }
        // The wasm path is joined onto the plugin directory when the module is
        // loaded (`get_plugin_wasm_bytes`). Constrain it to a relative path
        // inside that directory so a hand-crafted manifest can't escape via
        // `../` traversal, an absolute path, or a Windows drive/backslash form.
        if let Err(e) = crate::storage::path_util::validate_user_path(server.wasm.trim(), false) {
            return Err(format!("'server.wasm' is not a valid relative path: {}", e));
        }
        if let Some(ref sched) = server.schedule {
            if sched.every_seconds < SCHEDULE_MIN_SECONDS {
                return Err(format!(
                    "'server.schedule.every_seconds' must be >= {} (got {})",
                    SCHEDULE_MIN_SECONDS, sched.every_seconds,
                ));
            }
            if sched.endpoint.trim().is_empty() {
                return Err("'server.schedule.endpoint' cannot be empty".to_string());
            }
            if !server.endpoints.iter().any(|e| e == &sched.endpoint) {
                return Err(format!(
                    "'server.schedule.endpoint' ({}) must appear in 'server.endpoints'",
                    sched.endpoint,
                ));
            }
        }
    }

    // LocalHttpFetch is a carve-out *on top of* HttpFetch (it relaxes the SSRF
    // guard) — granting it without the underlying permission would be a config
    // mistake. Reject early with a clear message rather than silently no-op.
    if manifest.permissions.contains(&PluginPermission::LocalHttpFetch)
        && !manifest.permissions.contains(&PluginPermission::HttpFetch)
    {
        return Err(
            "'local_http_fetch' requires 'http_fetch' to also be granted".to_string(),
        );
    }

    if let Some(ref client) = manifest.client {
        if client.js.trim().is_empty() {
            return Err("'client.js' cannot be empty".to_string());
        }
        for cmd in &client.slash_commands {
            if cmd.id.trim().is_empty() {
                return Err("'client.slash_commands[].id' cannot be empty".to_string());
            }
            if cmd.label.trim().is_empty() {
                return Err("'client.slash_commands[].label' cannot be empty".to_string());
            }
        }
    }

    Ok(manifest)
}

pub fn validate_plugin_id(id: &str) -> Result<(), String> {
    if id.is_empty() {
        return Err("Plugin ID cannot be empty".to_string());
    }
    if id.len() > 64 {
        return Err("Plugin ID cannot exceed 64 characters".to_string());
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(
            "Plugin ID can only contain ASCII letters, digits, hyphens, and underscores"
                .to_string(),
        );
    }
    let reserved = ["api", "www", "admin", "plugin", "internal"];
    if reserved.contains(&id) {
        return Err(format!("Plugin ID '{}' is reserved", id));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_manifest_json() -> serde_json::Value {
        serde_json::json!({
            "id": "my-plugin",
            "name": "My Plugin",
            "version": "1.0.0",
            "description": "A test plugin",
            "permissions": ["read_notes"],
            "server": {
                "wasm": "plugin.wasm",
                "endpoints": ["/hello"]
            },
            "client": {
                "js": "client.js",
                "slash_commands": [
                    {"id": "hello", "label": "Hello", "description": "Say hello"}
                ]
            },
            "settings": [
                {"key": "api_url", "label": "API URL", "type": "string", "required": true}
            ]
        })
    }

    #[test]
    fn test_validate_manifest_valid() {
        let result = validate_manifest(&valid_manifest_json());
        assert!(result.is_ok());
        let manifest = result.unwrap();
        assert_eq!(manifest.id, "my-plugin");
        assert_eq!(manifest.name, "My Plugin");
        assert_eq!(manifest.version, "1.0.0");
    }

    #[test]
    fn test_validate_manifest_missing_id() {
        let mut json = valid_manifest_json();
        json.as_object_mut().unwrap().remove("id");
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_missing_name() {
        let mut json = valid_manifest_json();
        json.as_object_mut().unwrap().remove("name");
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_missing_version() {
        let mut json = valid_manifest_json();
        json.as_object_mut().unwrap().remove("version");
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_invalid_id_characters() {
        let mut json = valid_manifest_json();
        json["id"] = serde_json::Value::String("my plugin!".to_string());
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_reserved_id() {
        let mut json = valid_manifest_json();
        json["id"] = serde_json::Value::String("admin".to_string());
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_empty_server_wasm() {
        let mut json = valid_manifest_json();
        json["server"]["wasm"] = serde_json::Value::String("  ".to_string());
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_rejects_traversing_server_wasm() {
        // A hand-crafted manifest must not be able to point `server.wasm` at a
        // file outside the plugin directory. Traversal, absolute, and Windows
        // drive/backslash forms are all rejected before the module is read.
        for bad in [
            "../../../etc/passwd",
            "/etc/passwd",
            "sub/../../escape.wasm",
            "C:\\Windows\\evil.wasm",
            "bin\\plugin.wasm",
        ] {
            let mut json = valid_manifest_json();
            json["server"]["wasm"] = serde_json::Value::String(bad.to_string());
            assert!(
                validate_manifest(&json).is_err(),
                "should reject server.wasm = {bad:?}",
            );
        }
    }

    #[test]
    fn test_validate_manifest_accepts_nested_server_wasm() {
        // A legitimate relative path into a subdirectory still validates.
        let mut json = valid_manifest_json();
        json["server"]["wasm"] = serde_json::Value::String("bin/plugin.wasm".to_string());
        assert!(validate_manifest(&json).is_ok());
    }

    #[test]
    fn test_validate_manifest_empty_client_js() {
        let mut json = valid_manifest_json();
        json["client"]["js"] = serde_json::Value::String("  ".to_string());
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_minimal() {
        let json = serde_json::json!({
            "id": "minimal",
            "name": "Minimal Plugin",
            "version": "0.1.0"
        });
        let result = validate_manifest(&json);
        assert!(result.is_ok());
        let manifest = result.unwrap();
        assert!(manifest.server.is_none());
        assert!(manifest.client.is_none());
        assert!(manifest.permissions.is_empty());
    }

    #[test]
    fn test_validate_plugin_id() {
        assert!(validate_plugin_id("my-plugin").is_ok());
        assert!(validate_plugin_id("my_plugin").is_ok());
        assert!(validate_plugin_id("plugin123").is_ok());
        assert!(validate_plugin_id("").is_err());
        assert!(validate_plugin_id("my plugin").is_err());
        assert!(validate_plugin_id("admin").is_err());
        assert!(validate_plugin_id(&"x".repeat(65)).is_err());
    }

    #[test]
    fn test_validate_manifest_slash_command_empty_id() {
        let mut json = valid_manifest_json();
        json["client"]["slash_commands"][0]["id"] = serde_json::Value::String("  ".to_string());
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_validate_manifest_slash_command_empty_label() {
        let mut json = valid_manifest_json();
        json["client"]["slash_commands"][0]["label"] = serde_json::Value::String("  ".to_string());
        assert!(validate_manifest(&json).is_err());
    }

    #[test]
    fn test_write_databases_and_local_http_fetch_parse() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!([
            "read_notes",
            "write_notes",
            "read_databases",
            "write_databases",
            "http_fetch",
            "local_http_fetch"
        ]);
        let m = validate_manifest(&json).expect("manifest should validate");
        assert!(m.permissions.contains(&PluginPermission::WriteDatabases));
        assert!(m.permissions.contains(&PluginPermission::LocalHttpFetch));
    }

    #[test]
    fn test_plugin_storage_permission_parses() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["plugin_storage"]);
        let m = validate_manifest(&json).expect("plugin_storage should validate");
        assert!(m.permissions.contains(&PluginPermission::PluginStorage));
    }

    #[test]
    fn test_use_ai_permission_parses() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["use_ai"]);
        let m = validate_manifest(&json).expect("use_ai should validate");
        assert!(m.permissions.contains(&PluginPermission::UseAi));
    }

    #[test]
    fn test_subscribe_events_permission_parses() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["subscribe_events"]);
        let m = validate_manifest(&json).expect("subscribe_events should validate");
        assert!(m.permissions.contains(&PluginPermission::SubscribeEvents));
    }

    #[test]
    fn test_read_write_files_permissions_parse() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["read_files", "write_files"]);
        let m = validate_manifest(&json).expect("read_files/write_files should validate");
        assert!(m.permissions.contains(&PluginPermission::ReadFiles));
        assert!(m.permissions.contains(&PluginPermission::WriteFiles));
    }

    #[test]
    fn test_query_permission_parses() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["query"]);
        let m = validate_manifest(&json).expect("query should validate");
        assert!(m.permissions.contains(&PluginPermission::Query));
    }

    #[test]
    fn test_unknown_permission_rejected_at_install() {
        // §69 acceptance: a manifest requesting an unknown permission is
        // rejected (no silent grant). The closed enum makes serde reject it.
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["read_notes", "make_coffee"]);
        let err = validate_manifest(&json).expect_err("unknown permission must be rejected");
        assert!(
            err.contains("make_coffee") || err.contains("unknown"),
            "error should name the bad permission: {err}"
        );
    }

    #[test]
    fn test_local_http_fetch_requires_http_fetch() {
        let mut json = valid_manifest_json();
        // local_http_fetch present, http_fetch absent → must reject.
        json["permissions"] = serde_json::json!(["read_notes", "local_http_fetch"]);
        let err = validate_manifest(&json).expect_err("must reject");
        assert!(
            err.contains("local_http_fetch") && err.contains("http_fetch"),
            "error should explain the dependency: {err}"
        );
    }

    #[test]
    fn test_local_http_fetch_with_http_fetch_ok() {
        let mut json = valid_manifest_json();
        json["permissions"] = serde_json::json!(["http_fetch", "local_http_fetch"]);
        assert!(validate_manifest(&json).is_ok());
    }

    #[test]
    fn test_schedule_validation_endpoint_must_be_in_endpoints() {
        let mut json = valid_manifest_json();
        json["server"]["endpoints"] = serde_json::json!(["ping"]);
        json["server"]["schedule"] =
            serde_json::json!({ "every_seconds": 60, "endpoint": "poll" });
        let err = validate_manifest(&json).expect_err("must reject");
        assert!(err.contains("endpoint"), "error: {err}");
    }

    #[test]
    fn test_schedule_validation_floor() {
        let mut json = valid_manifest_json();
        json["server"]["endpoints"] = serde_json::json!(["poll"]);
        json["server"]["schedule"] =
            serde_json::json!({ "every_seconds": 5, "endpoint": "poll" });
        let err = validate_manifest(&json).expect_err("must reject < 30s");
        assert!(err.contains("every_seconds"), "error: {err}");
    }

    #[test]
    fn test_schedule_validation_ok() {
        let mut json = valid_manifest_json();
        json["server"]["endpoints"] = serde_json::json!(["poll"]);
        json["server"]["schedule"] =
            serde_json::json!({ "every_seconds": 60, "endpoint": "poll" });
        let m = validate_manifest(&json).expect("ok");
        let sched = m.server.as_ref().unwrap().schedule.as_ref().unwrap();
        assert_eq!(sched.every_seconds, 60);
        assert_eq!(sched.endpoint, "poll");
    }

    #[test]
    fn test_plugin_permission_display_matches_serde() {
        for p in [
            PluginPermission::ReadNotes,
            PluginPermission::WriteNotes,
            PluginPermission::ReadDatabases,
            PluginPermission::WriteDatabases,
            PluginPermission::HttpFetch,
            PluginPermission::LocalHttpFetch,
            PluginPermission::PluginStorage,
            PluginPermission::UseAi,
            PluginPermission::SubscribeEvents,
            PluginPermission::ReadFiles,
            PluginPermission::WriteFiles,
            PluginPermission::Query,
        ] {
            let serde_repr = serde_json::to_value(&p).unwrap();
            let serde_str = serde_repr.as_str().expect("serializes as JSON string");
            assert_eq!(
                p.to_string(),
                serde_str,
                "Display must match serde wire format for {:?}",
                p
            );
        }
    }

    #[test]
    fn test_plugin_status_display_matches_wire_strings() {
        // Wire format for PluginStatus is the string emitted into
        // PluginSummary.status / PluginDetailResponse.status — kept stable
        // for the frontend, which switches on it (see PluginsSection.svelte).
        // PluginStatus has #[serde(rename_all = "snake_case")] but the enum
        // is never directly serialized — it's first converted to a String
        // by Display. So this test pins the Display output, not serde JSON.
        assert_eq!(PluginStatus::Enabled.to_string(), "enabled");
        assert_eq!(PluginStatus::Disabled.to_string(), "disabled");
        assert_eq!(
            PluginStatus::Error("boom".to_string()).to_string(),
            "error: boom"
        );
        assert_eq!(
            PluginStatus::Error(String::new()).to_string(),
            "error: ",
            "empty error message still uses the `error: ` prefix"
        );
    }
}

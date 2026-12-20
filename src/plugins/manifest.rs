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
    /// §69 — the plugin's own data under `<workspace>/.hnotes/plugins/<id>/`
    /// (§82 `file_*` host functions, space 1).
    PluginStorage,
    /// §69 — mediated AI completion (`ai_complete`) over the user's
    /// configured provider. The plugin never holds a key or endpoint; the call
    /// fails cleanly when AI isn't configured.
    UseAi,
    /// §69 — observe-only workspace events (notes, database rows, git). The
    /// plugin is called with trigger `event` and the event JSON as the body;
    /// delivery is best-effort and can't block or fail the operation.
    SubscribeEvents,
    /// §69 — read any workspace file (binary-safe), not just notes (`file_read`
    /// / `file_list`, space 0). Hidden folders stay out of reach.
    ReadFiles,
    /// §69 — write any workspace file (binary-safe), not just notes
    /// (`file_write`, space 0); never databases or hidden folders.
    WriteFiles,
    /// §69 — run a §67 unified query (`query`) over notes/databases,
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
    /// §82 the host interface the WASM was built for. Required (and must be
    /// 1) at install; an install from before §82 has none and doesn't run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interface: Option<u32>,
    #[serde(default)]
    pub endpoints: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule: Option<PluginScheduleConfig>,
}

/// Manifest-declared scheduled invocation. When set, the runtime calls the
/// plugin (trigger `schedule`, the named endpoint, an empty body) every
/// `every_seconds` seconds in each workspace that has it enabled.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PluginScheduleConfig {
    pub every_seconds: u64,
    pub endpoint: String,
}

/// §81 client model A: what a plugin adds to the app is *declared* here and
/// run by hnotes. A plugin ships no JavaScript into the app page: commands and
/// fences call the plugin's own server endpoints, and rich views are single
/// HTML files hnotes shows in a sandboxed frame.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PluginClientConfig {
    /// Before §81: a JS module the app imported into its own page. No longer
    /// run; a manifest that still declares it is refused at install, and an
    /// older install that has it is reported as needing an update.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub js: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub slash_commands: Vec<SlashCommandDef>,
    /// Command-palette commands.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<CommandDef>,
    /// Fenced code-block languages the plugin renders.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fences: Vec<FenceDef>,
    /// A single HTML file shown (sandboxed) on the plugin's settings page,
    /// below the form drawn from `settings`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings_view: Option<String>,
    /// File types the plugin opens: clicking such a file in the file tree
    /// shows the plugin's view as the page.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub viewers: Vec<FileViewerDef>,
}

/// Open files with these extensions in a sandboxed view, given the file's
/// workspace path.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileViewerDef {
    /// Extensions without the dot, e.g. `["stl", "3mf"]` (any case).
    pub extensions: Vec<String>,
    pub view: String,
    /// What the file type is called, e.g. "3D model".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

/// A `/` command. Choosing it calls `endpoint` (POST) with the open note and
/// the selection; the reply may insert Markdown, show a message or open a note.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SlashCommandDef {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    /// One emoji or short symbol shown in the menu.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default)]
    pub endpoint: String,
}

/// A command-palette command. Same call and reply as a slash command.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandDef {
    pub id: String,
    pub title: String,
    pub endpoint: String,
}

/// A fenced code-block language. Either `endpoint` (the server returns HTML
/// or SVG, which hnotes cleans) or `view` (a sandboxed HTML view is given the
/// fence text), not both.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FenceDef {
    pub language: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
}

/// Fence languages hnotes renders itself; a plugin can't take them over.
pub const BUILTIN_FENCE_LANGUAGES: &[&str] = &["query", "mermaid"];

/// File extensions hnotes opens itself (or keeps out of the file tree, like
/// databases' `.jsonl` text twins); a plugin viewer can't take them over.
pub const BUILTIN_FILE_EXTENSIONS: &[&str] = &["md", "hnotesdb", "whiteboard", "wnote", "pdf", "jsonl"];

/// Settings page names a plugin endpoint can't use, because the app's own
/// plugin routes sit at those paths.
const RESERVED_ENDPOINTS: &[&str] = &["settings", "client", "enable", "disable"];

impl PluginClientConfig {
    /// Every HTML view the manifest declares (served by
    /// `GET /api/v1/plugins/:id/client/*path`, nothing else is).
    pub fn view_paths(&self) -> Vec<&str> {
        self.settings_view
            .iter()
            .map(String::as_str)
            .chain(self.fences.iter().filter_map(|f| f.view.as_deref()))
            .chain(self.viewers.iter().map(|v| v.view.as_str()))
            .collect()
    }

    /// Every file extension the plugin's viewers open, lower case.
    pub fn viewer_extensions(&self) -> impl Iterator<Item = String> + '_ {
        self.viewers.iter().flat_map(|v| v.extensions.iter().map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase()))
    }
}

impl PluginManifest {
    /// True for an install from before §81 that still relies on client JS.
    pub fn has_legacy_client_js(&self) -> bool {
        self.client.as_ref().is_some_and(|c| c.js.is_some())
    }

    /// True for an install whose server WASM was built for the pre-§82
    /// interface: it isn't loaded until an updated version is installed.
    pub fn has_legacy_server(&self) -> bool {
        self.server.as_ref().is_some_and(|s| s.interface != Some(super::host_v1::INTERFACE_VERSION))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum PluginSettingType {
    String,
    Number,
    Boolean,
    Select,
    /// §81 — a list of items, each with the `fields` declared on the setting
    /// (scalar types only). Stored as a JSON array string; every item carries
    /// an `id` (set by hnotes). A secret field is kept per item on the server
    /// under `<key>.<field>:<item id>` and merged back into the item in what
    /// the plugin sees.
    List,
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
    /// §81 — the fields of each item of a `list` setting.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<PluginSettingDef>,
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

/// Validate a manifest being installed. Refuses anything that isn't allowed
/// for new plugins, including pre-§81 `client.js`.
pub fn validate_manifest(json: &serde_json::Value) -> Result<PluginManifest, String> {
    check_manifest(json, true)
}

/// Read the manifest of a plugin that is already installed. Same core checks,
/// but an install from before §81 (client JS, older setting keys) or §82 (no
/// `server.interface`) still loads, so it's listed as needing an update and
/// can be updated or removed. Its client part is ignored
/// ([`PluginManifest::has_legacy_client_js`]) and a pre-§82 server isn't run
/// ([`PluginManifest::has_legacy_server`]).
pub fn load_installed_manifest(json: &serde_json::Value) -> Result<PluginManifest, String> {
    let legacy_server = json.get("server").is_some_and(|s| {
        s.get("interface").and_then(|v| v.as_u64()) != Some(super::host_v1::INTERFACE_VERSION as u64)
    });
    let strict = json.pointer("/client/js").is_none() && !legacy_server;
    check_manifest(json, strict)
}

fn check_manifest(json: &serde_json::Value, strict: bool) -> Result<PluginManifest, String> {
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

    if !strict {
        return Ok(manifest);
    }

    if let Some(server) = &manifest.server {
        let v = super::host_v1::INTERFACE_VERSION;
        match server.interface {
            None => {
                return Err(format!(
                    "'server.interface' is missing: this plugin was built for an older hnotes. \
                     Plugins now need host interface {v} (see the plugin author guide)"
                ))
            }
            Some(n) if n != v => {
                return Err(format!("'server.interface' {n} isn't supported: this hnotes runs host interface {v}"))
            }
            _ => {}
        }
    }
    let endpoints: &[String] = manifest.server.as_ref().map_or(&[], |s| &s.endpoints);
    if let Some(e) = endpoints.iter().find(|e| RESERVED_ENDPOINTS.contains(&e.as_str())) {
        return Err(format!("'server.endpoints' can't use the reserved name '{e}'"));
    }
    let declared = |what: &str, endpoint: &str| -> Result<(), String> {
        if endpoints.iter().any(|e| e == endpoint) {
            Ok(())
        } else {
            Err(format!("{what} calls endpoint '{endpoint}', which isn't in 'server.endpoints'"))
        }
    };

    if let Some(ref client) = manifest.client {
        if client.js.is_some() {
            return Err("'client.js' is no longer supported: plugins don't run JavaScript in \
                the app. Declare slash_commands, commands, fences and views in the manifest \
                instead (see \"Plugins\" in hnotes Docs)"
                .to_string());
        }
        for cmd in &client.slash_commands {
            if cmd.id.trim().is_empty() {
                return Err("'client.slash_commands[].id' cannot be empty".to_string());
            }
            if cmd.label.trim().is_empty() {
                return Err("'client.slash_commands[].label' cannot be empty".to_string());
            }
            declared(&format!("slash command '{}'", cmd.id), &cmd.endpoint)?;
        }
        for cmd in &client.commands {
            if cmd.id.trim().is_empty() || cmd.title.trim().is_empty() {
                return Err("'client.commands[]' needs an 'id' and a 'title'".to_string());
            }
            declared(&format!("command '{}'", cmd.id), &cmd.endpoint)?;
        }
        let mut languages = std::collections::HashSet::new();
        for fence in &client.fences {
            let lang = fence.language.trim().to_ascii_lowercase();
            if lang.is_empty() || !lang.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return Err(format!("fence language '{}' must be letters, digits, '-' or '_'", fence.language));
            }
            if BUILTIN_FENCE_LANGUAGES.contains(&lang.as_str()) {
                return Err(format!("fence language '{lang}' is built into hnotes"));
            }
            if !languages.insert(lang.clone()) {
                return Err(format!("fence language '{lang}' is declared twice"));
            }
            match (&fence.endpoint, &fence.view) {
                (Some(e), None) => declared(&format!("fence '{lang}'"), e)?,
                (None, Some(_)) => {}
                _ => return Err(format!("fence '{lang}' needs exactly one of 'endpoint' or 'view'")),
            }
        }
        let mut extensions = std::collections::HashSet::new();
        for viewer in &client.viewers {
            if viewer.extensions.is_empty() {
                return Err(format!("viewer '{}' needs at least one extension", viewer.view));
            }
            for ext in &viewer.extensions {
                let e = ext.trim().trim_start_matches('.').to_ascii_lowercase();
                if e.is_empty() || e.len() > 16 || !e.chars().all(|c| c.is_ascii_alphanumeric()) {
                    return Err(format!("viewer extension '{ext}' must be 1-16 letters or digits"));
                }
                if BUILTIN_FILE_EXTENSIONS.contains(&e.as_str()) {
                    return Err(format!("'.{e}' files are opened by hnotes itself"));
                }
                if !extensions.insert(e.clone()) {
                    return Err(format!("viewer extension '{e}' is declared twice"));
                }
            }
        }
        for view in client.view_paths() {
            validate_view_path(view)?;
        }
    }

    validate_settings(&manifest.settings, false)?;

    Ok(manifest)
}

/// A view is one self-contained HTML file inside the plugin.
fn validate_view_path(path: &str) -> Result<(), String> {
    if crate::storage::path_util::validate_user_path(path, false).is_err() {
        return Err(format!("view '{path}' is not a valid relative path"));
    }
    if !path.to_ascii_lowercase().ends_with(".html") {
        return Err(format!("view '{path}' must be an .html file"));
    }
    Ok(())
}

fn validate_settings(defs: &[PluginSettingDef], in_list: bool) -> Result<(), String> {
    let mut keys = std::collections::HashSet::new();
    for d in defs {
        let key = d.key.trim();
        if key.is_empty() || key.contains(':') || key.contains('.') {
            return Err(format!("setting key '{}' can't be empty or contain ':' or '.'", d.key));
        }
        if !keys.insert(key) {
            return Err(format!("setting '{key}' is declared twice"));
        }
        if d.setting_type == PluginSettingType::List {
            if in_list {
                return Err(format!("list field '{key}' can't itself be a list"));
            }
            if d.secret {
                return Err(format!("list setting '{key}' can't be secret; mark its fields secret"));
            }
            if d.fields.is_empty() {
                return Err(format!("list setting '{key}' needs 'fields'"));
            }
            if d.fields.iter().any(|f| f.key == "id") {
                return Err(format!("list setting '{key}': 'id' is set by hnotes, not a field"));
            }
            validate_settings(&d.fields, true)?;
        } else if !d.fields.is_empty() {
            return Err(format!("setting '{key}' has 'fields' but isn't a list"));
        }
    }
    Ok(())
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
                "interface": 1,
                "endpoints": ["/hello"]
            },
            "client": {
                "slash_commands": [
                    {"id": "hello", "label": "Hello", "description": "Say hello", "endpoint": "/hello"}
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
    fn test_validate_manifest_refuses_client_js_but_loads_old_installs() {
        let mut json = valid_manifest_json();
        json["client"]["js"] = serde_json::json!("client.js");
        let err = validate_manifest(&json).unwrap_err();
        assert!(err.contains("no longer supported"), "{err}");
        let m = load_installed_manifest(&json).expect("an old install still loads");
        assert!(m.has_legacy_client_js());
        assert!(!validate_manifest(&valid_manifest_json()).unwrap().has_legacy_client_js());
    }

    #[test]
    fn test_client_declarations_must_name_declared_endpoints() {
        let mut json = valid_manifest_json();
        json["client"]["slash_commands"][0]["endpoint"] = serde_json::json!("/nope");
        assert!(validate_manifest(&json).unwrap_err().contains("isn't in 'server.endpoints'"));

        let mut json = valid_manifest_json();
        json["client"]["commands"] = serde_json::json!([{ "id": "go", "title": "Go", "endpoint": "/hello" }]);
        assert!(validate_manifest(&json).is_ok());
        json["client"]["commands"][0]["endpoint"] = serde_json::json!("/other");
        assert!(validate_manifest(&json).is_err());

        let mut json = valid_manifest_json();
        json["server"]["endpoints"] = serde_json::json!(["settings"]);
        json["client"] = serde_json::json!({});
        assert!(validate_manifest(&json).unwrap_err().contains("reserved"));
    }

    #[test]
    fn test_fences_and_views() {
        let with_fences = |fences: serde_json::Value| {
            let mut json = valid_manifest_json();
            json["client"]["fences"] = fences;
            validate_manifest(&json)
        };
        assert!(with_fences(serde_json::json!([{ "language": "chart2", "endpoint": "/hello" }])).is_ok());
        assert!(with_fences(serde_json::json!([{ "language": "cut-list", "view": "views/cut.html" }])).is_ok());
        // Built-in languages, both or neither of endpoint/view, duplicates, odd names.
        assert!(with_fences(serde_json::json!([{ "language": "Mermaid", "endpoint": "/hello" }])).is_err());
        assert!(with_fences(serde_json::json!([{ "language": "x", "endpoint": "/hello", "view": "a.html" }])).is_err());
        assert!(with_fences(serde_json::json!([{ "language": "x" }])).is_err());
        assert!(with_fences(serde_json::json!([
            { "language": "x", "view": "a.html" }, { "language": "X", "view": "b.html" }
        ])).is_err());
        assert!(with_fences(serde_json::json!([{ "language": "a b", "view": "a.html" }])).is_err());
        // A view is a relative .html path.
        assert!(with_fences(serde_json::json!([{ "language": "x", "view": "../a.html" }])).is_err());
        assert!(with_fences(serde_json::json!([{ "language": "x", "view": "a.js" }])).is_err());

        let mut json = valid_manifest_json();
        // File viewers: extensions are plain, not hnotes' own, not repeated.
        let with_viewers = |viewers: serde_json::Value| {
            let mut json = json.clone();
            json["client"] = serde_json::json!({ "viewers": viewers });
            validate_manifest(&json)
        };
        let ok = with_viewers(serde_json::json!([{ "extensions": ["STL", ".3mf"], "view": "views/model.html", "label": "3D model" }])).unwrap();
        let client = ok.client.unwrap();
        assert_eq!(client.viewer_extensions().collect::<Vec<_>>(), vec!["stl", "3mf"]);
        assert_eq!(client.view_paths(), vec!["views/model.html"]);
        assert!(with_viewers(serde_json::json!([{ "extensions": [], "view": "a.html" }])).is_err());
        assert!(with_viewers(serde_json::json!([{ "extensions": ["md"], "view": "a.html" }])).is_err());
        assert!(with_viewers(serde_json::json!([{ "extensions": ["PDF"], "view": "a.html" }])).is_err());
        assert!(with_viewers(serde_json::json!([{ "extensions": ["tar.gz"], "view": "a.html" }])).is_err());
        assert!(with_viewers(serde_json::json!([{ "extensions": ["stl"], "view": "a.js" }])).is_err());
        assert!(with_viewers(serde_json::json!([
            { "extensions": ["stl"], "view": "a.html" }, { "extensions": ["Stl"], "view": "b.html" }
        ])).is_err());

        json["client"]["settings_view"] = serde_json::json!("settings.html");
        json["client"]["fences"] = serde_json::json!([{ "language": "x", "view": "x.html" }]);
        let m = validate_manifest(&json).unwrap();
        assert_eq!(m.client.unwrap().view_paths(), vec!["settings.html", "x.html"]);
    }

    #[test]
    fn test_list_settings() {
        let with_settings = |settings: serde_json::Value| {
            let mut json = valid_manifest_json();
            json["settings"] = settings;
            validate_manifest(&json)
        };
        let printers = serde_json::json!([{ "key": "printers", "label": "Printers", "type": "list", "fields": [
            { "key": "name", "label": "Name", "type": "string", "required": true },
            { "key": "api_key", "label": "API key", "type": "string", "secret": true }
        ]}]);
        let m = with_settings(printers).unwrap();
        assert_eq!(m.settings[0].setting_type, PluginSettingType::List);
        assert_eq!(m.settings[0].fields.len(), 2);
        // No fields, nested lists, an `id` field, a secret list, fields on a non-list,
        // dotted or duplicate keys.
        let field = serde_json::json!({ "key": "a", "label": "A", "type": "string" });
        let list = |fields: serde_json::Value| serde_json::json!([{ "key": "l", "label": "L", "type": "list", "fields": fields }]);
        assert!(with_settings(list(serde_json::json!([]))).is_err());
        assert!(with_settings(list(serde_json::json!([{ "key": "n", "label": "N", "type": "list", "fields": [field] }]))).is_err());
        assert!(with_settings(list(serde_json::json!([{ "key": "id", "label": "Id", "type": "string" }]))).is_err());
        assert!(with_settings(serde_json::json!([{ "key": "l", "label": "L", "type": "list", "secret": true, "fields": [field] }])).is_err());
        assert!(with_settings(serde_json::json!([{ "key": "s", "label": "S", "type": "string", "fields": [field] }])).is_err());
        assert!(with_settings(serde_json::json!([{ "key": "a.b", "label": "S", "type": "string" }])).is_err());
        assert!(with_settings(serde_json::json!([field, field])).is_err());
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
        json["server"]["endpoints"] = serde_json::json!(["poll", "/hello"]);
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

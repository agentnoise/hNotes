use serde::{Deserialize, Serialize};

#[allow(dead_code)]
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
    HttpFetch,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginServerConfig {
    pub wasm: String,
    #[serde(default)]
    pub endpoints: Vec<String>,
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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum PluginStatus {
    Enabled,
    Disabled,
    Error(String),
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
}

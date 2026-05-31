use super::manifest::{
    validate_manifest, validate_plugin_id, InstalledPlugin, PluginManifest, PluginStatus,
};
use crate::storage::helpers::atomic_write_json;
use std::collections::HashMap;
use std::fs;
use std::io::{self, Read};
use std::path::Path;

pub const PLUGINS_DIR: &str = ".plugins";
pub const PLUGIN_MANIFEST_FILE: &str = "manifest.json";
const PLUGIN_SETTINGS_FILE: &str = "settings.json";
const PLUGIN_STATE_FILE: &str = "state.json";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct PluginState {
    enabled: bool,
}

pub fn list_plugins(root: &Path) -> io::Result<Vec<InstalledPlugin>> {
    let plugins_dir = root.join(PLUGINS_DIR);
    if !plugins_dir.exists() {
        return Ok(Vec::new());
    }

    let mut plugins = Vec::new();
    let entries = fs::read_dir(&plugins_dir)?;

    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let manifest_path = path.join(PLUGIN_MANIFEST_FILE);
        if !manifest_path.exists() {
            continue;
        }

        let manifest_data = fs::read_to_string(&manifest_path)?;
        let manifest_value: serde_json::Value = serde_json::from_str(&manifest_data)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;

        let manifest = match validate_manifest(&manifest_value) {
            Ok(m) => m,
            Err(e) => {
                tracing::warn!("Skipping plugin with invalid manifest: {}", e);
                continue;
            }
        };

        let state = load_plugin_state(&path);
        let status = if state.enabled {
            PluginStatus::Enabled
        } else {
            PluginStatus::Disabled
        };

        plugins.push(InstalledPlugin {
            manifest,
            enabled: state.enabled,
            status,
        });
    }

    plugins.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
    Ok(plugins)
}

pub fn get_plugin(root: &Path, plugin_id: &str) -> io::Result<Option<InstalledPlugin>> {
    validate_plugin_id(plugin_id).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;

    let plugin_dir = root.join(PLUGINS_DIR).join(plugin_id);
    if !plugin_dir.exists() {
        return Ok(None);
    }

    let manifest_path = plugin_dir.join(PLUGIN_MANIFEST_FILE);
    if !manifest_path.exists() {
        return Ok(None);
    }

    let manifest_data = fs::read_to_string(&manifest_path)?;
    let manifest_value: serde_json::Value = serde_json::from_str(&manifest_data)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;

    let manifest = validate_manifest(&manifest_value)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;

    let state = load_plugin_state(&plugin_dir);
    let status = if state.enabled {
        PluginStatus::Enabled
    } else {
        PluginStatus::Disabled
    };

    Ok(Some(InstalledPlugin {
        manifest,
        enabled: state.enabled,
        status,
    }))
}

pub fn install_plugin(root: &Path, zip_bytes: &[u8]) -> io::Result<InstalledPlugin> {
    let reader = std::io::Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(reader)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("Invalid ZIP: {}", e)))?;

    let mut manifest_json: Option<serde_json::Value> = None;
    let mut plugin_id: Option<String> = None;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| {
            io::Error::new(io::ErrorKind::InvalidData, format!("ZIP read error: {}", e))
        })?;

        let name = file.name().to_string();
        if name == PLUGIN_MANIFEST_FILE || name.ends_with(&format!("/{}", PLUGIN_MANIFEST_FILE)) {
            let mut contents = String::new();
            file.read_to_string(&mut contents)?;
            let value: serde_json::Value = serde_json::from_str(&contents).map_err(|e| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("Invalid manifest JSON: {}", e),
                )
            })?;
            let m = validate_manifest(&value)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
            plugin_id = Some(m.id.clone());
            manifest_json = Some(value);
            break;
        }
    }

    let id = plugin_id.ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidData, "No manifest.json found in ZIP")
    })?;

    let plugin_dir = root.join(PLUGINS_DIR).join(&id);
    if plugin_dir.exists() {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("Plugin '{}' is already installed", id),
        ));
    }

    fs::create_dir_all(&plugin_dir)?;

    let reader2 = std::io::Cursor::new(zip_bytes);
    let mut archive2 = zip::ZipArchive::new(reader2)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("Invalid ZIP: {}", e)))?;

    for i in 0..archive2.len() {
        let mut file = archive2.by_index(i).map_err(|e| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("ZIP extraction error: {}", e),
            )
        })?;

        let outpath = match file.enclosed_name() {
            Some(path) => path.to_owned(),
            None => continue,
        };

        if outpath.as_os_str().is_empty() {
            continue;
        }

        let stripped = outpath.strip_prefix("").unwrap_or(&outpath);
        let full_path = plugin_dir.join(stripped);

        if file.is_dir() {
            fs::create_dir_all(&full_path)?;
        } else {
            if let Some(parent) = full_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut outfile = fs::File::create(&full_path)?;
            io::copy(&mut file, &mut outfile)?;
        }
    }

    let manifest = manifest_json.unwrap();
    let manifest_data: PluginManifest = serde_json::from_value(manifest).map_err(|e| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Manifest parse error: {}", e),
        )
    })?;

    let state = PluginState { enabled: false };
    save_plugin_state(&plugin_dir, &state)?;

    Ok(InstalledPlugin {
        manifest: manifest_data,
        enabled: false,
        status: PluginStatus::Disabled,
    })
}

pub fn remove_plugin(root: &Path, plugin_id: &str) -> io::Result<()> {
    validate_plugin_id(plugin_id).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;

    let plugin_dir = root.join(PLUGINS_DIR).join(plugin_id);
    if !plugin_dir.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Plugin '{}' not found", plugin_id),
        ));
    }

    fs::remove_dir_all(&plugin_dir)
}

pub fn set_plugin_enabled(
    root: &Path,
    plugin_id: &str,
    enabled: bool,
) -> io::Result<InstalledPlugin> {
    validate_plugin_id(plugin_id).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;

    let plugin_dir = root.join(PLUGINS_DIR).join(plugin_id);
    if !plugin_dir.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Plugin '{}' not found", plugin_id),
        ));
    }

    let state = PluginState { enabled };
    save_plugin_state(&plugin_dir, &state)?;

    let mut plugin = get_plugin(root, plugin_id)?.ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            format!("Plugin '{}' not found", plugin_id),
        )
    })?;

    plugin.enabled = enabled;
    plugin.status = if enabled {
        PluginStatus::Enabled
    } else {
        PluginStatus::Disabled
    };

    Ok(plugin)
}

pub fn load_plugin_settings(root: &Path, plugin_id: &str) -> io::Result<HashMap<String, String>> {
    validate_plugin_id(plugin_id).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;

    let settings_path = root
        .join(PLUGINS_DIR)
        .join(plugin_id)
        .join(PLUGIN_SETTINGS_FILE);
    if !settings_path.exists() {
        return Ok(HashMap::new());
    }

    let data = fs::read_to_string(&settings_path)?;
    let settings: HashMap<String, String> = serde_json::from_str(&data).map_err(|e| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Invalid settings JSON: {}", e),
        )
    })?;
    Ok(settings)
}

pub fn save_plugin_settings(
    root: &Path,
    plugin_id: &str,
    settings: &HashMap<String, String>,
) -> io::Result<()> {
    validate_plugin_id(plugin_id).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;

    let plugin_dir = root.join(PLUGINS_DIR).join(plugin_id);
    if !plugin_dir.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Plugin '{}' not found", plugin_id),
        ));
    }

    let settings_path = plugin_dir.join(PLUGIN_SETTINGS_FILE);
    atomic_write_json(&settings_path, settings)
}

#[allow(dead_code)]
pub fn get_plugin_wasm_bytes(root: &Path, plugin_id: &str) -> io::Result<Vec<u8>> {
    let plugin = get_plugin(root, plugin_id)?.ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            format!("Plugin '{}' not found", plugin_id),
        )
    })?;

    let wasm_path = plugin.manifest.server.map(|s| s.wasm).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            "Plugin has no server WASM config",
        )
    })?;

    let full_path = root.join(PLUGINS_DIR).join(plugin_id).join(&wasm_path);
    fs::read(&full_path)
}

#[allow(dead_code)]
pub fn get_plugin_client_js_path(root: &Path, plugin_id: &str) -> io::Result<String> {
    let plugin = get_plugin(root, plugin_id)?.ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            format!("Plugin '{}' not found", plugin_id),
        )
    })?;

    plugin
        .manifest
        .client
        .map(|c| c.js)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Plugin has no client JS config"))
}

fn load_plugin_state(plugin_dir: &Path) -> PluginState {
    let state_path = plugin_dir.join(PLUGIN_STATE_FILE);
    if !state_path.exists() {
        return PluginState { enabled: false };
    }

    match fs::read_to_string(&state_path)
        .ok()
        .and_then(|data| serde_json::from_str::<PluginState>(&data).ok())
    {
        Some(state) => state,
        None => PluginState { enabled: false },
    }
}

fn save_plugin_state(plugin_dir: &Path, state: &PluginState) -> io::Result<()> {
    let state_path = plugin_dir.join(PLUGIN_STATE_FILE);
    atomic_write_json(&state_path, state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::TempDir;

    fn create_test_manifest_json(id: &str, name: &str, version: &str) -> Vec<u8> {
        format!(
            r#"{{
            "id": "{}",
            "name": "{}",
            "version": "{}",
            "description": "Test plugin"
        }}"#,
            id, name, version
        )
        .into_bytes()
    }

    fn create_test_zip(id: &str) -> Vec<u8> {
        let manifest = serde_json::json!({
            "id": id,
            "name": "Test Plugin",
            "version": "1.0.0",
            "description": "A test plugin"
        });

        let manifest_json = serde_json::to_string_pretty(&manifest).unwrap();

        let buf = std::io::Cursor::new(Vec::new());
        let mut writer = zip::ZipWriter::new(buf);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        writer.start_file("manifest.json", options).unwrap();
        writer.write_all(manifest_json.as_bytes()).unwrap();
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn test_list_plugins_empty() {
        let dir = TempDir::new().unwrap();
        let plugins = list_plugins(dir.path()).unwrap();
        assert!(plugins.is_empty());
    }

    #[test]
    fn test_install_and_list_plugin() {
        let dir = TempDir::new().unwrap();
        let zip_bytes = create_test_zip("test-plugin");

        let installed = install_plugin(dir.path(), &zip_bytes).unwrap();
        assert_eq!(installed.manifest.id, "test-plugin");
        assert!(!installed.enabled);

        let plugins = list_plugins(dir.path()).unwrap();
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].manifest.id, "test-plugin");
    }

    #[test]
    fn test_install_plugin_duplicate() {
        let dir = TempDir::new().unwrap();
        let zip_bytes = create_test_zip("test-plugin");

        install_plugin(dir.path(), &zip_bytes).unwrap();
        let result = install_plugin(dir.path(), &zip_bytes);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    }

    #[test]
    fn test_remove_plugin() {
        let dir = TempDir::new().unwrap();
        let zip_bytes = create_test_zip("test-plugin");

        install_plugin(dir.path(), &zip_bytes).unwrap();
        remove_plugin(dir.path(), "test-plugin").unwrap();

        let plugins = list_plugins(dir.path()).unwrap();
        assert!(plugins.is_empty());
    }

    #[test]
    fn test_remove_nonexistent_plugin() {
        let dir = TempDir::new().unwrap();
        let result = remove_plugin(dir.path(), "nonexistent");
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn test_set_plugin_enabled() {
        let dir = TempDir::new().unwrap();
        let zip_bytes = create_test_zip("test-plugin");

        install_plugin(dir.path(), &zip_bytes).unwrap();

        let plugin = set_plugin_enabled(dir.path(), "test-plugin", true).unwrap();
        assert!(plugin.enabled);
        assert_eq!(plugin.status, PluginStatus::Enabled);

        let plugin = set_plugin_enabled(dir.path(), "test-plugin", false).unwrap();
        assert!(!plugin.enabled);
        assert_eq!(plugin.status, PluginStatus::Disabled);
    }

    #[test]
    fn test_plugin_settings_crud() {
        let dir = TempDir::new().unwrap();
        let zip_bytes = create_test_zip("test-plugin");
        install_plugin(dir.path(), &zip_bytes).unwrap();

        let settings = HashMap::new();
        let result = save_plugin_settings(dir.path(), "test-plugin", &settings);
        assert!(result.is_ok());

        let loaded = load_plugin_settings(dir.path(), "test-plugin").unwrap();
        assert!(loaded.is_empty());

        let mut settings = HashMap::new();
        settings.insert("api_url".to_string(), "https://example.com".to_string());
        save_plugin_settings(dir.path(), "test-plugin", &settings).unwrap();

        let loaded = load_plugin_settings(dir.path(), "test-plugin").unwrap();
        assert_eq!(
            loaded.get("api_url"),
            Some(&"https://example.com".to_string())
        );
    }

    #[test]
    fn test_get_plugin() {
        let dir = TempDir::new().unwrap();
        let zip_bytes = create_test_zip("test-plugin");
        install_plugin(dir.path(), &zip_bytes).unwrap();

        let plugin = get_plugin(dir.path(), "test-plugin").unwrap().unwrap();
        assert_eq!(plugin.manifest.id, "test-plugin");
        assert!(!plugin.enabled);

        let none = get_plugin(dir.path(), "nonexistent").unwrap();
        assert!(none.is_none());
    }

    #[test]
    fn test_get_plugin_invalid_id() {
        let dir = TempDir::new().unwrap();
        let result = get_plugin(dir.path(), "bad id!");
        assert!(result.is_err());
    }

    /// Smoke test: the moonraker-sync-plugin zip built in §40E installs
    /// cleanly via the standard install_plugin path. Skipped if the zip
    /// hasn't been built yet (running `python3 build.py` in the plugin dir
    /// produces it).
    #[test]
    fn test_install_moonraker_sync_zip() {
        let zip_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("moonraker-sync-plugin")
            .join("moonraker-sync.zip");
        if !zip_path.exists() {
            eprintln!("skipping: build moonraker-sync.zip first with `python3 moonraker-sync-plugin/build.py`");
            return;
        }
        let zip_bytes = std::fs::read(&zip_path).expect("read moonraker zip");
        let dir = TempDir::new().unwrap();
        let installed = install_plugin(dir.path(), &zip_bytes).expect("install");
        assert_eq!(installed.manifest.id, "moonraker-sync");
        assert_eq!(installed.manifest.name, "Moonraker Print Sync");

        // Permissions include the two §39A additions and the WriteDatabases gate.
        let perms = &installed.manifest.permissions;
        assert!(perms.contains(&crate::plugins::PluginPermission::LocalHttpFetch));
        assert!(perms.contains(&crate::plugins::PluginPermission::WriteDatabases));
        assert!(perms.contains(&crate::plugins::PluginPermission::HttpFetch));

        // Schedule field round-trips with the configured interval/endpoint.
        let server = installed.manifest.server.as_ref().expect("server config");
        let sched = server.schedule.as_ref().expect("schedule");
        assert_eq!(sched.every_seconds, 60);
        assert_eq!(sched.endpoint, "poll");
        assert!(server.endpoints.contains(&"poll".to_string()));
    }
}

//! §79 Per-workspace plugins.
//!
//! A plugin is *installed* once per server (`<data>/.plugins/<id>/`) but
//! *enabled and configured per workspace*:
//!
//! - `<root>/.hnotes/config/plugins.json` — `{ "<id>": { "enabled": bool,
//!   "settings": { key: value } } }`. A workspace config document, so it is
//!   tracked in git and travels with the workspace. Holds no secrets.
//! - Secrets (manifest settings marked `"secret": true`, plus `<key>:<suffix>`
//!   items of them) live on the server in `<data>/.plugin-secrets.json`, keyed
//!   by workspace root and plugin id, encrypted with a random key kept in
//!   `<data>/.plugin-secrets.key` (owner-only). Not tied to the login PIN, so
//!   scheduled plugins keep their secrets across restarts. The API never sends
//!   a secret back; it reports which ones are set.
//! - [`effective_settings`] is what a plugin sees for a workspace: manifest
//!   defaults, then the workspace's settings, then its secrets.
//! - [`migrate_legacy`] moves the old server-wide `settings.json` /
//!   `state.json` of each installed plugin into workspaces, once.

use std::collections::{BTreeMap, HashMap};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::manifest::{PluginManifest, PluginSettingType};
use crate::security::secret::{self, EncryptedSecret};

/// Workspace config document name (`<root>/.hnotes/config/plugins.json`).
pub const CONFIG_NAME: &str = "plugins";
const SECRETS_FILE: &str = ".plugin-secrets.json";
const KEY_FILE: &str = ".plugin-secrets.key";

/// One plugin's state in one workspace.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct WorkspacePlugin {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub settings: BTreeMap<String, String>,
}

pub type WorkspacePlugins = BTreeMap<String, WorkspacePlugin>;

/// Serialises read-modify-write of `plugins.json` and the secrets file.
static LOCK: Mutex<()> = Mutex::new(());

fn config_path(root: &Path) -> PathBuf {
    crate::storage::workspace_config::config_dir(root).join(format!("{CONFIG_NAME}.json"))
}

/// The workspace's plugin config (empty if absent or unreadable).
pub fn load(root: &Path) -> WorkspacePlugins {
    std::fs::read_to_string(config_path(root))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save(root: &Path, all: &WorkspacePlugins) -> io::Result<()> {
    let value = serde_json::to_value(all).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    crate::storage::workspace_config::write(root, CONFIG_NAME, &value)
}

/// Whether `plugin_id` is enabled in the workspace at `root`.
pub fn is_enabled(root: &Path, plugin_id: &str) -> bool {
    load(root).get(plugin_id).is_some_and(|p| p.enabled)
}

pub fn set_enabled(root: &Path, plugin_id: &str, enabled: bool) -> io::Result<()> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load(root);
    if all.get(plugin_id).is_some_and(|p| p.enabled == enabled) {
        return Ok(());
    }
    all.entry(plugin_id.to_string()).or_default().enabled = enabled;
    save(root, &all)
}

/// The workspace's (non-secret) settings for a plugin.
pub fn settings(root: &Path, plugin_id: &str) -> BTreeMap<String, String> {
    load(root).remove(plugin_id).map(|p| p.settings).unwrap_or_default()
}

/// Whether `key` belongs to a secret setting of `manifest`: the key itself,
/// a `<key>:<suffix>` item of it, or (§81) `<list>.<field>:<item id>` for a
/// secret field of a list setting.
pub fn is_secret_key(manifest: &PluginManifest, key: &str) -> bool {
    let base = key.split_once(':').map_or(key, |(b, _)| b);
    if let Some((list, field)) = base.split_once('.') {
        return key.contains(':') && list_secret_fields(manifest, list).any(|f| f == field);
    }
    manifest.settings.iter().any(|d| d.secret && d.key == base)
}

/// The secret field names of the list setting `list` (none if it isn't one).
fn list_secret_fields<'a>(manifest: &'a PluginManifest, list: &'a str) -> impl Iterator<Item = &'a str> {
    manifest
        .settings
        .iter()
        .filter(move |d| d.setting_type == PluginSettingType::List && d.key == list)
        .flat_map(|d| d.fields.iter().filter(|f| f.secret).map(|f| f.key.as_str()))
}

/// The items of a list setting's stored value (a JSON array of objects).
fn list_items(value: &str) -> Option<Vec<serde_json::Map<String, serde_json::Value>>> {
    let items: Vec<serde_json::Value> = serde_json::from_str(value).ok()?;
    items
        .into_iter()
        .map(|v| match v {
            serde_json::Value::Object(m) => Some(m),
            _ => None,
        })
        .collect()
}

fn item_id(item: &serde_json::Map<String, serde_json::Value>) -> Option<&str> {
    item.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty())
}

/// Check the value of each list setting: a JSON array of objects, each with a
/// unique `id`, and no secret field in it (secret fields go to the store).
fn check_lists(manifest: &PluginManifest, values: &HashMap<String, String>) -> io::Result<()> {
    let bad = |msg: String| io::Error::new(io::ErrorKind::InvalidInput, msg);
    for d in manifest.settings.iter().filter(|d| d.setting_type == PluginSettingType::List) {
        let Some(v) = values.get(&d.key) else { continue };
        let items = list_items(v).ok_or_else(|| bad(format!("'{}' must be a JSON list of items", d.key)))?;
        let mut ids = std::collections::HashSet::new();
        for item in &items {
            let id = item_id(item).ok_or_else(|| bad(format!("every item of '{}' needs an 'id'", d.key)))?;
            if id.contains(':') || !ids.insert(id) {
                return Err(bad(format!("item ids of '{}' must be unique and contain no ':'", d.key)));
            }
            if let Some(f) = d.fields.iter().find(|f| f.secret && item.contains_key(&f.key)) {
                return Err(bad(format!("'{}.{}' is secret; send it under `secrets`", d.key, f.key)));
            }
        }
    }
    Ok(())
}

/// Secrets of list items that are no longer in the list (after `values` is
/// saved): `<list>.<field>:<id>` keys whose `<id>` is gone. Removed by the
/// settings handler so a deleted printer's key doesn't linger.
pub fn orphaned_list_secrets(
    manifest: &PluginManifest,
    values: &HashMap<String, String>,
    secret_keys: &[String],
) -> Vec<String> {
    secret_keys
        .iter()
        .filter(|k| {
            let Some((base, id)) = k.split_once(':') else { return false };
            let Some((list, _)) = base.split_once('.') else { return false };
            if !is_secret_key(manifest, k) {
                return false;
            }
            let ids = values.get(list).and_then(|v| list_items(v)).unwrap_or_default();
            !ids.iter().any(|item| item_id(item) == Some(id))
        })
        .cloned()
        .collect()
}

/// Replace a plugin's workspace settings. Secret keys are refused here; they
/// go through [`SecretStore::set`].
pub fn save_settings(
    root: &Path,
    manifest: &PluginManifest,
    values: &HashMap<String, String>,
) -> io::Result<()> {
    if let Some(k) = values.keys().find(|k| is_secret_key(manifest, k)) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("'{k}' is a secret setting; send it under `secrets`"),
        ));
    }
    check_lists(manifest, values)?;
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load(root);
    let entry = all.entry(manifest.id.clone()).or_default();
    entry.settings = values.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    save(root, &all)
}

// ── Secrets ──────────────────────────────────────────────────────────────

#[derive(Debug, Default, Serialize, Deserialize)]
struct SecretsOnDisk {
    /// root → plugin id → key → encrypted value.
    #[serde(default)]
    entries: BTreeMap<String, BTreeMap<String, BTreeMap<String, EncryptedSecret>>>,
}

/// Plugin secrets on the server. Cheap to construct; every call reads the file.
#[derive(Debug, Clone)]
pub struct SecretStore {
    data_dir: PathBuf,
}

fn root_key(root: &Path) -> String {
    crate::storage::path_util::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()).to_string_lossy().into_owned()
}

impl SecretStore {
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self { data_dir: data_dir.into() }
    }

    fn file(&self) -> PathBuf {
        self.data_dir.join(SECRETS_FILE)
    }

    fn read(&self) -> SecretsOnDisk {
        std::fs::read_to_string(self.file())
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn write(&self, d: &SecretsOnDisk) -> io::Result<()> {
        let json = serde_json::to_vec_pretty(d).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        crate::storage::helpers::atomic_write_bytes(&self.file(), &json)?;
        restrict(&self.file());
        Ok(())
    }

    /// The encryption key, created (owner-only) on first use.
    fn key(&self, create: bool) -> io::Result<Option<[u8; 32]>> {
        let path = self.data_dir.join(KEY_FILE);
        match std::fs::read(&path) {
            Ok(b) if b.len() == 32 => return Ok(Some(b.try_into().expect("32 bytes"))),
            Ok(_) => return Err(io::Error::new(io::ErrorKind::InvalidData, "plugin secret key file is corrupt")),
            Err(e) if e.kind() == io::ErrorKind::NotFound && !create => return Ok(None),
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            Err(_) => {}
        }
        let mut key = [0u8; 32];
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut key)
            .map_err(|_| io::Error::other("rng"))?;
        std::fs::create_dir_all(&self.data_dir)?;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        match opts.open(&path) {
            Ok(mut f) => {
                f.write_all(&key)?;
                f.sync_all()?;
                Ok(Some(key))
            }
            // Another call created it first: use theirs.
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => self.key(false),
            Err(e) => Err(e),
        }
    }

    /// Set (`Some`) or clear (`None`) one secret.
    pub fn set(&self, root: &Path, plugin_id: &str, key: &str, value: Option<&str>) -> io::Result<()> {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut d = self.read();
        let rk = root_key(root);
        match value {
            Some(v) => {
                let k = self.key(true)?.expect("created");
                let enc = secret::encrypt_with_key(&k, v.as_bytes(), &[0u8; 16])?;
                d.entries.entry(rk).or_default().entry(plugin_id.to_string()).or_default().insert(key.to_string(), enc);
            }
            None => {
                if let Some(p) = d.entries.get_mut(&rk).and_then(|m| m.get_mut(plugin_id)) {
                    p.remove(key);
                }
            }
        }
        self.write(&d)
    }

    /// Names of the secrets set for a plugin in a workspace.
    pub fn keys_set(&self, root: &Path, plugin_id: &str) -> Vec<String> {
        self.read()
            .entries
            .get(&root_key(root))
            .and_then(|m| m.get(plugin_id))
            .map(|p| p.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// Decrypted secrets for a plugin in a workspace. Undecryptable entries are
    /// skipped (and logged).
    pub fn get_all(&self, root: &Path, plugin_id: &str) -> BTreeMap<String, String> {
        let d = self.read();
        let Some(p) = d.entries.get(&root_key(root)).and_then(|m| m.get(plugin_id)) else {
            return BTreeMap::new();
        };
        let key = match self.key(false) {
            Ok(Some(k)) => k,
            _ => return BTreeMap::new(),
        };
        p.iter()
            .filter_map(|(k, enc)| match secret::decrypt_with_key(&key, enc) {
                Ok(b) => String::from_utf8(b).ok().map(|v| (k.clone(), v)),
                Err(e) => {
                    tracing::warn!(plugin = plugin_id, key = %k, error = %e, "plugin secret could not be decrypted");
                    None
                }
            })
            .collect()
    }

    /// Drop a plugin's secrets in every workspace (on uninstall).
    pub fn remove_plugin(&self, plugin_id: &str) -> io::Result<()> {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut d = self.read();
        let mut changed = false;
        for m in d.entries.values_mut() {
            changed |= m.remove(plugin_id).is_some();
        }
        if changed {
            self.write(&d)
        } else {
            Ok(())
        }
    }
}

fn restrict(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    let _ = path;
}

/// What the plugin sees for this workspace: manifest defaults, the
/// workspace's settings, then its secrets.
pub fn effective_settings(
    secrets: &SecretStore,
    root: &Path,
    manifest: &PluginManifest,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for d in &manifest.settings {
        if let Some(v) = &d.default {
            out.insert(d.key.clone(), v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string()));
        }
    }
    out.extend(settings(root, &manifest.id));
    let mut secret_values = secrets.get_all(root, &manifest.id);
    // §81: a list item's secret fields are merged into the item.
    for d in manifest.settings.iter().filter(|d| d.setting_type == PluginSettingType::List) {
        let Some(mut items) = out.get(&d.key).and_then(|v| list_items(v)) else { continue };
        for item in &mut items {
            let Some(id) = item_id(item).map(str::to_string) else { continue };
            for f in d.fields.iter().filter(|f| f.secret) {
                if let Some(v) = secret_values.remove(&format!("{}.{}:{id}", d.key, f.key)) {
                    item.insert(f.key.clone(), serde_json::Value::String(v));
                }
            }
        }
        out.insert(d.key.clone(), serde_json::Value::from(items).to_string());
    }
    secret_values.retain(|k, _| !k.split_once(':').is_some_and(|(b, _)| b.contains('.')));
    out.extend(secret_values);
    out
}

// ── Migration from server-wide settings ──────────────────────────────────

const LEGACY_SETTINGS: &str = "settings.json";
const LEGACY_STATE: &str = "state.json";
const LEGACY_ROOT_KEY: &str = "workspace_root";

/// Move each installed plugin's old server-wide `settings.json` and
/// `state.json` into workspaces: into the workspace its `workspace_root`
/// setting named, else into every workspace in `roots`. A workspace that
/// already has an entry for the plugin is left alone. The old files are
/// renamed `*.migrated`. Returns how many plugins were migrated.
pub fn migrate_legacy(data_dir: &Path, roots: &[PathBuf]) -> usize {
    let Ok(installed) = super::storage::list_plugins(data_dir) else { return 0 };
    let secrets = SecretStore::new(data_dir);
    let mut migrated = 0;
    for plugin in installed {
        let dir = data_dir.join(super::storage::PLUGINS_DIR).join(&plugin.manifest.id);
        let (sp, stp) = (dir.join(LEGACY_SETTINGS), dir.join(LEGACY_STATE));
        if !sp.exists() && !stp.exists() {
            continue;
        }
        let mut settings: HashMap<String, String> = std::fs::read_to_string(&sp)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let enabled = plugin.enabled; // read from the legacy state.json
        let targets: Vec<PathBuf> = match settings.remove(LEGACY_ROOT_KEY).filter(|s| !s.trim().is_empty()) {
            Some(r) if Path::new(&r).is_dir() => vec![PathBuf::from(r)],
            _ => roots.iter().filter(|r| r.is_dir()).cloned().collect(),
        };
        let (secret, plain): (HashMap<_, _>, HashMap<_, _>) =
            settings.into_iter().partition(|(k, _)| is_secret_key(&plugin.manifest, k));
        let mut ok = true;
        for root in &targets {
            if load(root).contains_key(&plugin.manifest.id) {
                continue;
            }
            let r = save_settings(root, &plugin.manifest, &plain)
                .and_then(|_| set_enabled(root, &plugin.manifest.id, enabled))
                .and_then(|_| {
                    secret.iter().try_for_each(|(k, v)| secrets.set(root, &plugin.manifest.id, k, Some(v)))
                });
            if let Err(e) = r {
                ok = false;
                tracing::warn!(plugin = %plugin.manifest.id, root = %root.display(), error = %e, "§79 plugin settings migration failed");
            }
        }
        if ok {
            for p in [sp, stp] {
                if p.exists() {
                    let mut to = p.clone().into_os_string();
                    to.push(".migrated");
                    let _ = std::fs::rename(&p, PathBuf::from(to));
                }
            }
            migrated += 1;
        }
    }
    migrated
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::manifest::{PluginSettingDef, PluginSettingType};

    fn manifest() -> PluginManifest {
        let mut m: PluginManifest = serde_json::from_value(serde_json::json!({
            "id": "printer-sync", "name": "Printer sync", "version": "1.0.0",
            "description": "", "permissions": []
        }))
        .unwrap();
        let def = |key: &str, secret: bool, default: Option<&str>| PluginSettingDef {
            key: key.into(),
            label: key.into(),
            setting_type: PluginSettingType::String,
            required: false,
            default: default.map(|d| serde_json::json!(d)),
            options: vec![],
            secret,
            fields: vec![],
        };
        m.settings = vec![def("db_path", false, Some("prints")), def("api_key", true, None)];
        m
    }

    #[test]
    fn workspaces_keep_their_own_enabled_flag_and_settings() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let m = manifest();
        set_enabled(a.path(), &m.id, true).unwrap();
        save_settings(a.path(), &m, &HashMap::from([("db_path".into(), "a-prints".into())])).unwrap();
        assert!(is_enabled(a.path(), &m.id));
        assert!(!is_enabled(b.path(), &m.id));
        assert_eq!(settings(a.path(), &m.id)["db_path"], "a-prints");
        assert!(settings(b.path(), &m.id).is_empty());
        // Stored as a workspace config document.
        let doc = std::fs::read_to_string(a.path().join(".hnotes/config/plugins.json")).unwrap();
        assert!(doc.contains("a-prints"));
    }

    #[test]
    fn secrets_stay_out_of_the_workspace_and_merge_into_effective_settings() {
        let (data, ws) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let m = manifest();
        let s = SecretStore::new(data.path());
        // Secret keys are refused as plain settings.
        assert!(save_settings(ws.path(), &m, &HashMap::from([("api_key".into(), "x".into())])).is_err());
        assert!(is_secret_key(&m, "api_key:printer-2"));
        s.set(ws.path(), &m.id, "api_key", Some("tok-1")).unwrap();
        s.set(ws.path(), &m.id, "api_key:printer-2", Some("tok-2")).unwrap();
        assert_eq!(s.keys_set(ws.path(), &m.id), vec!["api_key", "api_key:printer-2"]);
        let eff = effective_settings(&s, ws.path(), &m);
        assert_eq!(eff["db_path"], "prints"); // manifest default
        assert_eq!(eff["api_key"], "tok-1");
        assert_eq!(eff["api_key:printer-2"], "tok-2");
        // Encrypted at rest, and nothing secret in the workspace.
        let raw = std::fs::read_to_string(data.path().join(SECRETS_FILE)).unwrap();
        assert!(!raw.contains("tok-1"));
        assert!(!ws.path().join(".hnotes/config/plugins.json").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(data.path().join(KEY_FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        s.set(ws.path(), &m.id, "api_key", None).unwrap();
        assert_eq!(s.keys_set(ws.path(), &m.id), vec!["api_key:printer-2"]);
        s.remove_plugin(&m.id).unwrap();
        assert!(s.keys_set(ws.path(), &m.id).is_empty());
    }

    #[test]
    fn list_settings_keep_item_secrets_on_the_server_and_merge_them_back() {
        let (data, ws) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut m = manifest();
        m.settings.push(
            serde_json::from_value(serde_json::json!({
                "key": "printers", "label": "Printers", "type": "list",
                "fields": [
                    { "key": "name", "label": "Name", "type": "string" },
                    { "key": "api_key", "label": "API key", "type": "string", "secret": true }
                ]
            }))
            .unwrap(),
        );
        let s = SecretStore::new(data.path());
        assert!(is_secret_key(&m, "printers.api_key:p1"));
        assert!(!is_secret_key(&m, "printers.name:p1"));
        assert!(!is_secret_key(&m, "printers.api_key"));

        let list = |v: serde_json::Value| HashMap::from([("printers".to_string(), v.to_string())]);
        // A secret field inside the stored list, a missing id, or a non-list is refused.
        assert!(save_settings(ws.path(), &m, &list(serde_json::json!([{ "id": "p1", "api_key": "x" }]))).is_err());
        assert!(save_settings(ws.path(), &m, &list(serde_json::json!([{ "name": "Voron" }]))).is_err());
        assert!(save_settings(ws.path(), &m, &list(serde_json::json!({ "id": "p1" }))).is_err());

        let two = list(serde_json::json!([{ "id": "p1", "name": "Voron" }, { "id": "p2", "name": "Prusa" }]));
        save_settings(ws.path(), &m, &two).unwrap();
        s.set(ws.path(), &m.id, "printers.api_key:p1", Some("key-1")).unwrap();
        let eff = effective_settings(&s, ws.path(), &m);
        let items: serde_json::Value = serde_json::from_str(&eff["printers"]).unwrap();
        assert_eq!(items[0]["api_key"], "key-1");
        assert!(items[1].get("api_key").is_none());
        assert!(!eff.contains_key("printers.api_key:p1"));
        assert!(!std::fs::read_to_string(ws.path().join(".hnotes/config/plugins.json")).unwrap().contains("key-1"));

        // Removing p1 from the list orphans its key.
        let one = list(serde_json::json!([{ "id": "p2", "name": "Prusa" }]));
        assert_eq!(orphaned_list_secrets(&m, &one, &s.keys_set(ws.path(), &m.id)), vec!["printers.api_key:p1"]);
        assert!(orphaned_list_secrets(&m, &two, &s.keys_set(ws.path(), &m.id)).is_empty());
    }

    fn install_legacy(data: &Path, settings: &str, enabled: bool) {
        let dir = data.join(".plugins/printer-sync");
        std::fs::create_dir_all(&dir).unwrap();
        let mut m = serde_json::to_value(manifest()).unwrap();
        m["settings"][1]["secret"] = serde_json::json!(true);
        std::fs::write(dir.join("manifest.json"), m.to_string()).unwrap();
        std::fs::write(dir.join("settings.json"), settings).unwrap();
        std::fs::write(dir.join("state.json"), format!(r#"{{"enabled":{enabled}}}"#)).unwrap();
    }

    #[test]
    fn legacy_settings_move_to_the_named_workspace() {
        let (data, a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let legacy = serde_json::json!({"workspace_root": a.path(), "db_path": "old", "api_key": "k"}).to_string();
        install_legacy(data.path(), &legacy, true);
        assert_eq!(migrate_legacy(data.path(), &[a.path().into(), b.path().into()]), 1);
        assert!(is_enabled(a.path(), "printer-sync"));
        assert!(!is_enabled(b.path(), "printer-sync"));
        let s = settings(a.path(), "printer-sync");
        assert_eq!(s.get("db_path").map(String::as_str), Some("old"));
        assert!(!s.contains_key("workspace_root") && !s.contains_key("api_key"));
        assert_eq!(SecretStore::new(data.path()).get_all(a.path(), "printer-sync")["api_key"], "k");
        assert!(data.path().join(".plugins/printer-sync/settings.json.migrated").exists());
        // Runs once.
        assert_eq!(migrate_legacy(data.path(), &[a.path().into()]), 0);
    }

    #[test]
    fn legacy_settings_without_a_root_go_to_every_workspace() {
        let (data, a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        install_legacy(data.path(), r#"{"db_path":"x"}"#, true);
        // b already has its own entry: left alone.
        set_enabled(b.path(), "printer-sync", false).unwrap();
        migrate_legacy(data.path(), &[a.path().into(), b.path().into()]);
        assert!(is_enabled(a.path(), "printer-sync"));
        assert!(!is_enabled(b.path(), "printer-sync"));
        assert!(settings(b.path(), "printer-sync").is_empty());
    }
}

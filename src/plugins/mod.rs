pub mod host_v1;
pub mod check;
pub mod http;
pub mod manifest;
pub mod registry;
pub mod runtime;
pub mod storage;
pub mod workspace;

// Public surface of the plugins subsystem. Only items used outside the
// plugins module are re-exported; the runtime-internal types
// (PluginManifest, HostState, RuntimeError, PluginPermission,
// PluginSettingType, PluginStatus, validate_manifest) stay reachable
// via their submodule path when callers want them, but no longer
// re-pollute the `plugins::` namespace with names nothing in the
// codebase uses.
pub use manifest::{
    validate_plugin_id, InstalledPlugin, PluginClientConfig, PluginServerConfig,
    PluginSettingDef,
};
// PluginPermission is used by the API layer (§69 use_ai wires the AI bridge
// only when the manifest holds the permission).
pub use manifest::PluginPermission;
pub use runtime::PluginRuntime;
pub use storage::{
    get_plugin, get_plugin_wasm_bytes, list_plugins, remove_plugin, PLUGINS_DIR,
};

/// File extensions (lower case, no dot) that plugins enabled in the
/// workspace at `root` open with a viewer: the file tree lists these files.
/// `data_dir` is where plugins are installed. Best-effort: an unreadable
/// plugin folder gives none.
pub fn viewer_extensions(data_dir: &std::path::Path, root: &std::path::Path) -> std::collections::HashSet<String> {
    let Ok(installed) = list_plugins(data_dir) else { return Default::default() };
    installed
        .into_iter()
        .filter(|p| !p.manifest.has_legacy_client_js() && workspace::is_enabled(root, &p.manifest.id))
        .filter_map(|p| p.manifest.client)
        .flat_map(|c| c.viewer_extensions().collect::<Vec<_>>())
        .collect()
}

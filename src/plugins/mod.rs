pub mod manifest;
pub mod runtime;
pub mod storage;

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
// PluginPermission is only referenced by tests at the moment (plus
// the `has_permission` helper inside runtime, which is itself cfg(test)).
// Gate the re-export to test builds so the release binary stays free
// of unused exports.
#[cfg(test)]
pub use manifest::PluginPermission;
pub use runtime::PluginRuntime;
pub use storage::{
    get_plugin, get_plugin_wasm_bytes, install_plugin, list_plugins, load_plugin_settings,
    remove_plugin, save_plugin_settings, set_plugin_enabled, PLUGINS_DIR,
};

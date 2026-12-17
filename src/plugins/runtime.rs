//! Plugin WASM runtime.
//!
//! Loads plugin modules into Wasmtime, exposes host functions under the
//! `hnotes` namespace, and dispatches `handle_request` calls.
//!
//! ## Host ABI
//!
//! Every host function reads/writes UTF-8 byte slices in the plugin's
//! linear memory. The plugin is responsible for allocating buffers; the
//! host never calls back into a plugin-exported `alloc`.
//!
//! Return-code convention:
//!   - **Write ops** (`hnotes_write_note`): `0` on success, `-1` on error,
//!     `-3` if permission denied.
//!   - **Read ops** (`hnotes_read_note`, `hnotes_list_files`,
//!     `hnotes_query_database`, `hnotes_http_fetch`): number of bytes
//!     written to the result buffer (`>= 0`); `-1` on error; `-2` if the
//!     buffer was too small; `-3` if permission denied.
//!
//! Signatures (all params `i32`, all results `i32`):
//!   - `hnotes_read_note(path_ptr, path_len, out_ptr, out_cap)`
//!   - `hnotes_write_note(path_ptr, path_len, content_ptr, content_len)`
//!   - `hnotes_list_files(prefix_ptr, prefix_len, out_ptr, out_cap)`
//!   - `hnotes_query_database(path_ptr, path_len, sql_ptr, sql_len, out_ptr, out_cap)`
//!   - `hnotes_http_fetch(url_ptr, url_len, method_ptr, method_len, headers_ptr, headers_len, body_ptr, body_len, out_ptr, out_cap)`
//!   - §69 plugin-private storage (gated by `plugin_storage`, rooted at
//!     `<workspace>/.hnotes/plugins/<id>/`, escape-guarded):
//!     `hnotes_file_read(path_ptr, path_len, out_ptr, out_cap)`,
//!     `hnotes_file_write(path_ptr, path_len, content_ptr, content_len)`,
//!     `hnotes_file_list(out_ptr, out_cap)`,
//!     `hnotes_file_delete(path_ptr, path_len)`
//!   - §69 mediated AI (gated by `use_ai`):
//!     `hnotes_ai_complete(prompt_ptr, prompt_len, out_ptr, out_cap)`
//!   - §69 scoped workspace files (binary-safe, path-guarded to root):
//!     `hnotes_read_file(path_ptr, path_len, out_ptr, out_cap)` (gated by
//!     `read_files`), `hnotes_write_file(path_ptr, path_len, content_ptr,
//!     content_len)` (gated by `write_files`)
//!   - §69 unified query (gated by `query`):
//!     `hnotes_query(req_ptr, req_len, out_ptr, out_cap)` — req is JSON
//!     `{from, sql}`, result is the §67 query JSON
//!
//! §69 `subscribe_events`: a plugin holding the permission has its
//! `handle_request` invoked (method `"EVENT"`, path `"event"`, JSON payload in
//! the request body) on note create/save/delete/rename — see `dispatch_event`.
//! Delivery is fire-and-forget and observe-only (the return value is ignored).

use super::manifest::{PluginPermission, PluginScheduleConfig, SCHEDULE_MIN_SECONDS};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;
use tokio::task::JoinHandle;
use wasmtime::{Caller, Memory};

pub struct PluginRuntime {
    engine: wasmtime::Engine,
    instances: Arc<RwLock<HashMap<String, LoadedInstance>>>,
    /// Floor on scheduler tick intervals. Defaults to
    /// [`SCHEDULE_MIN_SECONDS`]; tests inject a shorter floor via
    /// [`PluginRuntime::new_with_min_interval`].
    min_interval: Duration,
}

struct LoadedInstance {
    instance_pre: wasmtime::InstancePre<HostState>,
    /// Permissions granted at install/enable time. Threaded into the
    /// HostState built per-call so host functions can enforce them.
    permissions: Vec<PluginPermission>,
    /// Per-instance scheduler task. `Some` when the manifest declared a
    /// `server.schedule` and the runtime spawned a polling loop. Aborted on
    /// `unload_plugin` so reload/disable cleanly stops background work.
    scheduler_handle: Option<JoinHandle<()>>,
}

/// §69 — mediated AI access for plugins. Implemented in the API layer over the
/// user's configured `AiManager`; the plugin never sees a key or endpoint. The
/// method is synchronous (host functions run on a blocking thread), so the
/// implementation bridges to the async provider internally.
pub trait PluginAi: Send + Sync {
    /// Complete `prompt` with the user's configured provider (host defaults for
    /// model/options). `Err` when AI isn't configured or the call fails — the
    /// host fn surfaces that as a clean error code, never a trap.
    fn complete(&self, prompt: &str) -> Result<String, String>;
}

#[derive(Clone, Default)]
pub struct HostState {
    pub permissions: Vec<PluginPermission>,
    /// The plugin's id — roots its private scoped storage at
    /// `<root>/.hnotes/plugins/<id>/` for the `hnotes_file_*` host fns (§69).
    /// `None` disables plugin storage.
    pub plugin_id: Option<String>,
    /// §69 — mediated AI bridge for `hnotes_ai_complete`. `None` disables AI
    /// (e.g. scheduler ticks, or when the host wires no bridge).
    pub ai: Option<Arc<dyn PluginAi>>,
    /// Workspace root the plugin's note/file/database ops resolve against.
    /// This is the *active workspace* root (from the request's `?root=`),
    /// NOT the global data dir — so plugin writes land where the user's
    /// notes live and show up in the tree. `None` disables file ops.
    pub root: Option<PathBuf>,
    /// Blocking HTTP client for `hnotes_http_fetch`. Constructed once at
    /// AppState init.
    pub http: Option<Arc<reqwest::blocking::Client>>,
    /// Request body bytes — accessible to the plugin via
    /// `hnotes_get_request_body`. Empty for plugins that don't need to read
    /// per-call input. The scheduler passes the plugin's current settings
    /// JSON here on every tick so the plugin sees live config without
    /// needing a separate `get_setting` host fn.
    pub body: Vec<u8>,
}

#[derive(Debug)]
pub enum RuntimeError {
    LoadError(String),
    InstantiateError(String),
    CallError(String),
    NotFound(String),
}

impl std::fmt::Display for RuntimeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RuntimeError::LoadError(msg) => write!(f, "Plugin load error: {}", msg),
            RuntimeError::InstantiateError(msg) => write!(f, "Plugin instantiate error: {}", msg),
            RuntimeError::CallError(msg) => write!(f, "Plugin call error: {}", msg),
            RuntimeError::NotFound(msg) => write!(f, "Plugin not found: {}", msg),
        }
    }
}

impl std::error::Error for RuntimeError {}

// Host-function return codes.
const RC_OK_WRITE: i32 = 0;
const RC_ERR_GENERIC: i32 = -1;
const RC_ERR_BUFFER_TOO_SMALL: i32 = -2;
const RC_ERR_PERMISSION_DENIED: i32 = -3;

impl PluginRuntime {
    pub fn new() -> Result<Self, RuntimeError> {
        Self::new_with_min_interval(Duration::from_secs(SCHEDULE_MIN_SECONDS))
    }

    /// Construct a runtime with a custom floor on scheduler tick intervals.
    /// Production code uses [`Self::new`] (30s floor); tests pass a much
    /// shorter floor (e.g. 100ms) to exercise the scheduler in seconds rather
    /// than minutes.
    pub fn new_with_min_interval(min_interval: Duration) -> Result<Self, RuntimeError> {
        let mut config = wasmtime::Config::new();
        config.consume_fuel(true);
        let engine = wasmtime::Engine::new(&config)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to create engine: {}", e)))?;

        Ok(Self {
            engine,
            instances: Arc::new(RwLock::new(HashMap::new())),
            min_interval,
        })
    }

    /// Compile + pre-instantiate the WASM module and (optionally) spawn the
    /// scheduler tick task.
    ///
    /// `endpoints` is used only to count the permitted endpoints for the
    /// startup log line — there is no per-endpoint registration here, since
    /// every request goes through `call_handle_request` and the runtime
    /// does not gate by endpoint at the WASM layer. Pass `&server.endpoints`
    /// when you have a `PluginServerConfig` handy.
    pub async fn load_plugin(
        &self,
        plugin_id: &str,
        wasm_bytes: &[u8],
        endpoints: &[String],
        schedule: Option<&PluginScheduleConfig>,
        permissions: &[PluginPermission],
        plugins_root: &Path,
    ) -> Result<(), RuntimeError> {
        let module = wasmtime::Module::from_binary(&self.engine, wasm_bytes)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to compile WASM: {}", e)))?;

        let mut linker = wasmtime::Linker::new(&self.engine);
        register_host_functions(&mut linker)?;

        linker
            .define_unknown_imports_as_traps(&module)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to define unknown imports: {}", e)))?;

        let instance_pre = linker
            .instantiate_pre(&module)
            .map_err(|e| RuntimeError::InstantiateError(format!("Failed to pre-instantiate: {}", e)))?;

        // Spawn the scheduler before inserting into the instances map — if it
        // fails we want to bail without leaving a half-registered entry.
        let scheduler_handle = schedule.cloned().map(|schedule| {
            spawn_scheduler(
                self.engine.clone(),
                instance_pre.clone(),
                permissions.to_vec(),
                plugin_id.to_string(),
                plugins_root.to_path_buf(),
                schedule,
                self.min_interval,
            )
        });

        let loaded = LoadedInstance {
            instance_pre,
            permissions: permissions.to_vec(),
            scheduler_handle,
        };

        let mut instances = self.instances.write().await;
        instances.insert(plugin_id.to_string(), loaded);
        tracing::info!(
            "Plugin '{}' WASM loaded with {} permitted endpoints",
            plugin_id,
            endpoints.len()
        );

        Ok(())
    }

    /// Walk the on-disk plugin directory under `root` and load any plugin
    /// whose state.json reports `enabled: true` AND which has a server
    /// (WASM) section. Used at server startup so the in-memory instances
    /// map matches what the user enabled before the previous shutdown.
    ///
    /// Failures load-plugin-by-load-plugin: a broken WASM blob, a deleted
    /// directory, a corrupt manifest — each gets logged at WARN and the
    /// loop continues. We never propagate a load failure into the startup
    /// path; one busted plugin should not keep the whole server offline.
    ///
    /// Returns the number of plugins that were successfully loaded.
    pub async fn reload_enabled_plugins(&self, root: &Path) -> usize {
        let plugins = match crate::plugins::storage::list_plugins(root) {
            Ok(p) => p,
            Err(e) => {
                tracing::warn!(error = %e, "Plugin reload skipped: could not list plugins");
                return 0;
            }
        };
        let mut loaded = 0usize;
        for plugin in plugins {
            if !plugin.enabled {
                continue;
            }
            let Some(ref server_config) = plugin.manifest.server else {
                // Client-only plugin — nothing to load into the WASM runtime.
                continue;
            };
            let plugin_id = plugin.manifest.id.clone();
            let wasm_bytes = match crate::plugins::storage::get_plugin_wasm_bytes(root, &plugin_id) {
                Ok(b) => b,
                Err(e) => {
                    tracing::warn!(
                        plugin_id = %plugin_id,
                        error = %e,
                        "Plugin marked enabled but WASM unreadable; skipping reload"
                    );
                    continue;
                }
            };
            match self
                .load_plugin(
                    &plugin_id,
                    &wasm_bytes,
                    &server_config.endpoints,
                    server_config.schedule.as_ref(),
                    &plugin.manifest.permissions,
                    root,
                )
                .await
            {
                Ok(()) => {
                    tracing::info!(plugin_id = %plugin_id, "Plugin reloaded at startup");
                    loaded += 1;
                }
                Err(e) => {
                    tracing::warn!(
                        plugin_id = %plugin_id,
                        error = %e,
                        "Plugin marked enabled but failed to reload"
                    );
                }
            }
        }
        loaded
    }

    pub async fn unload_plugin(&self, plugin_id: &str) -> Result<(), RuntimeError> {
        let mut instances = self.instances.write().await;
        if let Some(loaded) = instances.remove(plugin_id) {
            if let Some(handle) = loaded.scheduler_handle {
                handle.abort();
            }
            tracing::info!("Plugin '{}' WASM unloaded", plugin_id);
            Ok(())
        } else {
            Err(RuntimeError::NotFound(format!(
                "Plugin '{}' not loaded",
                plugin_id
            )))
        }
    }

    /// Dispatch an HTTP request to the plugin's `handle_request` export.
    /// Host functions invoked from inside the WASM call get access to the
    /// storage + HTTP client passed here.
    #[allow(clippy::too_many_arguments)]
    pub async fn call_handle_request(
        &self,
        plugin_id: &str,
        method: &str,
        path: &str,
        body: &str,
        root: Option<PathBuf>,
        http: Option<Arc<reqwest::blocking::Client>>,
        ai: Option<Arc<dyn PluginAi>>,
    ) -> Result<String, RuntimeError> {
        let (instance_pre, permissions) = {
            let instances = self.instances.read().await;
            let loaded = instances.get(plugin_id).ok_or_else(|| {
                RuntimeError::NotFound(format!("Plugin '{}' not loaded", plugin_id))
            })?;
            (loaded.instance_pre.clone(), loaded.permissions.clone())
        };
        // Run on a blocking thread: `execute_handle_request` is fully
        // synchronous (wasmtime + blocking HTTP), and dropping the
        // `reqwest::blocking::Client` Arc on a tokio worker thread panics
        // with "Cannot drop a runtime in a context where blocking is not
        // allowed." The scheduler path already does this; the HTTP path
        // needs to as well.
        let engine = self.engine.clone();
        let method = method.to_string();
        let path = path.to_string();
        let body = body.to_string();
        let pid = plugin_id.to_string();
        tokio::task::spawn_blocking(move || {
            execute_handle_request(
                &engine,
                &instance_pre,
                &permissions,
                &pid,
                &method,
                &path,
                &body,
                root,
                http,
                ai,
            )
        })
        .await
        .map_err(|e| RuntimeError::CallError(format!("Plugin call task failed: {}", e)))?
    }

    /// §69 `subscribe_events` — fan an observe-only event out to every loaded
    /// plugin that holds the permission. Fully fire-and-forget: it spawns
    /// detached tasks and returns immediately, so a slow or erroring handler
    /// can never block or fail the note operation that triggered the event.
    /// Each handler is CPU-bounded by the wasm fuel limit and gets no HTTP or
    /// AI bridge (observe-only). Best-effort — failures are logged at debug.
    pub fn dispatch_event(&self, event: PluginEvent, root: Option<PathBuf>) {
        let instances = self.instances.clone();
        let engine = self.engine.clone();
        tokio::spawn(async move {
            let payload = match serde_json::to_string(&event) {
                Ok(p) => p,
                Err(_) => return,
            };
            let targets: Vec<(String, wasmtime::InstancePre<HostState>, Vec<PluginPermission>)> = {
                let guard = instances.read().await;
                guard
                    .iter()
                    .filter(|(_, l)| l.permissions.contains(&PluginPermission::SubscribeEvents))
                    .map(|(id, l)| (id.clone(), l.instance_pre.clone(), l.permissions.clone()))
                    .collect()
            };
            for (pid, pre, perms) in targets {
                let engine = engine.clone();
                let root = root.clone();
                let payload = payload.clone();
                tokio::task::spawn_blocking(move || {
                    if let Err(e) = execute_handle_request(
                        &engine, &pre, &perms, &pid, "EVENT", "event", &payload, root, None, None,
                    ) {
                        tracing::debug!(plugin = %pid, error = %e, "§69 event handler failed (ignored)");
                    }
                });
            }
        });
    }

    #[cfg(test)]
    pub async fn is_loaded(&self, plugin_id: &str) -> bool {
        let instances = self.instances.read().await;
        instances.contains_key(plugin_id)
    }
}

/// §69 `subscribe_events` payload. Delivered to a subscribing plugin's
/// `handle_request` export with method `"EVENT"` and path `"event"`; the JSON
/// is readable via `hnotes_get_request_body`. Observe-only in v1 — the plugin's
/// return value is ignored, so it cannot mutate the note.
#[derive(Debug, Clone, serde::Serialize)]
pub struct PluginEvent {
    /// `note.created` | `note.saved` | `note.deleted` | `note.renamed`.
    #[serde(rename = "type")]
    pub kind: String,
    /// Workspace-relative path of the affected note (the new path on rename).
    pub path: String,
    /// Previous path, present only on `note.renamed`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    /// Note body, present on create/save (absent on delete/rename).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

fn build_request_args(
    func_ty: &wasmtime::FuncType,
    method: &str,
    path: &str,
    body: &str,
) -> Vec<wasmtime::Val> {
    let param_count = func_ty.params().len();
    if param_count == 6 {
        vec![
            wasmtime::Val::I32(method.len() as i32),
            wasmtime::Val::I32(path.len() as i32),
            wasmtime::Val::I32(body.len() as i32),
            wasmtime::Val::I32(0),
            wasmtime::Val::I32(0),
            wasmtime::Val::I32(0),
        ]
    } else {
        vec![wasmtime::Val::I32(0)]
    }
}

// ── Memory helpers ───────────────────────────────────────────────────────

/// Fetch the plugin's `memory` export. Plugins compiled with default toolchains
/// always export `memory`; the runtime relies on this and returns generic
/// errors otherwise.
fn get_memory(caller: &mut Caller<'_, HostState>) -> Option<Memory> {
    caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
}

/// Read a UTF-8 slice from the plugin's linear memory at `(ptr, len)`.
fn read_str(caller: &mut Caller<'_, HostState>, ptr: i32, len: i32) -> Option<String> {
    let memory = get_memory(caller)?;
    let data = memory.data(&*caller);
    let start = ptr as usize;
    let end = start.checked_add(len as usize)?;
    if end > data.len() {
        return None;
    }
    std::str::from_utf8(&data[start..end]).ok().map(str::to_string)
}

/// Read a raw byte slice (not required to be UTF-8) from the plugin's linear
/// memory at `(ptr, len)`. Used for binary file writes (`hnotes_write_file`).
fn read_bytes(caller: &mut Caller<'_, HostState>, ptr: i32, len: i32) -> Option<Vec<u8>> {
    let memory = get_memory(caller)?;
    let data = memory.data(&*caller);
    let start = ptr as usize;
    let end = start.checked_add(len as usize)?;
    if end > data.len() {
        return None;
    }
    Some(data[start..end].to_vec())
}

/// Write `bytes` into the plugin's linear memory at `ptr`, capped at `cap`.
/// Returns the number of bytes written, or `RC_ERR_BUFFER_TOO_SMALL` if
/// `bytes.len() > cap`, or `RC_ERR_GENERIC` if memory access fails.
fn write_bytes(
    caller: &mut Caller<'_, HostState>,
    ptr: i32,
    cap: i32,
    bytes: &[u8],
) -> i32 {
    if bytes.len() > cap as usize {
        return RC_ERR_BUFFER_TOO_SMALL;
    }
    let memory = match get_memory(caller) {
        Some(m) => m,
        None => return RC_ERR_GENERIC,
    };
    let data = memory.data_mut(&mut *caller);
    let start = ptr as usize;
    let end = match start.checked_add(bytes.len()) {
        Some(v) if v <= data.len() => v,
        _ => return RC_ERR_GENERIC,
    };
    data[start..end].copy_from_slice(bytes);
    bytes.len() as i32
}

// ── Scheduler ────────────────────────────────────────────────────────────

/// Spawn the per-plugin scheduler task. It reads the plugin's settings from
/// disk on every tick (so the user's edits take effect without a reload),
/// resolves the reserved `workspace_root` setting into `HostState.root`, and
/// invokes the configured endpoint via `execute_handle_request`. Errors are
/// logged and swallowed — the loop survives them so a momentary failure
/// (Moonraker down, etc.) doesn't kill the plugin.
fn spawn_scheduler(
    engine: wasmtime::Engine,
    instance_pre: wasmtime::InstancePre<HostState>,
    permissions: Vec<PluginPermission>,
    plugin_id: String,
    plugins_root: PathBuf,
    schedule: PluginScheduleConfig,
    min_interval: Duration,
) -> JoinHandle<()> {
    let interval = Duration::from_secs(schedule.every_seconds).max(min_interval);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        // First `tick().await` resolves immediately; consume it so the first
        // *real* invocation waits one full interval. This matches the §39C
        // design decision (no hot-restart hammer; gives the user a window to
        // disable a misconfigured plugin before its first run).
        ticker.tick().await;

        // The plugin's blocking HTTP client is owned by the scheduler task.
        // Construction must happen on a blocking thread because
        // `reqwest::blocking::Client` spins up its own current-thread tokio
        // runtime internally; building (and later dropping) that nested
        // runtime from inside an async context panics with "Cannot drop a
        // runtime in a context where blocking is not allowed."
        let http: Arc<reqwest::blocking::Client> = match tokio::task::spawn_blocking(|| {
            reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(15))
                .build()
        })
        .await
        {
            Ok(Ok(c)) => Arc::new(c),
            Ok(Err(e)) => {
                tracing::warn!(
                    "Scheduler {}: failed to build HTTP client ({}); falling back to default",
                    plugin_id, e,
                );
                match tokio::task::spawn_blocking(reqwest::blocking::Client::new).await {
                    Ok(c) => Arc::new(c),
                    Err(_) => return,
                }
            }
            Err(e) => {
                tracing::warn!(
                    "Scheduler {}: HTTP client build task failed ({}); scheduler exiting",
                    plugin_id, e,
                );
                return;
            }
        };

        loop {
            ticker.tick().await;

            let settings = {
                let plugins_root_for_task = plugins_root.clone();
                let pid_for_task = plugin_id.clone();
                match tokio::task::spawn_blocking(move || {
                    crate::plugins::storage::load_plugin_settings(
                        &plugins_root_for_task,
                        &pid_for_task,
                    )
                })
                .await
                {
                    Ok(Ok(s)) => s,
                    Ok(Err(e)) => {
                        tracing::warn!(
                            "Scheduler {}: failed to load settings ({}); skipping tick",
                            plugin_id, e,
                        );
                        continue;
                    }
                    Err(e) => {
                        tracing::warn!(
                            "Scheduler {}: settings load task failed ({}); skipping tick",
                            plugin_id, e,
                        );
                        continue;
                    }
                }
            };

            let workspace_root = match settings.get("workspace_root") {
                Some(s) if !s.trim().is_empty() => PathBuf::from(s),
                _ => {
                    tracing::warn!(
                        "Scheduler {}: 'workspace_root' setting missing or empty; skipping tick",
                        plugin_id,
                    );
                    continue;
                }
            };
            if !workspace_root.is_dir() {
                tracing::warn!(
                    "Scheduler {}: workspace_root '{}' is not a directory; skipping tick",
                    plugin_id, workspace_root.display(),
                );
                continue;
            }

            let settings_json =
                serde_json::to_string(&settings).unwrap_or_else(|_| "{}".to_string());

            let engine_c = engine.clone();
            let pre_c = instance_pre.clone();
            let perms_c = permissions.clone();
            let endpoint_c = schedule.endpoint.clone();
            let http_c = http.clone();
            let pid_c = plugin_id.clone();
            let result = tokio::task::spawn_blocking(move || {
                execute_handle_request(
                    &engine_c,
                    &pre_c,
                    &perms_c,
                    &pid_c,
                    "POST",
                    &endpoint_c,
                    &settings_json,
                    Some(workspace_root),
                    Some(http_c),
                    None, // scheduler ticks have no AI bridge in v1
                )
            })
            .await;

            match result {
                Ok(Ok(_)) => {}
                Ok(Err(e)) => {
                    tracing::warn!("Scheduler {} tick failed: {}", plugin_id, e);
                }
                Err(e) => {
                    tracing::warn!("Scheduler {} blocking task failed: {}", plugin_id, e);
                }
            }
        }
    })
}

/// Run one invocation of the plugin's `handle_request` export. Extracted from
/// [`PluginRuntime::call_handle_request`] so the scheduler can call it
/// without needing a handle to the runtime.
#[allow(clippy::too_many_arguments)]
fn execute_handle_request(
    engine: &wasmtime::Engine,
    instance_pre: &wasmtime::InstancePre<HostState>,
    permissions: &[PluginPermission],
    plugin_id: &str,
    method: &str,
    path: &str,
    body: &str,
    root: Option<PathBuf>,
    http: Option<Arc<reqwest::blocking::Client>>,
    ai: Option<Arc<dyn PluginAi>>,
) -> Result<String, RuntimeError> {
    let host_state = HostState {
        permissions: permissions.to_vec(),
        plugin_id: Some(plugin_id.to_string()),
        root,
        http,
        ai,
        body: body.as_bytes().to_vec(),
    };

    let mut store = wasmtime::Store::new(engine, host_state);
    // Fuel guards against runaway loops, not from production workload sizing.
    // 1 billion units comfortably covers a Moonraker sync tick: JSON parse +
    // HTTP fetch + 50 SQLite INSERTs is on the order of tens of millions of
    // wasm instructions. Lower limits surfaced as a trap with no useful
    // diagnostic for the plugin author.
    store
        .set_fuel(1_000_000_000)
        .map_err(|e| RuntimeError::CallError(format!("Failed to set fuel: {}", e)))?;

    let instance = instance_pre
        .instantiate(&mut store)
        .map_err(|e| RuntimeError::InstantiateError(format!("Failed to instantiate: {}", e)))?;

    let func = instance
        .get_func(&mut store, "handle_request")
        .ok_or_else(|| RuntimeError::CallError("Plugin has no handle_request export".to_string()))?;

    let func_ty = func.ty(&store);
    let param_tys = func_ty.params().collect::<Vec<_>>();
    let result_tys = func_ty.results().collect::<Vec<_>>();

    let result_offset = if param_tys.is_empty()
        && result_tys.len() == 1
        && matches!(result_tys[0], wasmtime::ValType::I32)
    {
        let mut results = vec![wasmtime::Val::I32(0)];
        func.call(&mut store, &[], &mut results)
            .map_err(|e| RuntimeError::CallError(format!("handle_request call failed: {:#}", e)))?;
        match results[0] {
            wasmtime::Val::I32(offset) => offset as usize,
            _ => return Err(RuntimeError::CallError("Unexpected return type".to_string())),
        }
    } else {
        let args = build_request_args(&func_ty, method, path, body);
        let mut results = vec![wasmtime::Val::I32(0)];
        func.call(&mut store, &args, &mut results)
            .map_err(|e| RuntimeError::CallError(format!("handle_request call failed: {:#}", e)))?;
        match results[0] {
            wasmtime::Val::I32(offset) => offset as usize,
            _ => return Err(RuntimeError::CallError("Unexpected return type".to_string())),
        }
    };

    let memory = instance
        .get_memory(&mut store, "memory")
        .ok_or_else(|| RuntimeError::CallError("No memory export".to_string()))?;

    let data = memory.data(&store);
    if result_offset < data.len() {
        let mut end = result_offset;
        while end < data.len() && data[end] != 0 {
            end += 1;
        }
        Ok(String::from_utf8_lossy(&data[result_offset..end]).to_string())
    } else {
        Err(RuntimeError::CallError("Response pointer out of bounds".to_string()))
    }
}

// ── Host functions ───────────────────────────────────────────────────────

fn register_host_functions(
    linker: &mut wasmtime::Linker<HostState>,
) -> Result<(), RuntimeError> {
    register_get_request_body(linker)?;
    register_read_note(linker)?;
    register_write_note(linker)?;
    register_list_files(linker)?;
    register_query_database(linker)?;
    register_database_exists(linker)?;
    register_database_create(linker)?;
    register_database_create_row(linker)?;
    register_http_fetch(linker)?;
    register_plugin_storage(linker)?;
    register_ai_complete(linker)?;
    register_workspace_files(linker)?;
    register_query(linker)?;
    Ok(())
}

/// §69 `hnotes_query(req_ptr, req_len, out_ptr, out_cap)` — run a §67 unified
/// query. Gated by `query`. The request is a JSON object `{ "from": "...",
/// "sql": "SELECT ..." }` (same shape as the `/query` endpoint); the result is
/// the query JSON written to the out buffer. Returns bytes written, `-2` if the
/// buffer is too small, `-3` if the permission is missing, or `-1` on error.
fn register_query(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    #[derive(serde::Deserialize)]
    struct QueryReq {
        from: String,
        sql: String,
    }
    linker
        .func_wrap(
            "hnotes",
            "hnotes_query",
            |mut caller: Caller<'_, HostState>,
             req_ptr: i32,
             req_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::Query) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let req_json = match read_str(&mut caller, req_ptr, req_len) {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                let req: QueryReq = match serde_json::from_str(&req_json) {
                    Ok(r) => r,
                    Err(_) => return RC_ERR_GENERIC,
                };
                let result = match crate::notequery::run_unified(&root, &req.from, &req.sql) {
                    Ok(v) => v,
                    Err(e) => {
                        tracing::debug!("hnotes_query failed: {}", e);
                        return RC_ERR_GENERIC;
                    }
                };
                let out = match serde_json::to_string(&result) {
                    Ok(s) => s,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, out.as_bytes())
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_query: {}", e)))?;
    Ok(())
}

/// §69 scoped workspace file access: `hnotes_read_file` (gated by `read_files`)
/// and `hnotes_write_file` (gated by `write_files`). Both are path-guarded to
/// the workspace root via the centralized escape guard and are binary-safe
/// (raw bytes), so plugins can process PDFs/images/assets. Distinct from the
/// note host fns so a manifest can request asset access without notes access.
fn register_workspace_files(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    register_read_file(linker)?;
    register_write_file(linker)?;
    Ok(())
}

fn register_read_file(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_read_file",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::ReadFiles) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match crate::storage::PathUtil::sanitize_path(&root, &path) {
                    Ok(p) => p,
                    Err(_) => return RC_ERR_GENERIC,
                };
                let content = match std::fs::read(&safe) {
                    Ok(c) => c,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, &content)
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_read_file: {}", e)))?;
    Ok(())
}

fn register_write_file(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_write_file",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             content_ptr: i32,
             content_len: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::WriteFiles) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                // Binary-safe: content is raw bytes, not required to be UTF-8.
                let content = match read_bytes(&mut caller, content_ptr, content_len) {
                    Some(c) => c,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match crate::storage::PathUtil::sanitize_path(&root, &path) {
                    Ok(p) => p,
                    Err(_) => return RC_ERR_GENERIC,
                };
                if let Some(parent) = safe.parent() {
                    if std::fs::create_dir_all(parent).is_err() {
                        return RC_ERR_GENERIC;
                    }
                }
                if crate::storage::atomic_write_bytes(&safe, &content).is_err() {
                    return RC_ERR_GENERIC;
                }
                RC_OK_WRITE
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_write_file: {}", e)))?;
    Ok(())
}

/// §69 mediated AI: `hnotes_ai_complete(prompt_ptr, prompt_len, out_ptr, out_cap)`.
/// Gated by `use_ai`. Returns bytes written (`>= 0`), `-2` if the buffer is too
/// small, `-3` if the permission is missing, or `-1` on any error — including
/// AI not being configured (fails cleanly, never traps).
fn register_ai_complete(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_ai_complete",
            |mut caller: Caller<'_, HostState>,
             prompt_ptr: i32,
             prompt_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::UseAi) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let ai = match caller.data().ai.clone() {
                    Some(a) => a,
                    None => return RC_ERR_GENERIC, // AI unavailable → clean error
                };
                let prompt = match read_str(&mut caller, prompt_ptr, prompt_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let completion = match ai.complete(&prompt) {
                    Ok(c) => c,
                    Err(e) => {
                        tracing::warn!("hnotes_ai_complete failed: {}", e);
                        return RC_ERR_GENERIC;
                    }
                };
                write_bytes(&mut caller, out_ptr, out_cap, completion.as_bytes())
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_ai_complete: {}", e)))?;
    Ok(())
}

/// §69 plugin-private storage: the four `hnotes_file_*` host functions, each
/// gated by `PluginPermission::PluginStorage`. All paths are rooted at
/// `<workspace>/.hnotes/plugins/<plugin-id>/` and re-run through the centralized
/// escape guard, so a plugin can never name another plugin's directory or reach
/// outside the workspace.
fn register_plugin_storage(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    register_file_read(linker)?;
    register_file_write(linker)?;
    register_file_list(linker)?;
    register_file_delete(linker)?;
    Ok(())
}

/// `<root>/.hnotes/plugins/<plugin-id>/` — a plugin's private storage root.
fn plugin_storage_root(root: &Path, plugin_id: &str) -> PathBuf {
    root.join(".hnotes").join("plugins").join(plugin_id)
}

/// Resolve a plugin-supplied relative path to an absolute path inside the
/// plugin's storage root, creating the root if needed (so the escape guard,
/// which canonicalizes the base, has something to resolve against). Returns
/// `None` on a traversal/escape attempt or any I/O error.
fn resolve_plugin_file(root: &Path, plugin_id: &str, rel: &str) -> Option<PathBuf> {
    let base = plugin_storage_root(root, plugin_id);
    std::fs::create_dir_all(&base).ok()?;
    crate::storage::PathUtil::sanitize_path(&base, rel).ok()
}

/// Pull `(root, plugin_id)` out of the host state, or `None` when either is
/// absent (plugin storage disabled).
fn storage_ctx(caller: &Caller<'_, HostState>) -> Option<(PathBuf, String)> {
    let root = caller.data().root.clone()?;
    let plugin_id = caller.data().plugin_id.clone()?;
    Some((root, plugin_id))
}

fn register_file_read(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_file_read",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::PluginStorage) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let (root, pid) = match storage_ctx(&caller) {
                    Some(v) => v,
                    None => return RC_ERR_GENERIC,
                };
                let rel = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match resolve_plugin_file(&root, &pid, &rel) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let content = match std::fs::read(&safe) {
                    Ok(c) => c,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, &content)
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_file_read: {}", e)))?;
    Ok(())
}

fn register_file_write(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_file_write",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             content_ptr: i32,
             content_len: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::PluginStorage) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let (root, pid) = match storage_ctx(&caller) {
                    Some(v) => v,
                    None => return RC_ERR_GENERIC,
                };
                let rel = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let content = match read_str(&mut caller, content_ptr, content_len) {
                    Some(c) => c,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match resolve_plugin_file(&root, &pid, &rel) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                if let Some(parent) = safe.parent() {
                    if std::fs::create_dir_all(parent).is_err() {
                        return RC_ERR_GENERIC;
                    }
                }
                if crate::storage::atomic_write_bytes(&safe, content.as_bytes()).is_err() {
                    return RC_ERR_GENERIC;
                }
                RC_OK_WRITE
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_file_write: {}", e)))?;
    Ok(())
}

fn register_file_list(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_file_list",
            |mut caller: Caller<'_, HostState>, out_ptr: i32, out_cap: i32| -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::PluginStorage) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let (root, pid) = match storage_ctx(&caller) {
                    Some(v) => v,
                    None => return RC_ERR_GENERIC,
                };
                let base = plugin_storage_root(&root, &pid);
                // Missing store → empty listing (0 bytes), not an error.
                let mut paths: Vec<String> = Vec::new();
                if base.exists() {
                    paths.extend(walk_dir(&base, &base));
                }
                paths.sort();
                let joined = paths.join("\n");
                write_bytes(&mut caller, out_ptr, out_cap, joined.as_bytes())
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_file_list: {}", e)))?;
    Ok(())
}

fn register_file_delete(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_file_delete",
            |mut caller: Caller<'_, HostState>, path_ptr: i32, path_len: i32| -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::PluginStorage) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let (root, pid) = match storage_ctx(&caller) {
                    Some(v) => v,
                    None => return RC_ERR_GENERIC,
                };
                let rel = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match resolve_plugin_file(&root, &pid, &rel) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                // Deleting a non-existent file is a no-op success (idempotent).
                match std::fs::remove_file(&safe) {
                    Ok(_) => RC_OK_WRITE,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => RC_OK_WRITE,
                    Err(_) => RC_ERR_GENERIC,
                }
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_file_delete: {}", e)))?;
    Ok(())
}

fn register_get_request_body(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_get_request_body",
            |mut caller: Caller<'_, HostState>, out_ptr: i32, out_cap: i32| -> i32 {
                let body = caller.data().body.clone();
                write_bytes(&mut caller, out_ptr, out_cap, &body)
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_get_request_body: {}", e)))?;
    Ok(())
}

fn register_read_note(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_read_note",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::ReadNotes) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match crate::storage::PathUtil::sanitize_path(&root, &path) {
                    Ok(p) => p,
                    Err(_) => return RC_ERR_GENERIC,
                };
                let content = match std::fs::read(&safe) {
                    Ok(c) => c,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, &content)
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_read_note: {}", e)))?;
    Ok(())
}

fn register_write_note(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_write_note",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             content_ptr: i32,
             content_len: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::WriteNotes) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let content = match read_str(&mut caller, content_ptr, content_len) {
                    Some(c) => c,
                    None => return RC_ERR_GENERIC,
                };
                let safe = match crate::storage::PathUtil::sanitize_path(&root, &path) {
                    Ok(p) => p,
                    Err(_) => return RC_ERR_GENERIC,
                };
                if let Some(parent) = safe.parent() {
                    if std::fs::create_dir_all(parent).is_err() {
                        return RC_ERR_GENERIC;
                    }
                }
                if crate::storage::atomic_write_bytes(&safe, content.as_bytes()).is_err() {
                    return RC_ERR_GENERIC;
                }
                RC_OK_WRITE
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_write_note: {}", e)))?;
    Ok(())
}

fn register_list_files(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_list_files",
            |mut caller: Caller<'_, HostState>,
             prefix_ptr: i32,
             prefix_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::ReadNotes) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let prefix = match read_str(&mut caller, prefix_ptr, prefix_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let base = if prefix.is_empty() {
                    root.clone()
                } else {
                    match crate::storage::PathUtil::sanitize_path(&root, &prefix) {
                        Ok(p) => p,
                        Err(_) => return RC_ERR_GENERIC,
                    }
                };
                let mut paths: Vec<String> = Vec::new();
                if base.exists() {
                    let walker = walk_dir(&base, &root);
                    paths.extend(walker);
                }
                paths.sort();
                let joined = paths.join("\n");
                write_bytes(&mut caller, out_ptr, out_cap, joined.as_bytes())
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_list_files: {}", e)))?;
    Ok(())
}

/// Recursively list files under `base`, returning each as a path relative to
/// `root` (workspace root). Hidden entries (`.git`, `.plugins`, `.trash`,
/// etc.) are skipped to keep plugin output tidy and avoid leaking internal
/// paths. The walk stops at 5000 entries to bound runtime for huge trees.
///
/// `read_dir` failures are intentionally swallowed (the original walker
/// returned the partial result rather than fail-closing) so a single
/// permission-denied subdirectory doesn't break the whole listing for
/// the plugin caller.
fn walk_dir(base: &Path, root: &Path) -> Vec<String> {
    const MAX_ENTRIES: usize = 5000;
    let mut out: Vec<String> = Vec::new();
    let _ = crate::storage::walk_workspace(base, root, |_abs, rel, _entry| {
        out.push(rel.to_string_lossy().replace('\\', "/"));
        if out.len() >= MAX_ENTRIES {
            std::ops::ControlFlow::Break(())
        } else {
            std::ops::ControlFlow::Continue(())
        }
    });
    out
}

fn register_query_database(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_query_database",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             sql_ptr: i32,
             sql_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::ReadDatabases) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let db_path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let sql = match read_str(&mut caller, sql_ptr, sql_len) {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                let analyzed = match crate::databases::analyze_select(&sql) {
                    Ok(a) => a,
                    Err(_) => return RC_ERR_GENERIC,
                };
                let rows = match crate::databases::storage::query_database(&root, &db_path, &analyzed) {
                    Ok(r) => r,
                    Err(_) => return RC_ERR_GENERIC,
                };
                let json = match serde_json::to_string(&rows) {
                    Ok(s) => s,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, json.as_bytes())
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_query_database: {}", e)))?;
    Ok(())
}

fn register_database_exists(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_database_exists",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::WriteDatabases) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let with_ext = crate::databases::storage::ensure_hnotesdb_ext(&path);
                let safe = match crate::storage::PathUtil::sanitize_path(&root, &with_ext) {
                    Ok(p) => p,
                    Err(_) => return RC_ERR_GENERIC,
                };
                if safe.is_file() { 1 } else { 0 }
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_database_exists: {}", e)))?;
    Ok(())
}

fn register_database_create(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_database_create",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             schema_ptr: i32,
             schema_len: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::WriteDatabases) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let schema_json = match read_str(&mut caller, schema_ptr, schema_len) {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                create_database_impl(&root, &path, &schema_json)
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_database_create: {}", e)))?;
    Ok(())
}

/// Parse the schema JSON, split the requested path into (folder, name), refuse
/// if the database already exists, then delegate to the storage layer's
/// `create_database_with_columns`. We deliberately reject collisions instead of
/// letting the storage layer silently rename to `-2`, `-3`, etc. — plugins
/// expect deterministic paths and should call `database_exists` first.
fn create_database_impl(root: &Path, path: &str, schema_json: &str) -> i32 {
    use crate::databases::ColumnDef;

    #[derive(serde::Deserialize)]
    struct SchemaIn {
        name: String,
        columns: Vec<ColumnDef>,
    }

    let schema: SchemaIn = match serde_json::from_str(schema_json) {
        Ok(s) => s,
        Err(_) => return RC_ERR_GENERIC,
    };

    let path_no_ext = path
        .strip_suffix(crate::databases::HNOTESDB_EXT)
        .unwrap_or(path);
    let (folder, file_name) = match path_no_ext.rsplit_once('/') {
        Some((f, n)) => (Some(f), n),
        None => (None, path_no_ext),
    };
    if file_name.is_empty() {
        return RC_ERR_GENERIC;
    }

    // Refuse if the database is already on disk.
    let with_ext = crate::databases::storage::ensure_hnotesdb_ext(path);
    if let Ok(safe) = crate::storage::PathUtil::sanitize_path(root, &with_ext) {
        if safe.exists() {
            return RC_ERR_GENERIC;
        }
    }

    match crate::databases::storage::create_database_with_columns(
        root,
        &schema.name,
        folder,
        Some(schema.columns),
    ) {
        Ok(_) => RC_OK_WRITE,
        Err(_) => RC_ERR_GENERIC,
    }
}

fn register_database_create_row(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_database_create_row",
            |mut caller: Caller<'_, HostState>,
             path_ptr: i32,
             path_len: i32,
             row_ptr: i32,
             row_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::WriteDatabases) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let root = match caller.data().root.clone() {
                    Some(r) => r,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let row_json = match read_str(&mut caller, row_ptr, row_len) {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                let fields: serde_json::Map<String, serde_json::Value> =
                    match serde_json::from_str(&row_json) {
                        Ok(v) => v,
                        Err(_) => return RC_ERR_GENERIC,
                    };
                let row = match crate::databases::storage::create_row(&root, &path, Some(fields)) {
                    Ok(r) => r,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, row.id.as_bytes())
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_database_create_row: {}", e)))?;
    Ok(())
}

fn register_http_fetch(linker: &mut wasmtime::Linker<HostState>) -> Result<(), RuntimeError> {
    linker
        .func_wrap(
            "hnotes",
            "hnotes_http_fetch",
            |mut caller: Caller<'_, HostState>,
             url_ptr: i32,
             url_len: i32,
             method_ptr: i32,
             method_len: i32,
             headers_ptr: i32,
             headers_len: i32,
             body_ptr: i32,
             body_len: i32,
             out_ptr: i32,
             out_cap: i32|
             -> i32 {
                if !caller.data().permissions.contains(&PluginPermission::HttpFetch) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let http = match caller.data().http.clone() {
                    Some(h) => h,
                    None => return RC_ERR_GENERIC,
                };
                let url = match read_str(&mut caller, url_ptr, url_len) {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                if !is_url_allowed_with_perms(&url, &caller.data().permissions) {
                    return RC_ERR_PERMISSION_DENIED;
                }
                let method = if method_len > 0 {
                    match read_str(&mut caller, method_ptr, method_len) {
                        Some(s) => s.to_uppercase(),
                        None => return RC_ERR_GENERIC,
                    }
                } else {
                    "GET".to_string()
                };
                let headers_text = if headers_len > 0 {
                    match read_str(&mut caller, headers_ptr, headers_len) {
                        Some(s) => s,
                        None => return RC_ERR_GENERIC,
                    }
                } else {
                    String::new()
                };
                let body = if body_len > 0 {
                    match read_str(&mut caller, body_ptr, body_len) {
                        Some(s) => s,
                        None => return RC_ERR_GENERIC,
                    }
                } else {
                    String::new()
                };

                let mut req_builder = match method.as_str() {
                    "GET" => http.get(&url),
                    "POST" => http.post(&url),
                    "PUT" => http.put(&url),
                    "DELETE" => http.delete(&url),
                    "PATCH" => http.patch(&url),
                    "HEAD" => http.head(&url),
                    _ => return RC_ERR_GENERIC,
                };
                for line in headers_text.lines() {
                    if let Some((name, value)) = line.split_once(':') {
                        req_builder = req_builder.header(name.trim(), value.trim());
                    }
                }
                if !body.is_empty() {
                    req_builder = req_builder.body(body);
                }
                let resp = match req_builder.send() {
                    Ok(r) => r,
                    Err(_) => return RC_ERR_GENERIC,
                };
                let bytes = match resp.bytes() {
                    Ok(b) => b,
                    Err(_) => return RC_ERR_GENERIC,
                };
                write_bytes(&mut caller, out_ptr, out_cap, &bytes)
            },
        )
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_http_fetch: {}", e)))?;
    Ok(())
}

/// SSRF guard for `hnotes_http_fetch`. Thin wrapper over the shared
/// `security::url` module — the policy choice encodes the permission
/// model: `LocalHttpFetch` flips to a permissive policy that only
/// checks scheme + host presence; otherwise the strict default rejects
/// loopback, private, link-local, and the `.local`/`.localhost`/
/// `.internal` domain family.
///
/// DNS resolution is OFF for this caller (it's invoked from a sync
/// wasmtime host function). Hostnames that resolve to LAN addresses
/// still slip through — a known TOCTOU window that's separate from
/// the host-literal checks this guard covers.
fn is_url_allowed_with_perms(url: &str, permissions: &[PluginPermission]) -> bool {
    let policy = if permissions.contains(&PluginPermission::LocalHttpFetch) {
        crate::security::url::OutboundPolicy::plugin_local_http_fetch()
    } else {
        crate::security::url::OutboundPolicy::plugin_default()
    };
    crate::security::url::check_url_static(url, &policy).is_ok()
}

#[cfg(test)]
pub fn has_permission(permissions: &[PluginPermission], required: &PluginPermission) -> bool {
    permissions.contains(required)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_runtime_creation() {
        let runtime = PluginRuntime::new();
        assert!(runtime.is_ok());
    }

    #[test]
    fn test_runtime_error_display() {
        let err = RuntimeError::LoadError("test error".to_string());
        assert!(err.to_string().contains("test error"));

        let err = RuntimeError::NotFound("plugin-x".to_string());
        assert!(err.to_string().contains("plugin-x"));
    }

    #[test]
    fn test_has_permission() {
        let perms = vec![PluginPermission::ReadNotes, PluginPermission::HttpFetch];
        assert!(has_permission(&perms, &PluginPermission::ReadNotes));
        assert!(has_permission(&perms, &PluginPermission::HttpFetch));
        assert!(!has_permission(&perms, &PluginPermission::WriteNotes));
    }

    #[tokio::test]
    async fn test_unload_nonexistent_plugin() {
        let runtime = PluginRuntime::new().unwrap();
        let result = runtime.unload_plugin("nonexistent").await;
        assert!(result.is_err());
    }

    /// Stage a plugin on disk under `<root>/.plugins/<id>/` so the
    /// reload-from-disk test doesn't need to round-trip through the
    /// install_plugin (zip extraction) path. Returns the plugin id.
    fn stage_plugin_on_disk(root: &Path, id: &str, enabled: bool, with_server: bool) {
        let plugin_dir = root.join(crate::plugins::PLUGINS_DIR).join(id);
        std::fs::create_dir_all(&plugin_dir).unwrap();

        let manifest = if with_server {
            // Use the test-plugin's WASM blob so the runtime can actually
            // compile it. Reading via include_bytes keeps the test self-
            // contained (no build prereq beyond what test_load_test_plugin_wasm
            // already requires).
            let wasm = include_bytes!("../../test-plugin/server/index.wasm");
            std::fs::write(plugin_dir.join("index.wasm"), wasm).unwrap();
            serde_json::json!({
                "id": id,
                "name": format!("Test {}", id),
                "version": "1.0.0",
                "description": "reload test",
                "permissions": [],
                "server": {
                    "wasm": "index.wasm",
                    "endpoints": ["handle_request"]
                }
            })
        } else {
            // Client-only plugin — the reload loop should skip it.
            serde_json::json!({
                "id": id,
                "name": format!("Test {}", id),
                "version": "1.0.0",
                "description": "client-only reload test",
                "permissions": [],
                "client": { "js": "client.js", "slash_commands": [] }
            })
        };
        std::fs::write(
            plugin_dir.join(crate::plugins::storage::PLUGIN_MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();

        let state = serde_json::json!({ "enabled": enabled });
        std::fs::write(
            plugin_dir.join("state.json"),
            serde_json::to_string(&state).unwrap(),
        )
        .unwrap();
    }

    #[tokio::test]
    async fn test_reload_enabled_plugins_loads_enabled() {
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "reload-target", true, true);

        let runtime = PluginRuntime::new().unwrap();
        assert!(!runtime.is_loaded("reload-target").await);

        let loaded = runtime.reload_enabled_plugins(tmp.path()).await;
        assert_eq!(loaded, 1);
        assert!(runtime.is_loaded("reload-target").await);
    }

    #[tokio::test]
    async fn test_reload_enabled_plugins_skips_disabled() {
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "disabled-plugin", false, true);

        let runtime = PluginRuntime::new().unwrap();
        let loaded = runtime.reload_enabled_plugins(tmp.path()).await;
        assert_eq!(loaded, 0);
        assert!(!runtime.is_loaded("disabled-plugin").await);
    }

    #[tokio::test]
    async fn test_reload_enabled_plugins_skips_client_only() {
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "client-only", true, false);

        let runtime = PluginRuntime::new().unwrap();
        let loaded = runtime.reload_enabled_plugins(tmp.path()).await;
        // enabled=true but no server section → not loaded into the WASM
        // runtime, and not counted in the reload total.
        assert_eq!(loaded, 0);
        assert!(!runtime.is_loaded("client-only").await);
    }

    #[tokio::test]
    async fn test_reload_enabled_plugins_handles_mixed_set() {
        // Three plugins, one of each variant: one should load, two skipped.
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "yes-server-enabled", true, true);
        stage_plugin_on_disk(tmp.path(), "yes-server-disabled", false, true);
        stage_plugin_on_disk(tmp.path(), "client-enabled", true, false);

        let runtime = PluginRuntime::new().unwrap();
        let loaded = runtime.reload_enabled_plugins(tmp.path()).await;
        assert_eq!(loaded, 1);
        assert!(runtime.is_loaded("yes-server-enabled").await);
        assert!(!runtime.is_loaded("yes-server-disabled").await);
        assert!(!runtime.is_loaded("client-enabled").await);
    }

    #[tokio::test]
    async fn test_reload_enabled_plugins_empty_dir() {
        let tmp = tempfile::tempdir().unwrap();
        // No .plugins/ directory at all — should return 0 without erroring.
        let runtime = PluginRuntime::new().unwrap();
        let loaded = runtime.reload_enabled_plugins(tmp.path()).await;
        assert_eq!(loaded, 0);
    }

    #[tokio::test]
    async fn test_is_loaded() {
        let runtime = PluginRuntime::new().unwrap();
        assert!(!runtime.is_loaded("test-plugin").await);
    }

    #[test]
    fn test_load_test_plugin_wasm() {
        // One-shot: verify the hand-rolled WASM that ships with
        // test-plugin/server/index.wasm passes wasmtime's binary validator
        // and exposes the symbols the runtime expects.
        let wasm = include_bytes!("../../test-plugin/server/index.wasm");
        let mut config = wasmtime::Config::new();
        config.consume_fuel(true);
        let engine = wasmtime::Engine::new(&config).unwrap();
        let module = wasmtime::Module::from_binary(&engine, wasm).expect("test plugin wasm should validate");
        let exports: Vec<String> = module.exports().map(|e| e.name().to_string()).collect();
        assert!(exports.contains(&"memory".to_string()));
        assert!(exports.contains(&"handle_request".to_string()));
    }

    /// End-to-end: build a WASM module that imports a host function and
    /// exercises it via `call_handle_request`. The host function reads a
    /// note path from memory, fetches its content via the storage layer,
    /// and writes the content back into the plugin's memory. We then read
    /// it back through the existing handle_request return path.
    #[tokio::test]
    async fn test_host_fn_read_and_write_note_round_trip() {
        let tmp = tempfile::tempdir().unwrap();
        // Seed a note on disk so hnotes_read_note has something to fetch.
        std::fs::write(tmp.path().join("hello.md"), "Hello plugin!").unwrap();

        // WASM module:
        // - Pre-loads "hello.md" at offset 0 and a placeholder for write content at offset 256
        // - handle_request:
        //    1. read_note("hello.md", out=128, cap=64)  → expects 13 bytes
        //    2. write_note("plugin-wrote.md", content="WrittenByPlugin")
        //    3. returns the offset of a status string ("ok") at offset 512
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_read_note"
                (func $read (param i32 i32 i32 i32) (result i32)))
              (import "hnotes" "hnotes_write_note"
                (func $write (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              ;; path "hello.md" at offset 0
              (data (i32.const 0) "hello.md")
              ;; write path "plugin-wrote.md" at offset 32
              (data (i32.const 32) "plugin-wrote.md")
              ;; write content "WrittenByPlugin" at offset 64
              (data (i32.const 64) "WrittenByPlugin")
              ;; status response "ok\0" at offset 512
              (data (i32.const 512) "ok")
              (func (export "handle_request") (result i32)
                ;; read_note(ptr=0, len=8, out=128, cap=64) — drop result
                (drop (call $read (i32.const 0) (i32.const 8) (i32.const 128) (i32.const 64)))
                ;; write_note(path_ptr=32, path_len=15, content_ptr=64, content_len=15)
                (drop (call $write (i32.const 32) (i32.const 15) (i32.const 64) (i32.const 15)))
                i32.const 512
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).expect("WAT should compile");

        // Boot the runtime and load the plugin with both note permissions.
        let runtime = PluginRuntime::new().unwrap();
        let endpoints = vec!["go".to_string()];
        let perms = vec![PluginPermission::ReadNotes, PluginPermission::WriteNotes];
        runtime
            .load_plugin("read-write-test", &wasm, &endpoints, None, &perms, tmp.path())
            .await
            .expect("load_plugin");

        let result = runtime
            .call_handle_request(
                "read-write-test",
                "GET",
                "go",
                "",
                Some(tmp.path().to_path_buf()),
                None,
                None,
            )
            .await
            .expect("call_handle_request");
        // handle_request returns offset 512 → "ok"
        assert_eq!(result, "ok");

        // hnotes_write_note actually wrote the file.
        let written = std::fs::read_to_string(tmp.path().join("plugin-wrote.md")).unwrap();
        assert_eq!(written, "WrittenByPlugin");

        // hnotes_read_note also wrote the source bytes into memory at offset 128.
        // We can't easily inspect the plugin's memory after the call, but the
        // round-trip above proves both imports were reachable + the storage
        // path was correctly resolved.
    }

    #[tokio::test]
    async fn test_host_fn_read_note_rejected_without_permission() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.md"), "x").unwrap();

        // The WASM stores the read-note return code at memory offset 256 and
        // returns 256. handle_request → string at 256 is the result of the
        // host call; we just need the call to NOT trap.
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_read_note"
                (func $read (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "a.md")
              ;; "denied\0" at 256 for the response — we don't actually use the
              ;; rc value, we just check that the host fn returned (and didn't
              ;; do filesystem I/O, since the test asserts the file isn't
              ;; written to / read here is moot — perm denial doesn't write).
              (data (i32.const 256) "denied")
              (func (export "handle_request") (result i32)
                (drop (call $read (i32.const 0) (i32.const 4) (i32.const 64) (i32.const 64)))
                i32.const 256
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).unwrap();

        let runtime = PluginRuntime::new().unwrap();
        let endpoints = vec!["go".to_string()];
        // Load with NO permissions — hnotes_read_note must return -3 and not
        // touch the filesystem. The WASM doesn't trap and we get the literal
        // "denied" string back proving the host call completed cleanly.
        let perms: Vec<PluginPermission> = vec![];
        runtime
            .load_plugin("no-perms", &wasm, &endpoints, None, &perms, tmp.path())
            .await
            .unwrap();

        let result = runtime
            .call_handle_request("no-perms", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "denied");
    }

    #[test]
    fn plugin_storage_path_isolated_and_escape_guarded() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        // A normal relative path resolves inside the plugin's own dir.
        let p = resolve_plugin_file(root, "plugin-a", "sub/state.json").expect("ok");
        assert!(p.starts_with(plugin_storage_root(root, "plugin-a")));

        // Traversal into another plugin's dir is rejected.
        assert!(resolve_plugin_file(root, "plugin-a", "../plugin-b/secret.json").is_none());
        // Absolute paths can't escape the store.
        assert!(resolve_plugin_file(root, "plugin-a", "/etc/passwd").is_none());
        // Deep traversal out of the workspace is rejected.
        assert!(resolve_plugin_file(root, "plugin-a", "../../../../etc/passwd").is_none());
    }

    #[tokio::test]
    async fn test_host_fn_plugin_storage_write_read_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        // Guest writes "hello" to "s.txt" in its private store, then reads it
        // back into memory at 128 and returns that offset.
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_file_write"
                (func $w (param i32 i32 i32 i32) (result i32)))
              (import "hnotes" "hnotes_file_read"
                (func $r (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "s.txt")
              (data (i32.const 16) "hello")
              (func (export "handle_request") (result i32)
                (drop (call $w (i32.const 0) (i32.const 5) (i32.const 16) (i32.const 5)))
                (drop (call $r (i32.const 0) (i32.const 5) (i32.const 128) (i32.const 64)))
                i32.const 128
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).expect("WAT should compile");

        let runtime = PluginRuntime::new().unwrap();
        let perms = vec![PluginPermission::PluginStorage];
        runtime
            .load_plugin("store-test", &wasm, &["go".to_string()], None, &perms, tmp.path())
            .await
            .expect("load_plugin");

        let result = runtime
            .call_handle_request("store-test", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "hello");

        // Persisted under the plugin's private dir.
        let on_disk = tmp
            .path()
            .join(".hnotes/plugins/store-test/s.txt");
        assert_eq!(std::fs::read_to_string(&on_disk).unwrap(), "hello");
    }

    #[tokio::test]
    async fn test_host_fn_plugin_storage_denied_without_permission() {
        let tmp = tempfile::tempdir().unwrap();
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_file_write"
                (func $w (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "s.txt")
              (data (i32.const 16) "hello")
              (data (i32.const 256) "done")
              (func (export "handle_request") (result i32)
                (drop (call $w (i32.const 0) (i32.const 5) (i32.const 16) (i32.const 5)))
                i32.const 256
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).unwrap();

        let runtime = PluginRuntime::new().unwrap();
        let perms: Vec<PluginPermission> = vec![]; // no plugin_storage
        runtime
            .load_plugin("no-store", &wasm, &["go".to_string()], None, &perms, tmp.path())
            .await
            .unwrap();

        let result = runtime
            .call_handle_request("no-store", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        // Call completed cleanly (no trap); the write was denied (-3) so nothing
        // landed on disk.
        assert_eq!(result, "done");
        assert!(!tmp.path().join(".hnotes/plugins/no-store/s.txt").exists());
    }

    /// Canned AI bridge for tests — returns a fixed completion (or an error).
    struct MockAi(Result<String, String>);
    impl PluginAi for MockAi {
        fn complete(&self, _prompt: &str) -> Result<String, String> {
            self.0.clone()
        }
    }

    /// A WAT guest that calls `hnotes_ai_complete(prompt@0 len2, out=128 cap=64)`
    /// and returns offset 128 (the completion, or empty when the call failed —
    /// memory is zero-initialised so a null-terminated read yields "").
    fn ai_guest_wasm() -> Vec<u8> {
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_ai_complete"
                (func $ai (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "hi")
              (func (export "handle_request") (result i32)
                (drop (call $ai (i32.const 0) (i32.const 2) (i32.const 128) (i32.const 64)))
                i32.const 128
              )
            )
        "#;
        wat::parse_str(wat_src).expect("WAT should compile")
    }

    #[tokio::test]
    async fn test_host_fn_use_ai_completion_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = ai_guest_wasm();
        let runtime = PluginRuntime::new().unwrap();
        let perms = vec![PluginPermission::UseAi];
        runtime
            .load_plugin("ai-test", &wasm, &["go".to_string()], None, &perms, tmp.path())
            .await
            .unwrap();

        let ai: Arc<dyn PluginAi> = Arc::new(MockAi(Ok("mock-completion".to_string())));
        let result = runtime
            .call_handle_request(
                "ai-test",
                "GET",
                "go",
                "",
                Some(tmp.path().to_path_buf()),
                None,
                Some(ai),
            )
            .await
            .expect("call_handle_request");
        assert_eq!(result, "mock-completion");
    }

    #[tokio::test]
    async fn test_host_fn_use_ai_denied_without_permission() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = ai_guest_wasm();
        let runtime = PluginRuntime::new().unwrap();
        let perms: Vec<PluginPermission> = vec![]; // no use_ai
        runtime
            .load_plugin("ai-noperm", &wasm, &["go".to_string()], None, &perms, tmp.path())
            .await
            .unwrap();

        // Even with a working bridge wired, the missing permission returns -3
        // before the bridge is consulted, so nothing is written back.
        let ai: Arc<dyn PluginAi> = Arc::new(MockAi(Ok("SHOULD-NOT-APPEAR".to_string())));
        let result = runtime
            .call_handle_request(
                "ai-noperm",
                "GET",
                "go",
                "",
                Some(tmp.path().to_path_buf()),
                None,
                Some(ai),
            )
            .await
            .expect("call_handle_request");
        assert_eq!(result, "", "permission denied → no completion written");
    }

    #[tokio::test]
    async fn test_host_fn_use_ai_without_bridge_fails_cleanly() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = ai_guest_wasm();
        let runtime = PluginRuntime::new().unwrap();
        let perms = vec![PluginPermission::UseAi];
        runtime
            .load_plugin("ai-nobridge", &wasm, &["go".to_string()], None, &perms, tmp.path())
            .await
            .unwrap();

        // Permission granted but no bridge (AI not configured / scheduler path):
        // -1, no trap, empty result.
        let result = runtime
            .call_handle_request(
                "ai-nobridge",
                "GET",
                "go",
                "",
                Some(tmp.path().to_path_buf()),
                None,
                None,
            )
            .await
            .expect("call_handle_request");
        assert_eq!(result, "");
    }

    #[test]
    fn plugin_event_serializes_with_type_and_optional_fields() {
        let renamed = PluginEvent {
            kind: "note.renamed".into(),
            path: "new.md".into(),
            old_path: Some("old.md".into()),
            content: None,
        };
        let v = serde_json::to_value(&renamed).unwrap();
        assert_eq!(v["type"], "note.renamed");
        assert_eq!(v["path"], "new.md");
        assert_eq!(v["old_path"], "old.md");
        assert!(v.get("content").is_none(), "content omitted when None");
    }

    /// A guest that persists the event payload it receives to its private
    /// storage — the observable side effect proving the event was delivered.
    fn event_recorder_wasm() -> Vec<u8> {
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_get_request_body"
                (func $body (param i32 i32) (result i32)))
              (import "hnotes" "hnotes_file_write"
                (func $fw (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "event.json")
              (data (i32.const 600) "ok")
              (func (export "handle_request") (result i32)
                (local $len i32)
                (local.set $len (call $body (i32.const 256) (i32.const 300)))
                (drop (call $fw (i32.const 0) (i32.const 10) (i32.const 256) (local.get $len)))
                i32.const 600
              )
            )
        "#;
        wat::parse_str(wat_src).expect("WAT should compile")
    }

    #[tokio::test]
    async fn test_dispatch_event_reaches_subscribers_only() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let wasm = event_recorder_wasm();
        let runtime = PluginRuntime::new().unwrap();

        // Subscriber: has subscribe_events + plugin_storage (to record).
        runtime
            .load_plugin(
                "evt-sub",
                &wasm,
                &["go".to_string()],
                None,
                &[PluginPermission::SubscribeEvents, PluginPermission::PluginStorage],
                tmp.path(),
            )
            .await
            .unwrap();
        // Non-subscriber: has storage but NOT subscribe_events → must be skipped.
        runtime
            .load_plugin(
                "evt-nosub",
                &wasm,
                &["go".to_string()],
                None,
                &[PluginPermission::PluginStorage],
                tmp.path(),
            )
            .await
            .unwrap();

        runtime.dispatch_event(
            PluginEvent {
                kind: "note.saved".into(),
                path: "a.md".into(),
                old_path: None,
                content: Some("hello world".into()),
            },
            Some(root.clone()),
        );

        // Fire-and-forget → poll for the subscriber's recorded event.
        let sub_file = root.join(".hnotes/plugins/evt-sub/event.json");
        let mut recorded = None;
        for _ in 0..40 {
            if let Ok(s) = std::fs::read_to_string(&sub_file) {
                recorded = Some(s);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        let recorded = recorded.expect("subscriber should have recorded the event");
        assert!(recorded.contains("note.saved"), "payload: {recorded}");
        assert!(recorded.contains("a.md"), "payload: {recorded}");
        assert!(recorded.contains("hello world"), "payload: {recorded}");

        // The non-subscriber was never invoked.
        assert!(
            !root.join(".hnotes/plugins/evt-nosub/event.json").exists(),
            "plugin without subscribe_events must not receive events"
        );
    }

    #[tokio::test]
    async fn test_host_fn_write_file_binary_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        // Guest writes 3 raw bytes (incl. non-UTF-8 0xFF and a NUL) to out.bin.
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_write_file"
                (func $wf (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "out.bin")
              (data (i32.const 16) "\ff\00\41")
              (data (i32.const 512) "ok")
              (func (export "handle_request") (result i32)
                (drop (call $wf (i32.const 0) (i32.const 7) (i32.const 16) (i32.const 3)))
                i32.const 512
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).expect("WAT should compile");
        let runtime = PluginRuntime::new().unwrap();
        runtime
            .load_plugin("wf-test", &wasm, &["go".to_string()], None, &[PluginPermission::WriteFiles], tmp.path())
            .await
            .unwrap();

        let result = runtime
            .call_handle_request("wf-test", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "ok");
        // Binary bytes landed verbatim (write_file is not UTF-8 constrained).
        let bytes = std::fs::read(tmp.path().join("out.bin")).unwrap();
        assert_eq!(bytes, vec![0xffu8, 0x00, 0x41]);
    }

    #[tokio::test]
    async fn test_host_fn_read_file_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("asset.txt"), "asset-bytes").unwrap();
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_read_file"
                (func $rf (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "asset.txt")
              (func (export "handle_request") (result i32)
                (drop (call $rf (i32.const 0) (i32.const 9) (i32.const 128) (i32.const 64)))
                i32.const 128
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).expect("WAT should compile");
        let runtime = PluginRuntime::new().unwrap();
        runtime
            .load_plugin("rf-test", &wasm, &["go".to_string()], None, &[PluginPermission::ReadFiles], tmp.path())
            .await
            .unwrap();

        let result = runtime
            .call_handle_request("rf-test", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "asset-bytes");
    }

    #[tokio::test]
    async fn test_host_fn_read_file_denied_without_permission() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("secret.txt"), "top-secret").unwrap();
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_read_file"
                (func $rf (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "secret.txt")
              (func (export "handle_request") (result i32)
                (drop (call $rf (i32.const 0) (i32.const 10) (i32.const 128) (i32.const 64)))
                i32.const 128
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).unwrap();
        let runtime = PluginRuntime::new().unwrap();
        runtime
            .load_plugin("rf-noperm", &wasm, &["go".to_string()], None, &[], tmp.path())
            .await
            .unwrap();

        // No read_files → -3, nothing written into memory → empty response.
        let result = runtime
            .call_handle_request("rf-noperm", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "", "denied read must not leak file contents");
    }

    #[tokio::test]
    async fn test_host_fn_write_file_escape_guarded() {
        let tmp = tempfile::tempdir().unwrap();
        // Guest (with write_files) tries to escape the workspace via "..".
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_write_file"
                (func $wf (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "../escape.bin")
              (data (i32.const 32) "x")
              (data (i32.const 512) "done")
              (func (export "handle_request") (result i32)
                (drop (call $wf (i32.const 0) (i32.const 13) (i32.const 32) (i32.const 1)))
                i32.const 512
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).unwrap();
        let runtime = PluginRuntime::new().unwrap();
        runtime
            .load_plugin("wf-escape", &wasm, &["go".to_string()], None, &[PluginPermission::WriteFiles], tmp.path())
            .await
            .unwrap();

        let result = runtime
            .call_handle_request("wf-escape", "GET", "go", "", Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "done"); // no trap
        // The escape guard rejected the path — nothing written outside root.
        assert!(!tmp.path().parent().unwrap().join("escape.bin").exists());
    }

    /// A guest that reads a `{from, sql}` request from its body and runs it via
    /// `hnotes_query`, returning the result JSON.
    fn query_guest_wasm() -> Vec<u8> {
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_get_request_body"
                (func $body (param i32 i32) (result i32)))
              (import "hnotes" "hnotes_query"
                (func $q (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (func (export "handle_request") (result i32)
                (local $len i32)
                (local.set $len (call $body (i32.const 0) (i32.const 256)))
                (drop (call $q (i32.const 0) (local.get $len) (i32.const 256) (i32.const 8192)))
                i32.const 256
              )
            )
        "#;
        wat::parse_str(wat_src).expect("WAT should compile")
    }

    #[tokio::test]
    async fn test_host_fn_query_notes_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.md"), "---\nstatus: draft\n---\nAlpha").unwrap();
        std::fs::write(tmp.path().join("b.md"), "---\nstatus: done\n---\nBeta").unwrap();

        let runtime = PluginRuntime::new().unwrap();
        runtime
            .load_plugin("q-test", &query_guest_wasm(), &["go".to_string()], None, &[PluginPermission::Query], tmp.path())
            .await
            .unwrap();

        let body = r#"{"from":"notes","sql":"SELECT name FROM notes ORDER BY name"}"#;
        let result = runtime
            .call_handle_request("q-test", "POST", "go", body, Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert!(result.contains("\"columns\""), "result: {result}");
        assert!(result.contains("\"source\":\"notes\""), "result: {result}");
        assert!(result.contains("\"a\""), "should include note a: {result}");
        assert!(result.contains("\"b\""), "should include note b: {result}");
    }

    #[tokio::test]
    async fn test_host_fn_query_denied_without_permission() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.md"), "secret").unwrap();

        let runtime = PluginRuntime::new().unwrap();
        runtime
            .load_plugin("q-noperm", &query_guest_wasm(), &["go".to_string()], None, &[], tmp.path())
            .await
            .unwrap();

        let body = r#"{"from":"notes","sql":"SELECT name FROM notes"}"#;
        let result = runtime
            .call_handle_request("q-noperm", "POST", "go", body, Some(tmp.path().to_path_buf()), None, None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "", "denied query must return nothing");
    }

    #[test]
    fn test_url_allowed_with_local_http_fetch_permission() {
        let perms = vec![PluginPermission::HttpFetch, PluginPermission::LocalHttpFetch];

        // Now permitted because the carve-out is granted.
        assert!(is_url_allowed_with_perms("http://127.0.0.1:9080/api", &perms));
        assert!(is_url_allowed_with_perms("http://localhost/foo", &perms));
        assert!(is_url_allowed_with_perms("http://192.168.1.10/x", &perms));
        assert!(is_url_allowed_with_perms("http://10.0.0.1/x", &perms));
        assert!(is_url_allowed_with_perms("http://[::1]/x", &perms));
        assert!(is_url_allowed_with_perms(
            "http://host.containers.internal:11434",
            &perms,
        ));

        // Scheme and host-presence still gate, even with the carve-out.
        assert!(!is_url_allowed_with_perms("file:///etc/passwd", &perms));
        assert!(!is_url_allowed_with_perms("ftp://example.com/", &perms));
        assert!(!is_url_allowed_with_perms("not a url", &perms));

        // Without LocalHttpFetch, the regular guard still rejects LAN.
        let perms_no_local = vec![PluginPermission::HttpFetch];
        assert!(!is_url_allowed_with_perms("http://192.168.1.10/x", &perms_no_local));
        assert!(!is_url_allowed_with_perms("http://localhost/foo", &perms_no_local));
        assert!(is_url_allowed_with_perms("https://example.com/foo", &perms_no_local));
    }

    #[test]
    fn test_url_allowed_rejects_loopback_and_private() {
        let no_perms: &[PluginPermission] = &[];
        // http(s) on a public-looking host: OK
        assert!(is_url_allowed_with_perms("https://example.com/foo", no_perms));
        assert!(is_url_allowed_with_perms("http://example.com:8080/foo?x=1", no_perms));

        // Loopback / private / localhost: refused
        assert!(!is_url_allowed_with_perms("http://127.0.0.1:9080/api", no_perms));
        assert!(!is_url_allowed_with_perms("http://localhost/foo", no_perms));
        assert!(!is_url_allowed_with_perms("http://192.168.1.10/x", no_perms));
        assert!(!is_url_allowed_with_perms("http://10.0.0.1/x", no_perms));
        assert!(!is_url_allowed_with_perms("http://172.16.0.1/x", no_perms));
        assert!(!is_url_allowed_with_perms("http://[::1]/x", no_perms));
        assert!(!is_url_allowed_with_perms("http://[fc00::1]/x", no_perms));

        // Non-http(s): refused
        assert!(!is_url_allowed_with_perms("file:///etc/passwd", no_perms));
        assert!(!is_url_allowed_with_perms("ftp://example.com/", no_perms));
        assert!(!is_url_allowed_with_perms("not a url", no_perms));

        // .local mDNS / *.localhost subdomains: refused (Chrome treats *.localhost as loopback)
        assert!(!is_url_allowed_with_perms("http://myhost.local/foo", no_perms));
        assert!(!is_url_allowed_with_perms("http://api.localhost/foo", no_perms));
    }

    /// End-to-end: a WASM module creates a database with two columns, then
    /// inserts a row, then re-checks existence. We verify the database actually
    /// landed on disk via the regular `databases::storage::get_database`.
    #[tokio::test]
    async fn test_host_fn_database_create_and_insert_row() {
        let tmp = tempfile::tempdir().unwrap();

        // Memory layout:
        //   offset 0:    db path "prints"                     (6 bytes)
        //   offset 16:   schema JSON                          (varies)
        //   offset 256:  row JSON                             (varies)
        //   offset 512:  out buffer for create_row result_id  (cap 64)
        //   offset 700:  status string "ok\0"
        let schema_json = r#"{"name":"Prints","columns":[{"id":"col_file","name":"File","type":"text"},{"id":"col_dur","name":"Duration","type":"number"}]}"#;
        let row_json = r#"{"col_file":"benchy.gcode","col_dur":42}"#;

        let wat_src = format!(
            r#"
            (module
              (import "hnotes" "hnotes_database_exists"
                (func $exists (param i32 i32) (result i32)))
              (import "hnotes" "hnotes_database_create"
                (func $create (param i32 i32 i32 i32) (result i32)))
              (import "hnotes" "hnotes_database_create_row"
                (func $create_row (param i32 i32 i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0)   "prints")
              (data (i32.const 16)  {schema:?})
              (data (i32.const 256) {row:?})
              (data (i32.const 700) "ok")
              (func (export "handle_request") (result i32)
                ;; create the database
                (drop (call $create
                  (i32.const 0) (i32.const 6)
                  (i32.const 16) (i32.const {schema_len})))
                ;; insert a row
                (drop (call $create_row
                  (i32.const 0) (i32.const 6)
                  (i32.const 256) (i32.const {row_len})
                  (i32.const 512) (i32.const 64)))
                i32.const 700
              )
            )
            "#,
            schema = schema_json,
            row = row_json,
            schema_len = schema_json.len(),
            row_len = row_json.len(),
        );
        let wasm = wat::parse_str(&wat_src).expect("WAT should compile");

        let runtime = PluginRuntime::new().unwrap();
        let endpoints = vec!["go".to_string()];
        let perms = vec![PluginPermission::WriteDatabases];
        runtime
            .load_plugin("db-write-test", &wasm, &endpoints, None, &perms, tmp.path())
            .await
            .expect("load_plugin");

        let result = runtime
            .call_handle_request(
                "db-write-test",
                "GET",
                "go",
                "",
                Some(tmp.path().to_path_buf()),
                None,
                None,
            )
            .await
            .expect("call_handle_request");
        assert_eq!(result, "ok");

        // Database file landed on disk.
        let db_file = tmp.path().join("prints.hnotesdb");
        assert!(db_file.is_file(), "expected prints.hnotesdb to be created");

        // Schema + row visible via the storage layer's read path.
        let db = crate::databases::storage::get_database(tmp.path(), "prints")
            .expect("get_database");
        assert_eq!(db.schema.name, "Prints");
        assert_eq!(db.schema.columns.len(), 2);
        assert_eq!(db.schema.columns[0].id, "col_file");
        assert_eq!(db.schema.columns[1].id, "col_dur");
        assert_eq!(db.rows.len(), 1);
        assert!(db.rows[0].id.starts_with("row_"));
        assert_eq!(
            db.rows[0].fields.get("col_file").and_then(|v| v.as_str()),
            Some("benchy.gcode"),
        );
    }

    #[tokio::test]
    async fn test_host_fn_database_create_rejects_without_permission() {
        let tmp = tempfile::tempdir().unwrap();
        let schema_json = r#"{"name":"X","columns":[{"id":"col_a","name":"A","type":"text"}]}"#;
        let wat_src = format!(
            r#"
            (module
              (import "hnotes" "hnotes_database_create"
                (func $create (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0)  "noperm")
              (data (i32.const 16) {schema:?})
              (data (i32.const 700) "done")
              (func (export "handle_request") (result i32)
                (drop (call $create
                  (i32.const 0) (i32.const 6)
                  (i32.const 16) (i32.const {schema_len})))
                i32.const 700
              )
            )
            "#,
            schema = schema_json,
            schema_len = schema_json.len(),
        );
        let wasm = wat::parse_str(&wat_src).unwrap();

        let runtime = PluginRuntime::new().unwrap();
        let endpoints = vec!["go".to_string()];
        // Empty permissions → create_database must return -3 and NOT create
        // the file. The WASM still returns "done"; we verify the side-effect
        // absence on disk.
        let perms: Vec<PluginPermission> = vec![];
        runtime
            .load_plugin("no-db-perms", &wasm, &endpoints, None, &perms, tmp.path())
            .await
            .unwrap();
        let result = runtime
            .call_handle_request(
                "no-db-perms",
                "GET",
                "go",
                "",
                Some(tmp.path().to_path_buf()),
                None,
                None,
            )
            .await
            .expect("call");
        assert_eq!(result, "done");
        assert!(
            !tmp.path().join("noperm.hnotesdb").exists(),
            "create_database without permission must not create the file",
        );
    }

    /// Lifecycle test for the manifest-driven scheduler: a plugin with a
    /// `schedule` config gets its `handle_request` called periodically. The
    /// plugin writes a marker file on each tick; we observe the marker
    /// appear, then unload the plugin and verify no further ticks fire.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_scheduler_lifecycle() {
        use std::collections::HashMap;

        let tmp = tempfile::tempdir().unwrap();
        let plugins_root = tmp.path().to_path_buf();
        let workspace_root = tmp.path().join("workspace");
        std::fs::create_dir_all(&workspace_root).unwrap();

        // Seed plugin settings with the reserved workspace_root key. We write
        // the JSON file directly rather than going through
        // `save_plugin_settings`, which insists the plugin directory was
        // already created by `install_plugin`. The scheduler only reads the
        // file, so this is sufficient.
        let plugin_dir = plugins_root.join(".plugins").join("sched-test");
        std::fs::create_dir_all(&plugin_dir).unwrap();
        let mut settings: HashMap<String, String> = HashMap::new();
        settings.insert(
            "workspace_root".to_string(),
            workspace_root.to_string_lossy().to_string(),
        );
        std::fs::write(
            plugin_dir.join("settings.json"),
            serde_json::to_string(&settings).unwrap(),
        )
        .unwrap();

        // WASM module: on each handle_request, write "tick" to `marker.md`.
        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_write_note"
                (func $write (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0)  "marker.md")
              (data (i32.const 32) "tick")
              (data (i32.const 64) "ok")
              (func (export "handle_request") (result i32)
                (drop (call $write (i32.const 0) (i32.const 9) (i32.const 32) (i32.const 4)))
                i32.const 64
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).expect("WAT should compile");

        // Runtime with a 50ms floor — much shorter than the 30s production
        // floor — so the test runs in ~200ms.
        let runtime = PluginRuntime::new_with_min_interval(Duration::from_millis(50)).unwrap();
        let endpoints = vec!["tick".to_string()];
        let schedule = PluginScheduleConfig {
            every_seconds: 0, // every_seconds.max(min_interval) → 50ms
            endpoint: "tick".to_string(),
        };
        let perms = vec![PluginPermission::WriteNotes];
        runtime
            .load_plugin(
                "sched-test",
                &wasm,
                &endpoints,
                Some(&schedule),
                &perms,
                &plugins_root,
            )
            .await
            .expect("load_plugin");

        // Wait for at least one tick to fire.
        let marker = workspace_root.join("marker.md");
        let mut tick_observed = false;
        for _ in 0..40 {
            if marker.exists() {
                tick_observed = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(tick_observed, "expected scheduler to write marker.md within 2s");
        assert_eq!(std::fs::read_to_string(&marker).unwrap(), "tick");

        // Unload — the scheduler must abort. Removing the marker and waiting
        // a few intervals should leave it removed (no further ticks).
        runtime.unload_plugin("sched-test").await.expect("unload");
        std::fs::remove_file(&marker).unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(
            !marker.exists(),
            "marker.md should not be re-created after unload",
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_scheduler_skips_when_workspace_root_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let plugins_root = tmp.path().to_path_buf();
        // NO settings.json written — workspace_root will be missing.

        let wat_src = r#"
            (module
              (import "hnotes" "hnotes_write_note"
                (func $write (param i32 i32 i32 i32) (result i32)))
              (memory (export "memory") 1)
              (data (i32.const 0) "x.md")
              (data (i32.const 32) "y")
              (data (i32.const 64) "ok")
              (func (export "handle_request") (result i32)
                (drop (call $write (i32.const 0) (i32.const 4) (i32.const 32) (i32.const 1)))
                i32.const 64
              )
            )
        "#;
        let wasm = wat::parse_str(wat_src).unwrap();

        let runtime = PluginRuntime::new_with_min_interval(Duration::from_millis(50)).unwrap();
        let endpoints = vec!["tick".to_string()];
        let schedule = PluginScheduleConfig {
            every_seconds: 0,
            endpoint: "tick".to_string(),
        };
        runtime
            .load_plugin(
                "no-settings",
                &wasm,
                &endpoints,
                Some(&schedule),
                &[PluginPermission::WriteNotes],
                &plugins_root,
            )
            .await
            .unwrap();

        // Give the scheduler several intervals to (try and) tick. Each tick
        // should skip because workspace_root is missing.
        tokio::time::sleep(Duration::from_millis(300)).await;

        // Nothing should have been written anywhere in plugins_root.
        let stray = plugins_root.join("x.md");
        assert!(!stray.exists(), "scheduler must not write when workspace_root missing");

        runtime.unload_plugin("no-settings").await.unwrap();
    }
}

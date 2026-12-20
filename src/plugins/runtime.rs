//! Plugin WASM runtime.
//!
//! Loads plugin modules into Wasmtime, exposes host functions under the
//! `hnotes` namespace, and dispatches `handle_request` calls.
//!
//! ## Host interface
//!
//! §82: plugins are built against host interface v1 (`plugins::host_v1`):
//! the plugin exports `hnotes_alloc` and `hnotes_handle`, gets a JSON request
//! envelope (trigger, method, path, body) and imports its host functions from
//! the `hnotes_v1` module. A module built for the pre-v1 interface (imports
//! from `hnotes`, exports `handle_request`) is refused at load.
//!
//! §79 per-workspace: every installed plugin is loaded (compiled) once, but
//! it only *runs* for a workspace that has it enabled
//! (`<root>/.hnotes/config/plugins.json`, see `plugins::workspace`). The API
//! layer checks this for endpoint calls; events and scheduled ticks check it
//! here. A scheduled plugin ticks once per enabled workspace, with that
//! workspace as its root (the roots come from [`PluginRuntime::set_roots_provider`]).
//!
//! §69 `subscribe_events`: a plugin holding the permission is called with
//! trigger `event` (method `"EVENT"`, path `"event"`, the event JSON as the
//! body) on workspace changes — see `dispatch_event`.
//! Delivery is fire-and-forget and observe-only (the return value is ignored).

use super::http::PluginHttp;
use super::manifest::{PluginPermission, PluginScheduleConfig, SCHEDULE_MIN_SECONDS};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tokio::task::JoinHandle;
use wasmtime::Caller;
use super::host_v1::{self, PluginResponse, Trigger};

/// §79 — the workspace roots a scheduled plugin may tick in (filtered by
/// each workspace's own enabled flag). Set once by `main` over the
/// workspace manager.
pub type RootsProvider = Arc<
    dyn Fn() -> std::pin::Pin<Box<dyn std::future::Future<Output = Vec<PathBuf>> + Send>>
        + Send
        + Sync,
>;

/// Told about every `.md` note a plugin writes in a workspace (the
/// workspace root and the note's relative path), so hnotes can bring the
/// note's search, tag and task indexes up to date. Set once by `AppState`.
/// Called from blocking threads; must return at once.
pub type NoteWrittenHook = Arc<dyn Fn(&Path, &str) + Send + Sync>;

pub struct PluginRuntime {
    engine: wasmtime::Engine,
    instances: Arc<RwLock<HashMap<String, LoadedInstance>>>,
    roots: Arc<std::sync::RwLock<Option<RootsProvider>>>,
    note_hook: Arc<std::sync::RwLock<Option<NoteWrittenHook>>>,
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
    /// The server data dir the plugin is installed under (manifest + secrets).
    data_dir: PathBuf,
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
    /// `<root>/.hnotes/plugins/<id>/` for the `file_*` host functions, space 1 (§69).
    /// `None` disables plugin storage.
    pub plugin_id: Option<String>,
    /// §69 — mediated AI bridge for `ai_complete`. `None` disables AI
    /// (e.g. scheduler ticks, or when the host wires no bridge).
    pub ai: Option<Arc<dyn PluginAi>>,
    /// Workspace root the plugin's note/file/database ops resolve against.
    /// This is the *active workspace* root (from the request's `?root=`),
    /// NOT the global data dir — so plugin writes land where the user's
    /// notes live and show up in the tree. `None` disables file ops.
    pub root: Option<PathBuf>,
    /// The shared plugin HTTP clients for `http_fetch` (§80: the
    /// one matching the plugin's permissions is used). `None` = no HTTP.
    pub http: Option<Arc<PluginHttp>>,
    /// §79 — the plugin's settings for this call's workspace (JSON object),
    /// read by the `settings` host function.
    pub settings: String,
    /// §80 — caps on the plugin's linear memory and tables for this call.
    pub limits: wasmtime::StoreLimits,
    /// §80 — host calls, HTTP requests and wall-clock time this call has used.
    pub budget: CallBudget,
    /// §80 — raises events for the plugin's note/file/row writes. `None` while
    /// handling an event (no chains) and in tests.
    pub events: Option<EventBus>,
    /// Told about the `.md` notes this call writes, so their indexes are
    /// updated (set for every trigger, events included).
    pub note_hook: Option<NoteWrittenHook>,
    /// §82 — the HTTP status the plugin set with `set_status` (default 200).
    pub status: Option<u16>,
    /// §82 — the message of the last host call that failed (`last_error`).
    pub last_error: String,
}

/// §80 — most linear memory one plugin call may grow to.
pub const MAX_PLUGIN_MEMORY_BYTES: usize = 256 * 1024 * 1024;
/// §80 — most host-function calls in one plugin call.
pub const MAX_HOST_CALLS: u32 = 10_000;
/// §80 — most `http_fetch` requests in one plugin call.
pub const MAX_HTTP_CALLS: u32 = 64;
/// §80 — wall-clock time after which a plugin call's host functions refuse.
/// Fuel bounds the plugin's own instructions; this bounds time spent waiting
/// on the host (HTTP, AI, disk).
pub const MAX_CALL_DURATION: Duration = Duration::from_secs(120);

/// §80 — what one plugin call has used. Checked at the top of every host
/// function; once over, host functions return [`RC_ERR_BUDGET`].
#[derive(Debug, Clone)]
pub struct CallBudget {
    started: Instant,
    host_calls: u32,
    http_calls: u32,
}

impl CallBudget {
    pub fn new() -> Self {
        Self { started: Instant::now(), host_calls: 0, http_calls: 0 }
    }

    /// Count one host call (and one HTTP request when `http`); false when
    /// the call is over any limit.
    fn charge(&mut self, http: bool) -> bool {
        self.host_calls = self.host_calls.saturating_add(1);
        if http {
            self.http_calls = self.http_calls.saturating_add(1);
        }
        self.host_calls <= MAX_HOST_CALLS
            && self.http_calls <= MAX_HTTP_CALLS
            && self.started.elapsed() <= MAX_CALL_DURATION
    }
}

impl Default for CallBudget {
    fn default() -> Self {
        Self::new()
    }
}

/// §80 — raise an event for a write the plugin made, marked as its own
/// (`source: "plugin:<id>"`, so it isn't sent back to it). No-op while
/// handling an event, when the call has no workspace, and in tests.
pub(crate) fn emit_from_plugin(caller: &Caller<'_, HostState>, event: PluginEvent) {
    let data = caller.data();
    if let (Some(bus), Some(root)) = (&data.events, &data.root) {
        let source = format!("plugin:{}", data.plugin_id.as_deref().unwrap_or("unknown"));
        bus.emit(event.by(source), root);
    }
}

/// A plugin-given path as events report it: workspace-relative, `/`-separated.
pub(crate) fn event_path(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches('/').to_string()
}

/// §80 — charge the call's budget; logs once when it first runs out.
pub(crate) fn charge(caller: &mut Caller<'_, HostState>, http: bool) -> bool {
    let ok = caller.data_mut().budget.charge(http);
    if !ok && caller.data().budget.host_calls == MAX_HOST_CALLS + 1 {
        tracing::warn!(
            plugin = ?caller.data().plugin_id,
            "plugin call ran out of its host-call budget"
        );
    }
    ok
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
            roots: Arc::new(std::sync::RwLock::new(None)),
            note_hook: Arc::new(std::sync::RwLock::new(None)),
            min_interval,
        })
    }

    /// Who to tell when a plugin writes a note (see [`NoteWrittenHook`]).
    pub fn set_note_written_hook(&self, hook: NoteWrittenHook) {
        *self.note_hook.write().unwrap_or_else(|e| e.into_inner()) = Some(hook);
    }

    /// §79 — where scheduled plugins look for workspaces to tick in.
    pub fn set_roots_provider(&self, provider: RootsProvider) {
        *self.roots.write().unwrap_or_else(|e| e.into_inner()) = Some(provider);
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

        // §82: only host interface v1 plugins run.
        host_v1::check_module(&module).map_err(RuntimeError::LoadError)?;
        let mut linker = wasmtime::Linker::new(&self.engine);
        host_v1::register(&mut linker)?;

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
                self.roots.clone(),
                self.events(),
            )
        });

        let loaded = LoadedInstance {
            instance_pre,
            permissions: permissions.to_vec(),
            data_dir: plugins_root.to_path_buf(),
            scheduler_handle,
        };

        let mut instances = self.instances.write().await;
        if let Some(old) = instances.insert(plugin_id.to_string(), loaded) {
            if let Some(h) = old.scheduler_handle {
                h.abort();
            }
        }
        tracing::info!(
            "Plugin '{}' WASM loaded with {} permitted endpoints",
            plugin_id,
            endpoints.len()
        );

        Ok(())
    }

    /// Walk the on-disk plugin directory under `root` and load every
    /// installed plugin with a server (WASM) section. §79: whether it runs is
    /// decided per workspace at call time, so all installed plugins are
    /// loaded at startup.
    ///
    /// Failures load-plugin-by-load-plugin: a broken WASM blob, a deleted
    /// directory, a corrupt manifest — each gets logged at WARN and the
    /// loop continues. We never propagate a load failure into the startup
    /// path; one busted plugin should not keep the whole server offline.
    ///
    /// Returns the number of plugins that were successfully loaded.
    pub async fn load_installed_plugins(&self, root: &Path) -> usize {
        let plugins = match crate::plugins::storage::list_plugins(root) {
            Ok(p) => p,
            Err(e) => {
                tracing::warn!(error = %e, "Plugin reload skipped: could not list plugins");
                return 0;
            }
        };
        let mut loaded = 0usize;
        for plugin in plugins {
            let Some(ref server_config) = plugin.manifest.server else {
                // Client-only plugin — nothing to load into the WASM runtime.
                continue;
            };
            let plugin_id = plugin.manifest.id.clone();
            if plugin.manifest.has_legacy_server() {
                tracing::info!(plugin_id = %plugin_id, "Plugin built for the pre-v1 host interface; not loaded (needs an update)");
                continue;
            }
            let wasm_bytes = match crate::plugins::storage::get_plugin_wasm_bytes(root, &plugin_id) {
                Ok(b) => b,
                Err(e) => {
                    tracing::warn!(
                        plugin_id = %plugin_id,
                        error = %e,
                        "Plugin WASM unreadable; not loaded"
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
                    tracing::info!(plugin_id = %plugin_id, "Plugin loaded at startup");
                    loaded += 1;
                }
                Err(e) => {
                    tracing::warn!(
                        plugin_id = %plugin_id,
                        error = %e,
                        "Plugin failed to load"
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
        http: Option<Arc<PluginHttp>>,
        ai: Option<Arc<dyn PluginAi>>,
    ) -> Result<PluginResponse, RuntimeError> {
        let (instance_pre, permissions, data_dir) = {
            let instances = self.instances.read().await;
            let loaded = instances.get(plugin_id).ok_or_else(|| {
                RuntimeError::NotFound(format!("Plugin '{}' not loaded", plugin_id))
            })?;
            (loaded.instance_pre.clone(), loaded.permissions.clone(), loaded.data_dir.clone())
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
        let events = self.events();
        let note_hook = events.note_hook();
        tokio::task::spawn_blocking(move || {
            let settings = settings_json_for(&data_dir, &pid, root.as_deref());
            execute_handle_request(
                &engine,
                &instance_pre,
                &permissions,
                &pid,
                Trigger::Http,
                &method,
                &path,
                &body,
                root,
                http,
                ai,
                settings,
                note_hook,
                Some(events),
            )
        })
        .await
        .map_err(|e| RuntimeError::CallError(format!("Plugin call task failed: {}", e)))?
    }

    /// §69 `subscribe_events` — fan an observe-only event out to every loaded
    /// plugin that holds the permission and is enabled in `root`'s workspace.
    /// Fire-and-forget; see [`EventBus::emit`].
    pub fn dispatch_event(&self, event: PluginEvent, root: Option<PathBuf>) {
        if let Some(root) = root {
            self.events().emit(event, &root);
        }
    }

    /// §80 — a handle that raises plugin events, for write paths outside the
    /// API layer (the AI tool loop, plugin host functions).
    pub fn events(&self) -> EventBus {
        EventBus { engine: self.engine.clone(), instances: self.instances.clone(), note_hook: self.note_hook.clone() }
    }

    pub async fn is_loaded(&self, plugin_id: &str) -> bool {
        let instances = self.instances.read().await;
        instances.contains_key(plugin_id)
    }
}

/// §69 `subscribe_events` payload. Delivered to a subscribing plugin with
/// trigger `event` (method `"EVENT"`, path `"event"`), this JSON as the
/// request body. Observe-only — the plugin's answer is ignored, so it cannot
/// change the note.
///
/// §80 — raised by every write path (app, MCP, AI chat, batch actions, trash
/// restore, templates, import, git, plugins), not just the note API.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct PluginEvent {
    /// `note.created` | `note.saved` | `note.deleted` | `note.renamed` |
    /// `database.row_created` | `database.row_updated` |
    /// `database.row_deleted` | `workspace.changed` (many files changed at
    /// once, e.g. a git pull or restore: rescan what you track).
    #[serde(rename = "type")]
    pub kind: String,
    /// Workspace-relative path of the affected note or database (the new
    /// path on rename). Empty (and left out) for `workspace.changed`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub path: String,
    /// Previous path, present only on `note.renamed`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    /// Note body, present on create/save (absent on delete/rename).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    /// Database events: the row's id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_id: Option<String>,
    /// `database.row_created` / `row_updated`: the row (id + cells).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row: Option<serde_json::Value>,
    /// Who made the change, when it wasn't the person in the app: `mcp`,
    /// `ai`, `git` or `plugin:<id>`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

impl PluginEvent {
    /// A note event: `kind` is `note.created`, `note.saved`, … .
    pub fn note(kind: &str, path: &str) -> Self {
        Self { kind: kind.to_string(), path: path.to_string(), ..Default::default() }
    }

    /// A database row event: `kind` is `database.row_created`, … .
    pub fn row(kind: &str, db_path: &str, row_id: &str) -> Self {
        Self { kind: kind.to_string(), path: db_path.to_string(), row_id: Some(row_id.to_string()), ..Default::default() }
    }

    pub fn with_content(mut self, content: impl Into<String>) -> Self {
        self.content = Some(content.into());
        self
    }

    pub fn with_row(mut self, row: &impl serde::Serialize) -> Self {
        self.row = serde_json::to_value(row).ok();
        self
    }

    pub fn by(mut self, source: impl Into<String>) -> Self {
        self.source = Some(source.into());
        self
    }
}

/// §80 — raises plugin events. Cheap to clone; held by `PluginRuntime`, the
/// AI tool loop and the host state of plugin calls that may write.
#[derive(Clone)]
pub struct EventBus {
    engine: wasmtime::Engine,
    instances: Arc<RwLock<HashMap<String, LoadedInstance>>>,
    note_hook: Arc<std::sync::RwLock<Option<NoteWrittenHook>>>,
}

impl EventBus {
    /// The hook for notes a plugin writes, if one is set.
    pub(crate) fn note_hook(&self) -> Option<NoteWrittenHook> {
        self.note_hook.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Deliver `event` (in the workspace at `root`) to every loaded plugin
    /// with `subscribe_events` that's enabled there. Fully fire-and-forget:
    /// spawns detached tasks and returns at once, so a slow or failing
    /// handler never holds up or fails the write that raised the event.
    /// Handlers are bounded by fuel and the call budget, and get no HTTP, AI
    /// or event bus: events raised while handling an event are dropped, so
    /// plugins can't set off chains of events. An event a plugin raised
    /// (`source: "plugin:<id>"`) is not sent back to that plugin.
    ///
    /// Callable from async code and from blocking threads inside the Tokio
    /// runtime; does nothing outside a runtime.
    pub fn emit(&self, event: PluginEvent, root: &Path) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else { return };
        let instances = self.instances.clone();
        let engine = self.engine.clone();
        let note_hook = self.note_hook();
        let root = root.to_path_buf();
        handle.spawn(async move {
            type Target = (String, wasmtime::InstancePre<HostState>, Vec<PluginPermission>, PathBuf);
            let skip = event.source.as_deref().and_then(|s| s.strip_prefix("plugin:")).map(str::to_string);
            let targets: Vec<Target> = {
                let guard = instances.read().await;
                guard
                    .iter()
                    .filter(|(id, l)| {
                        l.permissions.contains(&PluginPermission::SubscribeEvents) && Some(id.as_str()) != skip.as_deref()
                    })
                    .map(|(id, l)| (id.clone(), l.instance_pre.clone(), l.permissions.clone(), l.data_dir.clone()))
                    .collect()
            };
            if targets.is_empty() {
                return;
            }
            let payload = match serde_json::to_string(&event) {
                Ok(p) => p,
                Err(_) => return,
            };
            for (pid, pre, perms, data_dir) in targets {
                let engine = engine.clone();
                let root = root.clone();
                let payload = payload.clone();
                let note_hook = note_hook.clone();
                tokio::task::spawn_blocking(move || {
                    // §79: only plugins enabled in the event's workspace hear it.
                    if !crate::plugins::workspace::is_enabled(&root, &pid) {
                        return;
                    }
                    let settings = settings_json_for(&data_dir, &pid, Some(&root));
                    if let Err(e) = execute_handle_request(
                        &engine, &pre, &perms, &pid, Trigger::Event, "EVENT", "event", &payload, Some(root), None, None, settings, note_hook, None,
                    ) {
                        tracing::debug!(plugin = %pid, error = %e, "§69 event handler failed (ignored)");
                    }
                });
            }
        });
    }
}

// ── Scheduler ────────────────────────────────────────────────────────────

/// Spawn the per-plugin scheduler task. On every tick it asks the roots
/// provider for the workspaces, and for each one that has the plugin enabled
/// (§79) reads the plugin's settings for it (so edits take effect without a
/// reload) and invokes the configured endpoint with that workspace as the
/// root via `execute_handle_request`. Errors are
/// logged and swallowed — the loop survives them so a momentary failure
/// (Moonraker down, etc.) doesn't kill the plugin.
#[allow(clippy::too_many_arguments)]
fn spawn_scheduler(
    engine: wasmtime::Engine,
    instance_pre: wasmtime::InstancePre<HostState>,
    permissions: Vec<PluginPermission>,
    plugin_id: String,
    plugins_root: PathBuf,
    schedule: PluginScheduleConfig,
    min_interval: Duration,
    roots: Arc<std::sync::RwLock<Option<RootsProvider>>>,
    events: EventBus,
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

        // §80: the shared plugin HTTP clients (redirects and DNS answers
        // re-checked). Fetched on a blocking thread: the first call builds
        // reqwest blocking clients, which own a runtime of their own.
        let http: Arc<PluginHttp> = match tokio::task::spawn_blocking(crate::plugins::http::clients).await {
            Ok(c) => c,
            Err(e) => {
                tracing::warn!("Scheduler {}: HTTP client task failed ({}); scheduler exiting", plugin_id, e);
                return;
            }
        };

        loop {
            ticker.tick().await;

            // §79: tick once per workspace that has this plugin enabled.
            let provider = roots.read().unwrap_or_else(|e| e.into_inner()).clone();
            let Some(provider) = provider else { continue };
            let candidates = provider().await;

            for root in candidates {
                let (pid_c, root_c, data_c) = (plugin_id.clone(), root.clone(), plugins_root.clone());
                let settings = match tokio::task::spawn_blocking(move || {
                    if !root_c.is_dir() || !crate::plugins::workspace::is_enabled(&root_c, &pid_c) {
                        return None;
                    }
                    Some(settings_json_for(&data_c, &pid_c, Some(&root_c)))
                })
                .await
                {
                    Ok(Some(s)) => s,
                    Ok(None) => continue,
                    Err(e) => {
                        tracing::warn!("Scheduler {}: settings task failed ({}); skipping", plugin_id, e);
                        continue;
                    }
                };

                let engine_c = engine.clone();
                let pre_c = instance_pre.clone();
                let perms_c = permissions.clone();
                let endpoint_c = schedule.endpoint.clone();
                let http_c = http.clone();
                let events_c = events.clone();
                let note_hook_c = events.note_hook();
                let pid_c = plugin_id.clone();
                let root_for_call = root.clone();
                let result = tokio::task::spawn_blocking(move || {
                    execute_handle_request(
                        &engine_c,
                        &pre_c,
                        &perms_c,
                        &pid_c,
                        Trigger::Schedule,
                        "POST",
                        &endpoint_c,
                        "",
                        Some(root_for_call),
                        Some(http_c),
                        None, // scheduler ticks have no AI bridge in v1
                        settings,
                        note_hook_c,
                        Some(events_c),
                    )
                })
                .await;

                match result {
                    Ok(Ok(resp)) if resp.status >= 400 => {
                        // An `Err` from the plugin's handler: nobody sees the
                        // answer of a tick, so the log is where it goes.
                        let body = String::from_utf8_lossy(&resp.body);
                        let msg = serde_json::from_str::<serde_json::Value>(&body)
                            .ok()
                            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
                            .unwrap_or_else(|| body.chars().take(300).collect());
                        tracing::warn!("Scheduler {} tick in {} answered {}: {}", plugin_id, root.display(), resp.status, msg);
                    }
                    Ok(Ok(_)) => {}
                    Ok(Err(e)) => {
                        tracing::warn!("Scheduler {} tick failed in {}: {}", plugin_id, root.display(), e);
                    }
                    Err(e) => {
                        tracing::warn!("Scheduler {} blocking task failed: {}", plugin_id, e);
                    }
                }
            }
        }
    })
}

/// Run one plugin call: a fresh instance, the v1 request envelope in, the
/// plugin's response out. Shared by endpoint calls, scheduler ticks and
/// events.
#[allow(clippy::too_many_arguments)]
fn execute_handle_request(
    engine: &wasmtime::Engine,
    instance_pre: &wasmtime::InstancePre<HostState>,
    permissions: &[PluginPermission],
    plugin_id: &str,
    trigger: Trigger,
    method: &str,
    path: &str,
    body: &str,
    root: Option<PathBuf>,
    http: Option<Arc<PluginHttp>>,
    ai: Option<Arc<dyn PluginAi>>,
    settings: String,
    note_hook: Option<NoteWrittenHook>,
    events: Option<EventBus>,
) -> Result<PluginResponse, RuntimeError> {
    let host_state = HostState {
        events,
        note_hook,
        permissions: permissions.to_vec(),
        plugin_id: Some(plugin_id.to_string()),
        root,
        http,
        ai,
        settings,
        limits: wasmtime::StoreLimitsBuilder::new()
            .memory_size(MAX_PLUGIN_MEMORY_BYTES)
            .table_elements(100_000)
            .instances(1)
            .tables(4)
            .memories(1)
            .build(),
        budget: CallBudget::new(),
        status: None,
        last_error: String::new(),
    };

    let mut store = wasmtime::Store::new(engine, host_state);
    store.limiter(|s| &mut s.limits);
    // Fuel guards against runaway loops, not from production workload sizing.
    // 1 billion units comfortably covers a Moonraker sync tick: JSON parse +
    // HTTP fetch + 50 SQLite INSERTs is on the order of tens of millions of
    // wasm instructions.
    store
        .set_fuel(1_000_000_000)
        .map_err(|e| RuntimeError::CallError(format!("Failed to set fuel: {}", e)))?;

    let instance = instance_pre
        .instantiate(&mut store)
        .map_err(|e| RuntimeError::InstantiateError(format!("Failed to instantiate: {}", e)))?;
    let request = host_v1::envelope(plugin_id, trigger, method, path, body);
    host_v1::call_handle(&mut store, &instance, request.as_bytes())
}

/// §82 — check `wasm` is a host interface v1 module hnotes can run (used at
/// install, before anything is written). The error is for the person
/// installing it.
pub fn validate_wasm(wasm: &[u8]) -> Result<(), String> {
    static ENGINE: std::sync::OnceLock<Option<wasmtime::Engine>> = std::sync::OnceLock::new();
    let engine = ENGINE
        .get_or_init(|| {
            let mut config = wasmtime::Config::new();
            config.consume_fuel(true);
            wasmtime::Engine::new(&config).ok()
        })
        .as_ref()
        .ok_or("the plugin runtime isn't available")?;
    let module = wasmtime::Module::from_binary(engine, wasm).map_err(|e| format!("its WASM doesn't load ({e})"))?;
    host_v1::check_module(&module)
}

/// §79 — the plugin's effective settings for `root` as a JSON object (`{}`
/// without a root or an installed manifest).
fn settings_json_for(data_dir: &Path, plugin_id: &str, root: Option<&Path>) -> String {
    let (Some(root), Ok(Some(plugin))) = (root, crate::plugins::storage::get_plugin(data_dir, plugin_id)) else {
        return "{}".to_string();
    };
    let secrets = crate::plugins::workspace::SecretStore::new(data_dir);
    let map = crate::plugins::workspace::effective_settings(&secrets, root, &plugin.manifest);
    serde_json::to_string(&map).unwrap_or_else(|_| "{}".to_string())
}

/// SSRF guard for `http_fetch`. Thin wrapper over the shared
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
pub(crate) fn is_url_allowed_with_perms(url: &str, permissions: &[PluginPermission]) -> bool {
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

    // ── v1 guests ────────────────────────────────────────────────────────

    /// Every v1 import, memory (page 0 for data segments, a bump heap from
    /// page 1), `hnotes_alloc`, and `$pack` / `$ptr` / `$len` helpers. A test
    /// adds its data segments and an `hnotes_handle`.
    const PRELUDE: &str = r#"
      (import "hnotes_v1" "last_error" (func $last_error (result i64)))
      (import "hnotes_v1" "log" (func $log (param i32 i32 i32) (result i64)))
      (import "hnotes_v1" "settings" (func $settings (result i64)))
      (import "hnotes_v1" "set_status" (func $set_status (param i32) (result i64)))
      (import "hnotes_v1" "file_read" (func $file_read (param i32 i32 i32) (result i64)))
      (import "hnotes_v1" "file_write" (func $file_write (param i32 i32 i32 i32 i32) (result i64)))
      (import "hnotes_v1" "file_list" (func $file_list (param i32 i32 i32) (result i64)))
      (import "hnotes_v1" "file_delete" (func $file_delete (param i32 i32 i32) (result i64)))
      (import "hnotes_v1" "file_swap" (func $file_swap (param i32 i32 i32 i32 i32 i32 i32) (result i64)))
      (import "hnotes_v1" "file_read_range" (func $file_read_range (param i32 i32 i32 i64 i32) (result i64)))
      (import "hnotes_v1" "file_stat" (func $file_stat (param i32 i32 i32) (result i64)))
      (import "hnotes_v1" "db_schema" (func $db_schema (param i32 i32) (result i64)))
      (import "hnotes_v1" "db_query" (func $db_query (param i32 i32 i32 i32) (result i64)))
      (import "hnotes_v1" "db_create" (func $db_create (param i32 i32 i32 i32) (result i64)))
      (import "hnotes_v1" "db_insert" (func $db_insert (param i32 i32 i32 i32) (result i64)))
      (import "hnotes_v1" "db_update" (func $db_update (param i32 i32 i32 i32 i32 i32) (result i64)))
      (import "hnotes_v1" "query" (func $query (param i32 i32) (result i64)))
      (import "hnotes_v1" "http_fetch" (func $http_fetch (param i32 i32) (result i64)))
      (import "hnotes_v1" "ai_complete" (func $ai_complete (param i32 i32) (result i64)))
      (memory (export "memory") 2)
      (global $heap (mut i32) (i32.const 65536))
      (func (export "hnotes_alloc") (param $n i32) (result i32)
        (local $p i32) (local $need i32)
        (local.set $p (global.get $heap))
        (global.set $heap (i32.add (local.get $p) (local.get $n)))
        (local.set $need
          (i32.sub (i32.div_u (i32.add (global.get $heap) (i32.const 65535)) (i32.const 65536)) (memory.size)))
        (if (i32.gt_s (local.get $need) (i32.const 0))
          (then (if (i32.eq (memory.grow (local.get $need)) (i32.const -1)) (then (return (i32.const 0))))))
        (local.get $p))
      (func $pack (param $p i32) (param $l i32) (result i64)
        (i64.or (i64.shl (i64.extend_i32_u (local.get $p)) (i64.const 32)) (i64.extend_i32_u (local.get $l))))
      (func $ptr (param $v i64) (result i32) (i32.wrap_i64 (i64.shr_u (local.get $v) (i64.const 32))))
      (func $len (param $v i64) (result i32) (i32.wrap_i64 (local.get $v)))
    "#;

    /// A v1 guest: the prelude plus `body`.
    fn guest(body: &str) -> Vec<u8> {
        wat::parse_str(format!("(module {PRELUDE} {body})")).expect("WAT should compile")
    }

    /// A data segment holding `s` at `off`.
    fn data(off: u32, s: &str) -> String {
        format!("(data (i32.const {off}) {s:?})")
    }

    /// A guest whose `hnotes_handle` returns the result of `expr` (an i64).
    fn returning(segments: &[(u32, &str)], expr: &str) -> Vec<u8> {
        let segs: String = segments.iter().map(|(o, s)| data(*o, s)).collect();
        guest(&format!(
            r#"{segs}
            (func (export "hnotes_handle") (param $p i32) (param $l i32) (result i64) {expr})"#
        ))
    }

    async fn loaded(id: &str, wasm: &[u8], perms: &[PluginPermission], data_dir: &Path) -> PluginRuntime {
        let runtime = PluginRuntime::new().unwrap();
        runtime.load_plugin(id, wasm, &["go".to_string()], None, perms, data_dir).await.expect("load_plugin");
        runtime
    }

    async fn call(runtime: &PluginRuntime, id: &str, root: &Path) -> Result<PluginResponse, RuntimeError> {
        runtime.call_handle_request(id, "POST", "go", "", Some(root.to_path_buf()), None, None).await
    }

    async fn call_text(runtime: &PluginRuntime, id: &str, root: &Path) -> String {
        call(runtime, id, root).await.expect("call_handle_request").text()
    }

    /// The error a call failed with.
    async fn call_err(runtime: &PluginRuntime, id: &str, root: &Path) -> String {
        call(runtime, id, root).await.expect_err("the call should fail").to_string()
    }

    async fn wait_for_file(path: &Path) -> Option<String> {
        for _ in 0..40 {
            if let Ok(s) = std::fs::read_to_string(path) {
                return Some(s);
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        None
    }

    // ── Loading ──────────────────────────────────────────────────────────

    /// Stage a plugin on disk under `<root>/.plugins/<id>/` so the
    /// reload-from-disk tests don't need the zip install path.
    fn stage_plugin_on_disk(root: &Path, id: &str, enabled: bool, with_server: bool) {
        let plugin_dir = root.join(crate::plugins::PLUGINS_DIR).join(id);
        std::fs::create_dir_all(&plugin_dir).unwrap();

        let manifest = if with_server {
            let wasm = include_bytes!("../../test-plugin/server/index.wasm");
            std::fs::write(plugin_dir.join("index.wasm"), wasm).unwrap();
            serde_json::json!({
                "id": id,
                "name": format!("Test {}", id),
                "version": "1.0.0",
                "description": "reload test",
                "permissions": [],
                "server": { "wasm": "index.wasm", "interface": 1, "endpoints": ["go"] }
            })
        } else {
            serde_json::json!({
                "id": id,
                "name": format!("Test {}", id),
                "version": "1.0.0",
                "description": "client-only reload test",
                "permissions": [],
                "client": { "settings_view": "settings.html" }
            })
        };
        std::fs::write(
            plugin_dir.join(crate::plugins::storage::PLUGIN_MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        let state = serde_json::json!({ "enabled": enabled });
        std::fs::write(plugin_dir.join("state.json"), serde_json::to_string(&state).unwrap()).unwrap();
    }

    #[tokio::test]
    async fn test_load_installed_plugins_loads_server_plugins() {
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "reload-target", true, true);
        let runtime = PluginRuntime::new().unwrap();
        assert!(!runtime.is_loaded("reload-target").await);
        assert_eq!(runtime.load_installed_plugins(tmp.path()).await, 1);
        assert!(runtime.is_loaded("reload-target").await);
    }

    #[tokio::test]
    async fn test_load_installed_plugins_ignores_the_old_enabled_flag() {
        // §79: whether a plugin runs is decided per workspace at call time.
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "disabled-plugin", false, true);
        let runtime = PluginRuntime::new().unwrap();
        assert_eq!(runtime.load_installed_plugins(tmp.path()).await, 1);
        assert!(runtime.is_loaded("disabled-plugin").await);
    }

    #[tokio::test]
    async fn test_load_installed_plugins_skips_client_only_and_old_interface() {
        let tmp = tempfile::tempdir().unwrap();
        stage_plugin_on_disk(tmp.path(), "client-only", true, false);
        stage_plugin_on_disk(tmp.path(), "yes-server", true, true);
        stage_plugin_on_disk(tmp.path(), "old-server", true, true);
        // §82: a manifest without `server.interface` is a pre-v1 install.
        let m = tmp.path().join(crate::plugins::PLUGINS_DIR).join("old-server/manifest.json");
        let mut v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&m).unwrap()).unwrap();
        v["server"].as_object_mut().unwrap().remove("interface");
        std::fs::write(&m, v.to_string()).unwrap();

        let runtime = PluginRuntime::new().unwrap();
        assert_eq!(runtime.load_installed_plugins(tmp.path()).await, 1);
        assert!(runtime.is_loaded("yes-server").await);
        assert!(!runtime.is_loaded("client-only").await);
        assert!(!runtime.is_loaded("old-server").await);
    }

    #[tokio::test]
    async fn test_load_installed_plugins_empty_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let runtime = PluginRuntime::new().unwrap();
        assert_eq!(runtime.load_installed_plugins(tmp.path()).await, 0);
    }

    #[tokio::test]
    async fn test_is_loaded() {
        let runtime = PluginRuntime::new().unwrap();
        assert!(!runtime.is_loaded("test-plugin").await);
    }

    #[test]
    fn test_test_plugin_is_a_v1_module() {
        let wasm = include_bytes!("../../test-plugin/server/index.wasm");
        validate_wasm(wasm).expect("the test plugin should be a valid v1 module");
    }

    /// §82: a module built for the old interface, one that imports a host
    /// function this hnotes doesn't have, and one missing an export are all
    /// refused with a sentence saying why.
    #[tokio::test]
    async fn test_modules_that_are_not_v1_are_refused() {
        let old = wat::parse_str(
            r#"(module
                (import "hnotes" "hnotes_read_note" (func (param i32 i32 i32 i32) (result i32)))
                (memory (export "memory") 1)
                (func (export "handle_request") (result i32) i32.const 0))"#,
        )
        .unwrap();
        let err = validate_wasm(&old).unwrap_err();
        assert!(err.contains("older hnotes"), "{err}");
        let runtime = PluginRuntime::new().unwrap();
        let load = runtime.load_plugin("old", &old, &[], None, &[], Path::new("/nonexistent")).await;
        assert!(matches!(load, Err(RuntimeError::LoadError(ref m)) if m.contains("older hnotes")));

        let future = wat::parse_str(format!(
            r#"(module
                (import "hnotes_v1" "teleport" (func (result i64)))
                {PRELUDE}
                (func (export "hnotes_handle") (param i32 i32) (result i64) i64.const 0))"#
        ))
        .unwrap();
        let err = validate_wasm(&future).unwrap_err();
        assert!(err.contains("'teleport'"), "{err}");

        let no_alloc = wat::parse_str(
            r#"(module (memory (export "memory") 1)
                (func (export "hnotes_handle") (param i32 i32) (result i64) i64.const 0))"#,
        )
        .unwrap();
        assert!(validate_wasm(&no_alloc).unwrap_err().contains("hnotes_alloc"));
    }

    // ── The request envelope and the response ────────────────────────────

    #[tokio::test]
    async fn test_plugin_gets_the_request_envelope() {
        let tmp = tempfile::tempdir().unwrap();
        // Answers with its own input.
        let wasm = returning(&[], "(call $pack (local.get $p) (local.get $l))");
        let runtime = loaded("echo-env", &wasm, &[], tmp.path()).await;
        let resp = runtime
            .call_handle_request("echo-env", "PUT", "stamp", r#"{"kind":"slash"}"#, Some(tmp.path().into()), None, None)
            .await
            .unwrap();
        assert_eq!(resp.status, 200);
        let mut env: serde_json::Value = serde_json::from_slice(&resp.body).unwrap();
        let now = env.as_object_mut().unwrap().remove("now_ms").and_then(|v| v.as_i64()).unwrap();
        assert!((now - chrono::Utc::now().timestamp_millis()).abs() < 60_000, "now_ms is the time of the call");
        assert_eq!(
            env,
            serde_json::json!({
                "interface": 1, "plugin": "echo-env", "trigger": "http",
                "method": "PUT", "path": "stamp", "body": r#"{"kind":"slash"}"#
            })
        );
    }

    #[tokio::test]
    async fn test_plugin_sets_the_status_and_logs() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = returning(
            &[(0, "teapot"), (32, "brewing")],
            "(drop (call $log (i32.const 1) (i32.const 32) (i32.const 7)))
             (drop (call $set_status (i32.const 418)))
             (call $pack (i32.const 0) (i32.const 6))",
        );
        let runtime = loaded("teapot", &wasm, &[], tmp.path()).await;
        let resp = call(&runtime, "teapot", tmp.path()).await.unwrap();
        assert_eq!((resp.status, resp.text().as_str()), (418, "teapot"));
    }

    #[tokio::test]
    async fn test_a_failed_host_call_says_why() {
        let tmp = tempfile::tempdir().unwrap();
        // Without read_notes: returns file_read's error code as its own.
        let wasm = returning(&[(0, "a.md")], "(call $file_read (i32.const 0) (i32.const 0) (i32.const 4))");
        let runtime = loaded("no-perms", &wasm, &[], tmp.path()).await;
        let err = call_err(&runtime, "no-perms", tmp.path()).await;
        assert!(err.contains("error -3") && err.contains("read_notes"), "{err}");
    }

    // ── Workspace files ──────────────────────────────────────────────────

    #[tokio::test]
    async fn test_read_and_write_notes() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("hello.md"), "Hello plugin!").unwrap();
        let wasm = returning(
            &[(0, "hello.md"), (32, "Notes/plugin-wrote.md"), (64, "WrittenByPlugin")],
            "(drop (call $file_write (i32.const 0) (i32.const 32) (i32.const 21) (i32.const 64) (i32.const 15)))
             (call $file_read (i32.const 0) (i32.const 0) (i32.const 8))",
        );
        let runtime = loaded("rw", &wasm, &[PluginPermission::ReadNotes, PluginPermission::WriteNotes], tmp.path()).await;
        assert_eq!(call_text(&runtime, "rw", tmp.path()).await, "Hello plugin!");
        assert_eq!(std::fs::read_to_string(tmp.path().join("Notes/plugin-wrote.md")).unwrap(), "WrittenByPlugin");
    }

    #[tokio::test]
    async fn test_notes_permissions_cover_only_notes() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("data.json"), "{}").unwrap();
        let read = returning(&[(0, "data.json")], "(call $file_read (i32.const 0) (i32.const 0) (i32.const 9))");
        let runtime = loaded("notes-only", &read, &[PluginPermission::ReadNotes], tmp.path()).await;
        let err = call_err(&runtime, "notes-only", tmp.path()).await;
        assert!(err.contains("error -3") && err.contains("read_files"), "{err}");

        let write = returning(&[(0, "x.json"), (16, "{}")], "(call $file_write (i32.const 0) (i32.const 0) (i32.const 6) (i32.const 16) (i32.const 2))");
        let runtime = loaded("notes-only-w", &write, &[PluginPermission::WriteNotes], tmp.path()).await;
        assert!(call_err(&runtime, "notes-only-w", tmp.path()).await.contains("write_files"));
        assert!(!tmp.path().join("x.json").exists());
    }

    #[tokio::test]
    async fn test_listing_shows_notes_or_all_files_and_never_hidden_ones() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("Projects")).unwrap();
        std::fs::create_dir_all(tmp.path().join(".hnotes/config")).unwrap();
        std::fs::write(tmp.path().join("Projects/Plan.md"), "x").unwrap();
        std::fs::write(tmp.path().join("Projects/photo.png"), "x").unwrap();
        std::fs::write(tmp.path().join("Inbox.md"), "x").unwrap();
        std::fs::write(tmp.path().join(".hnotes/config/plugins.json"), "{}").unwrap();
        let list_all = returning(&[], "(call $file_list (i32.const 0) (i32.const 0) (i32.const 0))");
        let list_projects = returning(&[(0, "Projects/")], "(call $file_list (i32.const 0) (i32.const 0) (i32.const 9))");

        let runtime = loaded("ls-notes", &list_all, &[PluginPermission::ReadNotes], tmp.path()).await;
        let got: Vec<String> = serde_json::from_str(&call_text(&runtime, "ls-notes", tmp.path()).await).unwrap();
        assert_eq!(got, vec!["Inbox.md", "Projects/Plan.md"]);

        let runtime = loaded("ls-files", &list_projects, &[PluginPermission::ReadFiles], tmp.path()).await;
        let got: Vec<String> = serde_json::from_str(&call_text(&runtime, "ls-files", tmp.path()).await).unwrap();
        assert_eq!(got, vec!["Projects/Plan.md", "Projects/photo.png"]);
    }

    /// §82: plugins can't reach hidden folders (`.hnotes` holds plugin
    /// settings and other plugins' data), escape the workspace, write a
    /// database file directly, or delete workspace files.
    #[tokio::test]
    async fn test_workspace_paths_are_guarded() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        let perms = [PluginPermission::ReadFiles, PluginPermission::WriteFiles, PluginPermission::PluginStorage];
        for (i, (path, expect)) in [
            (".hnotes/config/plugins.json", "error -5"),
            ("Notes/.git/config", "error -5"),
            ("../escape.md", "error -5"),
            ("/etc/x.md", "error -5"),
            ("Tasks.hnotesdb", "error -5"),
            ("Tasks.hnotesdb.jsonl", "error -5"),
        ]
        .into_iter()
        .enumerate()
        {
            let wasm = returning(
                &[(0, path), (128, "x")],
                &format!("(call $file_write (i32.const 0) (i32.const 0) (i32.const {}) (i32.const 128) (i32.const 1))", path.len()),
            );
            let id = format!("guard-{i}");
            let runtime = loaded(&id, &wasm, &perms, tmp.path()).await;
            let err = call_err(&runtime, &id, &ws).await;
            assert!(err.contains(expect), "{path}: {err}");
        }
        assert!(!tmp.path().join("escape.md").exists());
        assert!(!ws.join(".hnotes/config/plugins.json").exists());

        std::fs::write(ws.join("keep.md"), "x").unwrap();
        let wasm = returning(&[(0, "keep.md")], "(call $file_delete (i32.const 0) (i32.const 0) (i32.const 7))");
        let runtime = loaded("no-delete", &wasm, &perms, tmp.path()).await;
        assert!(call_err(&runtime, "no-delete", &ws).await.contains("error -3"));
        assert!(ws.join("keep.md").exists());
    }

    #[tokio::test]
    async fn test_binary_files_round_trip() {
        let tmp = tempfile::tempdir().unwrap();
        // Writes 3 raw bytes (0xFF, NUL, 'A') to out.bin, then reads them back.
        let wasm = returning(
            &[(0, "assets/out.bin")],
            r#"(i32.store8 (i32.const 32) (i32.const 255))
               (i32.store8 (i32.const 33) (i32.const 0))
               (i32.store8 (i32.const 34) (i32.const 65))
               (drop (call $file_write (i32.const 0) (i32.const 0) (i32.const 14) (i32.const 32) (i32.const 3)))
               (call $file_read (i32.const 0) (i32.const 0) (i32.const 14))"#,
        );
        let runtime = loaded("bin", &wasm, &[PluginPermission::ReadFiles, PluginPermission::WriteFiles], tmp.path()).await;
        let resp = call(&runtime, "bin", tmp.path()).await.unwrap();
        assert_eq!(resp.body, vec![0xff, 0x00, 0x41]);
        assert_eq!(std::fs::read(tmp.path().join("assets/out.bin")).unwrap(), vec![0xff, 0x00, 0x41]);
    }

    /// A file larger than the interface's limit is refused before it's read.
    #[tokio::test]
    async fn test_files_over_the_limit_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let f = std::fs::File::create(tmp.path().join("big.bin")).unwrap();
        f.set_len(host_v1::MAX_IO_BYTES as u64 + 1).unwrap(); // sparse: nothing written
        let wasm = returning(&[(0, "big.bin")], "(call $file_read (i32.const 0) (i32.const 0) (i32.const 7))");
        let runtime = loaded("big", &wasm, &[PluginPermission::ReadFiles], tmp.path()).await;
        assert!(call_err(&runtime, "big", tmp.path()).await.contains("error -6"));
    }

    // ── The plugin's own data ────────────────────────────────────────────

    #[tokio::test]
    async fn test_plugin_data_round_trips_and_needs_its_permission() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = returning(
            &[(0, "cache/state.json"), (32, "{\"n\":1}"), (64, "gone.txt")],
            "(drop (call $file_write (i32.const 1) (i32.const 0) (i32.const 16) (i32.const 32) (i32.const 7)))
             (drop (call $file_write (i32.const 1) (i32.const 64) (i32.const 8) (i32.const 32) (i32.const 7)))
             (drop (call $file_delete (i32.const 1) (i32.const 64) (i32.const 8)))
             (call $file_list (i32.const 1) (i32.const 0) (i32.const 0))",
        );
        let runtime = loaded("store", &wasm, &[PluginPermission::PluginStorage], tmp.path()).await;
        let listed: Vec<String> = serde_json::from_str(&call_text(&runtime, "store", tmp.path()).await).unwrap();
        assert_eq!(listed, vec!["cache/state.json"]);
        assert_eq!(
            std::fs::read_to_string(tmp.path().join(".hnotes/plugins/store/cache/state.json")).unwrap(),
            "{\"n\":1}"
        );

        let runtime = loaded("no-store", &wasm, &[], tmp.path()).await;
        assert!(call_err(&runtime, "no-store", tmp.path()).await.contains("plugin_storage"));
        assert!(!tmp.path().join(".hnotes/plugins/no-store").exists());
    }

    /// `file_swap` writes only when the file still holds what the plugin
    /// read (or, with length -1, doesn't exist yet); otherwise -7.
    #[tokio::test]
    async fn test_plugin_data_swap_is_compare_and_set() {
        let tmp = tempfile::tempdir().unwrap();
        // 0 "s", 8 "t", 16 "a", 24 "b", 32 "c", 40 "x"
        let wasm = returning(
            &[(0, "s"), (8, "t"), (16, "a"), (24, "b"), (32, "c"), (40, "x")],
            "(drop (call $file_write (i32.const 1) (i32.const 0) (i32.const 1) (i32.const 16) (i32.const 1)))
             ;; s holds a, not b: conflict
             (if (i64.ne (call $file_swap (i32.const 1) (i32.const 0) (i32.const 1) (i32.const 24) (i32.const 1) (i32.const 32) (i32.const 1)) (i64.const -7)) (then unreachable))
             ;; s holds a: a -> c
             (if (i64.ne (call $file_swap (i32.const 1) (i32.const 0) (i32.const 1) (i32.const 16) (i32.const 1) (i32.const 32) (i32.const 1)) (i64.const 0)) (then unreachable))
             ;; s exists, so 'only if new' conflicts
             (if (i64.ne (call $file_swap (i32.const 1) (i32.const 0) (i32.const 1) (i32.const 0) (i32.const -1) (i32.const 40) (i32.const 1)) (i64.const -7)) (then unreachable))
             ;; t doesn't exist: created
             (if (i64.ne (call $file_swap (i32.const 1) (i32.const 8) (i32.const 1) (i32.const 0) (i32.const -1) (i32.const 40) (i32.const 1)) (i64.const 0)) (then unreachable))
             ;; the workspace space is refused
             (if (i64.ne (call $file_swap (i32.const 0) (i32.const 8) (i32.const 1) (i32.const 0) (i32.const -1) (i32.const 40) (i32.const 1)) (i64.const -5)) (then unreachable))
             (call $file_list (i32.const 1) (i32.const 0) (i32.const 0))",
        );
        let runtime = loaded("swap", &wasm, &[PluginPermission::PluginStorage], tmp.path()).await;
        let listed: Vec<String> = serde_json::from_str(&call_text(&runtime, "swap", tmp.path()).await).unwrap();
        assert_eq!(listed, vec!["s", "t"]);
        let dir = tmp.path().join(".hnotes/plugins/swap");
        assert_eq!(std::fs::read_to_string(dir.join("s")).unwrap(), "c");
        assert_eq!(std::fs::read_to_string(dir.join("t")).unwrap(), "x");
        assert!(!tmp.path().join("t").exists());
    }

    /// `file_read_range` reads part of a file, even one too big for
    /// `file_read`; `file_stat` gives its size and change time.
    #[tokio::test]
    async fn test_file_read_range_and_stat() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("m.bin"), b"0123456789").unwrap();
        let big = std::fs::File::create(tmp.path().join("big.bin")).unwrap();
        big.set_len(40 * 1024 * 1024).unwrap();
        drop(big);
        {
            use std::io::{Seek, SeekFrom, Write};
            let mut f = std::fs::OpenOptions::new().write(true).open(tmp.path().join("big.bin")).unwrap();
            f.seek(SeekFrom::Start(40 * 1024 * 1024 - 3)).unwrap();
            f.write_all(b"end").unwrap();
        }
        let perms = [PluginPermission::ReadFiles];
        let run = |expr: &str| returning(&[(0, "m.bin"), (16, "big.bin")], expr);

        let rt = loaded("rr1", &run("(call $file_read_range (i32.const 0) (i32.const 0) (i32.const 5) (i64.const 3) (i32.const 4))"), &perms, tmp.path()).await;
        assert_eq!(call_text(&rt, "rr1", tmp.path()).await, "3456");
        // Running off the end gives what is there; past the end, nothing.
        let rt = loaded("rr2", &run("(call $file_read_range (i32.const 0) (i32.const 0) (i32.const 5) (i64.const 8) (i32.const 100))"), &perms, tmp.path()).await;
        assert_eq!(call_text(&rt, "rr2", tmp.path()).await, "89");
        let rt = loaded("rr3", &run("(call $file_read_range (i32.const 0) (i32.const 0) (i32.const 5) (i64.const 50) (i32.const 4))"), &perms, tmp.path()).await;
        assert_eq!(call_text(&rt, "rr3", tmp.path()).await, "");
        // A 40 MiB file: file_read refuses it, a range of it is fine.
        let rt = loaded("rr4", &run("(call $file_read (i32.const 0) (i32.const 16) (i32.const 7))"), &perms, tmp.path()).await;
        assert!(call_err(&rt, "rr4", tmp.path()).await.contains("error -6"));
        let rt = loaded("rr5", &run("(call $file_read_range (i32.const 0) (i32.const 16) (i32.const 7) (i64.const 41943037) (i32.const 3))"), &perms, tmp.path()).await;
        assert_eq!(call_text(&rt, "rr5", tmp.path()).await, "end");

        let rt = loaded("st", &run("(call $file_stat (i32.const 0) (i32.const 0) (i32.const 5))"), &perms, tmp.path()).await;
        let stat: serde_json::Value = serde_json::from_str(&call_text(&rt, "st", tmp.path()).await).unwrap();
        assert_eq!(stat["size"], 10);
        assert_eq!(stat["is_dir"], false);
        assert!(stat["modified_ms"].as_i64().unwrap() > 1_600_000_000_000);

        // Same permission rule as file_read.
        let rt = loaded("rr6", &run("(call $file_stat (i32.const 0) (i32.const 0) (i32.const 5))"), &[], tmp.path()).await;
        assert!(call_err(&rt, "rr6", tmp.path()).await.contains("error -3"));
    }

    #[tokio::test]
    async fn test_plugin_data_cannot_escape_its_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = returning(
            &[(0, "../other/x"), (32, "x")],
            "(call $file_write (i32.const 1) (i32.const 0) (i32.const 10) (i32.const 32) (i32.const 1))",
        );
        let runtime = loaded("jail", &wasm, &[PluginPermission::PluginStorage], tmp.path()).await;
        assert!(call_err(&runtime, "jail", tmp.path()).await.contains("error -5"));
        assert!(!tmp.path().join(".hnotes/plugins/other").exists());
    }

    // ── Settings, budget, memory ─────────────────────────────────────────

    /// The plugin's settings for the call's workspace: manifest defaults,
    /// the workspace's settings, its secrets.
    #[tokio::test]
    async fn test_settings_are_per_workspace_and_include_secrets() {
        let data_dir = tempfile::tempdir().unwrap();
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let dir = data_dir.path().join(".plugins/cfg-echo");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            serde_json::json!({
                "id": "cfg-echo", "name": "Echo", "version": "1.0.0", "description": "",
                "permissions": [],
                "server": { "wasm": "x.wasm", "interface": 1, "endpoints": ["go"] },
                "settings": [
                    { "key": "colour", "label": "Colour", "type": "string", "default": "red" },
                    { "key": "token", "label": "Token", "type": "string", "secret": true }
                ]
            })
            .to_string(),
        )
        .unwrap();
        let manifest = crate::plugins::storage::get_plugin(data_dir.path(), "cfg-echo").unwrap().unwrap().manifest;
        crate::plugins::workspace::save_settings(
            a.path(),
            &manifest,
            &HashMap::from([("colour".to_string(), "blue".to_string())]),
        )
        .unwrap();
        crate::plugins::workspace::SecretStore::new(data_dir.path()).set(a.path(), "cfg-echo", "token", Some("s3cret")).unwrap();

        let wasm = returning(&[], "(call $settings)");
        let runtime = loaded("cfg-echo", &wasm, &[], data_dir.path()).await;
        let got = |s: String| serde_json::from_str::<serde_json::Value>(&s).unwrap();
        assert_eq!(got(call_text(&runtime, "cfg-echo", a.path()).await), serde_json::json!({ "colour": "blue", "token": "s3cret" }));
        assert_eq!(got(call_text(&runtime, "cfg-echo", b.path()).await), serde_json::json!({ "colour": "red" }));
    }

    /// §80 — after MAX_HOST_CALLS host calls, host functions refuse (-4).
    #[tokio::test]
    async fn test_host_call_budget_runs_out() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = returning(
            &[(0, "budget"), (16, "under"), (32, "early")],
            &format!(
                r#"(local $i i32)
                (block $done
                  (loop $l
                    (if (i64.eq (call $settings) (i64.const -4))
                      (then (return (call $pack (i32.const 32) (i32.const 5)))))
                    (local.set $i (i32.add (local.get $i) (i32.const 1)))
                    (br_if $l (i32.lt_u (local.get $i) (i32.const {max})))))
                (if (result i64) (i64.eq (call $settings) (i64.const -4))
                  (then (call $pack (i32.const 0) (i32.const 6)))
                  (else (call $pack (i32.const 16) (i32.const 5))))"#,
                max = MAX_HOST_CALLS
            ),
        );
        let runtime = loaded("budget", &wasm, &[], tmp.path()).await;
        assert_eq!(call_text(&runtime, "budget", tmp.path()).await, "budget");
    }

    /// §80 — a plugin can't grow its memory past MAX_PLUGIN_MEMORY_BYTES.
    #[tokio::test]
    async fn test_plugin_memory_is_capped() {
        let tmp = tempfile::tempdir().unwrap();
        let pages_over = (MAX_PLUGIN_MEMORY_BYTES / 65536) as i32;
        let wasm = returning(
            &[(0, "capped"), (16, "grew")],
            &format!(
                r#"(if (result i64)
                  (i32.and
                    (i32.eq (memory.grow (i32.const {pages_over})) (i32.const -1))
                    (i32.ne (memory.grow (i32.const 16)) (i32.const -1)))
                  (then (call $pack (i32.const 0) (i32.const 6)))
                  (else (call $pack (i32.const 16) (i32.const 4))))"#
            ),
        );
        let runtime = loaded("mem", &wasm, &[], tmp.path()).await;
        assert_eq!(call_text(&runtime, "mem", tmp.path()).await, "capped");
    }

    // ── AI, query, databases ─────────────────────────────────────────────

    struct MockAi(Result<String, String>);
    impl PluginAi for MockAi {
        fn complete(&self, _prompt: &str) -> Result<String, String> {
            self.0.clone()
        }
    }

    #[tokio::test]
    async fn test_ai_complete() {
        let tmp = tempfile::tempdir().unwrap();
        let wasm = returning(&[(0, "Say hi")], "(call $ai_complete (i32.const 0) (i32.const 6))");
        let ai = || -> Option<Arc<dyn PluginAi>> { Some(Arc::new(MockAi(Ok("mock-completion".into())))) };
        let go = |rt: PluginRuntime, id: &'static str, ai: Option<Arc<dyn PluginAi>>, root: PathBuf| async move {
            rt.call_handle_request(id, "POST", "go", "", Some(root), None, ai).await
        };

        let runtime = loaded("ai", &wasm, &[PluginPermission::UseAi], tmp.path()).await;
        assert_eq!(go(runtime, "ai", ai(), tmp.path().into()).await.unwrap().text(), "mock-completion");

        let runtime = loaded("ai-noperm", &wasm, &[], tmp.path()).await;
        let err = go(runtime, "ai-noperm", ai(), tmp.path().into()).await.unwrap_err().to_string();
        assert!(err.contains("use_ai"), "{err}");

        let runtime = loaded("ai-nobridge", &wasm, &[PluginPermission::UseAi], tmp.path()).await;
        let err = go(runtime, "ai-nobridge", None, tmp.path().into()).await.unwrap_err().to_string();
        assert!(err.contains("AI isn't available"), "{err}");
    }

    #[tokio::test]
    async fn test_query_notes() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.md"), "---\nstatus: draft\n---\nAlpha").unwrap();
        std::fs::write(tmp.path().join("b.md"), "---\nstatus: done\n---\nBeta").unwrap();
        let q = r#"{"from":"notes","sql":"SELECT name FROM notes ORDER BY name"}"#;
        let wasm = returning(&[(0, q)], &format!("(call $query (i32.const 0) (i32.const {}))", q.len()));

        let runtime = loaded("q", &wasm, &[PluginPermission::Query], tmp.path()).await;
        let result = call_text(&runtime, "q", tmp.path()).await;
        assert!(result.contains("\"columns\"") && result.contains("\"a\"") && result.contains("\"b\""), "{result}");

        let runtime = loaded("q-noperm", &wasm, &[], tmp.path()).await;
        assert!(call_err(&runtime, "q-noperm", tmp.path()).await.contains("'query'"));
    }

    /// A plugin creates a database at the exact path it names, adds a row,
    /// updates it, reads the schema and queries it.
    #[tokio::test]
    async fn test_databases() {
        let tmp = tempfile::tempdir().unwrap();
        let schema = r#"{"name":"Print History","columns":[{"id":"col_file","name":"File","type":"text"},{"id":"col_dur","name":"Duration","type":"number"}]}"#;
        let row = r#"{"col_file":"benchy.gcode","col_dur":42}"#;
        let path = "Logs/prints";
        let wasm = returning(
            &[(0, path), (32, schema), (512, row)],
            &format!(
                "(drop (call $db_create (i32.const 0) (i32.const {pl}) (i32.const 32) (i32.const {sl})))
                 (call $db_insert (i32.const 0) (i32.const {pl}) (i32.const 512) (i32.const {rl}))",
                pl = path.len(),
                sl = schema.len(),
                rl = row.len()
            ),
        );
        let runtime = loaded("db", &wasm, &[PluginPermission::WriteDatabases], tmp.path()).await;
        let inserted: serde_json::Value = serde_json::from_str(&call_text(&runtime, "db", tmp.path()).await).unwrap();
        assert!(inserted["id"].as_str().unwrap().starts_with("row_"));
        assert_eq!(inserted["fields"]["col_file"], "benchy.gcode");
        // The file is at the path the plugin named, not one made from the name.
        assert!(tmp.path().join("Logs/prints.hnotesdb").is_file());
        let db = crate::databases::storage::get_database(tmp.path(), "Logs/prints").unwrap();
        assert_eq!(db.schema.name, "Print History");
        assert_eq!(db.rows.len(), 1);

        // Creating it again is refused; db_schema finds it; db_query reads it.
        let row_id = inserted["id"].as_str().unwrap().to_string();
        let fields = r#"{"col_dur":43}"#;
        let sql = "SELECT [File], [Duration] FROM data";
        let wasm = returning(
            &[(0, path), (32, schema), (512, &row_id), (600, fields), (700, sql)],
            &format!(
                "(if (i64.ne (call $db_create (i32.const 0) (i32.const {pl}) (i32.const 32) (i32.const {sl})) (i64.const -5))
                   (then (unreachable)))
                 (if (i64.lt_s (call $db_schema (i32.const 0) (i32.const {pl})) (i64.const 1)) (then (unreachable)))
                 (drop (call $db_update (i32.const 0) (i32.const {pl}) (i32.const 512) (i32.const {il}) (i32.const 600) (i32.const {fl})))
                 (call $db_query (i32.const 0) (i32.const {pl}) (i32.const 700) (i32.const {ql}))",
                pl = path.len(),
                sl = schema.len(),
                il = row_id.len(),
                fl = fields.len(),
                ql = sql.len()
            ),
        );
        let perms = [PluginPermission::ReadDatabases, PluginPermission::WriteDatabases];
        let runtime = loaded("db2", &wasm, &perms, tmp.path()).await;
        let q: serde_json::Value = serde_json::from_str(&call_text(&runtime, "db2", tmp.path()).await).unwrap();
        // (An editable single-database query also carries the row id first.)
        let r = q["rows"][0].as_array().unwrap().clone();
        assert_eq!(r[r.len() - 2], "benchy.gcode");
        assert_eq!(r[r.len() - 1].as_f64(), Some(43.0));
    }

    #[tokio::test]
    async fn test_databases_need_their_permissions() {
        let tmp = tempfile::tempdir().unwrap();
        let schema = r#"{"name":"P","columns":[]}"#;
        let wasm = returning(
            &[(0, "p"), (16, schema)],
            &format!("(call $db_create (i32.const 0) (i32.const 1) (i32.const 16) (i32.const {}))", schema.len()),
        );
        let runtime = loaded("db-noperm", &wasm, &[PluginPermission::ReadDatabases], tmp.path()).await;
        assert!(call_err(&runtime, "db-noperm", tmp.path()).await.contains("write_databases"));
        assert!(!tmp.path().join("p.hnotesdb").exists());
    }

    // ── HTTP ─────────────────────────────────────────────────────────────

    /// A one-request HTTP server on 127.0.0.1; returns its base URL.
    fn one_shot_server(response: &'static str) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            if let Some(Ok(mut s)) = listener.incoming().next() {
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf);
                let _ = s.write_all(response.as_bytes());
            }
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn test_http_fetch_returns_status_headers_and_body() {
        let tmp = tempfile::tempdir().unwrap();
        let base = one_shot_server("HTTP/1.1 201 Created\r\nContent-Type: text/plain\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello");
        let req = format!(r#"{{"url":"{base}/x","method":"POST","headers":{{"X-A":"1"}},"body":"ping"}}"#);
        let wasm = returning(&[(0, &req)], &format!("(call $http_fetch (i32.const 0) (i32.const {}))", req.len()));
        let http = tokio::task::spawn_blocking(crate::plugins::http::clients).await.unwrap();

        let perms = [PluginPermission::HttpFetch, PluginPermission::LocalHttpFetch];
        let runtime = loaded("http", &wasm, &perms, tmp.path()).await;
        let resp = runtime
            .call_handle_request("http", "POST", "go", "", Some(tmp.path().into()), Some(http.clone()), None)
            .await
            .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&resp.body).unwrap();
        assert_eq!((v["status"].as_u64(), v["body"].as_str()), (Some(201), Some("hello")));
        assert_eq!(v["headers"]["content-type"], "text/plain");

        // Without local_http_fetch a local address is refused, and says so.
        let runtime = loaded("http-nolocal", &wasm, &[PluginPermission::HttpFetch], tmp.path()).await;
        let err = runtime
            .call_handle_request("http-nolocal", "POST", "go", "", Some(tmp.path().into()), Some(http), None)
            .await
            .unwrap_err()
            .to_string();
        assert!(err.contains("local_http_fetch"), "{err}");
    }

    // ── Events ───────────────────────────────────────────────────────────

    #[test]
    fn plugin_event_serializes_with_type_and_optional_fields() {
        let renamed = PluginEvent { old_path: Some("old.md".into()), ..PluginEvent::note("note.renamed", "new.md") };
        let v = serde_json::to_value(&renamed).unwrap();
        assert_eq!(v["type"], "note.renamed");
        assert_eq!(v["path"], "new.md");
        assert_eq!(v["old_path"], "old.md");
        assert!(v.get("content").is_none(), "content omitted when None");
        assert!(v.get("source").is_none() && v.get("row_id").is_none() && v.get("row").is_none());

        let row = PluginEvent::row("database.row_updated", "Tasks.hnotesdb", "r1")
            .with_row(&serde_json::json!({"id": "r1", "fields": {"c1": "Done"}}))
            .by("mcp");
        let v = serde_json::to_value(&row).unwrap();
        assert_eq!(v["row_id"], "r1");
        assert_eq!(v["row"]["fields"]["c1"], "Done");
        assert_eq!(v["source"], "mcp");

        let changed = PluginEvent { kind: "workspace.changed".into(), ..Default::default() }.by("git");
        let v = serde_json::to_value(&changed).unwrap();
        assert!(v.get("path").is_none(), "no path on workspace.changed");
    }

    /// Records every request envelope it gets to its own data, as
    /// `last.json`: the observable proof an event was delivered.
    fn recorder_wasm() -> Vec<u8> {
        returning(
            &[(0, "last.json")],
            "(call $file_write (i32.const 1) (i32.const 0) (i32.const 9) (local.get $p) (local.get $l))",
        )
    }

    /// The envelope a recorder last got in `root`.
    async fn recorded(root: &Path, id: &str) -> Option<serde_json::Value> {
        let s = wait_for_file(&root.join(format!(".hnotes/plugins/{id}/last.json"))).await?;
        serde_json::from_str(&s).ok()
    }

    #[tokio::test]
    async fn test_dispatch_event_reaches_subscribers_only() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let wasm = recorder_wasm();
        let runtime = PluginRuntime::new().unwrap();
        let sub = [PluginPermission::SubscribeEvents, PluginPermission::PluginStorage];
        for (id, perms) in [("evt-sub", &sub[..]), ("evt-nosub", &sub[1..]), ("evt-elsewhere", &sub[..])] {
            runtime.load_plugin(id, &wasm, &["go".to_string()], None, perms, tmp.path()).await.unwrap();
        }
        crate::plugins::workspace::set_enabled(&root, "evt-sub", true).unwrap();
        crate::plugins::workspace::set_enabled(&root, "evt-nosub", true).unwrap();

        runtime.dispatch_event(PluginEvent::note("note.saved", "a.md").with_content("hello world"), Some(root.clone()));

        let env = recorded(&root, "evt-sub").await.expect("the subscriber should get the event");
        assert_eq!((env["trigger"].as_str(), env["method"].as_str()), (Some("event"), Some("EVENT")));
        let event: serde_json::Value = serde_json::from_str(env["body"].as_str().unwrap()).unwrap();
        assert_eq!(event, serde_json::json!({ "type": "note.saved", "path": "a.md", "content": "hello world" }));
        assert!(
            !root.join(".hnotes/plugins/evt-nosub/last.json").exists(),
            "plugin without subscribe_events must not receive events"
        );
        assert!(
            !root.join(".hnotes/plugins/evt-elsewhere/last.json").exists(),
            "a plugin not enabled in the workspace must not receive its events"
        );
    }

    /// §80 — a note a plugin writes raises an event for the other plugins,
    /// marked `source: "plugin:<id>"`, and isn't sent back to the writer.
    #[tokio::test]
    async fn test_plugin_writes_raise_events_for_other_plugins() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        // Records what it gets, then writes a note.
        let writer = returning(
            &[(0, "last.json"), (32, "from-plugin.md"), (64, "plugin text")],
            "(drop (call $file_write (i32.const 1) (i32.const 0) (i32.const 9) (local.get $p) (local.get $l)))
             (call $file_write (i32.const 0) (i32.const 32) (i32.const 14) (i32.const 64) (i32.const 11))",
        );
        let runtime = PluginRuntime::new().unwrap();
        let perms = [PluginPermission::WriteNotes, PluginPermission::SubscribeEvents, PluginPermission::PluginStorage];
        runtime.load_plugin("evt-writer", &writer, &["go".to_string()], None, &perms, tmp.path()).await.unwrap();
        runtime.load_plugin("evt-sub", &recorder_wasm(), &["go".to_string()], None, &perms[1..], tmp.path()).await.unwrap();
        crate::plugins::workspace::set_enabled(&root, "evt-writer", true).unwrap();
        crate::plugins::workspace::set_enabled(&root, "evt-sub", true).unwrap();

        runtime.call_handle_request("evt-writer", "POST", "go", "", Some(root.clone()), None, None).await.unwrap();
        assert_eq!(std::fs::read_to_string(root.join("from-plugin.md")).unwrap(), "plugin text");

        let env = recorded(&root, "evt-sub").await.expect("the other plugin heard the write");
        let event: serde_json::Value = serde_json::from_str(env["body"].as_str().unwrap()).unwrap();
        assert_eq!(event["type"], "note.created");
        assert_eq!(event["path"], "from-plugin.md");
        assert_eq!(event["content"], "plugin text");
        assert_eq!(event["source"], "plugin:evt-writer");

        tokio::time::sleep(Duration::from_millis(300)).await;
        let own = recorded(&root, "evt-writer").await.unwrap();
        assert_eq!(own["trigger"], "http", "a plugin doesn't hear its own writes");
    }

    // ── Scheduler ────────────────────────────────────────────────────────

    fn provider_for(roots: Vec<PathBuf>) -> RootsProvider {
        Arc::new(move || {
            let roots = roots.clone();
            Box::pin(async move { roots })
        })
    }

    /// Writes its request envelope to `marker.md` on every call.
    fn marker_wasm() -> Vec<u8> {
        returning(
            &[(0, "marker.md")],
            "(call $file_write (i32.const 0) (i32.const 0) (i32.const 9) (local.get $p) (local.get $l))",
        )
    }

    /// A plugin with a `schedule` is called periodically (trigger
    /// `schedule`), once per workspace that has it enabled (§79), and stops
    /// when unloaded.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_scheduler_lifecycle() {
        let tmp = tempfile::tempdir().unwrap();
        let plugins_root = tmp.path().to_path_buf();
        let enabled_ws = tmp.path().join("enabled");
        let other_ws = tmp.path().join("other");
        std::fs::create_dir_all(&enabled_ws).unwrap();
        std::fs::create_dir_all(&other_ws).unwrap();
        crate::plugins::workspace::set_enabled(&enabled_ws, "sched-test", true).unwrap();

        let runtime = PluginRuntime::new_with_min_interval(Duration::from_millis(50)).unwrap();
        runtime.set_roots_provider(provider_for(vec![enabled_ws.clone(), other_ws.clone()]));
        let schedule = PluginScheduleConfig { every_seconds: 0, endpoint: "tick".to_string() };
        runtime
            .load_plugin("sched-test", &marker_wasm(), &["tick".to_string()], Some(&schedule), &[PluginPermission::WriteNotes], &plugins_root)
            .await
            .expect("load_plugin");

        let marker = enabled_ws.join("marker.md");
        let env: serde_json::Value =
            serde_json::from_str(&wait_for_file(&marker).await.expect("expected a tick within 2s")).unwrap();
        assert_eq!((env["trigger"].as_str(), env["path"].as_str(), env["body"].as_str()), (Some("schedule"), Some("tick"), Some("")));
        assert!(!other_ws.join("marker.md").exists(), "must not tick where the plugin isn't enabled");

        runtime.unload_plugin("sched-test").await.expect("unload");
        tokio::time::sleep(Duration::from_millis(100)).await;
        let _ = std::fs::remove_file(&marker);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!marker.exists(), "marker.md should not be re-created after unload");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_scheduler_skips_workspaces_without_the_plugin_enabled() {
        let tmp = tempfile::tempdir().unwrap();
        let plugins_root = tmp.path().to_path_buf();
        let runtime = PluginRuntime::new_with_min_interval(Duration::from_millis(50)).unwrap();
        runtime.set_roots_provider(provider_for(vec![plugins_root.clone()]));
        let schedule = PluginScheduleConfig { every_seconds: 0, endpoint: "tick".to_string() };
        runtime
            .load_plugin("no-settings", &marker_wasm(), &["tick".to_string()], Some(&schedule), &[PluginPermission::WriteNotes], &plugins_root)
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!plugins_root.join("marker.md").exists(), "scheduler must not run where the plugin isn't enabled");
        runtime.unload_plugin("no-settings").await.unwrap();
    }

    // ── URL policy ───────────────────────────────────────────────────────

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
}

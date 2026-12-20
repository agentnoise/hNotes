//! §82 host interface v1: the frozen contract between hnotes and a plugin's
//! server WASM. The plugin author guide (`documentation/plugin_guide.md`)
//! describes it for plugin authors; the Rust helper library in `plugin-sdk/`
//! wraps it.
//!
//! ## The plugin's side
//!
//! A v1 plugin is a WASM module (manifest `server.interface: 1`) exporting:
//!
//! - `memory`
//! - `hnotes_alloc(len: i32) -> i32` — reserve `len` bytes, return their
//!   address. hnotes calls it to hand the plugin a request or a result, so the
//!   plugin never guesses a buffer size.
//! - `hnotes_handle(ptr: i32, len: i32) -> i64` — handle one request. The
//!   input is the JSON request envelope ([`envelope`]); the result is the
//!   response body, packed as `(ptr << 32) | len` (0 = empty). A negative
//!   result means the plugin failed (HTTP 500).
//!
//! ## hnotes' side
//!
//! Host functions are imported from the module `hnotes_v1` ([`IMPORT_MODULE`]).
//! Every one returns an `i64`: a packed `(ptr << 32) | len` of bytes hnotes
//! allocated in the plugin's memory with `hnotes_alloc` (0 = no bytes), or a
//! negative error code ([`ERR_FAILED`] …). After an error, `last_error()`
//! returns a message saying what went wrong.
//!
//! v1 is frozen: functions are never removed or changed. Functions may be
//! added; a plugin that imports one this hnotes doesn't have is refused at
//! install with a message naming it.

use super::manifest::PluginPermission;
use super::runtime::{charge, emit_from_plugin, event_path, HostState, PluginEvent, RuntimeError};
use std::path::{Path, PathBuf};
use wasmtime::{Caller, Linker};

/// The interface version this module implements (manifest `server.interface`).
pub const INTERFACE_VERSION: u32 = 1;
/// The import module v1 host functions live in.
pub const IMPORT_MODULE: &str = "hnotes_v1";
/// The pre-v1 import module; a plugin importing from it is refused.
pub const OLD_IMPORT_MODULE: &str = "hnotes";
pub const EXPORT_ALLOC: &str = "hnotes_alloc";
pub const EXPORT_HANDLE: &str = "hnotes_handle";

/// The call failed; `last_error()` says why.
pub const ERR_FAILED: i64 = -1;
/// The file, database or row doesn't exist.
pub const ERR_NOT_FOUND: i64 = -2;
/// The plugin's manifest doesn't ask for the permission this needs.
pub const ERR_PERMISSION: i64 = -3;
/// The call has used up its limits (host calls, HTTP requests or time).
pub const ERR_BUDGET: i64 = -4;
/// Bad input: not UTF-8, bad JSON, a path that isn't allowed.
pub const ERR_INVALID: i64 = -5;
/// The result would be larger than [`MAX_IO_BYTES`].
pub const ERR_TOO_LARGE: i64 = -6;
/// `file_swap`: the file no longer holds what the plugin expected (another
/// call changed it); read it again and retry. Since SDK 1.3 / hnotes 0.57.
pub const ERR_CONFLICT: i64 = -7;

/// `file_*` space: the workspace (notes and files the user sees).
pub const SPACE_WORKSPACE: i32 = 0;
/// `file_*` space: the plugin's own data, `<workspace>/.hnotes/plugins/<id>/`.
pub const SPACE_DATA: i32 = 1;

/// Largest file, HTTP body, request or response passed through the interface.
pub const MAX_IO_BYTES: usize = 32 * 1024 * 1024;
/// Longest `log` message kept (characters).
const MAX_LOG_CHARS: usize = 2000;
/// Most paths `file_list` returns.
const MAX_LIST_ENTRIES: usize = 5000;

/// Every host function v1 provides, by import name.
pub const HOST_FUNCTIONS: &[&str] = &[
    "last_error",
    "log",
    "settings",
    "set_status",
    "file_read",
    "file_write",
    "file_list",
    "file_delete",
    "file_swap",
    "file_read_range",
    "file_stat",
    "db_schema",
    "db_query",
    "db_create",
    "db_insert",
    "db_update",
    "query",
    "http_fetch",
    "ai_complete",
];

/// What started a plugin call (the envelope's `trigger`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// A request to one of the plugin's endpoints (from hnotes' UI, the web
    /// clipper, a script…).
    Http,
    /// The manifest's `server.schedule`.
    Schedule,
    /// A workspace change (`subscribe_events`); the body is the event JSON.
    Event,
}

impl Trigger {
    fn as_str(self) -> &'static str {
        match self {
            Trigger::Http => "http",
            Trigger::Schedule => "schedule",
            Trigger::Event => "event",
        }
    }
}

/// The JSON a plugin's `hnotes_handle` receives. `now_ms` is the time of
/// the call (milliseconds since 1970, UTC): a WASM module has no clock.
pub fn envelope(plugin_id: &str, trigger: Trigger, method: &str, path: &str, body: &str) -> String {
    serde_json::json!({
        "interface": INTERFACE_VERSION,
        "plugin": plugin_id,
        "trigger": trigger.as_str(),
        "method": method,
        "path": path,
        "body": body,
        "now_ms": chrono::Utc::now().timestamp_millis(),
    })
    .to_string()
}

/// A plugin's answer: the body it returned and the status it set
/// (`set_status`, default 200).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

impl PluginResponse {
    /// The body as text (invalid UTF-8 replaced).
    #[allow(dead_code)] // tests and logging
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

// ── Module checks ────────────────────────────────────────────────────────

/// Check a compiled module is a v1 plugin hnotes can run: the three exports
/// with the right types, and only host functions this hnotes has. The error
/// is a sentence for the person installing it.
pub fn check_module(module: &wasmtime::Module) -> Result<(), String> {
    use wasmtime::{ExternType, ValType};
    for import in module.imports() {
        match import.module() {
            OLD_IMPORT_MODULE => {
                return Err("it was built for the plugin interface of older hnotes versions \
                    (before host interface 1): install an updated version"
                    .to_string())
            }
            IMPORT_MODULE if !HOST_FUNCTIONS.contains(&import.name()) => {
                return Err(format!(
                    "it uses the host function '{}', which this hnotes doesn't have (update hnotes)",
                    import.name()
                ))
            }
            _ => {}
        }
    }
    let func_sig = |name: &str| match module.get_export(name) {
        Some(ExternType::Func(f)) => {
            let p: Vec<_> = f.params().map(|t| t.is_i32()).collect();
            let r: Vec<_> = f.results().map(|t| matches!(t, ValType::I64)).collect();
            Some((p, r, f.results().map(|t| t.is_i32()).collect::<Vec<_>>()))
        }
        _ => None,
    };
    if !matches!(module.get_export("memory"), Some(ExternType::Memory(_))) {
        return Err("its WASM doesn't export `memory`".to_string());
    }
    match func_sig(EXPORT_ALLOC) {
        Some((p, _, r32)) if p == [true] && r32 == [true] => {}
        _ => return Err(format!("its WASM doesn't export `{EXPORT_ALLOC}(len: i32) -> i32`")),
    }
    match func_sig(EXPORT_HANDLE) {
        Some((p, r64, _)) if p == [true, true] && r64 == [true] => {}
        _ => return Err(format!("its WASM doesn't export `{EXPORT_HANDLE}(ptr: i32, len: i32) -> i64`")),
    }
    Ok(())
}

// ── Calling the plugin ───────────────────────────────────────────────────

fn pack(ptr: i32, len: usize) -> i64 {
    ((ptr as u32 as i64) << 32) | (len as u32 as i64)
}

fn unpack(v: i64) -> (usize, usize) {
    (((v as u64) >> 32) as usize, (v as u64 & 0xffff_ffff) as usize)
}

/// Run the plugin's `hnotes_handle` on `request` (the envelope JSON) in a
/// fresh instance held by `store`.
pub fn call_handle(
    store: &mut wasmtime::Store<HostState>,
    instance: &wasmtime::Instance,
    request: &[u8],
) -> Result<PluginResponse, RuntimeError> {
    let err = |m: String| RuntimeError::CallError(m);
    let memory = instance.get_memory(&mut *store, "memory").ok_or_else(|| err("no memory export".into()))?;
    let alloc = instance
        .get_typed_func::<i32, i32>(&mut *store, EXPORT_ALLOC)
        .map_err(|e| err(format!("{EXPORT_ALLOC}: {e}")))?;
    let handle = instance
        .get_typed_func::<(i32, i32), i64>(&mut *store, EXPORT_HANDLE)
        .map_err(|e| err(format!("{EXPORT_HANDLE}: {e}")))?;

    let ptr = alloc
        .call(&mut *store, request.len() as i32)
        .map_err(|e| err(format!("{EXPORT_ALLOC} failed: {e:#}")))?;
    let start = ptr as u32 as usize;
    let data = memory.data_mut(&mut *store);
    match start.checked_add(request.len()) {
        Some(end) if ptr > 0 && end <= data.len() => data[start..end].copy_from_slice(request),
        _ => return Err(err(format!("{EXPORT_ALLOC} returned an address outside memory"))),
    }

    let out = handle
        .call(&mut *store, (ptr, request.len() as i32))
        .map_err(|e| err(format!("hnotes_handle failed: {e:#}")))?;
    if out < 0 {
        let msg = &store.data().last_error;
        return Err(err(if msg.is_empty() {
            format!("the plugin returned error {out}")
        } else {
            format!("the plugin returned error {out} (last host error: {msg})")
        }));
    }
    let (p, len) = unpack(out);
    if len > MAX_IO_BYTES {
        return Err(err("the plugin's response is too large".into()));
    }
    let data = memory.data(&*store);
    let body = match p.checked_add(len) {
        Some(e) if e <= data.len() => data[p..e].to_vec(),
        _ => return Err(err("the plugin's response points outside its memory".into())),
    };
    Ok(PluginResponse { status: store.data().status.unwrap_or(200), body })
}

// ── Host-function plumbing ───────────────────────────────────────────────

/// A failed host call: error code and message for `last_error`.
type Fail = (i64, String);

fn fail<T>(code: i64, msg: impl Into<String>) -> Result<T, Fail> {
    Err((code, msg.into()))
}

/// What a host call hands back: bytes for the plugin, or nothing.
enum Out {
    Bytes(Vec<u8>),
    Unit,
}

fn record(caller: &mut Caller<'_, HostState>, (code, msg): Fail) -> i64 {
    caller.data_mut().last_error = msg;
    code
}

/// Common wrapper for every host function but `last_error`: charge the
/// call's budget, run `f`, hand its bytes to the plugin or record the error.
fn host(caller: &mut Caller<'_, HostState>, http: bool, f: impl FnOnce(&mut Caller<'_, HostState>) -> Result<Out, Fail>) -> i64 {
    if !charge(caller, http) {
        return record(
            caller,
            (ERR_BUDGET, "this plugin call has used up its limits (host calls, HTTP requests or time)".into()),
        );
    }
    match f(caller) {
        Ok(Out::Unit) => 0,
        Ok(Out::Bytes(b)) => give(caller, &b),
        Err(e) => record(caller, e),
    }
}

/// Copy `bytes` into memory the plugin allocates with `hnotes_alloc`.
fn give(caller: &mut Caller<'_, HostState>, bytes: &[u8]) -> i64 {
    if bytes.is_empty() {
        return 0;
    }
    if bytes.len() > MAX_IO_BYTES {
        return record(caller, (ERR_TOO_LARGE, format!("result is larger than {MAX_IO_BYTES} bytes")));
    }
    let Some(alloc) = caller.get_export(EXPORT_ALLOC).and_then(|e| e.into_func()) else {
        return record(caller, (ERR_FAILED, format!("the plugin has no {EXPORT_ALLOC}")));
    };
    let Ok(alloc) = alloc.typed::<i32, i32>(&*caller) else {
        return record(caller, (ERR_FAILED, format!("{EXPORT_ALLOC} has the wrong type")));
    };
    let ptr = match alloc.call(&mut *caller, bytes.len() as i32) {
        Ok(p) if p > 0 => p,
        Ok(_) => return record(caller, (ERR_FAILED, format!("{EXPORT_ALLOC} returned no memory"))),
        Err(e) => return record(caller, (ERR_FAILED, format!("{EXPORT_ALLOC} failed: {e}"))),
    };
    let Some(memory) = caller.get_export("memory").and_then(|e| e.into_memory()) else {
        return record(caller, (ERR_FAILED, "the plugin has no memory".to_string()));
    };
    let data = memory.data_mut(&mut *caller);
    let start = ptr as u32 as usize;
    match start.checked_add(bytes.len()) {
        Some(end) if end <= data.len() => {
            data[start..end].copy_from_slice(bytes);
            pack(ptr, bytes.len())
        }
        _ => record(caller, (ERR_FAILED, format!("{EXPORT_ALLOC} returned an address outside memory"))),
    }
}

/// The bytes at `(ptr, len)` in the plugin's memory.
fn arg_bytes(caller: &mut Caller<'_, HostState>, ptr: i32, len: i32) -> Result<Vec<u8>, Fail> {
    if len == 0 {
        return Ok(Vec::new());
    }
    if len < 0 || len as usize > MAX_IO_BYTES {
        return fail(ERR_INVALID, "bad length");
    }
    let memory = caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
        .ok_or((ERR_FAILED, "the plugin has no memory".to_string()))?;
    let data = memory.data(&*caller);
    let start = ptr as u32 as usize;
    match start.checked_add(len as usize) {
        Some(end) if end <= data.len() => Ok(data[start..end].to_vec()),
        _ => fail(ERR_INVALID, "argument points outside the plugin's memory"),
    }
}

/// A UTF-8 string argument.
fn arg_str(caller: &mut Caller<'_, HostState>, ptr: i32, len: i32) -> Result<String, Fail> {
    String::from_utf8(arg_bytes(caller, ptr, len)?).map_err(|_| (ERR_INVALID, "argument is not UTF-8".to_string()))
}

fn need(caller: &Caller<'_, HostState>, perm: PluginPermission) -> Result<(), Fail> {
    if caller.data().permissions.contains(&perm) {
        Ok(())
    } else {
        fail(ERR_PERMISSION, format!("needs the '{}' permission", perm_name(&perm)))
    }
}

fn has(caller: &Caller<'_, HostState>, perm: PluginPermission) -> bool {
    caller.data().permissions.contains(&perm)
}

fn perm_name(perm: &PluginPermission) -> String {
    serde_json::to_value(perm).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default()
}

fn root(caller: &Caller<'_, HostState>) -> Result<PathBuf, Fail> {
    caller.data().root.clone().ok_or((ERR_FAILED, "this call has no workspace".to_string()))
}

fn io_fail(e: std::io::Error) -> Fail {
    match e.kind() {
        std::io::ErrorKind::NotFound => (ERR_NOT_FOUND, "not found".to_string()),
        std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidData => (ERR_INVALID, e.to_string()),
        _ => (ERR_FAILED, e.to_string()),
    }
}

fn json_bytes(v: &impl serde::Serialize) -> Result<Out, Fail> {
    serde_json::to_vec(v).map(Out::Bytes).map_err(|e| (ERR_FAILED, e.to_string()))
}

// ── Paths ────────────────────────────────────────────────────────────────

/// A workspace-relative path a plugin may use: `/`-separated, no empty,
/// `.`/`..` or hidden (`.git`, `.hnotes`, `.trash`…) segments, no `\`.
/// Hidden folders hold hnotes' own state (plugin settings, other plugins'
/// data, git), which no plugin may touch through the workspace space.
fn check_rel(rel: &str) -> Result<(), Fail> {
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\\') || rel.contains('\0') {
        return fail(ERR_INVALID, format!("'{rel}' isn't a workspace-relative path"));
    }
    if rel.split('/').any(|s| s.is_empty() || s.starts_with('.')) {
        return fail(ERR_INVALID, format!("'{rel}' names a hidden or empty path segment"));
    }
    Ok(())
}

fn workspace_file(root: &Path, rel: &str) -> Result<PathBuf, Fail> {
    check_rel(rel)?;
    crate::storage::PathUtil::sanitize_path(root, rel).map_err(|_| (ERR_INVALID, format!("'{rel}' is outside the workspace")))
}

/// `<root>/.hnotes/plugins/<plugin-id>/` — a plugin's own data.
pub fn data_dir(root: &Path, plugin_id: &str) -> PathBuf {
    root.join(".hnotes").join("plugins").join(plugin_id)
}

fn data_file(root: &Path, plugin_id: &str, rel: &str) -> Result<PathBuf, Fail> {
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\\') || rel.contains('\0') {
        return fail(ERR_INVALID, format!("'{rel}' isn't a relative path"));
    }
    if rel.split('/').any(|s| s.is_empty() || s == "." || s == "..") {
        return fail(ERR_INVALID, format!("'{rel}' has an empty, '.' or '..' segment"));
    }
    let base = data_dir(root, plugin_id);
    std::fs::create_dir_all(&base).map_err(io_fail)?;
    crate::storage::PathUtil::sanitize_path(&base, rel).map_err(|_| (ERR_INVALID, format!("'{rel}' is outside the plugin's data")))
}

fn is_note(rel: &str) -> bool {
    rel.to_ascii_lowercase().ends_with(".md")
}

/// A database file or its git twin: written only through the `db_*`
/// functions, so the database and its twin stay in step.
fn is_database_file(rel: &str) -> bool {
    let l = rel.to_ascii_lowercase();
    l.ends_with(crate::databases::HNOTESDB_EXT)
        || l.ends_with(&format!("{}{}", crate::databases::HNOTESDB_EXT, crate::databases::twin::TWIN_SUFFIX))
}

/// Read a file without loading more than [`MAX_IO_BYTES`].
/// The path a read (`file_read`, `file_read_range`, `file_stat`) of `rel`
/// in `space` may open, after the permission checks.
fn readable_path(c: &mut Caller<'_, HostState>, space: i32, p: i32, l: i32) -> Result<PathBuf, Fail> {
    let rel = arg_str(c, p, l)?;
    let root = root(c)?;
    match space {
        SPACE_WORKSPACE => {
            if !(has(c, PluginPermission::ReadFiles) || (is_note(&rel) && has(c, PluginPermission::ReadNotes))) {
                return fail(
                    ERR_PERMISSION,
                    if is_note(&rel) { "needs the 'read_notes' or 'read_files' permission" } else { "needs the 'read_files' permission" },
                );
            }
            workspace_file(&root, &rel)
        }
        SPACE_DATA => {
            need(c, PluginPermission::PluginStorage)?;
            data_file(&root, &plugin_id(c), &rel)
        }
        _ => fail(ERR_INVALID, format!("unknown space {space}")),
    }
}

/// Up to `len` bytes of the file at `path` from `offset`.
fn read_file_range(path: &Path, offset: u64, len: usize) -> Result<Vec<u8>, Fail> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).map_err(io_fail)?;
    if file.metadata().map_err(io_fail)?.is_dir() {
        return fail(ERR_INVALID, "that's a folder");
    }
    file.seek(SeekFrom::Start(offset)).map_err(io_fail)?;
    let mut out = Vec::new();
    file.take(len as u64).read_to_end(&mut out).map_err(io_fail)?;
    Ok(out)
}

fn read_file(path: &Path) -> Result<Vec<u8>, Fail> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(io_fail)?;
    let meta = file.metadata().map_err(io_fail)?;
    if meta.is_dir() {
        return fail(ERR_INVALID, "that's a folder");
    }
    if meta.len() > MAX_IO_BYTES as u64 {
        return fail(ERR_TOO_LARGE, format!("the file is larger than {MAX_IO_BYTES} bytes"));
    }
    let mut out = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_IO_BYTES as u64 + 1).read_to_end(&mut out).map_err(io_fail)?;
    if out.len() > MAX_IO_BYTES {
        return fail(ERR_TOO_LARGE, format!("the file is larger than {MAX_IO_BYTES} bytes"));
    }
    Ok(out)
}

/// Held while a plugin's data file is written, deleted or swapped, so a
/// `file_swap`'s compare and write happen as one step for every plugin call
/// in this server.
static DATA_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn data_lock() -> std::sync::MutexGuard<'static, ()> {
    DATA_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<bool, Fail> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io_fail)?;
    }
    let existed = path.exists();
    crate::storage::atomic_write_bytes(path, bytes).map_err(io_fail)?;
    Ok(existed)
}

/// Files under `base`, relative to `rel_to`, `/`-separated, sorted. Hidden
/// entries are skipped.
fn list_files(base: &Path, rel_to: &Path, keep: impl Fn(&str) -> bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if base.is_dir() {
        let _ = crate::storage::walk_workspace(base, rel_to, |_abs, rel, _entry| {
            let rel = rel.to_string_lossy().replace('\\', "/");
            if keep(&rel) {
                out.push(rel);
            }
            if out.len() >= MAX_LIST_ENTRIES {
                std::ops::ControlFlow::Break(())
            } else {
                std::ops::ControlFlow::Continue(())
            }
        });
    }
    out.sort();
    out
}

// ── Host functions ───────────────────────────────────────────────────────

/// Register every v1 host function on `linker`.
pub fn register(linker: &mut Linker<HostState>) -> Result<(), RuntimeError> {
    let e = |name: &str, err: wasmtime::Error| RuntimeError::LoadError(format!("register {name}: {err}"));
    let m = IMPORT_MODULE;

    linker
        .func_wrap(m, "last_error", |mut c: Caller<'_, HostState>| -> i64 {
            let msg = c.data().last_error.clone().into_bytes();
            give(&mut c, &msg)
        })
        .map_err(|x| e("last_error", x))?;

    linker
        .func_wrap(m, "log", |mut c: Caller<'_, HostState>, level: i32, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                let msg = arg_str(c, p, l)?;
                let msg: String = msg.chars().take(MAX_LOG_CHARS).collect();
                let plugin = c.data().plugin_id.clone().unwrap_or_default();
                match level {
                    0 => tracing::debug!(plugin = %plugin, "{msg}"),
                    1 => tracing::info!(plugin = %plugin, "{msg}"),
                    2 => tracing::warn!(plugin = %plugin, "{msg}"),
                    _ => tracing::error!(plugin = %plugin, "{msg}"),
                }
                Ok(Out::Unit)
            })
        })
        .map_err(|x| e("log", x))?;

    linker
        .func_wrap(m, "settings", |mut c: Caller<'_, HostState>| -> i64 {
            host(&mut c, false, |c| Ok(Out::Bytes(c.data().settings.clone().into_bytes())))
        })
        .map_err(|x| e("settings", x))?;

    linker
        .func_wrap(m, "set_status", |mut c: Caller<'_, HostState>, code: i32| -> i64 {
            host(&mut c, false, |c| {
                if !(100..=599).contains(&code) {
                    return fail(ERR_INVALID, format!("{code} isn't an HTTP status"));
                }
                c.data_mut().status = Some(code as u16);
                Ok(Out::Unit)
            })
        })
        .map_err(|x| e("set_status", x))?;

    linker
        .func_wrap(m, "file_read", |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                let path = readable_path(c, space, p, l)?;
                read_file(&path).map(Out::Bytes)
            })
        })
        .map_err(|x| e("file_read", x))?;

    // Part of a file: up to `len` bytes from `offset` (fewer at the end,
    // none past it). Works on files of any size; one read is still capped at
    // MAX_IO_BYTES. Since hnotes 0.58.
    linker
        .func_wrap(
            m,
            "file_read_range",
            |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32, offset: i64, len: i32| -> i64 {
                host(&mut c, false, |c| {
                    if offset < 0 || len < 0 {
                        return fail(ERR_INVALID, "offset and length can't be negative");
                    }
                    if len as usize > MAX_IO_BYTES {
                        return fail(ERR_TOO_LARGE, format!("one read is at most {MAX_IO_BYTES} bytes"));
                    }
                    let path = readable_path(c, space, p, l)?;
                    read_file_range(&path, offset as u64, len as usize).map(Out::Bytes)
                })
            },
        )
        .map_err(|x| e("file_read_range", x))?;

    // A file's size and last change, as JSON `{"size", "modified_ms",
    // "is_dir"}`. Since hnotes 0.58.
    linker
        .func_wrap(m, "file_stat", |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                let path = readable_path(c, space, p, l)?;
                let meta = std::fs::metadata(&path).map_err(io_fail)?;
                let modified_ms = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let json = serde_json::json!({ "size": meta.len(), "modified_ms": modified_ms, "is_dir": meta.is_dir() });
                Ok(Out::Bytes(json.to_string().into_bytes()))
            })
        })
        .map_err(|x| e("file_stat", x))?;

    linker
        .func_wrap(
            m,
            "file_write",
            |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32, dp: i32, dl: i32| -> i64 {
                host(&mut c, false, |c| {
                    let rel = arg_str(c, p, l)?;
                    let bytes = arg_bytes(c, dp, dl)?;
                    let root = root(c)?;
                    match space {
                        SPACE_WORKSPACE => {
                            if !(has(c, PluginPermission::WriteFiles) || (is_note(&rel) && has(c, PluginPermission::WriteNotes))) {
                                return fail(
                                    ERR_PERMISSION,
                                    if is_note(&rel) {
                                        "needs the 'write_notes' or 'write_files' permission"
                                    } else {
                                        "needs the 'write_files' permission"
                                    },
                                );
                            }
                            if is_database_file(&rel) {
                                return fail(ERR_INVALID, "databases are written with the db_ functions");
                            }
                            let path = workspace_file(&root, &rel)?;
                            let existed = write_file(&path, &bytes)?;
                            if is_note(&rel) {
                                if let Some(hook) = &c.data().note_hook {
                                    hook(&root, &event_path(&rel));
                                }
                                if let Ok(text) = String::from_utf8(bytes) {
                                    let kind = if existed { "note.saved" } else { "note.created" };
                                    emit_from_plugin(c, PluginEvent::note(kind, &event_path(&rel)).with_content(text));
                                }
                            }
                        }
                        SPACE_DATA => {
                            need(c, PluginPermission::PluginStorage)?;
                            let path = data_file(&root, &plugin_id(c), &rel)?;
                            let _guard = data_lock();
                            write_file(&path, &bytes)?;
                        }
                        _ => return fail(ERR_INVALID, format!("unknown space {space}")),
                    }
                    Ok(Out::Unit)
                })
            },
        )
        .map_err(|x| e("file_write", x))?;

    linker
        .func_wrap(m, "file_list", |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                let prefix = arg_str(c, p, l)?;
                let prefix = prefix.trim_end_matches('/');
                let root = root(c)?;
                let list = match space {
                    SPACE_WORKSPACE => {
                        let all = has(c, PluginPermission::ReadFiles);
                        if !all && !has(c, PluginPermission::ReadNotes) {
                            return fail(ERR_PERMISSION, "needs the 'read_notes' or 'read_files' permission");
                        }
                        let base = if prefix.is_empty() { root.clone() } else { workspace_file(&root, prefix)? };
                        list_files(&base, &root, |r| all || is_note(r))
                    }
                    SPACE_DATA => {
                        need(c, PluginPermission::PluginStorage)?;
                        let top = data_dir(&root, &plugin_id(c));
                        let base = if prefix.is_empty() { top.clone() } else { data_file(&root, &plugin_id(c), prefix)? };
                        list_files(&base, &top, |_| true)
                    }
                    _ => return fail(ERR_INVALID, format!("unknown space {space}")),
                };
                json_bytes(&list)
            })
        })
        .map_err(|x| e("file_list", x))?;

    linker
        .func_wrap(m, "file_delete", |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                if space != SPACE_DATA {
                    return fail(ERR_PERMISSION, "plugins can delete only their own data (space 1)");
                }
                need(c, PluginPermission::PluginStorage)?;
                let rel = arg_str(c, p, l)?;
                let path = data_file(&root(c)?, &plugin_id(c), &rel)?;
                let _guard = data_lock();
                match std::fs::remove_file(&path) {
                    Ok(()) => Ok(Out::Unit),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Out::Unit),
                    Err(e) => Err(io_fail(e)),
                }
            })
        })
        .map_err(|x| e("file_delete", x))?;

    // Compare-and-swap for the plugin's data: write `new` only if the file
    // still holds `old` (`old_len` -1: only if it doesn't exist yet), else
    // ERR_CONFLICT. The read-change-write helpers in the SDK retry on it.
    linker
        .func_wrap(
            m,
            "file_swap",
            |mut c: Caller<'_, HostState>, space: i32, p: i32, l: i32, op: i32, ol: i32, np: i32, nl: i32| -> i64 {
                host(&mut c, false, |c| {
                    if space != SPACE_DATA {
                        return fail(ERR_INVALID, "file_swap works on the plugin's own data only (space 1)");
                    }
                    need(c, PluginPermission::PluginStorage)?;
                    let rel = arg_str(c, p, l)?;
                    let expected = if ol == -1 { None } else { Some(arg_bytes(c, op, ol)?) };
                    let new = arg_bytes(c, np, nl)?;
                    let path = data_file(&root(c)?, &plugin_id(c), &rel)?;
                    let _guard = data_lock();
                    let current = match std::fs::read(&path) {
                        Ok(b) => Some(b),
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                        Err(e) => return Err(io_fail(e)),
                    };
                    if current != expected {
                        return fail(ERR_CONFLICT, "the file changed since it was read");
                    }
                    write_file(&path, &new)?;
                    Ok(Out::Unit)
                })
            },
        )
        .map_err(|x| e("file_swap", x))?;

    register_databases(linker)?;
    register_query_http_ai(linker)?;
    Ok(())
}

fn plugin_id(c: &Caller<'_, HostState>) -> String {
    c.data().plugin_id.clone().unwrap_or_default()
}

/// A database path from the plugin (with or without `.hnotesdb`), checked
/// like a workspace path.
fn db_arg(c: &mut Caller<'_, HostState>, p: i32, l: i32) -> Result<String, Fail> {
    let path = arg_str(c, p, l)?;
    check_rel(&crate::databases::storage::ensure_hnotesdb_ext(&path))?;
    Ok(path)
}

fn json_object(text: &str) -> Result<serde_json::Map<String, serde_json::Value>, Fail> {
    serde_json::from_str(text).map_err(|e| (ERR_INVALID, format!("expected a JSON object: {e}")))
}

fn register_databases(linker: &mut Linker<HostState>) -> Result<(), RuntimeError> {
    let e = |name: &str, err: wasmtime::Error| RuntimeError::LoadError(format!("register {name}: {err}"));
    let m = IMPORT_MODULE;

    linker
        .func_wrap(m, "db_schema", |mut c: Caller<'_, HostState>, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                if !has(c, PluginPermission::ReadDatabases) && !has(c, PluginPermission::WriteDatabases) {
                    return fail(ERR_PERMISSION, "needs the 'read_databases' or 'write_databases' permission");
                }
                let path = db_arg(c, p, l)?;
                let db = crate::databases::storage::get_database(&root(c)?, &path).map_err(io_fail)?;
                json_bytes(&db.schema)
            })
        })
        .map_err(|x| e("db_schema", x))?;

    linker
        .func_wrap(m, "db_query", |mut c: Caller<'_, HostState>, p: i32, l: i32, sp: i32, sl: i32| -> i64 {
            host(&mut c, false, |c| {
                need(c, PluginPermission::ReadDatabases)?;
                let path = db_arg(c, p, l)?;
                let sql = arg_str(c, sp, sl)?;
                let analyzed = crate::databases::analyze_select(&sql).map_err(|e| (ERR_INVALID, e.to_string()))?;
                let rows = crate::databases::storage::query_database(&root(c)?, &path, &analyzed).map_err(io_fail)?;
                json_bytes(&rows)
            })
        })
        .map_err(|x| e("db_query", x))?;

    linker
        .func_wrap(m, "db_create", |mut c: Caller<'_, HostState>, p: i32, l: i32, sp: i32, sl: i32| -> i64 {
            host(&mut c, false, |c| {
                need(c, PluginPermission::WriteDatabases)?;
                let path = db_arg(c, p, l)?;
                let schema = arg_str(c, sp, sl)?;
                create_database(&root(c)?, &path, &schema)?;
                Ok(Out::Unit)
            })
        })
        .map_err(|x| e("db_create", x))?;

    linker
        .func_wrap(m, "db_insert", |mut c: Caller<'_, HostState>, p: i32, l: i32, rp: i32, rl: i32| -> i64 {
            host(&mut c, false, |c| {
                need(c, PluginPermission::WriteDatabases)?;
                let path = db_arg(c, p, l)?;
                let fields = json_object(&arg_str(c, rp, rl)?)?;
                let row = crate::databases::storage::create_row(&root(c)?, &path, Some(fields)).map_err(io_fail)?;
                let db = crate::databases::storage::ensure_hnotesdb_ext(&event_path(&path));
                emit_from_plugin(c, PluginEvent::row("database.row_created", &db, &row.id).with_row(&row));
                json_bytes(&row)
            })
        })
        .map_err(|x| e("db_insert", x))?;

    linker
        .func_wrap(
            m,
            "db_update",
            |mut c: Caller<'_, HostState>, p: i32, l: i32, ip: i32, il: i32, fp: i32, fl: i32| -> i64 {
                host(&mut c, false, |c| {
                    need(c, PluginPermission::WriteDatabases)?;
                    let path = db_arg(c, p, l)?;
                    let row_id = arg_str(c, ip, il)?;
                    let fields = json_object(&arg_str(c, fp, fl)?)?;
                    let row = crate::databases::storage::update_row(&root(c)?, &path, &row_id, fields).map_err(io_fail)?;
                    let db = crate::databases::storage::ensure_hnotesdb_ext(&event_path(&path));
                    emit_from_plugin(c, PluginEvent::row("database.row_updated", &db, &row.id).with_row(&row));
                    json_bytes(&row)
                })
            },
        )
        .map_err(|x| e("db_update", x))?;
    Ok(())
}

/// Create a database at `path` from `{ "name", "columns": [...] }`. Refuses
/// an existing database (plugins want fixed paths, not `-2` copies).
fn create_database(root: &Path, path: &str, schema_json: &str) -> Result<(), Fail> {
    #[derive(serde::Deserialize)]
    struct SchemaIn {
        name: String,
        columns: Vec<crate::databases::ColumnDef>,
    }
    let schema: SchemaIn =
        serde_json::from_str(schema_json).map_err(|e| (ERR_INVALID, format!("bad schema: {e}")))?;
    let bare = path.strip_suffix(crate::databases::HNOTESDB_EXT).unwrap_or(path);
    let (folder, file_name) = match bare.rsplit_once('/') {
        Some((f, n)) => (Some(f), n),
        None => (None, bare),
    };
    if file_name.is_empty() {
        return fail(ERR_INVALID, "empty database name");
    }
    let with_ext = crate::databases::storage::ensure_hnotesdb_ext(path);
    workspace_file(root, &with_ext)?;
    crate::databases::storage::create_database_at(root, &schema.name, folder, file_name, Some(schema.columns))
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => (ERR_INVALID, format!("'{with_ext}' already exists")),
            _ => io_fail(e),
        })?;
    Ok(())
}

fn register_query_http_ai(linker: &mut Linker<HostState>) -> Result<(), RuntimeError> {
    let e = |name: &str, err: wasmtime::Error| RuntimeError::LoadError(format!("register {name}: {err}"));
    let m = IMPORT_MODULE;

    linker
        .func_wrap(m, "query", |mut c: Caller<'_, HostState>, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                #[derive(serde::Deserialize)]
                struct QueryReq {
                    from: String,
                    sql: String,
                }
                need(c, PluginPermission::Query)?;
                let req: QueryReq = serde_json::from_str(&arg_str(c, p, l)?)
                    .map_err(|e| (ERR_INVALID, format!("expected {{\"from\", \"sql\"}}: {e}")))?;
                let out = crate::notequery::run_unified(&root(c)?, &req.from, &req.sql)
                    .map_err(|e| (ERR_INVALID, e.to_string()))?;
                json_bytes(&out)
            })
        })
        .map_err(|x| e("query", x))?;

    linker
        .func_wrap(m, "http_fetch", |mut c: Caller<'_, HostState>, p: i32, l: i32| -> i64 {
            host(&mut c, true, |c| {
                need(c, PluginPermission::HttpFetch)?;
                let req = arg_str(c, p, l)?;
                http_fetch(c, &req)
            })
        })
        .map_err(|x| e("http_fetch", x))?;

    linker
        .func_wrap(m, "ai_complete", |mut c: Caller<'_, HostState>, p: i32, l: i32| -> i64 {
            host(&mut c, false, |c| {
                need(c, PluginPermission::UseAi)?;
                let prompt = arg_str(c, p, l)?;
                let ai = c.data().ai.clone().ok_or((ERR_FAILED, "AI isn't available for this call".to_string()))?;
                ai.complete(&prompt).map(|s| Out::Bytes(s.into_bytes())).map_err(|e| (ERR_FAILED, e))
            })
        })
        .map_err(|x| e("ai_complete", x))?;
    Ok(())
}

/// `http_fetch` request: `{ url, method?, headers?: {name: value}, body? |
/// body_base64? }`. Response: `{ status, headers, body | body_base64 }` (a
/// body that isn't UTF-8 comes as base64). Any HTTP status is a success.
fn http_fetch(c: &mut Caller<'_, HostState>, req: &str) -> Result<Out, Fail> {
    use base64::Engine;
    #[derive(serde::Deserialize)]
    struct Req {
        url: String,
        #[serde(default)]
        method: Option<String>,
        #[serde(default)]
        headers: std::collections::BTreeMap<String, String>,
        #[serde(default)]
        body: Option<String>,
        #[serde(default)]
        body_base64: Option<String>,
    }
    let req: Req = serde_json::from_str(req).map_err(|e| (ERR_INVALID, format!("bad request: {e}")))?;
    let perms = c.data().permissions.clone();
    if !super::runtime::is_url_allowed_with_perms(&req.url, &perms) {
        let hint = if perms.contains(&PluginPermission::LocalHttpFetch) { "" } else { " (a local or private address needs 'local_http_fetch')" };
        return fail(ERR_PERMISSION, format!("not allowed to fetch '{}'{hint}", req.url));
    }
    let http = c.data().http.clone().ok_or((ERR_FAILED, "HTTP isn't available for this call".to_string()))?;
    let client = http.for_permissions(&perms).clone();
    let method = req.method.as_deref().unwrap_or("GET").to_ascii_uppercase();
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| (ERR_INVALID, format!("bad method '{method}'")))?;
    let mut builder = client.request(method, &req.url);
    for (k, v) in &req.headers {
        builder = builder.header(k.as_str(), v.as_str());
    }
    if let Some(b64) = req.body_base64 {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|_| (ERR_INVALID, "body_base64 isn't base64".to_string()))?;
        builder = builder.body(bytes);
    } else if let Some(body) = req.body {
        builder = builder.body(body);
    }
    let resp = builder.send().map_err(|e| (ERR_FAILED, format!("request failed: {}", without_url(&e))))?;
    let status = resp.status().as_u16();
    let headers: serde_json::Map<String, serde_json::Value> = resp
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_string(), serde_json::Value::String(v.to_string()))))
        .collect();
    let bytes = match crate::plugins::http::read_capped(resp, MAX_IO_BYTES) {
        Ok(Some(b)) => b,
        Ok(None) => return fail(ERR_TOO_LARGE, format!("the response is larger than {MAX_IO_BYTES} bytes")),
        Err(e) => return fail(ERR_FAILED, format!("reading the response failed: {e}")),
    };
    let mut out = serde_json::json!({ "status": status, "headers": headers });
    match String::from_utf8(bytes) {
        Ok(text) => out["body"] = serde_json::Value::String(text),
        Err(e) => out["body_base64"] = base64::engine::general_purpose::STANDARD.encode(e.into_bytes()).into(),
    }
    json_bytes(&out)
}

/// A reqwest error's message without the URL repeated in it.
fn without_url(e: &reqwest::Error) -> String {
    let mut msg = e.to_string();
    if let Some(url) = e.url() {
        msg = msg.replace(&format!(" ({url})"), "").replace(&format!(" for url ({url})"), "");
    }
    msg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_paths_refuse_hidden_and_escaping_segments() {
        assert!(check_rel("Notes/a.md").is_ok());
        for bad in ["", "/etc/passwd", "../x.md", "a/../b.md", ".hnotes/config/plugins.json", "a/.git/x", "a//b", "a\\b"] {
            assert!(check_rel(bad).is_err(), "{bad:?} should be refused");
        }
    }

    #[test]
    fn database_files_are_recognised() {
        assert!(is_database_file("Projects/tasks.hnotesdb"));
        assert!(is_database_file("Projects/tasks.hnotesdb.jsonl"));
        assert!(!is_database_file("notes.jsonl"));
    }

    #[test]
    fn pack_round_trips() {
        assert_eq!(unpack(pack(70_000, 12)), (70_000, 12));
        assert!(pack(i32::MAX, u32::MAX as usize) > 0);
    }
}

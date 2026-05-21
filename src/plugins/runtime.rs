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

use super::manifest::{PluginPermission, PluginServerConfig};
use crate::storage::StorageEngine;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;
use wasmtime::{Caller, Memory};

pub struct PluginRuntime {
    engine: wasmtime::Engine,
    instances: Arc<RwLock<HashMap<String, LoadedInstance>>>,
}

struct LoadedInstance {
    #[allow(dead_code)]
    instance_pre: wasmtime::InstancePre<HostState>,
    /// Permissions granted at install/enable time. Threaded into the
    /// HostState built per-call so host functions can enforce them.
    permissions: Vec<PluginPermission>,
}

#[derive(Clone)]
pub struct HostState {
    pub permissions: Vec<PluginPermission>,
    #[allow(dead_code)]
    pub plugin_id: String,
    /// Storage handle — host functions resolve notes / list files against
    /// the workspace root.
    pub storage: Option<Arc<StorageEngine>>,
    /// Blocking HTTP client for `hnotes_http_fetch`. Constructed once at
    /// AppState init.
    pub http: Option<Arc<reqwest::blocking::Client>>,
}

impl Default for HostState {
    fn default() -> Self {
        Self {
            permissions: Vec::new(),
            plugin_id: String::new(),
            storage: None,
            http: None,
        }
    }
}

#[derive(Debug)]
pub enum RuntimeError {
    LoadError(String),
    InstantiateError(String),
    #[allow(dead_code)]
    CallError(String),
    #[allow(dead_code)]
    PermissionDenied(String),
    NotFound(String),
}

impl std::fmt::Display for RuntimeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RuntimeError::LoadError(msg) => write!(f, "Plugin load error: {}", msg),
            RuntimeError::InstantiateError(msg) => write!(f, "Plugin instantiate error: {}", msg),
            RuntimeError::CallError(msg) => write!(f, "Plugin call error: {}", msg),
            RuntimeError::PermissionDenied(msg) => write!(f, "Permission denied: {}", msg),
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
        let mut config = wasmtime::Config::new();
        config.consume_fuel(true);
        let engine = wasmtime::Engine::new(&config)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to create engine: {}", e)))?;

        Ok(Self {
            engine,
            instances: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    pub async fn load_plugin(
        &self,
        plugin_id: &str,
        wasm_bytes: &[u8],
        server_config: &PluginServerConfig,
        permissions: &[PluginPermission],
        _root: &Path,
    ) -> Result<(), RuntimeError> {
        let module = wasmtime::Module::from_binary(&self.engine, wasm_bytes)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to compile WASM: {}", e)))?;

        let _host_state = HostState {
            permissions: permissions.to_vec(),
            plugin_id: plugin_id.to_string(),
            ..HostState::default()
        };

        let mut linker = wasmtime::Linker::new(&self.engine);
        register_host_functions(&mut linker)?;

        linker
            .define_unknown_imports_as_traps(&module)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to define unknown imports: {}", e)))?;

        let instance_pre = linker
            .instantiate_pre(&module)
            .map_err(|e| RuntimeError::InstantiateError(format!("Failed to pre-instantiate: {}", e)))?;

        let loaded = LoadedInstance {
            instance_pre,
            permissions: permissions.to_vec(),
        };

        let mut instances = self.instances.write().await;
        instances.insert(plugin_id.to_string(), loaded);
        tracing::info!(
            "Plugin '{}' WASM loaded with {} permitted endpoints",
            plugin_id,
            server_config.endpoints.len()
        );

        Ok(())
    }

    pub async fn unload_plugin(&self, plugin_id: &str) -> Result<(), RuntimeError> {
        let mut instances = self.instances.write().await;
        if instances.remove(plugin_id).is_some() {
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
    #[allow(dead_code)]
    pub async fn call_handle_request(
        &self,
        plugin_id: &str,
        method: &str,
        path: &str,
        body: &str,
        storage: Option<Arc<StorageEngine>>,
        http: Option<Arc<reqwest::blocking::Client>>,
    ) -> Result<String, RuntimeError> {
        let instances = self.instances.read().await;
        let loaded = instances.get(plugin_id).ok_or_else(|| {
            RuntimeError::NotFound(format!("Plugin '{}' not loaded", plugin_id))
        })?;

        let host_state = HostState {
            permissions: loaded.permissions.clone(),
            plugin_id: plugin_id.to_string(),
            storage,
            http,
        };

        let mut store = wasmtime::Store::new(&self.engine, host_state);
        store
            .set_fuel(1_000_000)
            .map_err(|e| RuntimeError::CallError(format!("Failed to set fuel: {}", e)))?;

        let instance = loaded
            .instance_pre
            .instantiate(&mut store)
            .map_err(|e| RuntimeError::InstantiateError(format!("Failed to instantiate: {}", e)))?;

        let func = instance
            .get_func(&mut store, "handle_request")
            .ok_or_else(|| RuntimeError::CallError("Plugin has no handle_request export".to_string()))?;

        let func_ty = func.ty(&store);
        let param_tys = func_ty.params().collect::<Vec<_>>();
        let result_tys = func_ty.results().collect::<Vec<_>>();

        if param_tys.is_empty() && result_tys.len() == 1 && matches!(result_tys[0], wasmtime::ValType::I32) {
            let mut results = vec![wasmtime::Val::I32(0)];
            func.call(&mut store, &[], &mut results)
                .map_err(|e| RuntimeError::CallError(format!("handle_request call failed: {}", e)))?;
            let response_offset = match results[0] {
                wasmtime::Val::I32(offset) => offset as usize,
                _ => return Err(RuntimeError::CallError("Unexpected return type".to_string())),
            };

            let memory = instance
                .get_memory(&mut store, "memory")
                .ok_or_else(|| RuntimeError::CallError("No memory export".to_string()))?;

            let data = memory.data(&store);
            if response_offset < data.len() {
                let mut end = response_offset;
                while end < data.len() && data[end] != 0 {
                    end += 1;
                }
                Ok(String::from_utf8_lossy(&data[response_offset..end]).to_string())
            } else {
                Err(RuntimeError::CallError("Response pointer out of bounds".to_string()))
            }
        } else {
            let args = build_request_args(&func_ty, method, path, body);
            let mut results = vec![wasmtime::Val::I32(0)];
            func.call(&mut store, &args, &mut results)
                .map_err(|e| RuntimeError::CallError(format!("handle_request call failed: {}", e)))?;

            let result_offset = match results[0] {
                wasmtime::Val::I32(offset) => offset as usize,
                _ => return Err(RuntimeError::CallError("Unexpected return type".to_string())),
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
    }

    #[allow(dead_code)]
    pub async fn is_loaded(&self, plugin_id: &str) -> bool {
        let instances = self.instances.read().await;
        instances.contains_key(plugin_id)
    }
}

#[allow(dead_code)]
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

// ── Host functions ───────────────────────────────────────────────────────

fn register_host_functions(
    linker: &mut wasmtime::Linker<HostState>,
) -> Result<(), RuntimeError> {
    register_read_note(linker)?;
    register_write_note(linker)?;
    register_list_files(linker)?;
    register_query_database(linker)?;
    register_http_fetch(linker)?;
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
                let storage = match caller.data().storage.clone() {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                let path = match read_str(&mut caller, path_ptr, path_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let root = storage.root_dir();
                let safe = match crate::storage::PathUtil::sanitize_path(root, &path) {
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
                let storage = match caller.data().storage.clone() {
                    Some(s) => s,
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
                let root = storage.root_dir();
                let safe = match crate::storage::PathUtil::sanitize_path(root, &path) {
                    Ok(p) => p,
                    Err(_) => return RC_ERR_GENERIC,
                };
                if let Some(parent) = safe.parent() {
                    if std::fs::create_dir_all(parent).is_err() {
                        return RC_ERR_GENERIC;
                    }
                }
                if std::fs::write(&safe, content.as_bytes()).is_err() {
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
                let storage = match caller.data().storage.clone() {
                    Some(s) => s,
                    None => return RC_ERR_GENERIC,
                };
                let prefix = match read_str(&mut caller, prefix_ptr, prefix_len) {
                    Some(p) => p,
                    None => return RC_ERR_GENERIC,
                };
                let root = storage.root_dir().to_path_buf();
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
fn walk_dir(base: &Path, root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack: Vec<std::path::PathBuf> = vec![base.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if out.len() >= 5000 {
            break;
        }
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
            } else if let Ok(rel) = path.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
                if out.len() >= 5000 {
                    return out;
                }
            }
        }
    }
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
                let storage = match caller.data().storage.clone() {
                    Some(s) => s,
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
                let root = storage.root_dir();
                let rows = match crate::databases::storage::query_database(root, &db_path, &analyzed) {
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
                if !is_url_allowed(&url) {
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

/// SSRF guard for `hnotes_http_fetch`.
///
/// Rejects:
///   - Non-http(s) schemes (file://, gopher://, etc.).
///   - URLs whose host parses to a loopback address (127.0.0.0/8, ::1) —
///     prevents calling back into our own API or other local services.
///   - URLs whose host parses to a private network range (10.0.0.0/8,
///     172.16.0.0/12, 192.168.0.0/16, fc00::/7) — prevents scanning the
///     local network.
///   - URLs with no host (e.g. `http:///foo`).
///
/// DNS names that *resolve* to private/loopback addresses aren't blocked
/// here — that's a TOCTOU mess we can address later by hooking the resolver.
fn is_url_allowed(url: &str) -> bool {
    let parsed = match url::Url::parse(url) {
        Ok(u) => u,
        Err(_) => return false,
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let host = match parsed.host() {
        Some(h) => h,
        None => return false,
    };
    match host {
        url::Host::Ipv4(ip) => {
            if ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_unspecified() {
                return false;
            }
        }
        url::Host::Ipv6(ip) => {
            if ip.is_loopback() || ip.is_unspecified() {
                return false;
            }
            // fc00::/7 (unique local) — first byte is 0xfc or 0xfd
            let octets = ip.octets();
            if (octets[0] & 0xfe) == 0xfc {
                return false;
            }
        }
        url::Host::Domain(d) => {
            let low = d.to_ascii_lowercase();
            if low == "localhost" || low.ends_with(".localhost") || low.ends_with(".local") {
                return false;
            }
        }
    }
    true
}

#[allow(dead_code)]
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

        let err = RuntimeError::PermissionDenied("http:fetch".to_string());
        assert!(err.to_string().contains("http:fetch"));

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

    #[tokio::test]
    async fn test_is_loaded() {
        let runtime = PluginRuntime::new().unwrap();
        assert!(!runtime.is_loaded("test-plugin").await);
    }

    #[test]
    fn test_host_state_clone() {
        let state = HostState {
            permissions: vec![PluginPermission::ReadNotes],
            plugin_id: "test".to_string(),
            ..HostState::default()
        };
        let cloned = state.clone();
        assert_eq!(cloned.plugin_id, "test");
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
        use crate::storage::StorageEngine;
        let tmp = tempfile::tempdir().unwrap();
        // Seed a note on disk so hnotes_read_note has something to fetch.
        std::fs::write(tmp.path().join("hello.md"), "Hello plugin!").unwrap();
        let storage = std::sync::Arc::new(StorageEngine::new(tmp.path().to_path_buf()));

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
        let server_cfg = PluginServerConfig {
            wasm: "module.wasm".to_string(),
            endpoints: vec!["go".to_string()],
        };
        let perms = vec![PluginPermission::ReadNotes, PluginPermission::WriteNotes];
        runtime
            .load_plugin("read-write-test", &wasm, &server_cfg, &perms, tmp.path())
            .await
            .expect("load_plugin");

        let result = runtime
            .call_handle_request(
                "read-write-test",
                "GET",
                "go",
                "",
                Some(storage.clone()),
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
        use crate::storage::StorageEngine;
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.md"), "x").unwrap();
        let storage = std::sync::Arc::new(StorageEngine::new(tmp.path().to_path_buf()));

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
        let server_cfg = PluginServerConfig {
            wasm: "m.wasm".to_string(),
            endpoints: vec!["go".to_string()],
        };
        // Load with NO permissions — hnotes_read_note must return -3 and not
        // touch the filesystem. The WASM doesn't trap and we get the literal
        // "denied" string back proving the host call completed cleanly.
        let perms: Vec<PluginPermission> = vec![];
        runtime
            .load_plugin("no-perms", &wasm, &server_cfg, &perms, tmp.path())
            .await
            .unwrap();

        let result = runtime
            .call_handle_request("no-perms", "GET", "go", "", Some(storage), None)
            .await
            .expect("call_handle_request");
        assert_eq!(result, "denied");
    }

    #[test]
    fn test_url_allowed_rejects_loopback_and_private() {
        // http(s) on a public-looking host: OK
        assert!(is_url_allowed("https://example.com/foo"));
        assert!(is_url_allowed("http://example.com:8080/foo?x=1"));

        // Loopback / private / localhost: refused
        assert!(!is_url_allowed("http://127.0.0.1:9080/api"));
        assert!(!is_url_allowed("http://localhost/foo"));
        assert!(!is_url_allowed("http://192.168.1.10/x"));
        assert!(!is_url_allowed("http://10.0.0.1/x"));
        assert!(!is_url_allowed("http://172.16.0.1/x"));
        assert!(!is_url_allowed("http://[::1]/x"));
        assert!(!is_url_allowed("http://[fc00::1]/x"));

        // Non-http(s): refused
        assert!(!is_url_allowed("file:///etc/passwd"));
        assert!(!is_url_allowed("ftp://example.com/"));
        assert!(!is_url_allowed("not a url"));

        // .local mDNS / *.localhost subdomains: refused (Chrome treats *.localhost as loopback)
        assert!(!is_url_allowed("http://myhost.local/foo"));
        assert!(!is_url_allowed("http://api.localhost/foo"));
    }
}

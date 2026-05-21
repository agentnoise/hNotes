use super::manifest::{PluginPermission, PluginServerConfig};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;

pub struct PluginRuntime {
    engine: wasmtime::Engine,
    instances: Arc<RwLock<HashMap<String, LoadedInstance>>>,
}

struct LoadedInstance {
    #[allow(dead_code)]
    instance_pre: wasmtime::InstancePre<HostState>,
}

#[derive(Clone)]
pub struct HostState {
    pub permissions: Vec<PluginPermission>,
    #[allow(dead_code)]
    pub plugin_id: String,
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
        };

        let mut linker = wasmtime::Linker::new(&self.engine);
        register_host_functions(&mut linker)?;

        linker
            .define_unknown_imports_as_traps(&module)
            .map_err(|e| RuntimeError::LoadError(format!("Failed to define unknown imports: {}", e)))?;

        let instance_pre = linker
            .instantiate_pre(&module)
            .map_err(|e| RuntimeError::InstantiateError(format!("Failed to pre-instantiate: {}", e)))?;

        let loaded = LoadedInstance { instance_pre };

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

    #[allow(dead_code)]
    pub async fn call_handle_request(
        &self,
        plugin_id: &str,
        method: &str,
        path: &str,
        body: &str,
    ) -> Result<String, RuntimeError> {
        let instances = self.instances.read().await;
        let loaded = instances.get(plugin_id).ok_or_else(|| {
            RuntimeError::NotFound(format!("Plugin '{}' not loaded", plugin_id))
        })?;

        let host_state = HostState {
            permissions: Vec::new(),
            plugin_id: plugin_id.to_string(),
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

fn register_host_functions(
    linker: &mut wasmtime::Linker<HostState>,
) -> Result<(), RuntimeError> {
    linker
        .func_wrap("hnotes", "hnotes_read_note", |mut caller: wasmtime::Caller<'_, HostState>, _path_ptr: i32, _path_len: i32| -> i32 {
            let host = caller.data_mut();
            if !host.permissions.contains(&PluginPermission::ReadNotes) {
                return -1;
            }
            0
        })
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_read_note: {}", e)))?;

    linker
        .func_wrap("hnotes", "hnotes_write_note", |mut caller: wasmtime::Caller<'_, HostState>, _path_ptr: i32, _path_len: i32, _content_ptr: i32, _content_len: i32| -> i32 {
            let host = caller.data_mut();
            if !host.permissions.contains(&PluginPermission::WriteNotes) {
                return -1;
            }
            0
        })
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_write_note: {}", e)))?;

    linker
        .func_wrap("hnotes", "hnotes_list_files", |mut caller: wasmtime::Caller<'_, HostState>, _prefix_ptr: i32, _prefix_len: i32| -> i32 {
            let host = caller.data_mut();
            if !host.permissions.contains(&PluginPermission::ReadNotes) {
                return -1;
            }
            0
        })
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_list_files: {}", e)))?;

    linker
        .func_wrap("hnotes", "hnotes_query_database", |mut caller: wasmtime::Caller<'_, HostState>, _path_ptr: i32, _path_len: i32, _sql_ptr: i32, _sql_len: i32| -> i32 {
            let host = caller.data_mut();
            if !host.permissions.contains(&PluginPermission::ReadDatabases) {
                return -1;
            }
            0
        })
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_query_database: {}", e)))?;

    linker
        .func_wrap("hnotes", "hnotes_http_fetch", |mut caller: wasmtime::Caller<'_, HostState>, _url_ptr: i32, _url_len: i32, _method_ptr: i32, _method_len: i32, _headers_ptr: i32, _headers_len: i32, _body_ptr: i32, _body_len: i32| -> i32 {
            let host = caller.data_mut();
            if !host.permissions.contains(&PluginPermission::HttpFetch) {
                return -1;
            }
            0
        })
        .map_err(|e| RuntimeError::LoadError(format!("Failed to register hnotes_http_fetch: {}", e)))?;

    Ok(())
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
}
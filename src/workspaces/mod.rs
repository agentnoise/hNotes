pub mod handler;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tokio::sync::RwLock;
use tracing::{info, warn};

/// Path to the workspaces configuration file relative to the data directory.
pub const WORKSPACES_CONFIG_FILE: &str = ".workspaces.json";

/// Default workspace name used when auto-provisioning on first run.
pub const DEFAULT_WORKSPACE_NAME: &str = "hnotes";

/// Default workspace root path used when auto-provisioning on first run.
pub const DEFAULT_WORKSPACE_ROOT_PATH: &str = "Documents";

/// A named workspace with a root path and optional settings.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Workspace {
    /// Unique identifier for the workspace (UUID v4).
    pub id: String,
    /// Display name for the workspace.
    pub name: String,
    /// Root directory path for workspace notes (relative to data dir).
    pub root_path: String,
    /// Optional key-value settings (e.g., theme preference).
    pub settings: HashMap<String, String>,
    /// Creation timestamp as Unix epoch seconds.
    pub created_at: u64,
}

/// Container for all persisted workspaces and the active workspace preference.
///
/// Stored as a single JSON file (`data/.workspaces.json`) containing both
/// the workspace list and the active preference.
#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
pub struct WorkspacesConfig {
    pub workspaces: Vec<Workspace>,
    pub active_workspace_id: Option<String>,
}

/// Manages workspace configuration and persistence.
///
/// Workspaces and the active workspace preference are stored together in a
/// single JSON file (`data/.workspaces.json`). This follows the same pattern
/// as `ThemeManager` but uses a unified file for consistency with the goal
/// specification.
#[derive(Debug, Clone)]
pub struct WorkspaceManager {
    data_dir: PathBuf,
    config: std::sync::Arc<RwLock<WorkspacesConfig>>,
}

impl WorkspaceManager {
    /// Creates a new WorkspaceManager, loading existing config if present.
    ///
    /// If the config file does not exist, starts with an empty config.
    /// When no workspaces exist after loading, auto-provisions a default
    /// workspace named "hnotes" with root path "Documents", sets it as the
    /// active workspace, and persists the config to disk.
    pub async fn new(data_dir: PathBuf) -> Self {
        let mut config = Self::load_config(&data_dir).await;

        if config.workspaces.is_empty() {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();

            let default_workspace = Workspace {
                id: uuid::Uuid::new_v4().to_string(),
                name: DEFAULT_WORKSPACE_NAME.to_string(),
                root_path: DEFAULT_WORKSPACE_ROOT_PATH.to_string(),
                settings: std::collections::HashMap::new(),
                created_at: now,
            };

            config.active_workspace_id = Some(default_workspace.id.clone());
            config.workspaces.push(default_workspace);

            info!(
                "No workspaces found; created default workspace '{}'",
                DEFAULT_WORKSPACE_NAME
            );

            // Persist the auto-provisioned config to disk
            let path = data_dir.join(WORKSPACES_CONFIG_FILE);
            match serde_json::to_string_pretty(&config) {
                Ok(json) => {
                    if let Err(e) = tokio::fs::write(&path, json).await {
                        warn!(
                            "Failed to persist auto-provisioned default workspace: {}",
                            e
                        );
                    }
                }
                Err(e) => {
                    warn!("Failed to serialize auto-provisioned config: {}", e);
                }
            }
        }

        Self {
            data_dir,
            config: std::sync::Arc::new(RwLock::new(config)),
        }
    }

    /// Creates a WorkspaceManager from existing config (sync, for tests).
    #[allow(dead_code)]
    pub fn from_config(data_dir: PathBuf, config: WorkspacesConfig) -> Self {
        Self {
            data_dir,
            config: std::sync::Arc::new(RwLock::new(config)),
        }
    }

    /// Returns a clone of the current workspaces config (read lock).
    pub async fn config(&self) -> WorkspacesConfig {
        self.config.read().await.clone()
    }

    /// Atomically creates a new workspace, checks for duplicate name under
    /// write lock, writes to disk, and updates memory.
    pub async fn create_workspace(&self, workspace: Workspace) -> std::io::Result<()> {
        let mut guard = self.config.write().await;
        let name_lower = workspace.name.to_lowercase();
        if guard
            .workspaces
            .iter()
            .any(|w| w.name.to_lowercase() == name_lower)
        {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "A workspace with this name already exists",
            ));
        }
        guard.workspaces.push(workspace);
        self.persist(&guard).await
    }

    /// Atomically updates an existing workspace by id, checks for duplicate
    /// name if provided, applies the mutation closure, writes to disk, and
    /// updates memory. Returns true if found.
    ///
    /// The `new_name` parameter allows an atomic duplicate-name check inside
    /// the write lock, preventing a TOCTOU race between the read-check and
    /// the write. Pass `None` if the name is not being changed.
    pub async fn update_workspace<F>(
        &self,
        id: &str,
        new_name: Option<&str>,
        f: F,
    ) -> std::io::Result<bool>
    where
        F: FnOnce(&mut Workspace),
    {
        let mut guard = self.config.write().await;
        // Check for duplicate name atomically inside the write lock
        if let Some(name) = new_name {
            let name_lower = name.trim().to_lowercase();
            if guard
                .workspaces
                .iter()
                .any(|w| w.id != id && w.name.to_lowercase() == name_lower)
            {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::AlreadyExists,
                    "A workspace with this name already exists",
                ));
            }
        }
        if let Some(w) = guard.workspaces.iter_mut().find(|w| w.id == id) {
            f(w);
            self.persist(&guard).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Atomically deletes a workspace by id, writes to disk, and updates memory.
    /// Returns true if the workspace was found and removed.
    /// Does NOT delete files on disk.
    /// Automatically clears the active workspace preference if the deleted
    /// workspace was the active one, preventing a dangling reference.
    pub async fn delete_workspace(&self, id: &str) -> std::io::Result<bool> {
        let mut guard = self.config.write().await;
        if let Some(idx) = guard.workspaces.iter().position(|w| w.id == id) {
            guard.workspaces.remove(idx);
            // Auto-clear active workspace if it was the deleted one
            if guard.active_workspace_id.as_deref() == Some(id) {
                guard.active_workspace_id = None;
            }
            self.persist(&guard).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Sets the active workspace preference and persists to disk.
    /// Returns an error if the workspace id does not exist (InvalidInput).
    /// The error message is safe for client consumption (no filesystem paths).
    pub async fn set_active(&self, workspace_id: String) -> std::io::Result<()> {
        let mut guard = self.config.write().await;
        if !guard.workspaces.iter().any(|w| w.id == workspace_id) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Workspace not found",
            ));
        }
        guard.active_workspace_id = Some(workspace_id);
        self.persist(&guard).await
    }

    /// Clears the active workspace preference and persists to disk.
    #[allow(dead_code)]
    pub async fn clear_active(&self) -> std::io::Result<()> {
        let mut guard = self.config.write().await;
        guard.active_workspace_id = None;
        self.persist(&guard).await
    }

    /// Returns the active workspace id, or None if not set.
    pub async fn active_workspace_id(&self) -> Option<String> {
        self.config.read().await.active_workspace_id.clone()
    }

    /// Persists workspaces config to disk. Caller must hold the write lock.
    async fn persist(&self, config: &WorkspacesConfig) -> std::io::Result<()> {
        let path = self.data_dir.join(WORKSPACES_CONFIG_FILE);
        let json = serde_json::to_string_pretty(config)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        tokio::fs::write(&path, json).await
    }

    /// Loads workspaces config from disk, or returns default if not present.
    async fn load_config(data_dir: &Path) -> WorkspacesConfig {
        let path = data_dir.join(WORKSPACES_CONFIG_FILE);
        match tokio::fs::read_to_string(&path).await {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => WorkspacesConfig::default(),
        }
    }
}

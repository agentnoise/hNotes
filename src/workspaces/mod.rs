pub mod handler;
pub mod marker;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tokio::sync::RwLock;

/// Path to the workspaces configuration file relative to the data directory.
pub const WORKSPACES_CONFIG_FILE: &str = ".workspaces.json";

/// A named workspace with a root path and optional settings.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Workspace {
    /// Unique identifier for the workspace (UUID v4).
    pub id: String,
    /// Display name for the workspace.
    pub name: String,
    /// Root directory path for workspace notes (absolute filesystem path).
    pub root_path: String,
    /// Optional key-value settings (e.g., theme preference).
    pub settings: HashMap<String, String>,
    /// Creation timestamp as Unix epoch seconds.
    pub created_at: u64,
    /// Ordered list of open tab paths (relative to workspace root).
    /// Absent in older data — defaults to None.
    #[serde(default)]
    pub open_tabs: Option<Vec<String>>,
    /// Currently active tab path (relative to workspace root).
    /// Absent in older data — defaults to None.
    #[serde(default)]
    pub active_tab: Option<String>,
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
    /// No default workspace is auto-created — the frontend is responsible
    /// for prompting the user to create one.
    ///
    /// Also runs a silent one-time marker migration: any workspace whose
    /// root is missing the `.hnotes-workspace` sidecar gets one written
    /// (the workspace was already in the config, so the user already
    /// consented). Failures are logged and non-fatal — a root that no
    /// longer exists on disk shouldn't block startup.
    pub async fn new(data_dir: PathBuf) -> Self {
        let config = Self::load_config(&data_dir).await;
        Self::migrate_markers(&config).await;

        Self {
            data_dir,
            config: std::sync::Arc::new(RwLock::new(config)),
        }
    }

    /// Write a marker for every registered workspace that doesn't already
    /// have one. Existing workspaces predate the marker requirement; this
    /// keeps them working without manual intervention.
    async fn migrate_markers(config: &WorkspacesConfig) {
        for workspace in &config.workspaces {
            let root = PathBuf::from(&workspace.root_path);
            if !root.is_dir() {
                continue; // Skip roots that no longer exist on disk.
            }
            if marker::has_marker(&root) {
                continue;
            }
            let workspace_id = workspace.id.clone();
            let root_for_blocking = root.clone();
            let result = tokio::task::spawn_blocking(move || {
                marker::write_marker(&root_for_blocking, &workspace_id)
            })
            .await;
            match result {
                Ok(Ok(())) => {
                    tracing::info!(
                        workspace_id = %workspace.id,
                        root = %workspace.root_path,
                        "Wrote .hnotes-workspace marker for existing workspace"
                    );
                }
                Ok(Err(e)) => {
                    tracing::warn!(
                        workspace_id = %workspace.id,
                        root = %workspace.root_path,
                        error = %e,
                        "Failed to write .hnotes-workspace marker; existing workspace still works but the marker will be missing"
                    );
                }
                Err(e) => {
                    tracing::warn!(error = %e, "Marker migration task panicked");
                }
            }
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

    /// Persists workspaces config to disk atomically (write to temp then rename).
    /// Caller must hold the write lock.
    async fn persist(&self, config: &WorkspacesConfig) -> std::io::Result<()> {
        let path = self.data_dir.join(WORKSPACES_CONFIG_FILE);
        let config_clone = config.clone();
        tokio::task::spawn_blocking(move || crate::storage::atomic_write_json(&path, &config_clone))
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))?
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

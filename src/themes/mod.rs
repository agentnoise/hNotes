pub mod handler;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use tokio::sync::RwLock;

use crate::storage::managed::{
    ensure_name_unique, load_or_default_lossy_async, persist_json_async, NamedItem,
};

pub const BUILTIN_MODES: &[&str] = &["light", "dark", "peaches", "midnight-mint", "ancient-bronze"];

/// A user-created custom theme with light and dark mode CSS custom properties.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Theme {
    /// Unique identifier for the theme (UUID v4).
    pub id: String,
    /// Display name for the theme.
    pub name: String,
    /// CSS custom property → value map for light mode.
    pub light: HashMap<String, String>,
    /// CSS custom property → value map for dark mode.
    pub dark: HashMap<String, String>,
}

impl NamedItem for Theme {
    fn id(&self) -> &str {
        &self.id
    }
    fn name(&self) -> &str {
        &self.name
    }
}

/// Container for all persisted custom themes.
#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
pub struct ThemesConfig {
    pub themes: Vec<Theme>,
}

/// The currently active theme selection.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct ActiveTheme {
    /// Theme id or null for built-in default.
    pub theme_id: Option<String>,
    /// Active mode: "light" or "dark".
    pub mode: String,
    /// Theme scope: "global" (one theme everywhere) or "per-workspace"
    /// (each workspace has its own theme/mode in its settings map).
    /// Persisted server-side so the toggle is honored across machines.
    /// `serde(default)` keeps existing active_theme.json files (which
    /// pre-date this field) loadable.
    #[serde(default = "default_scope")]
    pub scope: String,
}

fn default_scope() -> String {
    "global".to_string()
}

impl Default for ActiveTheme {
    fn default() -> Self {
        Self {
            theme_id: None,
            mode: "light".to_string(),
            scope: default_scope(),
        }
    }
}

/// Path to the themes configuration file relative to the data directory.
pub const THEMES_CONFIG_FILE: &str = "themes.json";
/// Path to the active theme configuration file relative to the data directory.
pub const ACTIVE_THEME_FILE: &str = "active_theme.json";

/// Manages theme configuration and persistence.
#[derive(Debug, Clone)]
pub struct ThemeManager {
    data_dir: PathBuf,
    config: std::sync::Arc<RwLock<ThemesConfig>>,
    active: std::sync::Arc<RwLock<ActiveTheme>>,
}

impl ThemeManager {
    /// Creates a new ThemeManager, loading existing config if present.
    pub async fn new(data_dir: PathBuf) -> Self {
        let config = Self::load_themes_config(data_dir.clone()).await;
        let active = Self::load_active_theme(data_dir.clone()).await;
        Self {
            data_dir,
            config: std::sync::Arc::new(RwLock::new(config)),
            active: std::sync::Arc::new(RwLock::new(active)),
        }
    }

    /// Creates a ThemeManager from existing config + active (sync, for tests).
    #[allow(dead_code)]
    pub fn from_config(data_dir: PathBuf, config: ThemesConfig, active: ActiveTheme) -> Self {
        Self {
            data_dir,
            config: std::sync::Arc::new(RwLock::new(config)),
            active: std::sync::Arc::new(RwLock::new(active)),
        }
    }

    /// Returns a clone of the current themes config (read lock).
    pub async fn config(&self) -> ThemesConfig {
        self.config.read().await.clone()
    }

    /// Returns a clone of the current active theme (read lock).
    pub async fn active(&self) -> ActiveTheme {
        self.active.read().await.clone()
    }

    /// Atomically creates a new theme, checks for duplicate name under write lock,
    /// writes to disk, and updates memory.
    pub async fn create_theme(&self, theme: Theme) -> std::io::Result<()> {
        let mut guard = self.config.write().await;
        ensure_name_unique(&guard.themes, &theme.name, None, "theme")?;
        guard.themes.push(theme);
        self.persist_themes(&guard).await
    }

    /// Atomically updates an existing theme by id, checks for duplicate name
    /// inside the write lock, applies the mutation closure, writes to disk,
    /// and updates memory. Returns true if theme was found.
    ///
    /// The `new_name` parameter allows an atomic duplicate-name check inside
    /// the write lock, preventing a TOCTOU race between the read-check and
    /// the write. Pass `None` if the name is not being changed.
    pub async fn update_theme<F>(
        &self,
        id: &str,
        new_name: Option<&str>,
        f: F,
    ) -> std::io::Result<bool>
    where
        F: FnOnce(&mut Theme),
    {
        let mut guard = self.config.write().await;
        if let Some(name) = new_name {
            ensure_name_unique(&guard.themes, name, Some(id), "theme")?;
        }
        if let Some(t) = guard.themes.iter_mut().find(|t| t.id == id) {
            f(t);
            self.persist_themes(&guard).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Atomically deletes a theme by id, writes to disk, and updates memory.
    /// Returns true if theme was found and removed.
    pub async fn delete_theme(&self, id: &str) -> std::io::Result<bool> {
        let mut guard = self.config.write().await;
        if let Some(idx) = guard.themes.iter().position(|t| t.id == id) {
            guard.themes.remove(idx);
            self.persist_themes(&guard).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Replaces the active theme and persists it to disk atomically.
    /// Updates in-memory state first, then writes to disk. If the disk write
    /// fails, the in-memory change is reverted to the previous value.
    pub async fn save_active(&self, new_active: ActiveTheme) -> std::io::Result<()> {
        let old_active = {
            let mut guard = self.active.write().await;
            let old = guard.clone();
            *guard = new_active.clone();
            old
        };
        let path = self.data_dir.join(ACTIVE_THEME_FILE);
        if let Err(e) = persist_json_async(path, new_active).await {
            // Revert in-memory state on disk write failure
            let mut guard = self.active.write().await;
            *guard = old_active;
            return Err(e);
        }
        Ok(())
    }

    /// Persists themes config to disk atomically (write to temp then rename).
    /// Caller must hold the write lock when calling this.
    async fn persist_themes(&self, config: &ThemesConfig) -> std::io::Result<()> {
        persist_json_async(self.data_dir.join(THEMES_CONFIG_FILE), config.clone()).await
    }

    async fn load_themes_config(data_dir: PathBuf) -> ThemesConfig {
        load_or_default_lossy_async(data_dir.join(THEMES_CONFIG_FILE)).await
    }

    async fn load_active_theme(data_dir: PathBuf) -> ActiveTheme {
        load_or_default_lossy_async(data_dir.join(ACTIVE_THEME_FILE)).await
    }
}

/// Validates that all CSS property keys start with `--`.
/// Returns the first invalid key if any, otherwise None.
pub fn validate_css_properties(
    props: &std::collections::HashMap<String, String>,
) -> Option<String> {
    props.keys().find(|k| !k.starts_with("--")).cloned()
}

pub mod handler;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tokio::sync::RwLock;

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
}

impl Default for ActiveTheme {
    fn default() -> Self {
        Self {
            theme_id: None,
            mode: "light".to_string(),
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
        let config = Self::load_themes_config(&data_dir).await;
        let active = Self::load_active_theme(&data_dir).await;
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
        let name_lower = theme.name.to_lowercase();
        if guard
            .themes
            .iter()
            .any(|t| t.name.to_lowercase() == name_lower)
        {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "A theme with this name already exists",
            ));
        }
        guard.themes.push(theme);
        self.persist_themes(&guard).await
    }

    /// Atomically updates an existing theme by id, applies the mutation closure,
    /// writes to disk, and updates memory. Returns true if theme was found.
    pub async fn update_theme<F>(&self, id: &str, f: F) -> std::io::Result<bool>
    where
        F: FnOnce(&mut Theme),
    {
        let mut guard = self.config.write().await;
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

    /// Replaces the active theme and persists it to disk.
    pub async fn save_active(&self, new_active: ActiveTheme) -> std::io::Result<()> {
        let path = self.data_dir.join(ACTIVE_THEME_FILE);
        let json = serde_json::to_string_pretty(&new_active)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        tokio::fs::write(&path, json).await?;
        let mut guard = self.active.write().await;
        *guard = new_active;
        Ok(())
    }

    /// Persists themes config to disk without modifying in-memory state.
    /// Caller must hold the write lock when calling this.
    async fn persist_themes(&self, config: &ThemesConfig) -> std::io::Result<()> {
        let path = self.data_dir.join(THEMES_CONFIG_FILE);
        let json = serde_json::to_string_pretty(config)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        tokio::fs::write(&path, json).await
    }

    /// Loads themes config from disk, or returns default if not present.
    async fn load_themes_config(data_dir: &Path) -> ThemesConfig {
        let path = data_dir.join(THEMES_CONFIG_FILE);
        match tokio::fs::read_to_string(&path).await {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => ThemesConfig::default(),
        }
    }

    /// Loads active theme from disk, or returns default if not present.
    async fn load_active_theme(data_dir: &Path) -> ActiveTheme {
        let path = data_dir.join(ACTIVE_THEME_FILE);
        match tokio::fs::read_to_string(&path).await {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => ActiveTheme::default(),
        }
    }
}

/// Validates that all CSS property keys start with `--`.
/// Returns the first invalid key if any, otherwise None.
pub fn validate_css_properties(
    props: &std::collections::HashMap<String, String>,
) -> Option<String> {
    props.keys().find(|k| !k.starts_with("--")).cloned()
}

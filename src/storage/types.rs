use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const TRASH_DIR_NAME: &str = ".trash";
pub const TRASH_METADATA_FILE: &str = ".trash_metadata.json";
pub const WRITE_CONFLICT_PREFIX: &str = "Write conflict:";

// Cross-device link error code varies by platform
#[cfg(unix)]
pub const EXDEV_ERROR_CODE: i32 = 18; // EXDEV on Linux/macOS
#[cfg(windows)]
pub const EXDEV_ERROR_CODE: i32 = 17; // ERROR_NOT_SAME_DEVICE on Windows
#[cfg(not(any(unix, windows)))]
compile_error!(
    "EXDEV_ERROR_CODE is not defined for this platform; only unix and windows are supported"
);

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Option<Vec<FileNode>>,
    /// Modification time as Unix epoch seconds. None if unavailable.
    pub modified: Option<u64>,
    /// Creation (birth) time as Unix epoch seconds. None if unavailable (not all platforms support birth time).
    pub created: Option<u64>,
    /// File size in bytes. None for directories.
    pub size: Option<u64>,
    /// Path to the folder's overview note (e.g., "projects/.projects.md").
    /// Only set on directory nodes. None if the folder has no overview note
    /// (e.g., folders created before this feature, or where the user deleted it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overview_path: Option<String>,
}

/// Metadata for a single trashed item, tracking its origin and deletion time.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TrashEntry {
    /// Unique identifier for the trash entry (used as the filename in .trash).
    pub id: String,
    /// The original relative path of the file/folder before deletion.
    pub original_path: String,
    /// Whether the trashed item was a directory.
    pub is_dir: bool,
    /// ISO 8601 timestamp of when the item was trashed.
    pub deleted_at: String,
}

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

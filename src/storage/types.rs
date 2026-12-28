use serde::{Deserialize, Serialize};

pub const TRASH_DIR_NAME: &str = ".trash";
pub const TRASH_METADATA_FILE: &str = ".trash_metadata.json";
pub const WRITE_CONFLICT_PREFIX: &str = "Write conflict:";

/// File extension (bare, no dot) for markdown note files.
/// Use with `Path::extension()` which returns the extension without the
/// leading dot. For `ends_with(".md")`-style checks, callers compose the
/// dotted form inline since they typically also accept `.markdown`.
pub const NOTE_EXT: &str = "md";

/// File extension (bare, no dot) for Fabric.js whiteboard files.
/// The on-disk file is `<name>.whiteboard` containing JSON tagged
/// `{"kind":"whiteboard"}`. The bare form is what `Path::extension()`
/// returns; for filename composition use `format!("{}.{}", stem, WHITEBOARD_EXT)`.
pub const WHITEBOARD_EXT: &str = "whiteboard";

/// File extension (bare, no dot) for hand-written ("written") notes.
/// Written notes share the Fabric.js whiteboard storage shape — the
/// file contents validate as `{"kind":"whiteboard"}` — but carry a
/// `"mode":"notebook"` field that gates the editor into restricted
/// notebook layout (ruled bg, locked zoom, no shapes/images/frames).
/// The on-disk file is `<name>.wnote`. Originally called "notebooks";
/// renamed in the §59 rebrand to fold the type into the existing
/// "New Note" flow as a Markdown / Handwritten sub-option.
pub const WNOTE_EXT: &str = "wnote";

/// File extension (bare, no dot) for PDF documents (§55). PDFs are first-class
/// workspace content served as raw bytes by the assets handler; annotations
/// live in JSON sidecars, never in the PDF itself.
pub const PDF_EXT: &str = "pdf";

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
    /// Whether this file is an `.hnotesdb` database file.
    /// True for `.hnotesdb` files, false for notes and directories.
    /// The frontend uses this to display the 🗃️ icon and navigate to the database viewer.
    #[serde(default)]
    pub is_database: bool,
    /// Whether this file is a `.whiteboard` (Fabric.js) whiteboard file.
    /// True for `.whiteboard` files, false for notes, databases, and directories.
    /// The frontend uses this to display the 🎨 icon and navigate to the whiteboard editor.
    #[serde(default)]
    pub is_whiteboard: bool,
    /// Whether this file is a `.wnote` (restricted whiteboard) file —
    /// a "written note". Reuses the whiteboard editor in a mode that
    /// swaps the dotted bg for ruled paper, locks zoom, and hides
    /// shape/image/frame tools. The frontend uses this to display the
    /// 📓 icon and route opens to the written-note view.
    #[serde(default)]
    pub is_written_note: bool,
    /// Whether this file is a `.pdf` document (§55). The frontend uses this to
    /// display a PDF icon and open the file in the in-app PDF viewer.
    #[serde(default)]
    pub is_pdf: bool,
    /// Whether this note has two headings or more, so a list can unfold them
    /// without opening it. Left out when false.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub has_headings: bool,
    /// Per-object icon metadata for the §11 tile+glyph renderer (color + glyph).
    /// `None` means the item uses its default rendering (grey folder-tile for
    /// folders, quiet chip-less glyph for file leaves).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<crate::icons::IconMeta>,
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
    /// The absolute workspace root from which this item was deleted.
    /// When present, restore uses this root instead of the data_dir.
    /// Defaults to None for backward compatibility with entries from older versions.
    #[serde(default)]
    pub workspace_root: Option<String>,
}

// Theme and Workspace types have been moved to their own modules:
// - Theme, ThemesConfig, ActiveTheme → themes/mod.rs
// - Workspace, WorkspacesConfig → workspaces/mod.rs

pub mod storage;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const ICONS_FILE: &str = ".icons.json";
pub const EMOJI_SETS_DIR: &str = ".emoji-sets";

/// Per-object icon metadata: the color + glyph pair driving the §11
/// tile+glyph renderer. Both fields nullable so callers can express
/// "color only / glyph only / both / neither". The backend is a dumb
/// store — the frontend's curated allow-lists validate at the picker
/// and Tile renderer level.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IconMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glyph: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IconEntry {
    pub path: String,
    pub icon: Option<IconMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct IconsMap {
    #[serde(flatten)]
    pub icons: HashMap<String, IconMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmojiGroup {
    pub name: String,
    pub emoji: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmojiSet {
    pub id: String,
    pub name: String,
    pub groups: Vec<EmojiGroup>,
    /// Monotonically increasing version for the default set. Custom sets
    /// default to `None`. Used by `ensure_default_emoji_set` to decide
    /// whether the on-disk copy is stale.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format_version: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmojiSetSummary {
    pub id: String,
    pub name: String,
    pub group_count: usize,
    pub emoji_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetIconRequest {
    pub icon: Option<IconMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateEmojiSetRequest {
    pub id: String,
    pub name: String,
    pub groups: Vec<EmojiGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateEmojiSetRequest {
    pub name: Option<String>,
    pub groups: Option<Vec<EmojiGroup>>,
}

pub const DEFAULT_EMOJI_SET_ID: &str = "default";

/// Format version for the built-in default emoji set. Incremented when the
/// code-defined default set changes so that `ensure_default_emoji_set` can
/// overwrite a stale on-disk copy.
pub const DEFAULT_EMOJI_SET_FORMAT_VERSION: u32 = 3;

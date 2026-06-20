pub mod storage;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const ICONS_FILE: &str = ".icons.json";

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
pub struct SetIconRequest {
    pub icon: Option<IconMeta>,
}

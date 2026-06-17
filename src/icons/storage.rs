use super::{
    CreateEmojiSetRequest, EmojiGroup, EmojiSet, EmojiSetSummary, IconEntry, IconMeta, IconsMap,
    DEFAULT_EMOJI_SET_ID, EMOJI_SETS_DIR, ICONS_FILE,
};
use crate::storage::helpers::atomic_write_json;
use crate::storage::path_util::PathUtil;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;
use std::sync::OnceLock;

pub fn load_icons(root: &Path) -> io::Result<IconsMap> {
    let icons_path = root.join(ICONS_FILE);
    if !icons_path.exists() {
        return Ok(IconsMap::default());
    }
    let content = fs::read_to_string(&icons_path)?;
    // §11 redesign hard-migrated this map from `path → emoji_string` to
    // `path → IconMeta { color, glyph }`. Old-format files fail to
    // deserialize and silently reset — acceptable since the icon column
    // is decoration and we have no users with persisted custom icons.
    let map: HashMap<String, IconMeta> = serde_json::from_str(&content).unwrap_or_else(|e| {
        tracing::warn!(path = %icons_path.display(), error = %e, "Failed to parse .icons.json, returning empty map");
        HashMap::new()
    });
    Ok(IconsMap { icons: map })
}

pub fn save_icons(root: &Path, icons: &IconsMap) -> io::Result<()> {
    let icons_path = root.join(ICONS_FILE);
    atomic_write_json(&icons_path, icons)
}

#[cfg(test)]
pub fn get_icon(root: &Path, path: &str) -> io::Result<Option<IconMeta>> {
    let icons = load_icons(root)?;
    Ok(icons.icons.get(path).cloned())
}

pub fn set_icon(root: &Path, path: &str, icon: Option<IconMeta>) -> io::Result<IconEntry> {
    let safe_path = PathUtil::sanitize_path(root, path)?;
    let canonical_root = root.canonicalize()?;
    if !safe_path.starts_with(&canonical_root) && safe_path != canonical_root {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Path is outside the allowed directory",
        ));
    }

    let mut icons = load_icons(root)?;
    let stored = match icon {
        Some(meta) if meta.color.is_some() || meta.glyph.is_some() => {
            icons.icons.insert(path.to_string(), meta.clone());
            Some(meta)
        }
        _ => {
            icons.icons.remove(path);
            None
        }
    };
    save_icons(root, &icons)?;
    Ok(IconEntry {
        path: path.to_string(),
        icon: stored,
    })
}

pub fn remove_icon(root: &Path, path: &str) -> io::Result<IconEntry> {
    set_icon(root, path, None)
}

pub fn get_all_icons(root: &Path) -> io::Result<IconsMap> {
    load_icons(root)
}

pub fn rename_icon_path(root: &Path, old_path: &str, new_path: &str) -> io::Result<()> {
    let mut icons = load_icons(root)?;
    let prefix = format!("{}/", old_path);
    let mut changed = false;

    let new_map: HashMap<String, IconMeta> = icons
        .icons
        .into_iter()
        .map(|(key, value)| {
            if key == old_path {
                changed = true;
                (new_path.to_string(), value)
            } else if key.starts_with(&prefix) {
                changed = true;
                let suffix = &key[prefix.len()..];
                (format!("{}/{}", new_path, suffix), value)
            } else {
                (key, value)
            }
        })
        .collect();

    if changed {
        icons.icons = new_map;
        save_icons(root, &icons)?;
    }
    Ok(())
}

pub fn remove_icons_for_path(root: &Path, path: &str) -> io::Result<()> {
    let mut icons = load_icons(root)?;
    let prefix = format!("{}/", path);
    icons
        .icons
        .retain(|k, _| k != path && !k.starts_with(&prefix));
    save_icons(root, &icons)
}

pub fn load_icons_map_for_tree(root: &Path) -> io::Result<HashMap<String, IconMeta>> {
    let icons = load_icons(root)?;
    Ok(icons.icons)
}

// ============================================================
// Emoji Set Storage
// ============================================================

fn emoji_set_path(root: &Path, id: &str) -> std::path::PathBuf {
    root.join(EMOJI_SETS_DIR).join(format!("{}.json", id))
}

pub fn list_emoji_sets(root: &Path) -> io::Result<Vec<EmojiSetSummary>> {
    let mut summaries = vec![EmojiSetSummary {
        id: DEFAULT_EMOJI_SET_ID.to_string(),
        name: "Default".to_string(),
        group_count: default_emoji_set().groups.len(),
        emoji_count: default_emoji_set()
            .groups
            .iter()
            .map(|g| g.emoji.len())
            .sum(),
    }];

    let sets_dir = root.join(EMOJI_SETS_DIR);
    if !sets_dir.exists() {
        return Ok(summaries);
    }
    for entry in fs::read_dir(&sets_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let content = fs::read_to_string(&path)?;
        let set: EmojiSet = serde_json::from_str(&content).unwrap_or_else(|e| {
            tracing::warn!(path = %path.display(), error = %e, "Failed to parse emoji set, skipping");
            default_emoji_set()
        });
        if set.id == DEFAULT_EMOJI_SET_ID {
            continue;
        }
        let emoji_count: usize = set.groups.iter().map(|g| g.emoji.len()).sum();
        summaries.push(EmojiSetSummary {
            id: set.id.clone(),
            name: set.name.clone(),
            group_count: set.groups.len(),
            emoji_count,
        });
    }
    summaries.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(summaries)
}

pub fn get_emoji_set(root: &Path, id: &str) -> io::Result<EmojiSet> {
    if id == DEFAULT_EMOJI_SET_ID {
        return Ok(default_emoji_set());
    }
    let path = emoji_set_path(root, id);
    if !path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Emoji set '{}' not found", id),
        ));
    }
    let content = fs::read_to_string(&path)?;
    let set: EmojiSet = serde_json::from_str(&content).map_err(|e| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Failed to parse emoji set: {}", e),
        )
    })?;
    Ok(set)
}

pub fn create_emoji_set(root: &Path, req: &CreateEmojiSetRequest) -> io::Result<EmojiSet> {
    if req.id == DEFAULT_EMOJI_SET_ID {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Cannot create an emoji set with the reserved id 'default'",
        ));
    }
    if req.id.is_empty() || req.id.trim().is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Emoji set id cannot be empty",
        ));
    }
    if req.id.contains('/') || req.id.contains('\\') || req.id.contains("..") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Emoji set id cannot contain path separators or traversal",
        ));
    }

    let sets_dir = root.join(EMOJI_SETS_DIR);
    fs::create_dir_all(&sets_dir)?;

    let path = emoji_set_path(root, &req.id);
    if path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("Emoji set '{}' already exists", req.id),
        ));
    }

    let set = EmojiSet {
        id: req.id.clone(),
        name: req.name.clone(),
        groups: req.groups.clone(),
        format_version: None,
    };
    atomic_write_json(&path, &set)?;
    Ok(set)
}

pub fn update_emoji_set(
    root: &Path,
    id: &str,
    req: &super::UpdateEmojiSetRequest,
) -> io::Result<EmojiSet> {
    if id == DEFAULT_EMOJI_SET_ID {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Cannot modify the default emoji set",
        ));
    }

    let path = emoji_set_path(root, id);
    if !path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Emoji set '{}' not found", id),
        ));
    }

    let content = fs::read_to_string(&path)?;
    let mut set: EmojiSet = serde_json::from_str(&content).map_err(|e| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Failed to parse emoji set: {}", e),
        )
    })?;

    if let Some(name) = &req.name {
        set.name = name.clone();
    }
    if let Some(groups) = &req.groups {
        set.groups = groups.clone();
    }

    atomic_write_json(&path, &set)?;
    Ok(set)
}

pub fn delete_emoji_set(root: &Path, id: &str) -> io::Result<()> {
    if id == DEFAULT_EMOJI_SET_ID {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Cannot delete the default emoji set",
        ));
    }

    let path = emoji_set_path(root, id);
    if !path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Emoji set '{}' not found", id),
        ));
    }
    fs::remove_file(&path)?;
    Ok(())
}

pub fn ensure_default_emoji_set(root: &Path) -> io::Result<()> {
    let sets_dir = root.join(EMOJI_SETS_DIR);
    fs::create_dir_all(&sets_dir)?;
    let default_path = emoji_set_path(root, DEFAULT_EMOJI_SET_ID);
    let code_version = super::DEFAULT_EMOJI_SET_FORMAT_VERSION;
    let needs_write = if !default_path.exists() {
        true
    } else {
        // Overwrite if the on-disk version is older than the code's version.
        match fs::read_to_string(&default_path) {
            Ok(content) => {
                let on_disk: EmojiSet = serde_json::from_str(&content).unwrap_or_else(|e| {
                    tracing::warn!(error = %e, "Failed to parse default emoji set; will overwrite");
                    EmojiSet {
                        id: String::new(),
                        name: String::new(),
                        groups: vec![],
                        format_version: None,
                    }
                });
                on_disk.format_version.unwrap_or(0) < code_version
            }
            Err(_) => true,
        }
    };
    if needs_write {
        let default = default_emoji_set();
        atomic_write_json(&default_path, &default)?;
    }
    Ok(())
}

static DEFAULT_EMOJI_SET: OnceLock<EmojiSet> = OnceLock::new();

fn build_default_emoji_set() -> EmojiSet {
    EmojiSet {
        id: DEFAULT_EMOJI_SET_ID.to_string(),
        name: "Default".to_string(),
        format_version: Some(super::DEFAULT_EMOJI_SET_FORMAT_VERSION),
        groups: vec![
            EmojiGroup {
                name: "Objects".to_string(),
                emoji: vec![
                    "📁".to_string(),
                    "📂".to_string(),
                    "📄".to_string(),
                    "📝".to_string(),
                    "🎯".to_string(),
                    "💡".to_string(),
                    "💼".to_string(),
                    "📌".to_string(),
                    "📎".to_string(),
                    "🔗".to_string(),
                    "📑".to_string(),
                    "📜".to_string(),
                    "🔎".to_string(),
                    "🗑️".to_string(),
                    "🔨".to_string(),
                    "🔧".to_string(),
                    "🔒".to_string(),
                    "🔑".to_string(),
                    "🗝️".to_string(),
                    "💾".to_string(),
                    "💻".to_string(),
                    "📱".to_string(),
                    "📊".to_string(),
                    "📈".to_string(),
                    "🗓️".to_string(),
                    "📋".to_string(),
                    "🗂️".to_string(),
                    "📰".to_string(),
                    "📕".to_string(),
                    "📗".to_string(),
                    "📘".to_string(),
                    "📙".to_string(),
                    "📓".to_string(),
                    "📔".to_string(),
                    "📒".to_string(),
                    "🔖".to_string(),
                    "🏷️".to_string(),
                    "✏️".to_string(),
                    "🖊️".to_string(),
                    "🖍️".to_string(),
                    "📐".to_string(),
                    "📏".to_string(),
                    "✂️".to_string(),
                    "🗃️".to_string(),
                    "📦".to_string(),
                    "📭".to_string(),
                    "📪".to_string(),
                    "📮".to_string(),
                    "🛡️".to_string(),
                    "⚒️".to_string(),
                    "🛠️".to_string(),
                    "🪛".to_string(),
                    "💊".to_string(),
                    "🩹".to_string(),
                    "🪞".to_string(),
                    "🪜".to_string(),
                    "🧯".to_string(),
                ],
            },
            EmojiGroup {
                name: "People".to_string(),
                emoji: vec![
                    "👤".to_string(),
                    "👥".to_string(),
                    "👨".to_string(),
                    "👩".to_string(),
                    "👶".to_string(),
                    "🧑".to_string(),
                    "👨‍💻".to_string(),
                    "👩‍💻".to_string(),
                    "🧑‍🏫".to_string(),
                    "🧑‍⚕️".to_string(),
                    "🧑‍🔬".to_string(),
                    "🧑‍🎨".to_string(),
                    "🧑‍🚀".to_string(),
                    "🧑‍✈️".to_string(),
                    "🦸".to_string(),
                    "🦹".to_string(),
                    "👼".to_string(),
                    "🎅".to_string(),
                    "🤶".to_string(),
                    "🧑‍🎄".to_string(),
                    "👍".to_string(),
                    "👎".to_string(),
                    "👏".to_string(),
                    "🤝".to_string(),
                    "✌️".to_string(),
                    "🤞".to_string(),
                    "👌".to_string(),
                    "✊".to_string(),
                    "👊".to_string(),
                    "💪".to_string(),
                    "🙌".to_string(),
                    "🤲".to_string(),
                    "🫶".to_string(),
                    "🤙".to_string(),
                    "🤘".to_string(),
                    "🤌".to_string(),
                    "🤚".to_string(),
                    "👋".to_string(),
                    "✋".to_string(),
                    "🖐️".to_string(),
                ],
            },
            EmojiGroup {
                name: "Nature".to_string(),
                emoji: vec![
                    "🌱".to_string(),
                    "🌿".to_string(),
                    "🍀".to_string(),
                    "🌳".to_string(),
                    "🌴".to_string(),
                    "🌵".to_string(),
                    "🌾".to_string(),
                    "🌷".to_string(),
                    "🌹".to_string(),
                    "🌻".to_string(),
                    "🌸".to_string(),
                    "🌺".to_string(),
                    "🪻".to_string(),
                    "🍁".to_string(),
                    "🍂".to_string(),
                    "🍄".to_string(),
                    "🪨".to_string(),
                    "🌈".to_string(),
                    "☀️".to_string(),
                    "🌙".to_string(),
                    "⭐".to_string(),
                    "🔥".to_string(),
                    "💧".to_string(),
                    "❄️".to_string(),
                    "🌊".to_string(),
                    "🌧️".to_string(),
                    "⛈️".to_string(),
                    "🌩️".to_string(),
                    "🌫️".to_string(),
                    "🏔️".to_string(),
                    "🌋".to_string(),
                    "🐝".to_string(),
                    "🐞".to_string(),
                    "🐛".to_string(),
                    "🦋".to_string(),
                    "🐌".to_string(),
                ],
            },
            EmojiGroup {
                name: "Travel".to_string(),
                emoji: vec![
                    "🏠".to_string(),
                    "🏡".to_string(),
                    "🏢".to_string(),
                    "🏗️".to_string(),
                    "⛪".to_string(),
                    "🕌".to_string(),
                    "🏰".to_string(),
                    "🗽".to_string(),
                    "🎡".to_string(),
                    "🎢".to_string(),
                    "✈️".to_string(),
                    "🚀".to_string(),
                    "🚁".to_string(),
                    "🚂".to_string(),
                    "🚗".to_string(),
                    "🚕".to_string(),
                    "🚌".to_string(),
                    "🚎".to_string(),
                    "🚲".to_string(),
                    "🛵".to_string(),
                    "🏍️".to_string(),
                    "⛵".to_string(),
                    "🗺️".to_string(),
                    "🛫".to_string(),
                    "🧳".to_string(),
                    "⛺".to_string(),
                    "🏞️".to_string(),
                    "🏖️".to_string(),
                    "🏝️".to_string(),
                    "🛳️".to_string(),
                ],
            },
            EmojiGroup {
                name: "Food".to_string(),
                emoji: vec![
                    "🍎".to_string(),
                    "🍊".to_string(),
                    "🍋".to_string(),
                    "🍌".to_string(),
                    "🍉".to_string(),
                    "🍇".to_string(),
                    "🍓".to_string(),
                    "🫐".to_string(),
                    "🍒".to_string(),
                    "🥑".to_string(),
                    "🥝".to_string(),
                    "🥥".to_string(),
                    "🌶️".to_string(),
                    "🥕".to_string(),
                    "🥔".to_string(),
                    "🌽".to_string(),
                    "🥦".to_string(),
                    "🧄".to_string(),
                    "🧅".to_string(),
                    "🫒".to_string(),
                    "🫑".to_string(),
                    "☕".to_string(),
                    "🍵".to_string(),
                    "🧃".to_string(),
                    "🥤".to_string(),
                    "🍷".to_string(),
                    "🍺".to_string(),
                    "🍽️".to_string(),
                    "🥗".to_string(),
                    "🍕".to_string(),
                    "🍔".to_string(),
                    "🌮".to_string(),
                    "🍣".to_string(),
                    "🥐".to_string(),
                    "🥨".to_string(),
                    "🧁".to_string(),
                    "🍰".to_string(),
                    "🍩".to_string(),
                    "🍪".to_string(),
                    "🍫".to_string(),
                ],
            },
            EmojiGroup {
                name: "Symbols".to_string(),
                emoji: vec![
                    "❤️".to_string(),
                    "🧡".to_string(),
                    "💛".to_string(),
                    "💚".to_string(),
                    "💙".to_string(),
                    "💜".to_string(),
                    "🖤".to_string(),
                    "🤍".to_string(),
                    "🤎".to_string(),
                    "💔".to_string(),
                    "✅".to_string(),
                    "❌".to_string(),
                    "⚠️".to_string(),
                    "♻️".to_string(),
                    "🔴".to_string(),
                    "🟢".to_string(),
                    "🔵".to_string(),
                    "🟡".to_string(),
                    "🟠".to_string(),
                    "🟣".to_string(),
                    "⭐".to_string(),
                    "🏆".to_string(),
                    "🎖️".to_string(),
                    "💯".to_string(),
                    "🔝".to_string(),
                    "➡️".to_string(),
                    "⬅️".to_string(),
                    "⬆️".to_string(),
                    "⬇️".to_string(),
                    "↔️".to_string(),
                    "↕️".to_string(),
                    "🔄".to_string(),
                    "🔀".to_string(),
                    "🔁".to_string(),
                    "🔂".to_string(),
                    "🔃".to_string(),
                    "🆗".to_string(),
                    "🆕".to_string(),
                    "🆓".to_string(),
                    "🈳".to_string(),
                    "🈹".to_string(),
                    "🈴".to_string(),
                    "🔢".to_string(),
                    "🔤".to_string(),
                    "🔠".to_string(),
                    "🔣".to_string(),
                    "💠".to_string(),
                    "🏁".to_string(),
                    "🚩".to_string(),
                    "⛳".to_string(),
                ],
            },
            EmojiGroup {
                name: "Activities".to_string(),
                emoji: vec![
                    "⚽".to_string(),
                    "🏀".to_string(),
                    "🏈".to_string(),
                    "⚾".to_string(),
                    "🎾".to_string(),
                    "🏐".to_string(),
                    "🎯".to_string(),
                    "🎮".to_string(),
                    "🎲".to_string(),
                    "🧩".to_string(),
                    "🎨".to_string(),
                    "🎭".to_string(),
                    "🎵".to_string(),
                    "🎶".to_string(),
                    "🎤".to_string(),
                    "🎸".to_string(),
                    "🎹".to_string(),
                    "🥁".to_string(),
                    "🎬".to_string(),
                    "🏋️".to_string(),
                    "🏃".to_string(),
                    "🧘".to_string(),
                    "🚴".to_string(),
                    "🏄".to_string(),
                    "🤽".to_string(),
                    "⛹️".to_string(),
                    "🏊".to_string(),
                    "🏏".to_string(),
                    "🏑".to_string(),
                    "🏸".to_string(),
                    "🥊".to_string(),
                    "🤺".to_string(),
                    "⛷️".to_string(),
                    "🏕️".to_string(),
                    "🎪".to_string(),
                    "🎡".to_string(),
                    "🎠".to_string(),
                    "🎇".to_string(),
                    "🎆".to_string(),
                    "🎣".to_string(),
                ],
            },
            EmojiGroup {
                name: "Animals".to_string(),
                emoji: vec![
                    "🐶".to_string(),
                    "🐱".to_string(),
                    "🐭".to_string(),
                    "🐹".to_string(),
                    "🐰".to_string(),
                    "🦊".to_string(),
                    "🐻".to_string(),
                    "🐼".to_string(),
                    "🐨".to_string(),
                    "🐯".to_string(),
                    "🦁".to_string(),
                    "🐮".to_string(),
                    "🐷".to_string(),
                    "🐸".to_string(),
                    "🐵".to_string(),
                    "🐔".to_string(),
                    "🐧".to_string(),
                    "🐦".to_string(),
                    "🦅".to_string(),
                    "🦋".to_string(),
                    "🐘".to_string(),
                    "🦒".to_string(),
                    "🐴".to_string(),
                    "🐑".to_string(),
                    "🦄".to_string(),
                    "🐝".to_string(),
                    "🐢".to_string(),
                    "🦉".to_string(),
                    "🐙".to_string(),
                    "🦈".to_string(),
                ],
            },
            EmojiGroup {
                name: "Tech".to_string(),
                emoji: vec![
                    "💻".to_string(),
                    "🖥️".to_string(),
                    "⌨️".to_string(),
                    "🖱️".to_string(),
                    "📱".to_string(),
                    "📷".to_string(),
                    "🎥".to_string(),
                    "📺".to_string(),
                    "📻".to_string(),
                    "📡".to_string(),
                    "🔌".to_string(),
                    "🔋".to_string(),
                    "💾".to_string(),
                    "💿".to_string(),
                    "📀".to_string(),
                    "💡".to_string(),
                    "🔦".to_string(),
                    "📟".to_string(),
                    "🖨️".to_string(),
                    "🕹️".to_string(),
                    "🧮".to_string(),
                    "🎙️".to_string(),
                    "🔈".to_string(),
                    "🔊".to_string(),
                    "🔇".to_string(),
                    "📶".to_string(),
                    "📊".to_string(),
                    "📈".to_string(),
                    "🔑".to_string(),
                    "🔒".to_string(),
                ],
            },
            EmojiGroup {
                name: "Hands".to_string(),
                emoji: vec![
                    "👍".to_string(),
                    "👎".to_string(),
                    "👏".to_string(),
                    "🤝".to_string(),
                    "✌️".to_string(),
                    "🤞".to_string(),
                    "👌".to_string(),
                    "✊".to_string(),
                    "👊".to_string(),
                    "💪".to_string(),
                    "🙌".to_string(),
                    "🤲".to_string(),
                    "🫶".to_string(),
                    "🤙".to_string(),
                    "🤘".to_string(),
                    "🤌".to_string(),
                    "🤚".to_string(),
                    "👋".to_string(),
                    "✋".to_string(),
                    "🖐️".to_string(),
                ],
            },
            EmojiGroup {
                name: "Arrows".to_string(),
                emoji: vec![
                    "⬆️".to_string(),
                    "⬇️".to_string(),
                    "⬅️".to_string(),
                    "➡️".to_string(),
                    "↗️".to_string(),
                    "↘️".to_string(),
                    "↙️".to_string(),
                    "↖️".to_string(),
                    "↔️".to_string(),
                    "↕️".to_string(),
                    "🔀".to_string(),
                    "🔁".to_string(),
                    "🔂".to_string(),
                    "🔃".to_string(),
                    "🔄".to_string(),
                    "🔍".to_string(),
                    "🔎".to_string(),
                    "▶️".to_string(),
                    "⏸️".to_string(),
                    "⏹️".to_string(),
                ],
            },
        ],
    }
}

pub fn default_emoji_set() -> EmojiSet {
    DEFAULT_EMOJI_SET
        .get_or_init(build_default_emoji_set)
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::icons::{CreateEmojiSetRequest, EmojiGroup, UpdateEmojiSetRequest};
    use tempfile::TempDir;

    fn meta(color: &str, glyph: &str) -> IconMeta {
        IconMeta {
            color: Some(color.to_string()),
            glyph: Some(glyph.to_string()),
        }
    }

    #[test]
    fn test_set_and_get_icon() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        let m = meta("violet", "file-text");
        let entry = set_icon(root, "notes.md", Some(m.clone())).unwrap();
        assert_eq!(entry.path, "notes.md");
        assert_eq!(entry.icon, Some(m.clone()));

        let icon = get_icon(root, "notes.md").unwrap();
        assert_eq!(icon, Some(m));
    }

    #[test]
    fn test_remove_icon() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        set_icon(root, "notes.md", Some(meta("violet", "file-text"))).unwrap();
        let entry = remove_icon(root, "notes.md").unwrap();
        assert!(entry.icon.is_none());

        let icon = get_icon(root, "notes.md").unwrap();
        assert!(icon.is_none());
    }

    #[test]
    fn test_empty_meta_treated_as_remove() {
        // Color=None + glyph=None should remove the entry, not store
        // an empty IconMeta record.
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        set_icon(root, "notes.md", Some(meta("violet", "file-text"))).unwrap();
        let entry = set_icon(
            root,
            "notes.md",
            Some(IconMeta {
                color: None,
                glyph: None,
            }),
        )
        .unwrap();
        assert!(entry.icon.is_none());
        assert!(get_icon(root, "notes.md").unwrap().is_none());
    }

    #[test]
    fn test_rename_icon_path() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        let pen = meta("violet", "file-text");
        let bulb = meta("amber", "lamp-desk");
        set_icon(root, "notes.md", Some(pen.clone())).unwrap();
        set_icon(root, "projects/ideas.md", Some(bulb.clone())).unwrap();

        rename_icon_path(root, "notes.md", "journal.md").unwrap();

        let icon = get_icon(root, "journal.md").unwrap();
        assert_eq!(icon, Some(pen));
        let old = get_icon(root, "notes.md").unwrap();
        assert!(old.is_none());

        // Unrelated paths should be preserved
        assert_eq!(get_icon(root, "projects/ideas.md").unwrap(), Some(bulb));
    }

    #[test]
    fn test_rename_icon_folder_path() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        let target = meta("blue", "target");
        let bulb = meta("amber", "lamp-desk");
        set_icon(root, "projects", Some(target.clone())).unwrap();
        set_icon(root, "projects/ideas.md", Some(bulb.clone())).unwrap();

        rename_icon_path(root, "projects", "work").unwrap();

        assert!(get_icon(root, "projects").unwrap().is_none());
        assert!(get_icon(root, "projects/ideas.md").unwrap().is_none());
        assert_eq!(get_icon(root, "work").unwrap(), Some(target));
        assert_eq!(get_icon(root, "work/ideas.md").unwrap(), Some(bulb));
    }

    #[test]
    fn test_remove_icons_for_path() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        let folder_icon = meta("blue", "target");
        let note_icon = meta("violet", "file-text");
        let other_icon = meta("green", "file-text");
        set_icon(root, "projects", Some(folder_icon)).unwrap();
        set_icon(root, "projects/notes.md", Some(note_icon)).unwrap();
        set_icon(root, "unrelated.md", Some(other_icon.clone())).unwrap();

        remove_icons_for_path(root, "projects").unwrap();

        assert!(get_icon(root, "projects").unwrap().is_none());
        assert!(get_icon(root, "projects/notes.md").unwrap().is_none());
        assert_eq!(get_icon(root, "unrelated.md").unwrap(), Some(other_icon));
    }

    #[test]
    fn test_emoji_set_crud() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();

        ensure_default_emoji_set(root).unwrap();
        let sets = list_emoji_sets(root).unwrap();
        assert!(sets.iter().any(|s| s.id == "default"));

        let default = get_emoji_set(root, "default").unwrap();
        assert_eq!(default.name, "Default");
        assert!(!default.groups.is_empty());

        // Cannot delete default
        assert!(delete_emoji_set(root, "default").is_err());

        // Create custom set
        let custom = create_emoji_set(
            root,
            &CreateEmojiSetRequest {
                id: "custom".to_string(),
                name: "My Set".to_string(),
                groups: vec![EmojiGroup {
                    name: "Test".to_string(),
                    emoji: vec!["🧪".to_string(), "🔬".to_string()],
                }],
            },
        )
        .unwrap();
        assert_eq!(custom.id, "custom");

        // Update it
        let updated = update_emoji_set(
            root,
            "custom",
            &UpdateEmojiSetRequest {
                name: Some("Updated Set".to_string()),
                groups: None,
            },
        )
        .unwrap();
        assert_eq!(updated.name, "Updated Set");

        // Delete custom set
        delete_emoji_set(root, "custom").unwrap();
        assert!(get_emoji_set(root, "custom").is_err());
    }
}

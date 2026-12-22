use super::{IconEntry, IconMeta, IconsMap, ICONS_FILE};
use crate::storage::helpers::atomic_write_json;
use crate::storage::path_util::PathUtil;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;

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
    let canonical_root = crate::storage::path_util::canonicalize(root)?;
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


#[cfg(test)]
mod tests {
    use super::*;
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

}

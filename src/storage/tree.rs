use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use super::helpers::overview_note_name;
use super::types::{FileNode, NOTE_EXT, PDF_EXT, WHITEBOARD_EXT, WNOTE_EXT};
use super::StorageEngine;
use crate::databases::HNOTESDB_EXT_BARE;
use crate::icons::IconMeta;
use crate::mdtext::heading_lines;

/// Convert a SystemTime to epoch seconds as u64.
/// Returns None if the time is before the epoch or conversion fails.
fn system_time_to_epoch(time: SystemTime) -> Option<u64> {
    time.duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .ok()
}

/// Whether a note has two headings or more. Reads the note only when it has
/// changed since the last time, as the tree is fetched often.
fn has_headings(path: &Path, meta: &fs::Metadata) -> bool {
    type Seen = HashMap<PathBuf, (Option<SystemTime>, u64, bool)>;
    static SEEN: OnceLock<Mutex<Seen>> = OnceLock::new();
    let seen = SEEN.get_or_init(Mutex::default);
    let stamp = (meta.modified().ok(), meta.len());
    if let Some(&(modified, len, found)) = seen.lock().unwrap_or_else(|e| e.into_inner()).get(path) {
        if (modified, len) == stamp {
            return found;
        }
    }
    let Ok(text) = fs::read_to_string(path) else { return false };
    let lines: Vec<&str> = text.lines().collect();
    let found = heading_lines(&lines).iter().filter(|(_, _, t)| !t.is_empty()).count() > 1;
    seen.lock().unwrap_or_else(|e| e.into_inner()).insert(path.to_path_buf(), (stamp.0, stamp.1, found));
    found
}

impl StorageEngine {
    /// Builds the file tree from an already-resolved root path (for workspace scoping).
    /// The tree root is the given path, and all returned FileNode paths are relative
    /// to it. The path should already be validated and canonicalized by the caller.
    /// If the root does not exist, returns an empty tree.
    #[cfg(test)]
    pub fn get_file_tree_at(&self, root: &std::path::Path) -> io::Result<Vec<FileNode>> {
        self.get_file_tree_with(root, &HashSet::new())
    }

    /// [`Self::get_file_tree_at`], also listing files whose extension (lower
    /// case, no dot) is in `extra`: the types a plugin enabled in this
    /// workspace opens.
    pub fn get_file_tree_with(&self, root: &std::path::Path, extra: &HashSet<String>) -> io::Result<Vec<FileNode>> {
        if !root.exists() {
            return Ok(Vec::new());
        }
        let canonical_root = crate::storage::path_util::canonicalize(root)?;
        let icons = crate::icons::storage::load_icons_map_for_tree(root).unwrap_or_default();
        self.build_tree(root, &canonical_root, &icons, extra)
    }

    /// Recursively builds the file tree scoped to the data root (no workspace).
    /// Returns paths relative to root_dir instead of absolute filesystem paths.
    /// Used when no workspace is active.
    #[cfg(test)]
    pub fn get_file_tree(&self) -> io::Result<Vec<FileNode>> {
        let canonical_root = crate::storage::path_util::canonicalize(&self.root_dir)?;
        let icons =
            crate::icons::storage::load_icons_map_for_tree(&self.root_dir).unwrap_or_default();
        self.build_tree(&self.root_dir, &canonical_root, &icons, &HashSet::new())
    }

    fn build_tree(
        &self,
        current_dir: &Path,
        canonical_base: &Path,
        icons: &HashMap<String, IconMeta>,
        extra: &HashSet<String>,
    ) -> io::Result<Vec<FileNode>> {
        let mut nodes = Vec::new();

        for entry in fs::read_dir(current_dir)? {
            let entry = entry?;
            let path = entry.path();
            let file_name = entry.file_name().into_string().unwrap_or_default();

            // Skip all dot-prefixed entries (files and directories).
            // This hides system/internal entries like .trash, .assets, .icons.json,
            // and overview notes (.dirname.md) from the file tree.
            // Overview notes are still accessible via the overview_path field on
            // directory nodes, which is resolved by path construction, not iteration.
            if file_name.starts_with('.') {
                continue;
            }

            if let Ok(file_type) = entry.file_type() {
                if file_type.is_symlink() {
                    continue;
                }
                if file_type.is_dir() {
                    let children = self.build_tree(&path, canonical_base, icons, extra)?;
                    let relative_path = self.relative_path_from(&path, canonical_base);

                    let overview_path = {
                        let dir_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                        let ov_name = overview_note_name(dir_name);
                        let overview_file = path.join(&ov_name);
                        if overview_file.exists() {
                            Some(format!("{}/{}", relative_path, ov_name))
                        } else {
                            None
                        }
                    };

                    let (modified, created) = fs::metadata(&path)
                        .map(|m| {
                            let mod_time = m.modified().ok().and_then(system_time_to_epoch);
                            let cre_time = m.created().ok().and_then(system_time_to_epoch);
                            (mod_time, cre_time)
                        })
                        .unwrap_or((None, None));

                    let icon = icons.get(&relative_path).cloned();

                    nodes.push(FileNode {
                        name: file_name,
                        path: relative_path,
                        is_dir: true,
                        children: Some(children),
                        modified,
                        created,
                        size: None,
                        overview_path,
                        is_database: false,
                        is_whiteboard: false,
                        is_written_note: false,
                        is_pdf: false,
                        has_headings: false,
                        icon,
                    });
                } else {
                    let ext = path.extension().and_then(|s| s.to_str());
                    if ext == Some(NOTE_EXT)
                        || ext == Some(HNOTESDB_EXT_BARE)
                        || ext == Some(WHITEBOARD_EXT)
                        || ext == Some(WNOTE_EXT)
                        || ext == Some(PDF_EXT)
                        || ext.is_some_and(|e| !extra.is_empty() && extra.contains(&e.to_ascii_lowercase()))
                    {
                        let relative_path = self.relative_path_from(&path, canonical_base);
                        let is_database = ext == Some(HNOTESDB_EXT_BARE);
                        let is_whiteboard = ext == Some(WHITEBOARD_EXT);
                        let is_written_note = ext == Some(WNOTE_EXT);
                        let is_pdf = ext == Some(PDF_EXT);

                        let meta = fs::metadata(&path);
                        let has_headings = ext == Some(NOTE_EXT) && meta.as_ref().is_ok_and(|m| has_headings(&path, m));
                        let (modified, created, size) = meta
                            .map(|m| {
                                let mod_time = m.modified().ok().and_then(system_time_to_epoch);
                                let cre_time = m.created().ok().and_then(system_time_to_epoch);
                                let file_size = Some(m.len());
                                (mod_time, cre_time, file_size)
                            })
                            .unwrap_or((None, None, None));

                        let icon = icons.get(&relative_path).cloned();

                        nodes.push(FileNode {
                            name: file_name,
                            path: relative_path,
                            is_dir: false,
                            children: None,
                            modified,
                            created,
                            size,
                            overview_path: None,
                            is_database,
                            is_whiteboard,
                            is_written_note,
                            is_pdf,
                            has_headings,
                            icon,
                        });
                    }
                }
            }
        }

        nodes.sort_by(|a, b| {
            if a.is_dir != b.is_dir {
                b.is_dir.cmp(&a.is_dir)
            } else {
                a.name.cmp(&b.name)
            }
        });

        Ok(nodes)
    }
}

/// Tag index module for maintaining an in-memory mapping of tags to note paths.
///
/// The `TagIndex` holds a `HashMap<String, HashSet<String>>` mapping tag names
/// to sets of relative file paths. It supports building from a full directory
/// scan, incremental updates on CRUD operations, and queries for tag listings
/// and tag-to-notes lookups.
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::extractor::extract_tags;
use crate::storage::helpers::{atomic_write_json, prefix_path_for_index};

/// Schema version for the on-disk snapshot. Bump if the extractor or
/// the disk layout changes — older snapshots will be ignored and the
/// index will rebuild from a workspace scan.
const SNAPSHOT_SCHEMA_VERSION: u32 = 1;

#[derive(serde::Serialize, serde::Deserialize)]
struct SnapshotFile {
    schema_version: u32,
    index: HashMap<String, HashSet<String>>,
}

/// Recursively collects all `.md` files in a directory, reading their content.
///
/// Returns a vector of (relative_path, content) pairs where relative_path is
/// computed by stripping `root_dir` prefix from each file's absolute path.
/// Skips hidden directories (names starting with `.`).
/// Used by API handlers to batch-read directory contents for tag re-indexing.
pub fn collect_md_contents(dir_path: &Path, root_dir: &Path) -> io::Result<Vec<(String, String)>> {
    let mut results = Vec::new();
    crate::storage::helpers::walk_md_files(dir_path, root_dir, |path, relative, _metadata| {
        let relative_path = crate::storage::path_util::to_slash(relative);
        match fs::read_to_string(path) {
            Ok(content) => {
                results.push((relative_path, content));
            }
            Err(e) => {
                tracing::warn!(
                    path = %path.display(),
                    error = %e,
                    "Failed to read markdown file for tag re-indexing"
                );
            }
        }
    })?;
    Ok(results)
}

/// In-memory tag index mapping tag names to sets of note paths.
#[derive(Debug, Default)]
pub struct TagIndex {
    /// Maps tag name -> set of relative note paths containing that tag.
    index: HashMap<String, HashSet<String>>,
    /// When set, every mutation rewrites this file atomically. Loaded
    /// on startup to skip the full workspace re-scan.
    snapshot_path: Option<PathBuf>,
}

impl TagIndex {
    /// Creates a new empty tag index without persistence. Used by tests
    /// and by call sites that don't need a disk snapshot; production
    /// startup goes through [`with_snapshot_path`] instead.
    #[cfg(test)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Creates a tag index that snapshots itself to `path` on every
    /// mutation, and tries to load an existing snapshot at construction.
    ///
    /// If the snapshot is missing, unreadable, or carries the wrong
    /// schema version, the in-memory state stays empty and a caller-side
    /// `build_from_workspace_roots` will repopulate it. Returns the
    /// constructed index regardless — disk failures never block startup.
    pub fn with_snapshot_path(path: PathBuf) -> Self {
        let mut idx = Self {
            index: HashMap::new(),
            snapshot_path: Some(path.clone()),
        };
        match fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<SnapshotFile>(&text) {
                Ok(snap) if snap.schema_version == SNAPSHOT_SCHEMA_VERSION => {
                    idx.index = snap.index;
                }
                Ok(snap) => {
                    tracing::warn!(
                        path = %path.display(),
                        found = snap.schema_version,
                        expected = SNAPSHOT_SCHEMA_VERSION,
                        "Tag index snapshot has wrong schema version; ignoring"
                    );
                }
                Err(e) => {
                    tracing::warn!(
                        path = %path.display(),
                        error = %e,
                        "Tag index snapshot is corrupt; ignoring"
                    );
                }
            },
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => {
                tracing::warn!(
                    path = %path.display(),
                    error = %e,
                    "Failed to read tag index snapshot; will rebuild"
                );
            }
        }
        idx
    }

    /// Returns true if a snapshot was loaded with non-empty data — the
    /// caller can use this to skip a workspace re-scan on startup.
    pub fn loaded_from_snapshot(&self) -> bool {
        self.snapshot_path.is_some() && !self.index.is_empty()
    }

    /// Writes the current state to `snapshot_path` if one is configured.
    /// Errors are logged but never propagated — a flush failure must not
    /// corrupt the in-memory index or fail the request that triggered it.
    fn save_snapshot(&self) {
        let Some(path) = self.snapshot_path.as_ref() else {
            return;
        };
        let snap = SnapshotFile {
            schema_version: SNAPSHOT_SCHEMA_VERSION,
            index: self.index.clone(),
        };
        if let Err(e) = atomic_write_json(path, &snap) {
            tracing::warn!(
                path = %path.display(),
                error = %e,
                "Failed to write tag index snapshot"
            );
        }
    }

    /// Builds the tag index by scanning all `.md` files in the data directory.
    ///
    /// Uses `collect_md_contents` to walk the directory, then indexes tags
    /// from each file's content.
    #[cfg(test)]
    pub fn build_from_dir(&mut self, data_dir: &Path) -> io::Result<()> {
        self.index.clear();
        let contents = collect_md_contents(data_dir, data_dir)?;
        for (relative_path, content) in contents {
            let tags = extract_tags(&content);
            for tag in tags {
                self.index
                    .entry(tag)
                    .or_default()
                    .insert(relative_path.clone());
            }
        }
        self.save_snapshot();
        Ok(())
    }

    /// Builds the tag index from multiple workspace root directories.
    ///
    /// Each workspace root is scanned independently. For absolute roots,
    /// paths are stored as `root + "/" + relative_path` so that tag API
    /// handlers can filter by root prefix correctly.
    pub fn build_from_workspace_roots(
        &mut self,
        workspace_roots: &[(bool, &Path)],
    ) -> io::Result<()> {
        self.index.clear();
        for (is_absolute, root) in workspace_roots {
            if !root.exists() {
                continue;
            }
            // Canonicalize the root before walking so that strip_prefix works
            // correctly when the root is a relative path (e.g., "./data") but
            // read_dir returns absolute paths. This matches the canonicalization
            // done in storage/crud.rs walk_md_files.
            let canonical_root = crate::storage::path_util::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
            let contents = collect_md_contents(&canonical_root, &canonical_root)?;
            for (relative_path, content) in contents {
                let indexed_path = if *is_absolute {
                    prefix_path_for_index(root, &relative_path)
                } else {
                    relative_path
                };
                let tags = extract_tags(&content);
                for tag in tags {
                    self.index
                        .entry(tag)
                        .or_default()
                        .insert(indexed_path.clone());
                }
            }
        }
        self.save_snapshot();
        Ok(())
    }

    /// Updates the index for a single note file.
    ///
    /// Removes any existing entries for the given path, then extracts
    /// tags from the new content and adds them to the index.
    pub fn update_note(&mut self, relative_path: &str, content: &str) {
        // Remove old tags for this path. Suppress the inner save_snapshot —
        // we'll flush once at the end of this method to avoid two writes.
        self.remove_path_inner(relative_path);

        // Extract new tags and add them
        let tags = extract_tags(content);
        for tag in tags {
            self.index
                .entry(tag)
                .or_default()
                .insert(relative_path.to_string());
        }
        self.save_snapshot();
    }

    /// [`Self::update_note`] for many notes (`(key, content)`), writing the
    /// snapshot once instead of once per note.
    pub fn update_notes(&mut self, notes: &[(String, String)]) {
        for (key, content) in notes {
            self.remove_path_inner(key);
            for tag in extract_tags(content) {
                self.index.entry(tag).or_default().insert(key.clone());
            }
        }
        if !notes.is_empty() {
            self.save_snapshot();
        }
    }

    /// [`Self::remove_path`] for many keys, writing the snapshot once.
    pub fn remove_paths(&mut self, keys: &[String]) {
        if keys.is_empty() {
            return;
        }
        let gone: HashSet<&str> = keys.iter().map(String::as_str).collect();
        self.index.retain(|_tag, paths| {
            paths.retain(|p| !gone.contains(p.as_str()));
            !paths.is_empty()
        });
        self.save_snapshot();
    }

    /// Every note key that has at least one tag.
    pub fn paths(&self) -> HashSet<String> {
        self.index.values().flatten().cloned().collect()
    }

    /// Removes all tag entries for a given note path.
    ///
    /// Used when a note is deleted or moved to trash.
    pub fn remove_path(&mut self, relative_path: &str) {
        self.remove_path_inner(relative_path);
        self.save_snapshot();
    }

    fn remove_path_inner(&mut self, relative_path: &str) {
        self.index.retain(|_tag, paths| {
            paths.remove(relative_path);
            !paths.is_empty()
        });
    }

    /// Removes all tag entries for note paths that start with the given directory prefix.
    ///
    /// Used when a directory is moved or deleted, to remove all child `.md` file
    /// paths from the index. The prefix should be the directory's relative path
    /// (e.g., `"my-folder"`), and this method will match any path starting with
    /// `prefix + "/"` as well as the exact prefix itself (if a note shares the
    /// directory name).
    pub fn remove_prefix(&mut self, dir_prefix: &str) {
        let prefix_with_slash = format!("{}/", dir_prefix);
        self.index.retain(|_tag, paths| {
            paths.retain(|p| !p.starts_with(&prefix_with_slash) && p != dir_prefix);
            !paths.is_empty()
        });
        self.save_snapshot();
    }

    /// Returns all unique tags with their note counts, sorted by count descending.
    pub fn all_tags(&self) -> Vec<TagCount> {
        let mut tags: Vec<TagCount> = self
            .index
            .iter()
            .map(|(tag, paths)| TagCount {
                tag: tag.clone(),
                count: paths.len(),
            })
            .collect();
        tags.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.tag.cmp(&b.tag)));
        tags
    }

    /// Returns all notes containing a specific tag.
    ///
    /// Returns an empty vector if the tag is not found.
    pub fn notes_for_tag(&self, tag: &str) -> Vec<NoteInfo> {
        match self.index.get(tag) {
            Some(paths) => {
                let mut notes: Vec<NoteInfo> = paths
                    .iter()
                    .map(|path| NoteInfo {
                        path: path.clone(),
                        title: path_to_title(path),
                    })
                    .collect();
                notes.sort_by(|a, b| a.path.cmp(&b.path));
                notes
            }
            None => Vec::new(),
        }
    }

    /// Returns the number of unique tags in the index.
    pub fn len(&self) -> usize {
        self.index.len()
    }

    /// Test-only shortcut; production code reads `len()` via direct
    /// inspection or doesn't need to inspect the index at all.
    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.index.is_empty()
    }
}

/// Extracts a human-readable title from a note path.
///
/// Uses the filename (without `.md` extension) as the title.
/// Replaces underscores and hyphens with spaces for readability.
pub fn path_to_title(path: &str) -> String {
    let filename = Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(path);
    filename.replace(['_', '-'], " ")
}

/// A tag with its associated note count.
#[derive(Debug, serde::Serialize, Clone)]
pub struct TagCount {
    pub tag: String,
    pub count: usize,
}

/// A note associated with a tag.
#[derive(Debug, serde::Serialize, Clone)]
pub struct NoteInfo {
    pub path: String,
    pub title: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn create_test_dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn write_file(dir: &Path, name: &str, content: &str) {
        let file_path = dir.join(name);
        if let Some(parent) = file_path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        let mut f = fs::File::create(&file_path).unwrap();
        f.write_all(content.as_bytes()).unwrap();
    }

    /// Helper to create note content with frontmatter tags.
    fn note_with_tags(tags_yaml: &str, body: &str) -> String {
        format!("---\ntags: {}\n---\n{}", tags_yaml, body)
    }

    #[test]
    fn test_build_from_empty_dir() {
        let dir = create_test_dir();
        let mut index = TagIndex::new();
        index.build_from_dir(dir.path()).unwrap();
        assert!(index.is_empty());
    }

    #[test]
    fn test_build_from_dir_with_tags() {
        let dir = create_test_dir();
        write_file(
            dir.path(),
            "note1.md",
            &note_with_tags("[rust, programming]", "Content"),
        );
        write_file(
            dir.path(),
            "note2.md",
            &note_with_tags("[rust, notes]", "Content"),
        );

        let mut index = TagIndex::new();
        index.build_from_dir(dir.path()).unwrap();

        let tags = index.all_tags();
        assert_eq!(tags.len(), 3); // rust, programming, notes

        let rust_tag = tags.iter().find(|t| t.tag == "rust").unwrap();
        assert_eq!(rust_tag.count, 2);
    }

    #[test]
    fn test_build_skips_hidden_dirs() {
        let dir = create_test_dir();
        write_file(
            dir.path(),
            "visible.md",
            &note_with_tags("[visible]", "Content"),
        );
        write_file(
            dir.path(),
            ".trash/deleted.md",
            &note_with_tags("[hidden]", "Content"),
        );

        let mut index = TagIndex::new();
        index.build_from_dir(dir.path()).unwrap();

        let tags = index.all_tags();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "visible");
    }

    #[test]
    fn test_update_note_adds_tags() {
        let mut index = TagIndex::new();
        index.update_note(
            "notes/rust.md",
            &note_with_tags("[rust, programming]", "Content"),
        );

        let tags = index.all_tags();
        assert_eq!(tags.len(), 2);
        assert!(tags.iter().any(|t| t.tag == "rust" && t.count == 1));
        assert!(tags.iter().any(|t| t.tag == "programming" && t.count == 1));
    }

    #[test]
    fn test_update_note_removes_old_tags() {
        let mut index = TagIndex::new();
        index.update_note("note.md", &note_with_tags("[rust, old]", "Content"));

        // Update with different tags - old tags should be removed
        index.update_note("note.md", &note_with_tags("[rust, new]", "Content"));

        let tags = index.all_tags();
        assert_eq!(tags.len(), 2); // rust and new
        assert!(tags.iter().any(|t| t.tag == "new" && t.count == 1));
        assert!(!tags.iter().any(|t| t.tag == "old"));
    }

    #[test]
    fn test_remove_path() {
        let mut index = TagIndex::new();
        index.update_note("note1.md", &note_with_tags("[rust, shared]", "Content"));
        index.update_note("note2.md", &note_with_tags("[shared]", "Content"));

        index.remove_path("note1.md");

        let tags = index.all_tags();
        assert_eq!(tags.len(), 1); // Only 'shared' remains with count 1
        assert_eq!(tags[0].tag, "shared");
        assert_eq!(tags[0].count, 1);
    }

    #[test]
    fn test_remove_path_cleans_empty_tags() {
        let mut index = TagIndex::new();
        index.update_note("note.md", &note_with_tags("[unique]", "Content"));

        index.remove_path("note.md");

        assert!(index.is_empty());
    }

    #[test]
    fn test_notes_for_tag() {
        let mut index = TagIndex::new();
        index.update_note("notes/rust_basics.md", &note_with_tags("[rust]", "Content"));
        index.update_note(
            "notes/rust_advanced.md",
            &note_with_tags("[rust]", "Content"),
        );

        let notes = index.notes_for_tag("rust");
        assert_eq!(notes.len(), 2);
        assert!(notes.iter().any(|n| n.path == "notes/rust_basics.md"));
        assert!(notes.iter().any(|n| n.path == "notes/rust_advanced.md"));
    }

    #[test]
    fn test_notes_for_nonexistent_tag() {
        let index = TagIndex::new();
        let notes = index.notes_for_tag("nonexistent");
        assert!(notes.is_empty());
    }

    #[test]
    fn test_all_tags_sorted_by_count() {
        let mut index = TagIndex::new();
        index.update_note("a.md", &note_with_tags("[popular]", "Content"));
        index.update_note("b.md", &note_with_tags("[popular]", "Content"));
        index.update_note("c.md", &note_with_tags("[popular]", "Content"));
        index.update_note("d.md", &note_with_tags("[rare]", "Content"));

        let tags = index.all_tags();
        assert_eq!(tags[0].tag, "popular");
        assert_eq!(tags[0].count, 3);
        assert_eq!(tags[1].tag, "rare");
        assert_eq!(tags[1].count, 1);
    }

    #[test]
    fn test_path_to_title() {
        assert_eq!(path_to_title("notes/rust_basics.md"), "rust basics");
        assert_eq!(path_to_title("simple.md"), "simple");
        assert_eq!(path_to_title("my-cool-note.md"), "my cool note");
    }

    #[test]
    fn test_build_ignores_non_md_files() {
        let dir = create_test_dir();
        write_file(dir.path(), "note.md", &note_with_tags("[tag1]", "Content"));
        write_file(
            dir.path(),
            "data.json",
            &note_with_tags("[tag2]", "Content"),
        ); // Should be ignored

        let mut index = TagIndex::new();
        index.build_from_dir(dir.path()).unwrap();

        let tags = index.all_tags();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "tag1");
    }

    #[test]
    fn test_update_then_remove() {
        let mut index = TagIndex::new();
        index.update_note("a.md", &note_with_tags("[x, y]", "Content"));
        index.update_note("b.md", &note_with_tags("[y, z]", "Content"));

        index.remove_path("a.md");

        let tags = index.all_tags();
        // y should still exist with count 1, z with count 1, x removed entirely
        assert_eq!(tags.len(), 2);
        assert!(tags.iter().any(|t| t.tag == "y" && t.count == 1));
        assert!(tags.iter().any(|t| t.tag == "z" && t.count == 1));
    }

    #[test]
    fn test_remove_prefix_removes_child_paths() {
        let mut index = TagIndex::new();
        index.update_note(
            "my-folder/note1.md",
            &note_with_tags("[rust, shared]", "Content"),
        );
        index.update_note(
            "my-folder/sub/note2.md",
            &note_with_tags("[rust, extra]", "Content"),
        );
        index.update_note(
            "other-folder/note3.md",
            &note_with_tags("[shared]", "Content"),
        );

        // Remove all paths under my-folder/
        index.remove_prefix("my-folder");

        let tags = index.all_tags();
        // Only 'shared' should remain with count 1 (from other-folder/note3.md)
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "shared");
        assert_eq!(tags[0].count, 1);
    }

    #[test]
    fn test_remove_prefix_exact_match_also_removed() {
        let mut index = TagIndex::new();
        // A path that exactly matches the directory name (unlikely but possible)
        index.update_note("my-folder", &note_with_tags("[exact]", "Content"));
        index.update_note("my-folder/note.md", &note_with_tags("[child]", "Content"));
        index.update_note("unrelated.md", &note_with_tags("[keep]", "Content"));

        index.remove_prefix("my-folder");

        let tags = index.all_tags();
        // 'exact' and 'child' should be removed, only 'keep' remains
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "keep");
    }

    #[test]
    fn test_remove_prefix_no_match() {
        let mut index = TagIndex::new();
        index.update_note("folder-a/note.md", &note_with_tags("[tag1]", "Content"));
        index.update_note("folder-b/note.md", &note_with_tags("[tag2]", "Content"));

        // Remove prefix that doesn't match anything
        index.remove_prefix("folder-c");

        let tags = index.all_tags();
        assert_eq!(tags.len(), 2);
    }

    #[test]
    fn test_remove_prefix_partial_name_does_not_match() {
        let mut index = TagIndex::new();
        index.update_note(
            "my-folder-extra/note.md",
            &note_with_tags("[tag1]", "Content"),
        );

        // Removing prefix "my-folder" should NOT remove "my-folder-extra/"
        // because "my-folder-extra" starts with "my-folder/" is false,
        // and "my-folder-extra/note.md" does not start with "my-folder/"
        index.remove_prefix("my-folder");

        let tags = index.all_tags();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "tag1");
    }

    #[test]
    fn test_collect_md_contents_reads_directory() {
        let dir = create_test_dir();
        write_file(
            dir.path(),
            "note1.md",
            &note_with_tags("[tag1, shared]", "Content"),
        );
        write_file(dir.path(), "note2.md", &note_with_tags("[tag2]", "Content"));
        write_file(
            dir.path(),
            "subdir/note3.md",
            &note_with_tags("[shared, tag3]", "Content"),
        );
        // Non-md file should be skipped
        write_file(dir.path(), "readme.txt", "not a markdown file");

        let contents = collect_md_contents(dir.path(), dir.path()).unwrap();
        assert_eq!(contents.len(), 3);

        // Verify all three .md files were found
        let paths: std::collections::HashSet<&str> =
            contents.iter().map(|(p, _)| p.as_str()).collect();
        assert!(paths.contains("note1.md"));
        assert!(paths.contains("note2.md"));
        assert!(paths.contains("subdir/note3.md"));
        assert!(!paths.contains("readme.txt"));

        // Verify content was read correctly (contains frontmatter)
        let note1 = contents.iter().find(|(p, _)| p == "note1.md").unwrap();
        assert!(note1.1.contains("tags:"));
    }

    #[test]
    fn test_collect_md_contents_skips_hidden_dirs() {
        let dir = create_test_dir();
        write_file(
            dir.path(),
            "visible.md",
            &note_with_tags("[visible]", "Content"),
        );
        write_file(
            dir.path(),
            ".trash/hidden.md",
            &note_with_tags("[hidden]", "Content"),
        );

        let contents = collect_md_contents(dir.path(), dir.path()).unwrap();
        assert_eq!(contents.len(), 1);
        assert_eq!(contents[0].0, "visible.md");
    }

    #[test]
    fn test_collect_md_contents_empty_directory() {
        let dir = create_test_dir();
        let contents = collect_md_contents(dir.path(), dir.path()).unwrap();
        assert!(contents.is_empty());
    }

    #[test]
    fn test_inline_hash_tags_not_indexed() {
        // Verify that inline #tag syntax is NOT extracted by the frontmatter-only extractor
        let mut index = TagIndex::new();
        index.update_note(
            "note.md",
            "This note has #rust and #programming in the body but no frontmatter",
        );

        assert!(index.is_empty(), "Inline #tag syntax should not be indexed");
    }

    #[test]
    fn test_note_without_tags_field() {
        let mut index = TagIndex::new();
        index.update_note("note.md", "---\ntitle: No Tags Here\n---\nJust content");

        assert!(
            index.is_empty(),
            "Note without tags field should contribute no tags"
        );
    }

    // ----- Snapshot persistence -----

    #[test]
    fn test_snapshot_write_and_reload_on_update() {
        let dir = create_test_dir();
        let snap = dir.path().join(".tag-index.json");

        {
            let mut idx = TagIndex::with_snapshot_path(snap.clone());
            idx.update_note("notes/a.md", &note_with_tags("[rust, programming]", "x"));
            idx.update_note("notes/b.md", &note_with_tags("[rust]", "x"));
        }
        assert!(snap.exists(), "Snapshot should have been written");

        let reloaded = TagIndex::with_snapshot_path(snap);
        assert!(reloaded.loaded_from_snapshot());
        let tags = reloaded.all_tags();
        assert_eq!(tags.len(), 2);
        assert!(tags.iter().any(|t| t.tag == "rust" && t.count == 2));
        assert!(tags.iter().any(|t| t.tag == "programming" && t.count == 1));
    }

    #[test]
    fn test_snapshot_remove_path_persists() {
        let dir = create_test_dir();
        let snap = dir.path().join(".tag-index.json");

        let mut idx = TagIndex::with_snapshot_path(snap.clone());
        idx.update_note("a.md", &note_with_tags("[keep, drop]", "x"));
        idx.remove_path("a.md");

        let reloaded = TagIndex::with_snapshot_path(snap);
        assert!(reloaded.is_empty());
    }

    #[test]
    fn test_snapshot_remove_prefix_persists() {
        let dir = create_test_dir();
        let snap = dir.path().join(".tag-index.json");

        let mut idx = TagIndex::with_snapshot_path(snap.clone());
        idx.update_note("d/a.md", &note_with_tags("[in]", "x"));
        idx.update_note("d/sub/b.md", &note_with_tags("[in]", "x"));
        idx.update_note("e/c.md", &note_with_tags("[out]", "x"));
        idx.remove_prefix("d");

        let reloaded = TagIndex::with_snapshot_path(snap);
        let tags = reloaded.all_tags();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "out");
    }

    #[test]
    fn test_snapshot_missing_file_starts_empty() {
        let dir = create_test_dir();
        let snap = dir.path().join("does-not-exist.json");
        let idx = TagIndex::with_snapshot_path(snap);
        assert!(idx.is_empty());
        assert!(!idx.loaded_from_snapshot());
    }

    #[test]
    fn test_snapshot_corrupt_file_starts_empty() {
        let dir = create_test_dir();
        let snap = dir.path().join(".tag-index.json");
        fs::write(&snap, "this is not json").unwrap();
        let idx = TagIndex::with_snapshot_path(snap);
        assert!(idx.is_empty());
        assert!(!idx.loaded_from_snapshot());
    }

    #[test]
    fn test_snapshot_wrong_schema_version_starts_empty() {
        let dir = create_test_dir();
        let snap = dir.path().join(".tag-index.json");
        let bad = serde_json::json!({
            "schema_version": SNAPSHOT_SCHEMA_VERSION + 99,
            "index": {"rust": ["note.md"]},
        });
        fs::write(&snap, bad.to_string()).unwrap();
        let idx = TagIndex::with_snapshot_path(snap);
        assert!(idx.is_empty());
        assert!(!idx.loaded_from_snapshot());
    }

    #[test]
    fn test_snapshot_build_from_workspace_roots_persists() {
        let workspace = create_test_dir();
        write_file(workspace.path(), "a.md", &note_with_tags("[x]", "x"));
        write_file(workspace.path(), "b.md", &note_with_tags("[y]", "x"));

        let snap_dir = create_test_dir();
        let snap = snap_dir.path().join(".tag-index.json");

        let mut idx = TagIndex::with_snapshot_path(snap.clone());
        idx.build_from_workspace_roots(&[(false, workspace.path())])
            .unwrap();

        let reloaded = TagIndex::with_snapshot_path(snap);
        assert_eq!(reloaded.all_tags().len(), 2);
        assert!(reloaded.loaded_from_snapshot());
    }

    #[test]
    fn test_no_snapshot_path_no_disk_writes() {
        // Without a snapshot path, mutations should not panic or attempt I/O.
        let mut idx = TagIndex::new();
        idx.update_note("a.md", &note_with_tags("[x]", "x"));
        idx.remove_path("a.md");
        idx.remove_prefix("d");
        assert!(idx.is_empty());
    }
}

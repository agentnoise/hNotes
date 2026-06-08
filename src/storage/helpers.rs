use std::fs;
use std::io;
use std::ops::ControlFlow;
use std::path::Path;

use super::types::{EXDEV_ERROR_CODE, NOTE_EXT};

use std::io::Write;

/// Recursively walks a workspace tree, invoking `callback` for each
/// non-directory entry whose name does NOT start with `.`. Dot-prefixed
/// directories are skipped entirely (not recursed into) — they're treated
/// as workspace-internal metadata (`.trash`, `.plugins`, `.git`, …).
///
/// The callback receives the absolute path, the path relative to `root`,
/// and the `DirEntry` so it can call `entry.metadata()` / `entry.file_type()`
/// without re-syscalling. Return [`ControlFlow::Break`] to halt the whole
/// walk early (used by the plugin walker to enforce its result cap);
/// [`ControlFlow::Continue`] to keep going.
///
/// # Errors
/// Propagates errors from `read_dir` and `DirEntry::next`. Callers that
/// want the "swallow read_dir errors and keep walking siblings" semantic
/// (e.g. the plugin walker) can simply `.ok()` the result.
///
/// This is the shared traversal primitive used by tag/search indexing,
/// the database listing walker, and the plugin filesystem reflection.
/// Per-call-site filters (`.md` extension, `.hnotesdb` extension, result
/// cap, separator normalization) belong in the callback, not here.
pub fn walk_workspace<F>(
    current_dir: &Path,
    root: &Path,
    mut callback: F,
) -> io::Result<ControlFlow<()>>
where
    F: FnMut(&Path, &Path, &fs::DirEntry) -> ControlFlow<()>,
{
    walk_workspace_inner(current_dir, root, &mut callback)
}

fn walk_workspace_inner(
    current_dir: &Path,
    root: &Path,
    callback: &mut dyn FnMut(&Path, &Path, &fs::DirEntry) -> ControlFlow<()>,
) -> io::Result<ControlFlow<()>> {
    let entries = fs::read_dir(current_dir)?;
    for entry in entries {
        let entry = entry?;
        let path = entry.path();

        if let Some(name) = path.file_name() {
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
        }

        if path.is_dir() {
            if let ControlFlow::Break(()) = walk_workspace_inner(&path, root, callback)? {
                return Ok(ControlFlow::Break(()));
            }
        } else if let Ok(relative) = path.strip_prefix(root) {
            if let ControlFlow::Break(()) = callback(&path, relative, &entry) {
                return Ok(ControlFlow::Break(()));
            }
        }
    }
    Ok(ControlFlow::Continue(()))
}

/// Recursively walks a directory tree, calling `callback` for each `.md` file.
///
/// Thin wrapper over [`walk_workspace`] that filters by the `.md` extension
/// and forwards the (optional) entry metadata. Kept as a stable surface for
/// tag/search indexing and the storage listing API so they don't have to
/// re-state the extension filter at every call site.
///
/// For a single-directory listing without recursion, use
/// [`walk_md_files_in_dir`] instead.
///
/// # Errors
/// Returns an error if `read_dir` fails on any directory.
pub fn walk_md_files(
    current_dir: &Path,
    root_dir: &Path,
    mut callback: impl FnMut(&Path, &Path, Option<fs::Metadata>),
) -> io::Result<()> {
    walk_workspace(current_dir, root_dir, |abs, rel, entry| {
        if abs.extension().and_then(|s| s.to_str()) == Some(NOTE_EXT) {
            callback(abs, rel, entry.metadata().ok());
        }
        ControlFlow::Continue(())
    })
    .map(|_| ())
}

/// Non-recursive sibling of [`walk_md_files`]: lists immediate children of
/// `dir` that are `.md` files, skipping dot-prefixed names and
/// subdirectories. Same filter semantics as the recursive walker, just one
/// level deep.
///
/// The callback receives the absolute path of each matching file. No root
/// argument because there's nothing to strip — the caller decides how to
/// relate `dir` to its containing root.
///
/// # Errors
/// Returns an error if `read_dir(dir)` fails. Per-entry errors are
/// surfaced; this is consistent with [`walk_workspace`].
pub fn walk_md_files_in_dir(
    dir: &Path,
    mut callback: impl FnMut(&Path),
) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            continue;
        }
        if path.extension().and_then(|s| s.to_str()) != Some(NOTE_EXT) {
            continue;
        }
        callback(&path);
    }
    Ok(())
}

/// Checks whether an io::Error represents a write conflict detected by
/// optimistic concurrency control. The API layer can use this to return
/// a 409 Conflict response instead of a generic 500.
pub fn is_write_conflict(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::Other
        && error
            .to_string()
            .starts_with(super::types::WRITE_CONFLICT_PREFIX)
}

// --- Helper Functions ---

/// Renames a file or directory, falling back to copy-then-delete when the
/// source and destination are on different filesystems (EXDEV error).
pub fn rename_with_fallback(src: &Path, dst: &Path) -> io::Result<()> {
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(e) => {
            if e.raw_os_error() == Some(EXDEV_ERROR_CODE) {
                // Cross-device: copy then delete
                if src.is_dir() {
                    copy_dir_recursive(src, dst)?;
                    fs::remove_dir_all(src)?;
                } else {
                    fs::copy(src, dst)?;
                    fs::remove_file(src)?;
                }
                Ok(())
            } else {
                Err(e)
            }
        }
    }
}

/// Renames a file or directory with exclusive semantics: the operation fails
/// if the destination already exists, without a TOCTOU race window.
///
/// For files, uses `hard_link` + `remove_file` which is atomic at the link
/// step — `hard_link` fails if the destination exists, preventing silent
/// overwrite. For directories, uses an existence check + `rename_with_fallback`
/// (TOCTOU window is narrower and acceptable for directory moves).
/// For cross-device moves (EXDEV), falls back to copy+delete with a
/// pre-copy existence check.
pub fn rename_exclusive(src: &Path, dst: &Path) -> io::Result<()> {
    if src.is_dir() {
        // For directories: check existence then rename
        // TOCTOU window is acceptable for directory operations
        if dst.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Destination already exists",
            ));
        }
        rename_with_fallback(src, dst)?;
    } else {
        // For files: use hard_link + remove_file to avoid TOCTOU
        // hard_link is atomic and fails if destination exists
        match fs::hard_link(src, dst) {
            Ok(()) => {
                // Link created successfully, now remove the original
                // If we crash here, both paths exist with same content (recoverable)
                fs::remove_file(src)?;
            }
            Err(e) => {
                if e.raw_os_error() == Some(EXDEV_ERROR_CODE) {
                    // Cross-device: check then copy+delete (narrower TOCTOU window)
                    if dst.exists() {
                        return Err(io::Error::new(
                            io::ErrorKind::AlreadyExists,
                            "Destination already exists",
                        ));
                    }
                    fs::copy(src, dst)?;
                    fs::remove_file(src)?;
                } else {
                    return Err(e);
                }
            }
        }
    }
    Ok(())
}

/// Recursively copies a directory and all its contents from src to dst.
/// Skips symbolic links to prevent leaking files from outside the data root.
pub fn copy_dir_recursive(src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            tracing::warn!(
                path = %entry.path().display(),
                "Skipping symbolic link during directory copy"
            );
            continue;
        }
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

/// Returns the overview note filename for a directory, e.g. ".projects.md" for "projects".
pub fn overview_note_name(dir_name: &str) -> String {
    format!(".{}.md", dir_name)
}

/// Convert a human-readable name into a URL/filesystem-safe slug.
///
/// Rules: lowercase, runs of any non-alphanumeric characters collapse to a
/// single hyphen, leading/trailing hyphens trimmed.
///
/// This is the canonical implementation used across whiteboards, diagrams,
/// databases, and templates so the same input always yields the same filename.
pub fn slug_from_name(name: &str) -> String {
    let mut result = String::new();
    let mut prev_hyphen = true; // start state trims leading hyphens
    for c in name.chars() {
        if c.is_alphanumeric() {
            for lc in c.to_lowercase() {
                result.push(lc);
            }
            prev_hyphen = false;
        } else if !prev_hyphen {
            result.push('-');
            prev_hyphen = true;
        }
    }
    if result.ends_with('-') {
        result.pop();
    }
    result
}

/// Builds an absolute-root indexed path for workspace-scoped indexes.
///
/// When a workspace uses an absolute root path (e.g., `/home/user/Documents`),
/// tag and search entries must store the full path so that the tag API can
/// filter by root prefix. This helper constructs `"{root}/{relative_path}"`
/// correctly, handling trailing slashes.
///
/// Shared between `tags/index.rs` and `search/index.rs` to avoid DRY violations.
pub fn prefix_path_for_index(root: &Path, relative_path: &str) -> String {
    let root_str = root.to_string_lossy();
    if root_str.ends_with('/') {
        format!("{}{}", root_str, relative_path)
    } else {
        format!("{}/{}", root_str, relative_path)
    }
}

/// Atomically writes arbitrary bytes to `path` by writing to a sibling temp
/// file then renaming over the target. The temp file uses a `.tmp` suffix on
/// the destination so it stays on the same filesystem (rename is atomic).
///
/// Prevents corruption from crashes mid-write: a reader either sees the old
/// contents or the new contents, never a partial write.
///
/// **Concurrency contract:** the `.tmp` suffix means two overlapping writes
/// to the same target path will collide — the second one hits
/// `AlreadyExists` on the temp file. Use this variant for writers that
/// are already serialized (manager write locks, config files written by a
/// single owner). For paths that can be written from arbitrary handler
/// tasks (note content, canvas content), use
/// [`atomic_write_bytes_unique`] instead.
pub fn atomic_write_bytes(path: &Path, data: &[u8]) -> io::Result<()> {
    let temp_path = path.with_extension("tmp");
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(data)?;
        file.sync_all()?;
    }
    rename_with_fallback(&temp_path, path)?;
    Ok(())
}

/// Atomically writes arbitrary bytes to `path` using a UUID-named sibling
/// temp file. Same atomicity guarantee as [`atomic_write_bytes`] (write +
/// fsync + rename) but the temp filename is unique per call, so concurrent
/// writers to the same target don't collide on temp-file creation — they
/// race only on the final rename, with last-writer-wins semantics that
/// `fs::rename` provides natively.
///
/// Use this for paths that can be written from arbitrary handler tasks
/// without a Rust-level serialization point: note content (autosave +
/// manual save can overlap), canvas content, plugin-managed user data.
///
/// A crash between create and rename leaves a uniquely-named orphan
/// (`.tmp_<uuid><.ext>`) under the parent dir rather than a `<name>.tmp`
/// file that would block subsequent writes by the sibling-temp variant.
pub fn atomic_write_bytes_unique(path: &Path, data: &[u8]) -> io::Result<()> {
    let parent_dir = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Path has no parent dir"))?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{}", s))
        .unwrap_or_default();
    let temp_name = format!(".tmp_{}{}", uuid::Uuid::new_v4(), ext);
    let temp_path = parent_dir.join(temp_name);
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(data)?;
        file.sync_all()?;
    }
    rename_with_fallback(&temp_path, path)?;
    Ok(())
}

/// Atomically writes a JSON-serializable value to a file by writing to a
/// temporary file then renaming. Prevents corruption from crashes during write.
pub fn atomic_write_json<T: serde::Serialize>(path: &Path, data: &T) -> io::Result<()> {
    let json = serde_json::to_string_pretty(data)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    atomic_write_bytes(path, json.as_bytes())
}

/// Read a JSON config file. Returns `Default::default()` when the file
/// doesn't exist; surfaces I/O and parse errors otherwise. Malformed JSON
/// is reported as [`io::ErrorKind::InvalidData`] so a corrupt config is
/// distinguishable from a missing one.
///
/// Pairs with [`atomic_write_json`] to make the typical "config struct
/// with a Default impl" load/save loop a single import.
pub fn load_or_default<T>(path: &Path) -> io::Result<T>
where
    T: serde::de::DeserializeOwned + Default,
{
    if !path.exists() {
        return Ok(T::default());
    }
    let data = fs::read_to_string(path)?;
    serde_json::from_str(&data).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Read a JSON config file. Returns [`io::ErrorKind::NotFound`] when the
/// file doesn't exist, [`io::ErrorKind::InvalidData`] when JSON parsing
/// fails. Use when "no file" is a meaningful failure (e.g. pincode that
/// must be set before login).
pub fn load_required<T>(path: &Path) -> io::Result<T>
where
    T: serde::de::DeserializeOwned,
{
    if !path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("config not found: {}", path.display()),
        ));
    }
    let data = fs::read_to_string(path)?;
    serde_json::from_str(&data).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Read a JSON config file, falling back to `Default::default()` on any
/// failure (missing file, unreadable, malformed JSON). Use when the
/// config is self-healing — i.e. a corrupt file shouldn't block startup
/// and the user can recover by re-doing whatever populated the file.
/// Prefer [`load_or_default`] when you want to surface corruption.
pub fn load_or_default_lossy<T>(path: &Path) -> T
where
    T: serde::de::DeserializeOwned + Default,
{
    fs::read_to_string(path)
        .ok()
        .and_then(|data| serde_json::from_str(&data).ok())
        .unwrap_or_default()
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

    #[test]
    fn test_slug_from_name_basic() {
        assert_eq!(slug_from_name("My Whiteboard"), "my-whiteboard");
        assert_eq!(slug_from_name("Project Ideas!"), "project-ideas");
        assert_eq!(slug_from_name("  Spaces  "), "spaces");
        assert_eq!(slug_from_name("Under_Score"), "under-score");
        assert_eq!(slug_from_name("Hello - World"), "hello-world");
        assert_eq!(slug_from_name("CamelCase"), "camelcase");
        assert_eq!(slug_from_name("Project Tracker"), "project-tracker");
        assert_eq!(slug_from_name("Multiple   Spaces"), "multiple-spaces");
        assert_eq!(slug_from_name("123 Numbers"), "123-numbers");
    }

    #[test]
    fn test_slug_from_name_empty_or_punctuation() {
        assert_eq!(slug_from_name(""), "");
        assert_eq!(slug_from_name("!!!"), "");
        assert_eq!(slug_from_name("---"), "");
        assert_eq!(slug_from_name("   "), "");
        assert_eq!(slug_from_name("!@#$%"), "");
    }

    #[test]
    fn test_slug_from_name_mixed_punctuation_runs() {
        // Runs of any non-alphanumeric chars collapse to a single hyphen.
        // Pre-consolidation, the databases variant dropped chars like `@`/`#`
        // outright; this canonical form treats them as separators.
        assert_eq!(slug_from_name("Special@#Chars!"), "special-chars");
        assert_eq!(slug_from_name("API v2.0!"), "api-v2-0");
    }

    #[test]
    fn test_walk_md_files_collects_md() {
        let dir = create_test_dir();
        write_file(dir.path(), "note1.md", "content 1");
        write_file(dir.path(), "note2.md", "content 2");
        write_file(dir.path(), "readme.txt", "not markdown");

        let mut found = Vec::new();
        walk_md_files(dir.path(), dir.path(), |_abs, rel, _meta| {
            found.push(rel.to_string_lossy().into_owned());
        })
        .unwrap();

        assert_eq!(found.len(), 2);
        assert!(found.contains(&"note1.md".to_string()));
        assert!(found.contains(&"note2.md".to_string()));
    }

    #[test]
    fn test_walk_md_files_skips_dot_entries() {
        let dir = create_test_dir();
        write_file(dir.path(), "visible.md", "visible");
        write_file(dir.path(), ".hidden/note.md", "hidden");
        write_file(dir.path(), ".overview.md", "overview");

        let mut found = Vec::new();
        walk_md_files(dir.path(), dir.path(), |_abs, rel, _meta| {
            found.push(rel.to_string_lossy().into_owned());
        })
        .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0], "visible.md");
    }

    #[test]
    fn test_walk_md_files_recursive() {
        let dir = create_test_dir();
        write_file(dir.path(), "root.md", "root");
        write_file(dir.path(), "sub/child.md", "child");
        write_file(dir.path(), "sub/deep/nested.md", "deep");

        let mut found = Vec::new();
        walk_md_files(dir.path(), dir.path(), |_abs, rel, _meta| {
            found.push(rel.to_string_lossy().into_owned());
        })
        .unwrap();

        assert_eq!(found.len(), 3);
    }

    #[test]
    fn test_walk_md_files_skips_non_md() {
        let dir = create_test_dir();
        write_file(dir.path(), "note.md", "md content");
        write_file(dir.path(), "data.json", "json content");
        write_file(dir.path(), "image.png", "png content");

        let mut found = Vec::new();
        walk_md_files(dir.path(), dir.path(), |_abs, rel, _meta| {
            found.push(rel.to_string_lossy().into_owned());
        })
        .unwrap();

        assert_eq!(found.len(), 1);
        assert_eq!(found[0], "note.md");
    }

    #[test]
    fn test_walk_md_files_includes_metadata() {
        let dir = create_test_dir();
        write_file(dir.path(), "note.md", "content");

        let mut has_metadata = false;
        walk_md_files(dir.path(), dir.path(), |_abs, _rel, meta| {
            has_metadata = meta.is_some();
        })
        .unwrap();

        assert!(has_metadata, "Metadata should be available for .md files");
    }

    #[test]
    fn test_walk_md_files_empty_directory() {
        let dir = create_test_dir();

        let mut found = Vec::new();
        walk_md_files(dir.path(), dir.path(), |_abs, rel, _meta| {
            found.push(rel.to_string_lossy().into_owned());
        })
        .unwrap();

        assert!(found.is_empty());
    }

    #[derive(Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
    struct TestConfig {
        #[serde(default)]
        name: String,
        #[serde(default)]
        count: u32,
    }

    #[test]
    fn test_load_or_default_missing_returns_default() {
        let dir = create_test_dir();
        let cfg: TestConfig = load_or_default(&dir.path().join("missing.json")).unwrap();
        assert_eq!(cfg, TestConfig::default());
    }

    #[test]
    fn test_load_or_default_roundtrip() {
        let dir = create_test_dir();
        let path = dir.path().join("c.json");
        let original = TestConfig {
            name: "hello".to_string(),
            count: 7,
        };
        atomic_write_json(&path, &original).unwrap();
        let loaded: TestConfig = load_or_default(&path).unwrap();
        assert_eq!(loaded, original);
    }

    #[test]
    fn test_load_or_default_malformed_surfaces_invalid_data() {
        let dir = create_test_dir();
        let path = dir.path().join("c.json");
        write_file(dir.path(), "c.json", "not json");
        let err = load_or_default::<TestConfig>(&path).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn test_load_required_missing_returns_not_found() {
        let dir = create_test_dir();
        let err = load_required::<TestConfig>(&dir.path().join("missing.json")).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn test_load_required_present_returns_value() {
        let dir = create_test_dir();
        let path = dir.path().join("c.json");
        let original = TestConfig {
            name: "x".to_string(),
            count: 1,
        };
        atomic_write_json(&path, &original).unwrap();
        let loaded: TestConfig = load_required(&path).unwrap();
        assert_eq!(loaded, original);
    }

    #[test]
    fn test_load_required_malformed_surfaces_invalid_data() {
        let dir = create_test_dir();
        write_file(dir.path(), "c.json", "{bad}");
        let err = load_required::<TestConfig>(&dir.path().join("c.json")).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn test_load_or_default_lossy_missing_returns_default() {
        let dir = create_test_dir();
        let cfg: TestConfig = load_or_default_lossy(&dir.path().join("missing.json"));
        assert_eq!(cfg, TestConfig::default());
    }

    #[test]
    fn test_load_or_default_lossy_malformed_returns_default() {
        let dir = create_test_dir();
        write_file(dir.path(), "c.json", "garbage{}");
        let cfg: TestConfig = load_or_default_lossy(&dir.path().join("c.json"));
        assert_eq!(cfg, TestConfig::default());
    }

    #[test]
    fn test_load_or_default_lossy_valid_returns_value() {
        let dir = create_test_dir();
        let path = dir.path().join("c.json");
        let original = TestConfig {
            name: "y".to_string(),
            count: 2,
        };
        atomic_write_json(&path, &original).unwrap();
        let loaded: TestConfig = load_or_default_lossy(&path);
        assert_eq!(loaded, original);
    }

    fn collect_paths(dir: &Path) -> Vec<String> {
        let mut out = Vec::new();
        let flow = walk_workspace(dir, dir, |_abs, rel, _entry| {
            out.push(rel.to_string_lossy().replace('\\', "/"));
            ControlFlow::Continue(())
        })
        .unwrap();
        assert!(matches!(flow, ControlFlow::Continue(())));
        out.sort();
        out
    }

    #[test]
    fn test_walk_workspace_visits_only_non_dot_files() {
        let dir = create_test_dir();
        write_file(dir.path(), "a.md", "");
        write_file(dir.path(), "b.txt", "");
        write_file(dir.path(), ".hidden", "");
        write_file(dir.path(), ".dotdir/c.md", "");

        let paths = collect_paths(dir.path());
        assert_eq!(paths, vec!["a.md".to_string(), "b.txt".to_string()]);
    }

    #[test]
    fn test_walk_workspace_recurses_into_non_dot_dirs() {
        let dir = create_test_dir();
        write_file(dir.path(), "top.md", "");
        write_file(dir.path(), "sub/inner.txt", "");
        write_file(dir.path(), "sub/deeper/deepest.md", "");

        let paths = collect_paths(dir.path());
        assert_eq!(
            paths,
            vec![
                "sub/deeper/deepest.md".to_string(),
                "sub/inner.txt".to_string(),
                "top.md".to_string(),
            ]
        );
    }

    #[test]
    fn test_walk_workspace_early_break_halts_globally() {
        let dir = create_test_dir();
        for i in 0..10 {
            write_file(dir.path(), &format!("note_{}.md", i), "");
        }

        let mut count = 0;
        let flow = walk_workspace(dir.path(), dir.path(), |_abs, _rel, _entry| {
            count += 1;
            if count >= 3 {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        })
        .unwrap();

        assert_eq!(count, 3, "Walk should halt as soon as callback breaks");
        assert!(matches!(flow, ControlFlow::Break(())));
    }

    #[test]
    fn test_walk_workspace_callback_can_use_dir_entry() {
        let dir = create_test_dir();
        write_file(dir.path(), "x.md", "hello");

        let mut got_metadata = false;
        let flow = walk_workspace(dir.path(), dir.path(), |_abs, _rel, entry| {
            got_metadata = entry.metadata().is_ok();
            ControlFlow::Continue(())
        })
        .unwrap();
        assert!(got_metadata);
        assert!(matches!(flow, ControlFlow::Continue(())));
    }

    #[test]
    fn test_walk_workspace_returns_err_on_missing_dir() {
        let dir = create_test_dir();
        let missing = dir.path().join("does-not-exist");
        let result = walk_workspace(&missing, &missing, |_abs, _rel, _entry| {
            ControlFlow::Continue(())
        });
        assert!(result.is_err());
    }

    // ───── walk_md_files_in_dir (non-recursive) ──────────────────────────────

    #[test]
    fn test_walk_md_files_in_dir_lists_only_immediate_children() {
        let dir = create_test_dir();
        write_file(dir.path(), "a.md", "a");
        write_file(dir.path(), "b.md", "b");
        write_file(dir.path(), "sub/nested.md", "nested");

        let mut found = Vec::new();
        walk_md_files_in_dir(dir.path(), |path| {
            found.push(path.file_name().unwrap().to_string_lossy().into_owned());
        })
        .unwrap();

        found.sort();
        assert_eq!(found, vec!["a.md".to_string(), "b.md".to_string()]);
    }

    #[test]
    fn test_walk_md_files_in_dir_skips_dot_entries_and_non_md() {
        let dir = create_test_dir();
        write_file(dir.path(), "visible.md", "v");
        write_file(dir.path(), ".hidden.md", "h");
        write_file(dir.path(), "readme.txt", "r");
        write_file(dir.path(), "data.json", "j");

        let mut found = Vec::new();
        walk_md_files_in_dir(dir.path(), |path| {
            found.push(path.file_name().unwrap().to_string_lossy().into_owned());
        })
        .unwrap();

        assert_eq!(found, vec!["visible.md".to_string()]);
    }

    #[test]
    fn test_walk_md_files_in_dir_skips_subdirectories() {
        let dir = create_test_dir();
        write_file(dir.path(), "note.md", "n");
        // Empty subdir — must not be returned even if its name ends in `.md`.
        std::fs::create_dir(dir.path().join("misleading.md")).unwrap();

        let mut found = Vec::new();
        walk_md_files_in_dir(dir.path(), |path| {
            found.push(path.file_name().unwrap().to_string_lossy().into_owned());
        })
        .unwrap();

        assert_eq!(found, vec!["note.md".to_string()]);
    }

    #[test]
    fn test_walk_md_files_in_dir_errors_on_missing_dir() {
        let dir = create_test_dir();
        let missing = dir.path().join("does-not-exist");
        let result = walk_md_files_in_dir(&missing, |_path| {});
        assert!(result.is_err());
    }

    // ───── atomic_write_bytes / atomic_write_bytes_unique ────────────────────

    #[test]
    fn test_atomic_write_bytes_writes_content_and_leaves_no_temp() {
        let dir = create_test_dir();
        let path = dir.path().join("data.bin");
        atomic_write_bytes(&path, b"hello world").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"hello world");
        // No `.tmp` sibling left behind.
        assert!(!dir.path().join("data.tmp").exists());
    }

    #[test]
    fn test_atomic_write_bytes_overwrites_existing_file() {
        let dir = create_test_dir();
        let path = dir.path().join("data.bin");
        atomic_write_bytes(&path, b"first").unwrap();
        atomic_write_bytes(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
    }

    #[test]
    fn test_atomic_write_bytes_unique_writes_content_and_leaves_no_temp() {
        let dir = create_test_dir();
        let path = dir.path().join("note.md");
        atomic_write_bytes_unique(&path, b"body").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"body");
        // No `.tmp_*.md` sibling left behind after a successful rename.
        let stray = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| {
                e.file_name()
                    .to_str()
                    .map(|n| n.starts_with(".tmp_"))
                    .unwrap_or(false)
            });
        assert!(!stray, "temp file should be renamed away");
    }

    #[test]
    fn test_atomic_write_bytes_unique_preserves_extension() {
        let dir = create_test_dir();
        let path = dir.path().join("canvas.whiteboard");
        atomic_write_bytes_unique(&path, br#"{"kind":"whiteboard"}"#).unwrap();
        assert_eq!(fs::read(&path).unwrap(), br#"{"kind":"whiteboard"}"#);
    }

    #[test]
    fn test_atomic_write_bytes_unique_handles_extensionless_path() {
        let dir = create_test_dir();
        let path = dir.path().join("noext");
        atomic_write_bytes_unique(&path, b"raw").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"raw");
    }

    #[test]
    fn test_atomic_write_bytes_unique_two_overlapping_writes_both_succeed() {
        // The whole point of the UUID variant: two writers racing to the same
        // path must not collide on the temp filename. Sequential is enough to
        // verify temp uniqueness — concurrent threads would need synchronization
        // to make the test deterministic.
        let dir = create_test_dir();
        let path = dir.path().join("hot.md");
        atomic_write_bytes_unique(&path, b"a").unwrap();
        atomic_write_bytes_unique(&path, b"b").unwrap();
        atomic_write_bytes_unique(&path, b"c").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"c");
    }
}

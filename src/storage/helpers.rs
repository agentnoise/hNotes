use std::fs;
use std::io;
use std::path::Path;

use super::types::EXDEV_ERROR_CODE;

use std::io::Write;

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

/// Returns true if `file_name` is the overview note for the directory named `parent_dir_name`.
/// Retained as a public utility even though the tree builder now uses a general dot-file filter
/// instead of per-entry checks — this function may be useful for other modules.
#[allow(dead_code)]
pub fn is_overview_note(file_name: &str, parent_dir_name: &str) -> bool {
    file_name == overview_note_name(parent_dir_name)
}

/// Atomically writes a JSON-serializable value to a file by writing to a
/// temporary file then renaming. Prevents corruption from crashes during write.
pub fn atomic_write_json<T: serde::Serialize>(path: &Path, data: &T) -> io::Result<()> {
    let json = serde_json::to_string_pretty(data)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    let temp_path = path.with_extension("tmp");
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(json.as_bytes())?;
        file.sync_all()?;
    }
    rename_with_fallback(&temp_path, path)?;
    Ok(())
}

//! Per-workspace user configuration, stored inside the vault.
//!
//! Each config document is a JSON file at
//! `<root>/.hnotes/config/<name>.json`. The directory is tracked by git (the
//! hnotes `.gitignore` re-includes it), so a workspace's settings travel with
//! it and are backed up. The frontend owns each document's shape; the backend
//! stores the JSON value opaquely.
//!
//! Names are restricted to `[a-z0-9][a-z0-9-]{0,63}` so a name can never
//! escape the config directory or collide with temp files.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::helpers::atomic_write_json;


const MAX_NAME_LEN: usize = 64;

/// `<root>/.hnotes/config`.
pub fn config_dir(root: &Path) -> PathBuf {
    root.join(".hnotes").join("config")
}

/// True when `name` is a valid config document name.
pub fn is_valid_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_NAME_LEN
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn invalid_name(name: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        format!("invalid config name: {:?}", name),
    )
}

/// Read every config document in the workspace, keyed by name. A missing
/// directory is an empty map. Files that are not valid names or not valid
/// JSON are skipped (logged), so one corrupt file can't hide the others.
pub fn read_all(root: &Path) -> io::Result<BTreeMap<String, Value>> {
    let dir = config_dir(root);
    let mut out = BTreeMap::new();
    let entries = match fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        let Some(name) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".json"))
        else {
            continue;
        };
        if !is_valid_name(name) || !entry.file_type()?.is_file() {
            continue;
        }
        match fs::read(&path).map(|b| serde_json::from_slice::<Value>(&b)) {
            Ok(Ok(value)) => {
                out.insert(name.to_string(), value);
            }
            Ok(Err(e)) => {
                tracing::warn!(path = %path.display(), error = %e, "skipping corrupt workspace config file");
            }
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

/// Read one config document: `None` when it doesn't exist; an error when it
/// isn't valid JSON.
pub fn read(root: &Path, name: &str) -> io::Result<Option<Value>> {
    if !is_valid_name(name) {
        return Err(invalid_name(name));
    }
    match fs::read(config_dir(root).join(format!("{}.json", name))) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Replace one config document (atomic write; creates the directory).
pub fn write(root: &Path, name: &str, value: &Value) -> io::Result<()> {
    if !is_valid_name(name) {
        return Err(invalid_name(name));
    }
    let dir = config_dir(root);
    fs::create_dir_all(&dir)?;
    atomic_write_json(&dir.join(format!("{}.json", name)), value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn names_are_restricted() {
        for ok in ["ai-prompts", "editor", "a", "pens2", &"x".repeat(64)] {
            assert!(is_valid_name(ok), "{ok} should be valid");
        }
        for bad in [
            "", "-lead", "Upper", "a_b", "a.b", "../x", "a/b", "sp ace", &"x".repeat(65),
        ] {
            assert!(!is_valid_name(bad), "{bad:?} should be invalid");
        }
    }

    #[test]
    fn missing_dir_reads_as_empty() {
        let dir = tempdir().unwrap();
        assert!(read_all(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn write_then_read_round_trips() {
        let dir = tempdir().unwrap();
        write(dir.path(), "ai-prompts", &json!([{"id": "p1", "label": "Summarize"}])).unwrap();
        write(dir.path(), "editor", &json!({"dropCap": false})).unwrap();
        let all = read_all(dir.path()).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all["editor"], json!({"dropCap": false}));
        assert_eq!(all["ai-prompts"][0]["label"], "Summarize");
        assert!(dir.path().join(".hnotes/config/editor.json").is_file());
    }

    #[test]
    fn write_replaces_the_document() {
        let dir = tempdir().unwrap();
        write(dir.path(), "editor", &json!({"dropCap": true})).unwrap();
        write(dir.path(), "editor", &json!({"dropCap": false})).unwrap();
        assert_eq!(read_all(dir.path()).unwrap()["editor"], json!({"dropCap": false}));
    }

    #[test]
    fn write_rejects_bad_names() {
        let dir = tempdir().unwrap();
        let err = write(dir.path(), "../escape", &json!(1)).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
        assert!(!dir.path().join(".hnotes").exists());
    }

    #[test]
    fn corrupt_and_foreign_files_are_skipped() {
        let dir = tempdir().unwrap();
        write(dir.path(), "editor", &json!({"dropCap": true})).unwrap();
        let cfg = config_dir(dir.path());
        fs::write(cfg.join("broken.json"), "{not json").unwrap();
        fs::write(cfg.join("Bad_Name.json"), "{}").unwrap();
        fs::write(cfg.join("notes.txt"), "hi").unwrap();
        let all = read_all(dir.path()).unwrap();
        assert_eq!(all.keys().collect::<Vec<_>>(), vec!["editor"]);
    }
}

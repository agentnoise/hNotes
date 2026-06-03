//! Sidecar metadata for `.hnotesdb` files.
//!
//! Each database file gets a small JSON neighbour at `<name>.hnotesdb.meta`
//! containing the human-readable display name and the format-version it
//! was written against. `list_databases` reads these instead of opening
//! every SQLite file just to fetch one meta row — a workspace with 1000
//! databases used to cost 1000 SQLite opens per list; now it costs 1000
//! file reads of a few dozen bytes each.
//!
//! The sidecar is best-effort: a stale or missing sidecar is recovered
//! transparently by the listing code, which falls back to opening the
//! database, writes a fresh sidecar, and continues. Out-of-band edits to
//! the SQLite file are the only way to get a permanently-stale sidecar,
//! and the next rename via the API will refresh it.

use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};

/// Filesystem suffix for the sidecar — appended to the full
/// `<slug>.hnotesdb` filename, NOT replacing the extension. Putting it
/// next to the file (same directory, same filesystem) makes the
/// atomic write trivial via the shared `atomic_write_json` helper.
pub const META_SUFFIX: &str = ".meta";

/// Versioned to allow shape changes later. Readers that don't recognise
/// the version treat the sidecar as absent and fall back to opening the
/// SQLite file.
pub const META_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseMeta {
    pub version: u32,
    pub name: String,
}

/// The sidecar path for a `.hnotesdb` file.
pub fn sidecar_path(db_file: &Path) -> PathBuf {
    let mut p = db_file.as_os_str().to_owned();
    p.push(META_SUFFIX);
    PathBuf::from(p)
}

/// Read and validate the sidecar at `db_file.meta`. Returns `None` for
/// missing files, unreadable files, JSON parse failures, or unknown
/// `version` values — all of which mean "fall back to opening the DB".
pub fn read_sidecar(db_file: &Path) -> Option<DatabaseMeta> {
    let bytes = std::fs::read(sidecar_path(db_file)).ok()?;
    let meta: DatabaseMeta = serde_json::from_slice(&bytes).ok()?;
    if meta.version != META_VERSION {
        return None;
    }
    Some(meta)
}

/// Atomically write the sidecar with the given display name.
pub fn write_sidecar(db_file: &Path, name: &str) -> io::Result<()> {
    let meta = DatabaseMeta {
        version: META_VERSION,
        name: name.to_string(),
    };
    crate::storage::atomic_write_json(&sidecar_path(db_file), &meta)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sidecar_path_appends_suffix() {
        let p = sidecar_path(Path::new("/x/y/db.hnotesdb"));
        assert_eq!(p, PathBuf::from("/x/y/db.hnotesdb.meta"));
    }

    #[test]
    fn read_returns_none_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("x.hnotesdb");
        assert!(read_sidecar(&db).is_none());
    }

    #[test]
    fn write_then_read_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("x.hnotesdb");
        write_sidecar(&db, "My Tracker").unwrap();
        let meta = read_sidecar(&db).expect("sidecar should parse");
        assert_eq!(meta.name, "My Tracker");
        assert_eq!(meta.version, META_VERSION);
    }

    #[test]
    fn read_returns_none_for_corrupt_json() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("x.hnotesdb");
        std::fs::write(sidecar_path(&db), "not json at all").unwrap();
        assert!(read_sidecar(&db).is_none());
    }

    #[test]
    fn read_returns_none_for_unknown_version() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("x.hnotesdb");
        std::fs::write(
            sidecar_path(&db),
            serde_json::json!({"version": 99, "name": "future"}).to_string(),
        )
        .unwrap();
        assert!(read_sidecar(&db).is_none());
    }

    #[test]
    fn write_is_atomic_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("x.hnotesdb");
        write_sidecar(&db, "first").unwrap();
        write_sidecar(&db, "second").unwrap();
        let meta = read_sidecar(&db).unwrap();
        assert_eq!(meta.name, "second");
    }
}

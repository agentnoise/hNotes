//! Shared helpers for `Arc<RwLock<T>>` + atomic-disk managers (themes,
//! workspaces). Pulled out of the individual managers to consolidate the
//! case-insensitive duplicate-name check and the async `atomic_write_json`
//! wrapper. The managers keep their own struct + public API; this module
//! just owns the recurring primitives.
//!
//! Out of scope: `AiManager`. Its persist path is encryption-bound (P1-G)
//! and its load path parses an `OnDiskAiConfig` rather than the in-memory
//! shape, so neither helper fits.

use std::io;
use std::path::PathBuf;

use serde::de::DeserializeOwned;
use serde::Serialize;

/// An identifiable, user-named item stored inside a manager's container.
/// Implemented by `Theme` and `Workspace`; lets [`ensure_name_unique`]
/// inspect a slice of either without knowing the concrete type.
pub trait NamedItem {
    fn id(&self) -> &str;
    fn name(&self) -> &str;
}

/// Returns [`io::ErrorKind::AlreadyExists`] when `items` contains an
/// entry whose name matches `new_name` case-insensitively (after
/// trimming), ignoring the item whose id equals `exclude_id` (so an
/// update with an unchanged name doesn't trip the check).
///
/// `label` is interpolated into the error message ("A {label} with this
/// name already exists"). Call inside the write lock — the whole point of
/// this helper is to make the dup-check atomic with the subsequent push.
pub fn ensure_name_unique<T: NamedItem>(
    items: &[T],
    new_name: &str,
    exclude_id: Option<&str>,
    label: &str,
) -> io::Result<()> {
    let needle = new_name.trim().to_lowercase();
    let conflict = items.iter().any(|item| {
        let same_id = exclude_id.is_some_and(|id| item.id() == id);
        !same_id && item.name().to_lowercase() == needle
    });
    if conflict {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("A {} with this name already exists", label),
        ));
    }
    Ok(())
}

/// Async wrapper over the sync [`crate::storage::atomic_write_json`].
/// Moves the value + path into a `spawn_blocking` task so the write
/// doesn't block the executor. The value is consumed by-move — callers
/// typically `clone()` from inside a read lock just before calling.
pub async fn persist_json_async<T>(path: PathBuf, value: T) -> io::Result<()>
where
    T: Serialize + Send + 'static,
{
    tokio::task::spawn_blocking(move || crate::storage::atomic_write_json(&path, &value))
        .await
        .map_err(|e| io::Error::other(e.to_string()))?
}

/// Async load that returns `Default::default()` on any failure (missing
/// file, unreadable, malformed JSON). Mirrors
/// [`crate::storage::helpers::load_or_default_lossy`] but uses
/// `tokio::fs` so it doesn't block the executor.
///
/// Use for manager startup loads where corruption shouldn't block
/// boot — the user can re-create whatever was in the file.
pub async fn load_or_default_lossy_async<T>(path: PathBuf) -> T
where
    T: DeserializeOwned + Default,
{
    match tokio::fs::read_to_string(&path).await {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => T::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, Clone, PartialEq)]
    struct TestItem {
        id: String,
        name: String,
    }
    impl NamedItem for TestItem {
        fn id(&self) -> &str {
            &self.id
        }
        fn name(&self) -> &str {
            &self.name
        }
    }

    fn item(id: &str, name: &str) -> TestItem {
        TestItem {
            id: id.to_string(),
            name: name.to_string(),
        }
    }

    #[test]
    fn ensure_name_unique_passes_for_empty_list() {
        ensure_name_unique::<TestItem>(&[], "Anything", None, "thing").unwrap();
    }

    #[test]
    fn ensure_name_unique_passes_when_name_differs() {
        let items = vec![item("1", "Alpha"), item("2", "Beta")];
        ensure_name_unique(&items, "Gamma", None, "thing").unwrap();
    }

    #[test]
    fn ensure_name_unique_rejects_exact_match() {
        let items = vec![item("1", "Alpha")];
        let err = ensure_name_unique(&items, "Alpha", None, "thing").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert!(err.to_string().contains("thing"));
    }

    #[test]
    fn ensure_name_unique_rejects_case_insensitive_match() {
        let items = vec![item("1", "Alpha")];
        let err = ensure_name_unique(&items, "ALPHA", None, "thing").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
    }

    #[test]
    fn ensure_name_unique_trims_whitespace() {
        let items = vec![item("1", "Alpha")];
        let err = ensure_name_unique(&items, "  Alpha  ", None, "thing").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
    }

    #[test]
    fn ensure_name_unique_ignores_excluded_id() {
        let items = vec![item("1", "Alpha"), item("2", "Beta")];
        // Self-rename to same name passes when the same id is excluded.
        ensure_name_unique(&items, "Alpha", Some("1"), "thing").unwrap();
    }

    #[test]
    fn ensure_name_unique_rejects_collision_with_different_id() {
        let items = vec![item("1", "Alpha"), item("2", "Beta")];
        // Item 2 trying to take Alpha's name — should fail even though
        // exclude_id points at item 2.
        let err = ensure_name_unique(&items, "Alpha", Some("2"), "thing").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
    }

    #[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
    struct DiskShape {
        #[serde(default)]
        name: String,
        #[serde(default)]
        count: u32,
    }

    #[tokio::test]
    async fn persist_json_async_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let value = DiskShape {
            name: "x".to_string(),
            count: 5,
        };
        persist_json_async(path.clone(), value).await.unwrap();
        let loaded: DiskShape = load_or_default_lossy_async(path).await;
        assert_eq!(loaded.name, "x");
        assert_eq!(loaded.count, 5);
    }

    #[tokio::test]
    async fn load_or_default_lossy_async_returns_default_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let loaded: DiskShape =
            load_or_default_lossy_async(dir.path().join("missing.json")).await;
        assert_eq!(loaded, DiskShape::default());
    }

    #[tokio::test]
    async fn load_or_default_lossy_async_returns_default_when_malformed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        tokio::fs::write(&path, b"{not json").await.unwrap();
        let loaded: DiskShape = load_or_default_lossy_async(path).await;
        assert_eq!(loaded, DiskShape::default());
    }
}

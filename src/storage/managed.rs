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
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::Serialize;
use tokio::sync::RwLock;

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

/// A config struct that owns one `Vec<NamedItem>` collection. Implemented
/// by `WorkspacesConfig` and `ThemesConfig` so the CRUD-loop helpers
/// below can stay generic.
pub trait ConfigCollection {
    type Item: NamedItem;
    fn items(&self) -> &[Self::Item];
    fn items_mut(&mut self) -> &mut Vec<Self::Item>;
}

/// Atomically push a new item, after checking the case-insensitive name
/// is unique. Holds the write lock across the dup-check, push, and the
/// disk persist — the whole point is to make those three steps
/// indivisible.
pub async fn create_in<C>(
    config: &Arc<RwLock<C>>,
    item: C::Item,
    label: &str,
    persist_path: PathBuf,
) -> io::Result<()>
where
    C: ConfigCollection + Serialize + Clone + Send + Sync + 'static,
{
    let mut guard = config.write().await;
    ensure_name_unique(guard.items(), item.name(), None, label)?;
    guard.items_mut().push(item);
    persist_json_async(persist_path, guard.clone()).await
}

/// Atomically update an existing item by id, applying the caller's
/// mutation closure. Returns `Ok(true)` if found, `Ok(false)` otherwise.
///
/// `new_name` lets the caller request a TOCTOU-safe name change inside
/// the same write lock as the mutation — pass `None` when the name isn't
/// being changed. The dup-check excludes `id` so a self-rename to the
/// existing name doesn't trip the check.
pub async fn update_in<C, F>(
    config: &Arc<RwLock<C>>,
    id: &str,
    new_name: Option<&str>,
    label: &str,
    persist_path: PathBuf,
    mutate: F,
) -> io::Result<bool>
where
    C: ConfigCollection + Serialize + Clone + Send + Sync + 'static,
    F: FnOnce(&mut C::Item),
{
    let mut guard = config.write().await;
    if let Some(name) = new_name {
        ensure_name_unique(guard.items(), name, Some(id), label)?;
    }
    if let Some(t) = guard.items_mut().iter_mut().find(|t| t.id() == id) {
        mutate(t);
        persist_json_async(persist_path, guard.clone()).await?;
        Ok(true)
    } else {
        Ok(false)
    }
}

/// Atomically delete an item by id. Returns `Ok(true)` if found.
///
/// `after_delete` runs *inside the write lock* after removal but before
/// persist — use it for cross-field invariants (e.g. clearing an
/// `active_id` that just pointed at the deleted row). Pass `|_| {}` when
/// there is no follow-up.
pub async fn delete_in<C, F>(
    config: &Arc<RwLock<C>>,
    id: &str,
    persist_path: PathBuf,
    after_delete: F,
) -> io::Result<bool>
where
    C: ConfigCollection + Serialize + Clone + Send + Sync + 'static,
    F: FnOnce(&mut C),
{
    let mut guard = config.write().await;
    if let Some(idx) = guard.items().iter().position(|t| t.id() == id) {
        guard.items_mut().remove(idx);
        after_delete(&mut guard);
        persist_json_async(persist_path, guard.clone()).await?;
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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

    // ───── CRUD helpers ──────────────────────────────────────────────────────

    #[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
    struct TestConfig {
        items: Vec<TestItem>,
        active_id: Option<String>,
    }

    impl ConfigCollection for TestConfig {
        type Item = TestItem;
        fn items(&self) -> &[TestItem] {
            &self.items
        }
        fn items_mut(&mut self) -> &mut Vec<TestItem> {
            &mut self.items
        }
    }

    #[tokio::test]
    async fn create_in_persists_and_updates_memory() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig::default()));

        create_in(&config, item("1", "Alpha"), "thing", path.clone())
            .await
            .unwrap();
        assert_eq!(config.read().await.items.len(), 1);
        let loaded: TestConfig = load_or_default_lossy_async(path).await;
        assert_eq!(loaded.items, vec![item("1", "Alpha")]);
    }

    #[tokio::test]
    async fn create_in_rejects_duplicate_name_case_insensitive() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig {
            items: vec![item("1", "Alpha")],
            ..Default::default()
        }));

        let err = create_in(&config, item("2", "ALPHA"), "thing", path)
            .await
            .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(config.read().await.items.len(), 1);
    }

    #[tokio::test]
    async fn update_in_applies_closure_when_found() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig {
            items: vec![item("1", "Alpha")],
            ..Default::default()
        }));

        let found = update_in(&config, "1", Some("Beta"), "thing", path.clone(), |t| {
            t.name = "Beta".to_string();
        })
        .await
        .unwrap();
        assert!(found);
        assert_eq!(config.read().await.items[0].name, "Beta");
        let loaded: TestConfig = load_or_default_lossy_async(path).await;
        assert_eq!(loaded.items[0].name, "Beta");
    }

    #[tokio::test]
    async fn update_in_returns_false_when_id_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig::default()));

        let found = update_in(&config, "nope", None, "thing", path, |_| {
            panic!("must not be called");
        })
        .await
        .unwrap();
        assert!(!found);
    }

    #[tokio::test]
    async fn update_in_rejects_name_collision_under_lock() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig {
            items: vec![item("1", "Alpha"), item("2", "Beta")],
            ..Default::default()
        }));

        // Item 2 trying to rename to Alpha — should fail; item 2 unchanged.
        let err = update_in(&config, "2", Some("Alpha"), "thing", path, |t| {
            t.name = "Alpha".to_string();
        })
        .await
        .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(config.read().await.items[1].name, "Beta");
    }

    #[tokio::test]
    async fn delete_in_runs_after_delete_inside_lock() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig {
            items: vec![item("1", "Alpha")],
            active_id: Some("1".to_string()),
        }));

        let found = delete_in(&config, "1", path.clone(), |cfg| {
            // Mirror WorkspaceManager's pattern: clear the cross-field
            // pointer when the row it referenced is gone.
            if cfg.active_id.as_deref() == Some("1") {
                cfg.active_id = None;
            }
        })
        .await
        .unwrap();
        assert!(found);
        let guard = config.read().await;
        assert!(guard.items.is_empty());
        assert!(guard.active_id.is_none());
    }

    #[tokio::test]
    async fn delete_in_returns_false_when_id_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let config = Arc::new(RwLock::new(TestConfig::default()));

        let found = delete_in(&config, "nope", path, |_| {
            panic!("after_delete must not run when id is missing");
        })
        .await
        .unwrap();
        assert!(!found);
    }
}

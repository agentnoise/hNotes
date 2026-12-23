//! Bring notes' indexes up to date after changes that didn't go through the
//! note API: AI chat's tools and plugins' `file_write` (one note at a time),
//! git pull and restore (a list of paths), and notes changed on disk while
//! hnotes was stopped (a workspace scan on startup, or a full rebuild on
//! request).
//!
//! The note API (`api/notes.rs`) updates the tag, search, task and embedding
//! indexes inline. Other writers hand the notes to a [`NoteIndexer`], which
//! re-reads them from disk and updates the same four. Runs are serialized, so
//! when two writes to one note are indexed out of order the later run still
//! reads the newer text. Best-effort: failures are logged, never returned.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use tokio::sync::{Mutex, RwLock};

use crate::ai::AiManager;
use crate::api::helpers::tag_index_path;
use crate::embeddings::EmbeddingSettings;
use crate::search::SearchIndex;
use crate::tags::TagIndex;
use crate::workspaces::WorkspaceManager;

#[derive(Clone)]
pub struct NoteIndexer {
    tag_index: Arc<RwLock<TagIndex>>,
    search_index: Arc<SearchIndex>,
    workspace_manager: WorkspaceManager,
    ai_manager: AiManager,
    /// The server's default data root (indexed under relative keys when it
    /// isn't also a configured workspace).
    data_root: PathBuf,
    serial: Arc<Mutex<()>>,
}

impl NoteIndexer {
    pub fn new(
        tag_index: Arc<RwLock<TagIndex>>,
        search_index: Arc<SearchIndex>,
        workspace_manager: WorkspaceManager,
        ai_manager: AiManager,
        data_root: PathBuf,
    ) -> Self {
        Self { tag_index, search_index, workspace_manager, ai_manager, data_root, serial: Arc::new(Mutex::new(())) }
    }

    /// The `?root=` a request for `root_dir` carries: `None` for the default
    /// data root (unless a workspace is configured there), else the root.
    async fn root_query_for(&self, root_dir: &Path) -> Option<String> {
        let root = root_dir.to_string_lossy().to_string();
        let trimmed = root.trim_end_matches('/');
        let config = self.workspace_manager.config().await;
        if config.workspaces.iter().any(|w| w.root_path.trim_end_matches('/') == trimmed) {
            return Some(root);
        }
        (root_dir != self.data_root).then_some(root)
    }

    /// Re-index the note at `rel_path` (workspace-relative, `/`-separated) in
    /// the workspace at `root_dir`, from what is on disk now. `root_query`
    /// is the request's `?root=` when the caller has it; `None` works it out.
    pub async fn note_written(&self, root_query: Option<Option<String>>, root_dir: &Path, rel_path: &str) {
        if !rel_path.to_ascii_lowercase().ends_with(".md") {
            return;
        }
        let _turn = self.serial.lock().await;
        let full = root_dir.join(rel_path);
        let (content, modified) = match tokio::fs::read_to_string(&full).await {
            Ok(c) => {
                let modified = tokio::fs::metadata(&full)
                    .await
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                (c, modified)
            }
            Err(e) => {
                tracing::warn!(path = %rel_path, error = %e, "re-index: note unreadable");
                return;
            }
        };
        let root_query = match root_query {
            Some(q) => q,
            None => self.root_query_for(root_dir).await,
        };
        let key = tag_index_path(&root_query, rel_path);
        self.tag_index.write().await.update_note(&key, &content);
        self.search_index.update_note(&key, &content);
        crate::api::notes::reindex_note_tasks(root_dir, rel_path, &content, modified).await;

        let settings = embedding_settings(&self.workspace_manager, &root_query).await;
        if settings.enabled {
            let tags = crate::frontmatter::parse_frontmatter(&content).tags.unwrap_or_default();
            crate::embeddings::indexer::schedule_note_reindex(
                self.ai_manager.clone(),
                root_dir.to_path_buf(),
                rel_path.to_string(),
                content,
                tags,
                settings,
                modified,
            );
        }
    }

    /// For callers on a blocking thread (plugin host functions): queue
    /// [`Self::note_written`] on the Tokio runtime. Does nothing outside one.
    pub fn spawn_note_written(&self, root_dir: &Path, rel_path: &str) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else { return };
        let this = self.clone();
        let (root, rel) = (root_dir.to_path_buf(), rel_path.to_string());
        handle.spawn(async move { this.note_written(None, &root, &rel).await });
    }
}

/// What a [`NoteIndexer::sync_notes`] or [`NoteIndexer::reconcile`] did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct SyncStats {
    /// Notes found on disk (a reconcile) or paths handed in (a sync).
    pub scanned: usize,
    /// Notes re-read into the indexes.
    pub updated: usize,
    /// Notes dropped from the indexes because their file is gone.
    pub removed: usize,
}

impl NoteIndexer {
    /// Bring the indexes in line with disk for `paths` (workspace-relative,
    /// `/`-separated; non-notes are ignored): a note that exists is re-read,
    /// one that doesn't is dropped. For git pull and restore. `root_query`:
    /// as in [`Self::note_written`].
    pub async fn sync_notes(&self, root_query: Option<Option<String>>, root_dir: &Path, paths: &[String]) -> SyncStats {
        let notes: Vec<String> = paths.iter().filter(|p| is_note(p)).cloned().collect();
        let root_query = match root_query {
            Some(q) => q,
            None => self.root_query_for(root_dir).await,
        };
        let (present, gone): (Vec<String>, Vec<String>) = {
            let root = root_dir.to_path_buf();
            let notes = notes.clone();
            tokio::task::spawn_blocking(move || notes.into_iter().partition(|p| root.join(p).is_file()))
                .await
                .unwrap_or_default()
        };
        let mut stats = self.apply(&root_query, root_dir, present, gone, false).await;
        stats.scanned = notes.len();
        stats
    }

    /// Check a whole workspace against disk. With `since`, re-read only notes
    /// whose file changed at or after it or that aren't indexed yet (catching
    /// up after hnotes was stopped); with `None`, re-read every note (a full rebuild). Either
    /// way, indexed notes whose file is gone are dropped.
    pub async fn reconcile(&self, root_query: Option<String>, root_dir: &Path, since: Option<SystemTime>) -> std::io::Result<SyncStats> {
        let root = root_dir.to_path_buf();
        let since_secs = since.map(epoch_secs);
        let searchable: HashSet<String> = self.search_index.paths().into_iter().collect();
        let known = (searchable.clone(), root_query.clone());
        // Notes on disk, and the ones to re-read.
        let (on_disk, mut changed) = tokio::task::spawn_blocking(move || -> std::io::Result<(usize, Vec<String>)> {
            let (known, root_query) = known;
            let mut count = 0;
            let mut changed = Vec::new();
            crate::storage::helpers::walk_md_files(&root, &root, |_abs, rel, meta| {
                count += 1;
                let modified = meta.and_then(|m| m.modified().ok()).map(epoch_secs);
                let rel = rel.to_string_lossy().replace('\\', "/");
                let stale = match (since_secs, modified) {
                    (None, _) | (_, None) => true,
                    (Some(since), Some(m)) => m >= since || !known.contains(&tag_index_path(&root_query, &rel)),
                };
                if stale {
                    changed.push(rel);
                }
            })?;
            Ok((count, changed))
        })
        .await
        .map_err(std::io::Error::other)??;

        // Indexed notes of this workspace whose file is gone.
        let mut keys: HashSet<String> = self.tag_index.read().await.paths();
        keys.extend(searchable);
        let gone: Vec<String> = {
            let (root, root_query) = (root_dir.to_path_buf(), root_query.clone());
            tokio::task::spawn_blocking(move || {
                keys.into_iter()
                    .filter_map(|key| rel_for_key(&root_query, &key))
                    .filter(|rel| is_backslash_key(rel) || !root.join(rel).is_file())
                    .collect()
            })
            .await
            .unwrap_or_default()
        };
        // Index those notes again under the right key.
        let known: HashSet<String> = changed.iter().cloned().collect();
        changed.extend(gone.iter().filter(|rel| is_backslash_key(rel)).map(|rel| rel.replace('\\', "/")).filter(|rel| {
            !known.contains(rel) && root_dir.join(rel).is_file()
        }).collect::<HashSet<_>>());

        let full = since.is_none();
        let mut stats = self.apply(&root_query, root_dir, changed, gone, full).await;
        stats.scanned = on_disk;
        if full {
            // One walk rebuilds the task sidecar rather than a write per note.
            let root = root_dir.to_path_buf();
            if let Ok(Err(e)) = tokio::task::spawn_blocking(move || crate::tasks::build_from_workspace_root(&root)).await {
                tracing::warn!(root = %root_dir.display(), error = %e, "rebuild: task index failed");
            }
        }
        Ok(stats)
    }

    /// Re-read `changed` and drop `gone` (both workspace-relative) from the
    /// four indexes: tags and search in one batch each. `full`: a rebuild,
    /// where the caller redoes the task sidecar in one walk and re-embedding
    /// is left to the semantic-search reindex.
    async fn apply(&self, root_query: &Option<String>, root_dir: &Path, changed: Vec<String>, gone: Vec<String>, full: bool) -> SyncStats {
        let _turn = self.serial.lock().await;
        let root = root_dir.to_path_buf();
        let notes: Vec<(String, String, i64)> = tokio::task::spawn_blocking(move || {
            changed
                .into_iter()
                .filter_map(|rel| {
                    let full = root.join(&rel);
                    let content = std::fs::read_to_string(&full)
                        .map_err(|e| tracing::warn!(path = %rel, error = %e, "re-index: note unreadable"))
                        .ok()?;
                    let modified = std::fs::metadata(&full).ok().and_then(|m| m.modified().ok()).map(epoch_secs).unwrap_or(0);
                    Some((rel, content, modified))
                })
                .collect()
        })
        .await
        .unwrap_or_default();

        let keyed: Vec<(String, String, i64)> =
            notes.iter().map(|(rel, c, m)| (tag_index_path(root_query, rel), c.clone(), *m)).collect();
        let gone_keys: Vec<String> = gone.iter().map(|rel| tag_index_path(root_query, rel)).collect();
        {
            let mut tags = self.tag_index.write().await;
            tags.update_notes(&keyed.iter().map(|(k, c, _)| (k.clone(), c.clone())).collect::<Vec<_>>());
            tags.remove_paths(&gone_keys);
        }
        self.search_index.update_notes(&keyed);
        self.search_index.remove_paths(&gone_keys);

        let settings = embedding_settings(&self.workspace_manager, root_query).await;
        for (rel, content, modified) in &notes {
            if !full {
                crate::api::notes::reindex_note_tasks(root_dir, rel, content, *modified).await;
            }
            if settings.enabled && !full {
                let tags = crate::frontmatter::parse_frontmatter(content).tags.unwrap_or_default();
                crate::embeddings::indexer::schedule_note_reindex(
                    self.ai_manager.clone(),
                    root_dir.to_path_buf(),
                    rel.clone(),
                    content.clone(),
                    tags,
                    settings.clone(),
                    *modified,
                );
            }
        }
        if !gone.is_empty() {
            let (root, gone_c) = (root_dir.to_path_buf(), gone.clone());
            let _ = tokio::task::spawn_blocking(move || {
                let tasks = crate::tasks::sidecar_path_for_root(&root);
                let vectors = crate::embeddings::storage::sidecar_path_for_root(&root);
                for rel in &gone_c {
                    if let Err(e) = crate::tasks::remove_prefix(&tasks, rel) {
                        tracing::warn!(path = %rel, error = %e, "re-index: task removal failed");
                    }
                    if let Err(e) = crate::embeddings::storage::remove_prefix(&vectors, rel) {
                        tracing::warn!(path = %rel, error = %e, "re-index: embedding removal failed");
                    }
                }
            })
            .await;
        }
        SyncStats { scanned: 0, updated: notes.len(), removed: gone.len() }
    }
}

fn is_note(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".md")
}

fn epoch_secs(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// A key written by hnotes 0.62.0 on Windows, which indexed `Journal\Daily\x.md`
/// where every reader expects `Journal/Daily/x.md`.
fn is_backslash_key(rel: &str) -> bool {
    cfg!(windows) && rel.contains('\\')
}

/// The workspace-relative path of an index key, when the key belongs to the
/// workspace that `root_query` names (the inverse of `tag_index_path`).
fn rel_for_key(root_query: &Option<String>, key: &str) -> Option<String> {
    let absolute_root = root_query
        .as_deref()
        .map(str::trim)
        .filter(|r| !r.is_empty() && crate::storage::path_util::is_absolute_root(r));
    match absolute_root {
        Some(root) => {
            let prefix = format!("{}/", root.trim_end_matches('/'));
            key.strip_prefix(&prefix).map(str::to_string)
        }
        None => (!crate::storage::path_util::is_absolute_root(key)).then(|| key.to_string()),
    }
}

/// A workspace's semantic-search settings, by its root (`None`: defaults,
/// which are off).
pub async fn embedding_settings(wm: &WorkspaceManager, root: &Option<String>) -> EmbeddingSettings {
    let empty = std::collections::HashMap::new();
    let Some(target) = root.as_deref().map(|r| r.trim().trim_end_matches('/')).filter(|r| !r.is_empty()) else {
        return EmbeddingSettings::from_map(&empty);
    };
    let config = wm.config().await;
    config
        .workspaces
        .iter()
        .find(|ws| ws.root_path.trim_end_matches('/') == target)
        .map(|ws| EmbeddingSettings::from_map(&ws.settings))
        .unwrap_or_else(|| EmbeddingSettings::from_map(&empty))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    struct Env {
        indexer: NoteIndexer,
        tags: Arc<RwLock<TagIndex>>,
        search: Arc<SearchIndex>,
        ws: tempfile::TempDir,
        _data: tempfile::TempDir,
    }

    impl Env {
        fn new() -> Self {
            let data = tempfile::tempdir().unwrap();
            let ws = tempfile::tempdir().unwrap();
            let tags = Arc::new(RwLock::new(TagIndex::new()));
            let search = Arc::new(SearchIndex::new());
            let indexer = NoteIndexer::new(
                tags.clone(),
                search.clone(),
                WorkspaceManager::from_config(data.path().to_path_buf(), Default::default()),
                AiManager::from_config(data.path().to_path_buf(), Default::default()),
                data.path().to_path_buf(),
            );
            Env { indexer, tags, search, ws, _data: data }
        }
        fn root_query(&self) -> Option<String> {
            Some(self.ws.path().to_string_lossy().to_string())
        }
        fn key(&self, rel: &str) -> String {
            tag_index_path(&self.root_query(), rel)
        }
        fn write(&self, rel: &str, text: &str) {
            let p = self.ws.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        }
        /// Backdate a file, as if written before the indexes were saved.
        fn age(&self, rel: &str, secs: u64) {
            let f = std::fs::File::options().write(true).open(self.ws.path().join(rel)).unwrap();
            f.set_modified(SystemTime::now() - Duration::from_secs(secs)).unwrap();
        }
        async fn tagged(&self, tag: &str) -> Vec<String> {
            let mut v: Vec<String> = self.tags.read().await.notes_for_tag(tag).into_iter().map(|n| n.path).collect();
            v.sort();
            v
        }
        fn found(&self, word: &str) -> Vec<String> {
            let mut v: Vec<String> = self.search.search(word, None, 20).into_iter().map(|r| r.path).collect();
            v.sort();
            v
        }
    }

    fn note(tag: &str, body: &str) -> String {
        format!("---\ntags: [{tag}]\n---\n{body}\n")
    }

    #[tokio::test]
    async fn catching_up_reads_old_notes_that_were_never_indexed() {
        let env = Env::new();
        env.write("old.md", &note("x", "lathe"));
        env.write("known.md", &note("x", "mill"));
        env.age("old.md", 9000);
        env.age("known.md", 9000);
        env.indexer.sync_notes(Some(env.root_query()), env.ws.path(), &["known.md".into()]).await;
        let since = SystemTime::now() - Duration::from_secs(60);
        let stats = env.indexer.reconcile(env.root_query(), env.ws.path(), Some(since)).await.unwrap();
        assert_eq!((stats.updated, stats.removed), (1, 0));
        assert_eq!(env.found("lathe"), vec![env.key("old.md")]);
        assert_eq!(env.tagged("x").await, vec![env.key("known.md"), env.key("old.md")]);
    }

    #[tokio::test]
    async fn rebuild_reads_every_note_and_drops_missing_ones() {
        let env = Env::new();
        env.write("a.md", &note("alpha", "apples"));
        env.write("sub/b.md", &note("alpha", "bananas"));
        env.write("notes.txt", "not a note");
        // An index entry for a note that was deleted outside hnotes.
        env.tags.write().await.update_note(&env.key("gone.md"), &note("alpha", "x"));
        env.search.update_note(&env.key("gone.md"), "cherries");

        let stats = env.indexer.reconcile(env.root_query(), env.ws.path(), None).await.unwrap();
        assert_eq!(stats, SyncStats { scanned: 2, updated: 2, removed: 1 });
        assert_eq!(env.tagged("alpha").await, vec![env.key("a.md"), env.key("sub/b.md")]);
        assert_eq!(env.found("bananas"), vec![env.key("sub/b.md")]);
        assert!(env.found("cherries").is_empty());
        // The task sidecar was rebuilt in the workspace.
        assert!(crate::tasks::sidecar_path_for_root(env.ws.path()).exists());
    }

    #[tokio::test]
    async fn catch_up_rereads_only_notes_changed_since() {
        let env = Env::new();
        env.write("old.md", &note("stale", "unchanged"));
        env.indexer.sync_notes(Some(env.root_query()), env.ws.path(), &["old.md".into()]).await;
        env.write("old.md", &note("later", "unchanged"));
        env.age("old.md", 3600);
        env.write("new.md", &note("fresh", "edited elsewhere"));
        let since = SystemTime::now() - Duration::from_secs(60);

        let stats = env.indexer.reconcile(env.root_query(), env.ws.path(), Some(since)).await.unwrap();
        assert_eq!(stats, SyncStats { scanned: 2, updated: 1, removed: 0 });
        assert_eq!(env.tagged("fresh").await, vec![env.key("new.md")]);
        // Indexed, and older than `since`: trusted to be the same, so not re-read.
        assert!(env.tagged("later").await.is_empty());
    }

    #[tokio::test]
    async fn sync_notes_updates_present_and_drops_deleted() {
        let env = Env::new();
        env.write("kept.md", &note("one", "first"));
        env.indexer.sync_notes(Some(env.root_query()), env.ws.path(), &["kept.md".into()]).await;
        assert_eq!(env.tagged("one").await, vec![env.key("kept.md")]);

        // A pull changes kept.md's tag and deletes gone.md (indexed first);
        // a database file in the list is ignored.
        env.write("kept.md", &note("two", "second"));
        env.write("gone.md", &note("one", "doomed"));
        env.indexer.sync_notes(Some(env.root_query()), env.ws.path(), &["gone.md".into()]).await;
        std::fs::remove_file(env.ws.path().join("gone.md")).unwrap();
        let paths = vec!["kept.md".to_string(), "gone.md".to_string(), "x.hnotesdb.jsonl".to_string()];
        let stats = env.indexer.sync_notes(Some(env.root_query()), env.ws.path(), &paths).await;
        assert_eq!(stats, SyncStats { scanned: 2, updated: 1, removed: 1 });
        assert!(env.tagged("one").await.is_empty());
        assert_eq!(env.tagged("two").await, vec![env.key("kept.md")]);
        assert_eq!(env.found("second"), vec![env.key("kept.md")]);
        assert!(env.found("doomed").is_empty());
    }

    #[tokio::test]
    async fn reconcile_leaves_other_workspaces_alone() {
        let env = Env::new();
        // A note of another workspace whose file isn't under this one.
        env.tags.write().await.update_note("/elsewhere/x.md", &note("other", "y"));
        env.tags.write().await.update_note("relative.md", &note("other", "z"));
        env.indexer.reconcile(env.root_query(), env.ws.path(), None).await.unwrap();
        assert_eq!(env.tagged("other").await, vec!["/elsewhere/x.md".to_string(), "relative.md".to_string()]);
    }

    #[test]
    fn index_keys_map_back_to_workspace_paths() {
        let abs = Some("/srv/notes".to_string());
        assert_eq!(rel_for_key(&abs, "/srv/notes/a/b.md").as_deref(), Some("a/b.md"));
        assert_eq!(rel_for_key(&Some("/srv/notes/".into()), "/srv/notes/a.md").as_deref(), Some("a.md"));
        assert_eq!(rel_for_key(&abs, "/srv/notes-old/a.md"), None);
        assert_eq!(rel_for_key(&abs, "a.md"), None);
        assert_eq!(rel_for_key(&None, "a.md").as_deref(), Some("a.md"));
        assert_eq!(rel_for_key(&None, "/srv/notes/a.md"), None);
    }
}

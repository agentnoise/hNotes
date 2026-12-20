//! Bring a note's indexes up to date after a write that didn't go through the
//! note API: AI chat's tools and plugins' `file_write`.
//!
//! The note API (`api/notes.rs`) updates the tag, search, task and embedding
//! indexes inline. Other writers hand the note to a [`NoteIndexer`], which
//! re-reads it from disk and updates the same four. Runs are serialized, so
//! when two writes to one note are indexed out of order the later run still
//! reads the newer text. Best-effort: failures are logged, never returned.

use std::path::{Path, PathBuf};
use std::sync::Arc;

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

//! §51 — orchestration: turn note content into stored embeddings via the AI
//! manager's embedding provider (Ollama in v1).
//!
//! Two entry points:
//! - [`reindex_note`] — (re)embed a single note (incremental; also used by the
//!   note-CRUD hooks in Phase 2).
//! - [`build_from_workspace_root`] — full walk of every `.md` note (the
//!   `POST /embeddings/reindex` background job).

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use super::chunker::chunk_note;
use super::storage::{self, EmbeddedChunk};
use super::EmbeddingSettings;
use crate::ai::AiManager;

/// Debounce window that coalesces rapid saves of the same note before we spend
/// an embedding request on it (§51 spec).
const DEBOUNCE_MS: u64 = 300;

/// Per-(root, path) generation counter. Each scheduled reindex bumps the
/// counter; only the task whose generation still matches after the debounce
/// window actually embeds, so a burst of saves costs one embed of the latest
/// content.
fn debounce_registry() -> &'static Mutex<HashMap<String, u64>> {
    static R: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
    R.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Schedule a debounced incremental re-embed of one note. Fire-and-forget:
/// spawns a background task, returns immediately, and logs (never propagates)
/// failures. Caller must have already confirmed semantic search is enabled.
pub fn schedule_note_reindex(
    ai: AiManager,
    root: PathBuf,
    rel_path: String,
    content: String,
    tags: Vec<String>,
    settings: EmbeddingSettings,
    note_modified: i64,
) {
    let key = format!("{}\u{0}{}", root.display(), rel_path);
    let generation = {
        let mut reg = debounce_registry().lock().unwrap();
        let g = reg.entry(key.clone()).or_insert(0);
        *g += 1;
        *g
    };

    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(DEBOUNCE_MS)).await;
        // A newer save superseded us during the debounce window — let it win.
        if debounce_registry().lock().unwrap().get(&key).copied() != Some(generation) {
            return;
        }
        match reindex_note(&ai, &root, &rel_path, &content, &tags, &settings, note_modified).await {
            Ok(_) => {
                // Tidy the registry when we're the last scheduled write.
                let mut reg = debounce_registry().lock().unwrap();
                if reg.get(&key).copied() == Some(generation) {
                    reg.remove(&key);
                }
            }
            Err(e) => tracing::warn!(path = %rel_path, error = %e, "§51 incremental embed failed"),
        }
    });
}

/// Result of a full reindex.
#[derive(Debug, Clone, Default)]
pub struct BuildStats {
    pub notes: usize,
    pub chunks: usize,
}

/// Embed one note's chunks and write them to the sidecar, replacing any prior
/// rows for that path. No-op (removes rows) when the note yields no chunks.
pub async fn reindex_note(
    ai: &AiManager,
    root: &Path,
    rel_path: &str,
    content: &str,
    tags: &[String],
    settings: &EmbeddingSettings,
    note_modified: i64,
) -> io::Result<usize> {
    let sidecar = storage::sidecar_path_for_root(root);
    let chunks = chunk_note(content, tags);
    if chunks.is_empty() {
        let s = sidecar.clone();
        let p = rel_path.to_string();
        return tokio::task::spawn_blocking(move || storage::remove_prefix(&s, &p))
            .await
            .map_err(|e| io::Error::other(e.to_string()))?
            .map(|_| 0);
    }

    let texts: Vec<String> = chunks.iter().map(|c| c.text.clone()).collect();
    let vectors = ai
        .embed(settings.endpoint.clone(), &settings.model, &texts)
        .await
        .map_err(|e| io::Error::other(format!("embedding failed: {}", e)))?;

    let embedded: Vec<EmbeddedChunk> = chunks
        .into_iter()
        .zip(vectors)
        .map(|(c, v)| EmbeddedChunk { chunk_index: c.index, text: c.text, embedding: v })
        .collect();
    let count = embedded.len();

    let s = sidecar.clone();
    let p = rel_path.to_string();
    tokio::task::spawn_blocking(move || storage::replace_note(&s, &p, &embedded, note_modified))
        .await
        .map_err(|e| io::Error::other(e.to_string()))??;
    Ok(count)
}

/// Full reindex: clear the sidecar, walk every `.md` note under `root`, embed
/// each, and record the model + timestamp. Bails on the first embedding error
/// (typically an unreachable Ollama or a missing model) so the caller can
/// report a clear failure rather than silently producing an empty index.
pub async fn build_from_workspace_root(
    ai: &AiManager,
    root: &Path,
    settings: &EmbeddingSettings,
) -> io::Result<BuildStats> {
    let sidecar = storage::sidecar_path_for_root(root);

    let s = sidecar.clone();
    tokio::task::spawn_blocking(move || storage::clear(&s))
        .await
        .map_err(|e| io::Error::other(e.to_string()))??;

    let mut files = Vec::new();
    collect_markdown(root, root, &mut files);

    let mut stats = BuildStats::default();
    let mut dim: Option<usize> = None;
    for (rel_path, abs_path) in files {
        let content = match std::fs::read_to_string(&abs_path) {
            Ok(c) => c,
            Err(_) => continue,
        };
        let tags = crate::frontmatter::parse_frontmatter(&content)
            .tags
            .unwrap_or_default();
        let modified = file_modified_secs(&abs_path);
        let n = reindex_note(ai, root, &rel_path, &content, &tags, settings, modified).await?;
        if n > 0 {
            stats.notes += 1;
            stats.chunks += n;
            if dim.is_none() {
                dim = load_first_dim(&sidecar).await;
            }
        }
    }

    let s = sidecar.clone();
    let model = settings.model.clone();
    let d = dim.unwrap_or(0);
    tokio::task::spawn_blocking(move || -> io::Result<()> {
        storage::set_model(&s, &model, d)?;
        storage::set_last_reindex(&s, now_secs())?;
        Ok(())
    })
    .await
    .map_err(|e| io::Error::other(e.to_string()))??;

    Ok(stats)
}

async fn load_first_dim(sidecar: &Path) -> Option<usize> {
    let s = sidecar.to_path_buf();
    tokio::task::spawn_blocking(move || {
        storage::load_all(&s)
            .ok()
            .and_then(|all| all.first().map(|c| c.embedding.len()))
    })
    .await
    .ok()
    .flatten()
}

/// Recursively collect `(relative_path, absolute_path)` for `.md` files,
/// skipping dot-directories (`.hnotes`, `.trash`, …).
fn collect_markdown(base: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_markdown(base, &path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("md") {
            if let Ok(rel) = path.strip_prefix(base) {
                out.push((rel.to_string_lossy().replace('\\', "/"), path.clone()));
            }
        }
    }
}

fn file_modified_secs(path: &Path) -> i64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

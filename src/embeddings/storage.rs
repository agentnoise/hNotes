//! §51 — per-workspace embeddings sidecar at `<root>/.hnotes_embeddings.db`.
//!
//! A plain SQLite database (not a `.hnotesdb`, since it's internal and never
//! exposed to the query engine). Stores one row per note chunk with its packed
//! f32 embedding. Markdown stays the source of truth; this index is rebuilt
//! from note content on save and on full reindex.

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{params, Connection};

use super::search::{pack_f32, unpack_f32};
use crate::databases::sqlite::rusqlite_to_io;

/// Sidecar filename at the workspace root.
pub const SIDECAR_FILENAME: &str = ".hnotes_embeddings.db";
const SCHEMA_VERSION: &str = "1";

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS chunks (
    id            INTEGER PRIMARY KEY,
    path          TEXT NOT NULL,
    chunk_index   INTEGER NOT NULL,
    chunk_text    TEXT NOT NULL,
    embedding     BLOB NOT NULL,
    note_modified INTEGER NOT NULL,
    UNIQUE(path, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_path ON chunks(path);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"#;

/// `<root>/.hnotes_embeddings.db`.
pub fn sidecar_path_for_root(root: &Path) -> PathBuf {
    root.join(SIDECAR_FILENAME)
}

/// One chunk's embedding text ready for insertion.
#[derive(Debug, Clone)]
pub struct EmbeddedChunk {
    pub chunk_index: usize,
    pub text: String,
    pub embedding: Vec<f32>,
}

/// A stored chunk loaded back for search.
#[derive(Debug, Clone)]
pub struct StoredChunk {
    // `id` and `chunk_index` are loaded for completeness and used by the §51
    // Phase 2 incremental-staleness checks; search itself needs only path/
    // text/embedding.
    #[allow(dead_code)]
    pub id: i64,
    pub path: String,
    #[allow(dead_code)]
    pub chunk_index: usize,
    pub text: String,
    pub embedding: Vec<f32>,
}

/// Status snapshot of a workspace's embeddings index.
#[derive(Debug, Clone, Default)]
pub struct IndexStatus {
    pub indexed_chunks: i64,
    pub indexed_notes: i64,
    pub model: Option<String>,
    pub dim: Option<i64>,
    pub last_reindex: Option<i64>,
}

fn open_sidecar(sidecar: &Path) -> io::Result<Connection> {
    if let Some(parent) = sidecar.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(sidecar).map_err(rusqlite_to_io)?;
    conn.pragma_update(None, "journal_mode", "WAL").map_err(rusqlite_to_io)?;
    conn.busy_timeout(Duration::from_secs(5)).map_err(rusqlite_to_io)?;
    conn.execute_batch(SCHEMA).map_err(rusqlite_to_io)?;
    set_meta(&conn, "schema_version", SCHEMA_VERSION)?;
    Ok(conn)
}

fn set_meta(conn: &Connection, key: &str, value: &str) -> io::Result<()> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?, ?) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(rusqlite_to_io)?;
    Ok(())
}

fn get_meta(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM meta WHERE key = ?", params![key], |r| {
        r.get::<_, String>(0)
    })
    .ok()
}

/// Record the active embedding model + vector dimension (set on reindex).
pub fn set_model(sidecar: &Path, model: &str, dim: usize) -> io::Result<()> {
    let conn = open_sidecar(sidecar)?;
    set_meta(&conn, "embedding_model", model)?;
    set_meta(&conn, "embedding_dim", &dim.to_string())?;
    Ok(())
}

/// The model the index was built with, if any — used to detect a model change
/// (which requires a full reindex, since vectors from different models aren't
/// comparable). Consumed by the §51 Phase 2 settings flow.
#[allow(dead_code)]
pub fn indexed_model(sidecar: &Path) -> Option<String> {
    if !sidecar.exists() {
        return None;
    }
    let conn = open_sidecar(sidecar).ok()?;
    get_meta(&conn, "embedding_model")
}

/// Replace all rows for `note_path` with `chunks` in one transaction
/// (delete-then-insert). `note_path` is relative to the workspace root.
pub fn replace_note(
    sidecar: &Path,
    note_path: &str,
    chunks: &[EmbeddedChunk],
    note_modified: i64,
) -> io::Result<()> {
    let mut conn = open_sidecar(sidecar)?;
    let tx = conn.transaction().map_err(rusqlite_to_io)?;
    tx.execute("DELETE FROM chunks WHERE path = ?", params![note_path])
        .map_err(rusqlite_to_io)?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO chunks (path, chunk_index, chunk_text, embedding, note_modified) \
                 VALUES (?, ?, ?, ?, ?)",
            )
            .map_err(rusqlite_to_io)?;
        for c in chunks {
            stmt.execute(params![
                note_path,
                c.chunk_index as i64,
                c.text,
                pack_f32(&c.embedding),
                note_modified
            ])
            .map_err(rusqlite_to_io)?;
        }
    }
    tx.commit().map_err(rusqlite_to_io)?;
    Ok(())
}

/// Remove rows for a path and everything beneath it (single note or folder).
pub fn remove_prefix(sidecar: &Path, dir: &str) -> io::Result<()> {
    if !sidecar.exists() {
        return Ok(());
    }
    let dir = dir.trim_end_matches('/');
    let like = format!("{}/%", dir);
    let conn = open_sidecar(sidecar)?;
    conn.execute(
        "DELETE FROM chunks WHERE path = ? OR path LIKE ?",
        params![dir, like],
    )
    .map_err(rusqlite_to_io)?;
    Ok(())
}

/// Rewrite `old` → `new` after a note/folder move (content unchanged).
/// Wired into the note-CRUD move hook in §51 Phase 2.
#[allow(dead_code)]
pub fn rename_path(sidecar: &Path, old: &str, new: &str) -> io::Result<()> {
    if !sidecar.exists() {
        return Ok(());
    }
    let conn = open_sidecar(sidecar)?;
    conn.execute(
        "UPDATE OR REPLACE chunks SET path = ? WHERE path = ?",
        params![new, old],
    )
    .map_err(rusqlite_to_io)?;
    let old_prefix = format!("{}/", old.trim_end_matches('/'));
    let new_prefix = format!("{}/", new.trim_end_matches('/'));
    conn.execute(
        "UPDATE OR REPLACE chunks SET path = ? || substr(path, ?) WHERE path LIKE ?",
        params![new_prefix, old_prefix.len() as i64 + 1, format!("{}%", old_prefix)],
    )
    .map_err(rusqlite_to_io)?;
    Ok(())
}

/// Delete every chunk (start of a full reindex).
pub fn clear(sidecar: &Path) -> io::Result<()> {
    let conn = open_sidecar(sidecar)?;
    conn.execute("DELETE FROM chunks", []).map_err(rusqlite_to_io)?;
    Ok(())
}

/// Stamp the last full-reindex time (epoch secs).
pub fn set_last_reindex(sidecar: &Path, epoch_secs: i64) -> io::Result<()> {
    let conn = open_sidecar(sidecar)?;
    set_meta(&conn, "last_reindex", &epoch_secs.to_string())
}

/// Load every stored chunk with its unpacked vector (for a flat cosine scan).
pub fn load_all(sidecar: &Path) -> io::Result<Vec<StoredChunk>> {
    if !sidecar.exists() {
        return Ok(Vec::new());
    }
    let conn = open_sidecar(sidecar)?;
    let mut stmt = conn
        .prepare("SELECT id, path, chunk_index, chunk_text, embedding FROM chunks")
        .map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map([], |row| {
            let embedding: Vec<u8> = row.get(4)?;
            Ok(StoredChunk {
                id: row.get(0)?,
                path: row.get(1)?,
                chunk_index: row.get::<_, i64>(2)? as usize,
                text: row.get(3)?,
                embedding: unpack_f32(&embedding),
            })
        })
        .map_err(rusqlite_to_io)?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(rusqlite_to_io)?);
    }
    Ok(out)
}

/// Count + metadata snapshot. Never errors on a missing file (returns zeros).
pub fn status(sidecar: &Path) -> io::Result<IndexStatus> {
    if !sidecar.exists() {
        return Ok(IndexStatus::default());
    }
    let conn = open_sidecar(sidecar)?;
    let indexed_chunks: i64 = conn
        .query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get(0))
        .map_err(rusqlite_to_io)?;
    let indexed_notes: i64 = conn
        .query_row("SELECT COUNT(DISTINCT path) FROM chunks", [], |r| r.get(0))
        .map_err(rusqlite_to_io)?;
    Ok(IndexStatus {
        indexed_chunks,
        indexed_notes,
        model: get_meta(&conn, "embedding_model"),
        dim: get_meta(&conn, "embedding_dim").and_then(|s| s.parse().ok()),
        last_reindex: get_meta(&conn, "last_reindex").and_then(|s| s.parse().ok()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(i: usize, text: &str, v: Vec<f32>) -> EmbeddedChunk {
        EmbeddedChunk { chunk_index: i, text: text.into(), embedding: v }
    }

    #[test]
    fn replace_note_round_trips_and_replaces() {
        let dir = tempfile::tempdir().unwrap();
        let s = sidecar_path_for_root(dir.path());
        replace_note(&s, "a.md", &[chunk(0, "hi", vec![1.0, 0.0]), chunk(1, "yo", vec![0.0, 1.0])], 10).unwrap();
        assert_eq!(status(&s).unwrap().indexed_chunks, 2);
        let all = load_all(&s).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].embedding, vec![1.0, 0.0]);
        // Re-save with fewer chunks → old rows gone.
        replace_note(&s, "a.md", &[chunk(0, "hi", vec![1.0, 1.0])], 20).unwrap();
        assert_eq!(status(&s).unwrap().indexed_chunks, 1);
    }

    #[test]
    fn remove_and_rename() {
        let dir = tempfile::tempdir().unwrap();
        let s = sidecar_path_for_root(dir.path());
        replace_note(&s, "old/a.md", &[chunk(0, "x", vec![1.0])], 1).unwrap();
        rename_path(&s, "old", "new").unwrap();
        assert_eq!(load_all(&s).unwrap()[0].path, "new/a.md");
        remove_prefix(&s, "new").unwrap();
        assert_eq!(status(&s).unwrap().indexed_chunks, 0);
    }

    #[test]
    fn model_and_status_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let s = sidecar_path_for_root(dir.path());
        replace_note(&s, "a.md", &[chunk(0, "x", vec![1.0, 2.0, 3.0])], 1).unwrap();
        set_model(&s, "nomic-embed-text", 3).unwrap();
        set_last_reindex(&s, 12345).unwrap();
        let st = status(&s).unwrap();
        assert_eq!(st.model.as_deref(), Some("nomic-embed-text"));
        assert_eq!(st.dim, Some(3));
        assert_eq!(st.last_reindex, Some(12345));
        assert_eq!(st.indexed_notes, 1);
        assert_eq!(indexed_model(&s).as_deref(), Some("nomic-embed-text"));
    }

    #[test]
    fn status_on_missing_file_is_zero() {
        let dir = tempfile::tempdir().unwrap();
        let s = sidecar_path_for_root(dir.path());
        let st = status(&s).unwrap();
        assert_eq!(st.indexed_chunks, 0);
        assert!(st.model.is_none());
    }
}

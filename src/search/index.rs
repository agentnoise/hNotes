use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::extractor::content_for_search;
use crate::storage::helpers::prefix_path_for_index;
use crate::tags::index::path_to_title;
use tantivy::collector::TopDocs;
use tantivy::query::QueryParser;
use tantivy::schema::*;
use tantivy::snippet::SnippetGenerator;
use tantivy::{doc, Index, IndexWriter, TantivyDocument};

pub struct SearchIndex {
    index: Index,
    writer: std::sync::Mutex<IndexWriter>,
    fields: SchemaFields,
    /// True if `with_persistence_dir` found a non-empty existing index on
    /// disk at construction time. Callers use this to skip the workspace
    /// re-scan on startup.
    loaded_from_disk: bool,
}

struct SchemaFields {
    path: Field,
    title: Field,
    content: Field,
    tags: Field,
    modified: Field,
}

#[derive(Debug, serde::Serialize, Clone)]
pub struct SearchResult {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub score: f32,
}

/// Builds the schema this crate uses. Kept in one place so the in-RAM
/// and on-disk constructors agree on field definitions.
fn build_schema() -> (Schema, SchemaFields) {
    let mut schema_builder = Schema::builder();
    let path = schema_builder.add_text_field("path", STRING | STORED);
    let title = schema_builder.add_text_field("title", TEXT | STORED);
    let content = schema_builder.add_text_field("content", TEXT | STORED);
    let tags = schema_builder.add_text_field("tags", TEXT | STORED);
    let modified = schema_builder.add_i64_field("modified", STORED | INDEXED);
    let schema = schema_builder.build();
    (
        schema,
        SchemaFields {
            path,
            title,
            content,
            tags,
            modified,
        },
    )
}

impl SearchIndex {
    pub fn new() -> Self {
        let (schema, fields) = build_schema();
        let index = Index::create_in_ram(schema);
        let writer = index
            .writer_with_num_threads(1, 15_000_000)
            .expect("Failed to create tantivy index writer");

        SearchIndex {
            index,
            writer: std::sync::Mutex::new(writer),
            fields,
            loaded_from_disk: false,
        }
    }

    /// Opens or creates an on-disk Tantivy index at `dir`. If an existing
    /// index is found with a compatible schema, it is reused (and any
    /// previously-indexed documents are immediately searchable, skipping
    /// the workspace re-scan on startup).
    ///
    /// Disk failures (corrupt index, schema drift, IO errors) fall back to
    /// recreating the directory from scratch — we never block startup on
    /// search-index issues.
    pub fn with_persistence_dir(dir: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&dir)?;
        let (schema, fields) = build_schema();
        let mmap_dir = tantivy::directory::MmapDirectory::open(&dir)
            .map_err(|e| io::Error::other(format!("Failed to open mmap dir: {e}")))?;

        // Try to open existing; on any failure (including schema mismatch),
        // wipe and recreate.
        let (index, loaded_from_disk) = match Index::exists(&mmap_dir) {
            Ok(true) => match Index::open(mmap_dir) {
                Ok(idx) => {
                    if idx.schema() == schema {
                        let has_docs = idx
                            .reader()
                            .map(|r| r.searcher().num_docs() > 0)
                            .unwrap_or(false);
                        (idx, has_docs)
                    } else {
                        tracing::warn!(
                            path = %dir.display(),
                            "Search index schema mismatch; recreating"
                        );
                        recreate_on_disk(&dir, schema)?
                    }
                }
                Err(e) => {
                    tracing::warn!(
                        path = %dir.display(),
                        error = %e,
                        "Failed to open existing search index; recreating"
                    );
                    recreate_on_disk(&dir, schema)?
                }
            },
            _ => {
                let mmap_dir = tantivy::directory::MmapDirectory::open(&dir)
                    .map_err(|e| io::Error::other(format!("Failed to open mmap dir: {e}")))?;
                (
                    Index::create(mmap_dir, schema, tantivy::IndexSettings::default())
                        .map_err(|e| io::Error::other(format!("Failed to create index: {e}")))?,
                    false,
                )
            }
        };

        let writer = index
            .writer_with_num_threads(1, 15_000_000)
            .map_err(|e| io::Error::other(format!("Failed to create writer: {e}")))?;

        Ok(SearchIndex {
            index,
            writer: std::sync::Mutex::new(writer),
            fields,
            loaded_from_disk,
        })
    }

    /// Whether a non-empty index was loaded from disk at construction.
    pub fn loaded_from_disk(&self) -> bool {
        self.loaded_from_disk
    }

    pub fn build_from_workspace_roots(&self, workspace_roots: &[(bool, &Path)]) -> io::Result<()> {
        {
            let mut writer = self.writer.lock().unwrap();
            writer
                .delete_all_documents()
                .expect("Failed to clear search index");
            writer.commit().expect("Failed to commit index clear");
        }

        for (is_absolute, root) in workspace_roots {
            if !root.exists() {
                continue;
            }
            // Canonicalize the root before walking so that strip_prefix works
            // correctly when the root is a relative path (e.g., "./data").
            let canonical_root = crate::storage::path_util::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
            let contents = collect_md_contents_for_search(&canonical_root, &canonical_root)?;
            for (relative_path, content, modified) in contents {
                let indexed_path = if *is_absolute {
                    prefix_path_for_index(root, &relative_path)
                } else {
                    relative_path.clone()
                };
                self.add_document(&indexed_path, &content, modified);
            }
        }
        {
            let mut writer = self.writer.lock().unwrap();
            writer
                .commit()
                .expect("Failed to commit search index build");
        }

        Ok(())
    }

    pub fn update_note(&self, relative_path: &str, content: &str) {
        let mut writer = self.writer.lock().unwrap();
        let term = tantivy::Term::from_field_text(self.fields.path, relative_path);
        writer.delete_term(term);
        let modified_epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        self.add_doc(&mut writer, relative_path, content, modified_epoch);
        writer
            .commit()
            .expect("Failed to commit search index update");
    }

    /// [`Self::update_note`] for many notes (`(key, content, modified)`,
    /// `modified` in seconds since 1970), with one commit.
    pub fn update_notes(&self, notes: &[(String, String, i64)]) {
        if notes.is_empty() {
            return;
        }
        let mut writer = self.writer.lock().unwrap();
        for (key, content, modified) in notes {
            writer.delete_term(tantivy::Term::from_field_text(self.fields.path, key));
            self.add_doc(&mut writer, key, content, *modified);
        }
        writer.commit().expect("Failed to commit search index update");
    }

    /// [`Self::remove_path`] for many keys, with one commit.
    pub fn remove_paths(&self, keys: &[String]) {
        if keys.is_empty() {
            return;
        }
        let mut writer = self.writer.lock().unwrap();
        for key in keys {
            writer.delete_term(tantivy::Term::from_field_text(self.fields.path, key));
        }
        writer.commit().expect("Failed to commit search index removal");
    }

    /// Every note key in the index.
    pub fn paths(&self) -> Vec<String> {
        let Ok(reader) = self.index.reader() else { return Vec::new() };
        let searcher = reader.searcher();
        let mut out = Vec::new();
        for segment_reader in searcher.segment_readers() {
            let Ok(store_reader) = segment_reader.get_store_reader(50) else { continue };
            let alive = segment_reader.alive_bitset();
            for doc_id in 0..segment_reader.max_doc() {
                if alive.is_some_and(|a| !a.is_alive(doc_id)) {
                    continue;
                }
                if let Ok(doc) = store_reader.get::<TantivyDocument>(doc_id) {
                    if let Some(OwnedValue::Str(p)) = doc.get_first(self.fields.path) {
                        out.push(p.clone());
                    }
                }
            }
        }
        out
    }

    pub fn remove_path(&self, relative_path: &str) {
        let mut writer = self.writer.lock().unwrap();
        let term = tantivy::Term::from_field_text(self.fields.path, relative_path);
        writer.delete_term(term);
        writer
            .commit()
            .expect("Failed to commit search index removal");
    }

    pub fn remove_prefix(&self, dir_prefix: &str) {
        let prefix_with_slash = format!("{}/", dir_prefix);
        let searcher = self.index.reader().unwrap().searcher();

        let mut paths_to_remove: Vec<String> = Vec::new();
        for segment_reader in searcher.segment_readers() {
            let store_reader = segment_reader
                .get_store_reader(50)
                .expect("Failed to get store reader");
            for doc_id in 0..segment_reader.num_docs() {
                if let Ok(doc) = store_reader.get::<TantivyDocument>(doc_id) {
                    if let Some(OwnedValue::Str(path_str)) = doc.get_first(self.fields.path) {
                        if path_str == dir_prefix || path_str.starts_with(&prefix_with_slash) {
                            paths_to_remove.push(path_str.clone());
                        }
                    }
                }
            }
        }

        {
            let mut writer = self.writer.lock().unwrap();
            for path in &paths_to_remove {
                let term = tantivy::Term::from_field_text(self.fields.path, path);
                writer.delete_term(term);
            }

            if !paths_to_remove.is_empty() {
                writer.commit().expect("Failed to commit prefix removal");
            }
        }
    }

    /// Shared document-add logic. Called with a held writer lock.
    fn add_document(&self, relative_path: &str, content: &str, modified: i64) {
        let mut writer = self.writer.lock().unwrap();
        self.add_doc(&mut writer, relative_path, content, modified);
    }

    /// Internal helper that takes an already-locked writer.
    fn add_doc(&self, writer: &mut IndexWriter, relative_path: &str, content: &str, modified: i64) {
        let search_content = content_for_search(content);
        let title = path_to_title(relative_path);
        let tags_str = search_content.tags.join(", ");

        let tantivy_doc = doc!(
            self.fields.path => relative_path,
            self.fields.title => title.as_str(),
            self.fields.content => search_content.body.as_str(),
            self.fields.tags => tags_str.as_str(),
            self.fields.modified => modified,
        );
        writer
            .add_document(tantivy_doc)
            .expect("Failed to add document to search index");
    }

    pub fn search(
        &self,
        query: &str,
        root_prefix: Option<&str>,
        limit: usize,
    ) -> Vec<SearchResult> {
        let reader = match self.index.reader() {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        let searcher = reader.searcher();

        let query_parser = QueryParser::for_index(
            &self.index,
            vec![self.fields.title, self.fields.content, self.fields.tags],
        );

        let parsed = match query_parser.parse_query(query) {
            Ok(q) => q,
            Err(_) => return Vec::new(),
        };

        let top_docs = match searcher.search(&parsed, &TopDocs::with_limit(limit)) {
            Ok(docs) => docs,
            Err(_) => return Vec::new(),
        };

        let snippet_generator = SnippetGenerator::create(&searcher, &*parsed, self.fields.content);
        let mut snippet_generator = match snippet_generator {
            Ok(gen) => gen,
            Err(_) => return Vec::new(),
        };
        snippet_generator.set_max_num_chars(200);

        let mut results = Vec::new();
        for (score, doc_address) in top_docs {
            let doc: TantivyDocument = match searcher.doc(doc_address) {
                Ok(d) => d,
                Err(_) => continue,
            };

            let path = match doc.get_first(self.fields.path).and_then(|v| match v {
                OwnedValue::Str(s) => Some(s.clone()),
                _ => None,
            }) {
                Some(p) => p,
                None => continue,
            };

            if let Some(prefix) = root_prefix {
                if !path.starts_with(prefix) && path != prefix {
                    continue;
                }
            }

            let title = doc
                .get_first(self.fields.title)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default();

            let mut snippet = snippet_generator.snippet_from_doc(&doc);
            snippet.set_snippet_prefix_postfix("<mark>", "</mark>");
            let snippet_html = snippet.to_html();

            let snippet_text = if snippet_html.is_empty() {
                let content_text = doc
                    .get_first(self.fields.content)
                    .and_then(|v| match v {
                        OwnedValue::Str(s) => Some(s.as_str()),
                        _ => None,
                    })
                    .unwrap_or("");
                let max_len = 200;
                if content_text.len() > max_len {
                    let end = content_text
                        .char_indices()
                        .take_while(|(i, _)| *i < max_len)
                        .last()
                        .map(|(i, c)| i + c.len_utf8())
                        .unwrap_or(max_len);
                    content_text[..end].to_string()
                } else {
                    content_text.to_string()
                }
            } else {
                snippet_html
            };

            results.push(SearchResult {
                path,
                title,
                snippet: snippet_text,
                score,
            });
        }

        results
    }

    pub fn len(&self) -> usize {
        self.index
            .reader()
            .map(|r| r.searcher().num_docs() as usize)
            .unwrap_or(0)
    }
}

/// Removes everything in `dir`, recreates it, and builds a fresh Tantivy
/// index there. Used when the on-disk index is corrupt or has the wrong
/// schema. Returns the new index and a `loaded_from_disk: false` marker.
fn recreate_on_disk(dir: &Path, schema: Schema) -> io::Result<(Index, bool)> {
    if dir.exists() {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let p = entry.path();
            if p.is_dir() {
                fs::remove_dir_all(&p)?;
            } else {
                fs::remove_file(&p)?;
            }
        }
    }
    let mmap_dir = tantivy::directory::MmapDirectory::open(dir)
        .map_err(|e| io::Error::other(format!("Failed to reopen mmap dir: {e}")))?;
    let index = Index::create(mmap_dir, schema, tantivy::IndexSettings::default())
        .map_err(|e| io::Error::other(format!("Failed to recreate index: {e}")))?;
    Ok((index, false))
}

fn collect_md_contents_for_search(
    dir_path: &Path,
    root_dir: &Path,
) -> io::Result<Vec<(String, String, i64)>> {
    let mut results = Vec::new();
    crate::storage::helpers::walk_md_files(dir_path, root_dir, |path, relative, metadata| {
        let relative_path = crate::storage::path_util::to_slash(relative);
        let modified = metadata
            .and_then(|m| m.modified().ok())
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        match fs::read_to_string(path) {
            Ok(content) => {
                results.push((relative_path, content, modified));
            }
            Err(e) => {
                tracing::warn!(
                    path = %path.display(),
                    error = %e,
                    "Failed to read markdown file for search indexing"
                );
            }
        }
    })?;
    Ok(results)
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
    fn test_search_index_new() {
        let index = SearchIndex::new();
        assert_eq!(index.len(), 0);
    }

    #[test]
    fn test_search_index_build_from_dir() {
        let dir = create_test_dir();
        write_file(
            dir.path(),
            "note1.md",
            "---\ntags: [rust]\n---\nRust programming language",
        );
        write_file(
            dir.path(),
            "note2.md",
            "---\ntags: [python]\n---\nPython scripting language",
        );

        let index = SearchIndex::new();
        index
            .build_from_workspace_roots(&[(false, dir.path())])
            .unwrap();
        assert_eq!(index.len(), 2);
    }

    #[test]
    fn test_search_index_update_note() {
        let index = SearchIndex::new();
        index.update_note("test.md", "This is a test note about search");
        assert_eq!(index.len(), 1);

        let results = index.search("test", None, 10);
        assert!(!results.is_empty());
        assert_eq!(results[0].path, "test.md");
    }

    #[test]
    fn test_search_index_remove_path() {
        let index = SearchIndex::new();
        index.update_note("test.md", "This is a test note about search");
        assert_eq!(index.len(), 1);

        index.remove_path("test.md");
        assert_eq!(index.len(), 0);

        let results = index.search("test", None, 10);
        assert!(results.is_empty());
    }

    #[test]
    fn test_search_index_update_replaces() {
        let index = SearchIndex::new();
        index.update_note("note.md", "This is about rust programming");
        index.update_note("note.md", "This is about python scripting");

        let results = index.search("python", None, 10);
        assert!(!results.is_empty());
        assert_eq!(results[0].path, "note.md");

        let old_results = index.search("rust", None, 10);
        let old_found = old_results.iter().any(|r| r.path == "note.md");
        assert!(
            !old_found,
            "Old content should not appear for removed terms"
        );
    }

    #[test]
    fn test_search_returns_title() {
        let index = SearchIndex::new();
        index.update_note("my_cool_note.md", "Some content here");

        let results = index.search("content", None, 10);
        assert!(!results.is_empty());
        assert_eq!(results[0].title, "my cool note");
    }

    #[test]
    fn test_search_snippet_highlighting() {
        let index = SearchIndex::new();
        index.update_note(
            "test.md",
            "This is a test note about full text search capabilities",
        );

        let results = index.search("search", None, 10);
        assert!(!results.is_empty());
        assert!(results[0].snippet.contains("<mark>"));
    }

    #[test]
    fn test_search_empty_results() {
        let index = SearchIndex::new();
        index.update_note("test.md", "Some content without the target term");

        let results = index.search("quantum", None, 10);
        assert!(results.is_empty());
    }

    #[test]
    fn test_search_workspace_scoping() {
        let index = SearchIndex::new();
        index.update_note("/Docs/notes/rust.md", "Rust programming guide");
        index.update_note("/Docs/notes/python.md", "Python scripting guide");
        index.update_note("/Other/notes/rust.md", "Rust advanced topics");

        let results = index.search("rust", Some("/Docs/"), 10);
        assert_eq!(results.len(), 1);
        assert!(results[0].path.starts_with("/Docs/"));
    }

    #[test]
    fn test_search_tags_field() {
        let index = SearchIndex::new();
        index.update_note(
            "note.md",
            "---\ntags: [rust, programming]\n---\nA note about coding",
        );

        let results = index.search("rust", None, 10);
        assert!(!results.is_empty());
    }

    #[test]
    fn test_search_limit() {
        let index = SearchIndex::new();
        for i in 0..20 {
            index.update_note(
                &format!("note{}.md", i),
                &format!("This note is about search testing number {}", i),
            );
        }

        let results = index.search("search", None, 5);
        assert!(results.len() <= 5);
    }

    // ----- Disk persistence -----

    #[test]
    fn test_with_persistence_dir_creates_when_missing() {
        let dir = create_test_dir();
        let target = dir.path().join("search");
        let idx = SearchIndex::with_persistence_dir(target.clone()).unwrap();
        assert!(!idx.loaded_from_disk());
        assert_eq!(idx.len(), 0);
        assert!(target.is_dir());
    }

    #[test]
    fn test_with_persistence_dir_reuses_existing_data() {
        let dir = create_test_dir();
        let target = dir.path().join("search");

        {
            let idx = SearchIndex::with_persistence_dir(target.clone()).unwrap();
            idx.update_note("a.md", "rust programming language");
            idx.update_note("b.md", "python scripting");
        }

        let reopened = SearchIndex::with_persistence_dir(target).unwrap();
        assert!(reopened.loaded_from_disk());
        assert_eq!(reopened.len(), 2);

        let results = reopened.search("rust", None, 10);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].path, "a.md");
    }

    #[test]
    fn test_with_persistence_dir_remove_path_persists() {
        let dir = create_test_dir();
        let target = dir.path().join("search");

        {
            let idx = SearchIndex::with_persistence_dir(target.clone()).unwrap();
            idx.update_note("a.md", "alpha");
            idx.update_note("b.md", "beta");
            idx.remove_path("a.md");
        }

        let reopened = SearchIndex::with_persistence_dir(target).unwrap();
        assert_eq!(reopened.len(), 1);
        assert_eq!(reopened.search("beta", None, 10).len(), 1);
        assert_eq!(reopened.search("alpha", None, 10).len(), 0);
    }

    #[test]
    fn test_with_persistence_dir_recreates_on_corrupt_data() {
        let dir = create_test_dir();
        let target = dir.path().join("search");
        fs::create_dir_all(&target).unwrap();
        // Drop a junk file that mimics a Tantivy meta.json but is unparseable.
        fs::write(target.join("meta.json"), "{not valid json}").unwrap();

        let idx = SearchIndex::with_persistence_dir(target.clone()).unwrap();
        // Should not error out, just rebuild empty.
        assert_eq!(idx.len(), 0);
        assert!(!idx.loaded_from_disk());

        // And should be functional after recreation.
        idx.update_note("a.md", "hello world");
        assert_eq!(idx.len(), 1);
    }

    #[test]
    fn test_with_persistence_dir_build_from_workspace_roots_persists() {
        let workspace = create_test_dir();
        write_file(
            workspace.path(),
            "x.md",
            "---\ntags: [rust]\n---\nRust programming",
        );
        write_file(
            workspace.path(),
            "y.md",
            "---\ntags: [python]\n---\nPython basics",
        );

        let disk = create_test_dir();
        let target = disk.path().join("search");

        {
            let idx = SearchIndex::with_persistence_dir(target.clone()).unwrap();
            idx.build_from_workspace_roots(&[(false, workspace.path())])
                .unwrap();
        }

        let reopened = SearchIndex::with_persistence_dir(target).unwrap();
        assert!(reopened.loaded_from_disk());
        assert_eq!(reopened.len(), 2);
        assert!(!reopened.search("rust", None, 10).is_empty());
    }

    #[test]
    fn test_with_persistence_dir_empty_existing_starts_not_loaded() {
        let dir = create_test_dir();
        let target = dir.path().join("search");

        // First open creates an empty on-disk index, then is dropped so the
        // Tantivy writer lockfile is released. Second open finds the existing
        // dir but should report loaded_from_disk == false because num_docs == 0.
        {
            let _first = SearchIndex::with_persistence_dir(target.clone()).unwrap();
        }
        let second = SearchIndex::with_persistence_dir(target).unwrap();
        assert!(!second.loaded_from_disk());
        assert_eq!(second.len(), 0);
    }
}

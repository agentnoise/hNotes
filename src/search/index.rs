use std::fs;
use std::io;
use std::path::Path;

use super::extractor::content_for_search;
use crate::tags::index::path_to_title;
use tantivy::collector::TopDocs;
use tantivy::query::QueryParser;
use tantivy::schema::*;
use tantivy::snippet::SnippetGenerator;
use tantivy::{doc, Index, IndexWriter, TantivyDocument};

#[allow(dead_code)]
pub struct SearchIndex {
    index: Index,
    writer: IndexWriter,
    schema: Schema,
    fields: SchemaFields,
}

struct SchemaFields {
    path: Field,
    title: Field,
    content: Field,
    tags: Field,
    modified: Field,
}

#[derive(Debug, serde::Serialize, Clone)]
#[allow(dead_code)]
pub struct SearchResult {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub score: f32,
}

#[allow(dead_code)]
impl SearchIndex {
    pub fn new() -> Self {
        let mut schema_builder = Schema::builder();
        let path = schema_builder.add_text_field("path", STRING | STORED);
        let title = schema_builder.add_text_field("title", TEXT | STORED);
        let content = schema_builder.add_text_field("content", TEXT | STORED);
        let tags = schema_builder.add_text_field("tags", TEXT | STORED);
        let modified = schema_builder.add_i64_field("modified", STORED | INDEXED);
        let schema = schema_builder.build();

        let fields = SchemaFields {
            path,
            title,
            content,
            tags,
            modified,
        };

        let index = Index::create_in_ram(schema.clone());
        let writer = index
            .writer_with_num_threads(1, 15_000_000)
            .expect("Failed to create tantivy index writer");

        SearchIndex {
            index,
            writer,
            schema,
            fields,
        }
    }

    pub fn build_from_workspace_roots(
        &mut self,
        workspace_roots: &[(bool, &Path)],
    ) -> io::Result<()> {
        self.writer
            .delete_all_documents()
            .expect("Failed to clear search index");
        self.writer.commit().expect("Failed to commit index clear");

        for (is_absolute, root) in workspace_roots {
            if !root.exists() {
                continue;
            }
            let contents = collect_md_contents_for_search(root, root)?;
            for (relative_path, content, modified) in contents {
                let indexed_path = if *is_absolute {
                    let root_str = root.to_string_lossy();
                    if root_str.ends_with('/') {
                        format!("{}{}", root_str, relative_path)
                    } else {
                        format!("{}/{}", root_str, relative_path)
                    }
                } else {
                    relative_path.clone()
                };
                self.add_document(&indexed_path, &content, modified);
            }
        }
        self.writer
            .commit()
            .expect("Failed to commit search index build");

        Ok(())
    }

    #[allow(dead_code)]
    pub fn build_from_dir(&mut self, data_dir: &Path) -> io::Result<()> {
        self.writer
            .delete_all_documents()
            .expect("Failed to clear search index");
        self.writer.commit().expect("Failed to commit index clear");

        let contents = collect_md_contents_for_search(data_dir, data_dir)?;
        for (relative_path, content, modified) in contents {
            self.add_document(&relative_path, &content, modified);
        }
        self.writer
            .commit()
            .expect("Failed to commit search index build");

        Ok(())
    }

    pub fn update_note(&mut self, relative_path: &str, content: &str) {
        let term = tantivy::Term::from_field_text(self.fields.path, relative_path);
        self.writer.delete_term(term);
        let modified_epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        self.add_document(relative_path, content, modified_epoch);
        self.writer
            .commit()
            .expect("Failed to commit search index update");
    }

    #[allow(dead_code)]
    pub fn update_note_with_modified(&mut self, relative_path: &str, content: &str, modified: i64) {
        let term = tantivy::Term::from_field_text(self.fields.path, relative_path);
        self.writer.delete_term(term);
        self.add_document(relative_path, content, modified);
        self.writer
            .commit()
            .expect("Failed to commit search index update");
    }

    pub fn remove_path(&mut self, relative_path: &str) {
        let term = tantivy::Term::from_field_text(self.fields.path, relative_path);
        self.writer.delete_term(term);
        self.writer
            .commit()
            .expect("Failed to commit search index removal");
    }

    pub fn remove_prefix(&mut self, dir_prefix: &str) {
        let prefix_with_slash = format!("{}/", dir_prefix);
        let reader = self
            .index
            .reader()
            .expect("Failed to get index reader for prefix removal");
        let searcher = reader.searcher();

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

        for path in &paths_to_remove {
            let term = tantivy::Term::from_field_text(self.fields.path, path);
            self.writer.delete_term(term);
        }

        if !paths_to_remove.is_empty() {
            self.writer
                .commit()
                .expect("Failed to commit prefix removal");
        }
    }

    fn add_document(&mut self, path: &str, content: &str, modified: i64) {
        let search_content = content_for_search(content);
        let title = path_to_title(path);
        let tags_str = search_content.tags.join(", ");

        let tantivy_doc = doc!(
            self.fields.path => path,
            self.fields.title => title.as_str(),
            self.fields.content => search_content.body.as_str(),
            self.fields.tags => tags_str.as_str(),
            self.fields.modified => modified,
        );
        self.writer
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

fn collect_md_contents_for_search(
    dir_path: &Path,
    root_dir: &Path,
) -> io::Result<Vec<(String, String, i64)>> {
    let mut results = Vec::new();
    walk_dir_for_search(dir_path, root_dir, &mut results)?;
    Ok(results)
}

fn walk_dir_for_search(
    current_dir: &Path,
    root_dir: &Path,
    results: &mut Vec<(String, String, i64)>,
) -> io::Result<()> {
    let entries = fs::read_dir(current_dir)?;
    for entry in entries {
        let entry = entry?;
        let path = entry.path();

        if let Some(name) = path.file_name() {
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
        }

        if path.is_dir() {
            walk_dir_for_search(&path, root_dir, results)?;
        } else if path.extension().and_then(|s| s.to_str()) == Some("md") {
            if let Ok(relative) = path.strip_prefix(root_dir) {
                let relative_path = relative.to_string_lossy().into_owned();
                let modified = fs::metadata(&path)
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);

                match fs::read_to_string(&path) {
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
            }
        }
    }
    Ok(())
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

        let mut index = SearchIndex::new();
        index.build_from_dir(dir.path()).unwrap();
        assert_eq!(index.len(), 2);
    }

    #[test]
    fn test_search_index_update_note() {
        let mut index = SearchIndex::new();
        index.update_note("test.md", "This is a test note about search");
        assert_eq!(index.len(), 1);

        let results = index.search("test", None, 10);
        assert!(!results.is_empty());
        assert_eq!(results[0].path, "test.md");
    }

    #[test]
    fn test_search_index_remove_path() {
        let mut index = SearchIndex::new();
        index.update_note("test.md", "This is a test note about search");
        assert_eq!(index.len(), 1);

        index.remove_path("test.md");
        assert_eq!(index.len(), 0);

        let results = index.search("test", None, 10);
        assert!(results.is_empty());
    }

    #[test]
    fn test_search_index_update_replaces() {
        let mut index = SearchIndex::new();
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
        let mut index = SearchIndex::new();
        index.update_note("my_cool_note.md", "Some content here");

        let results = index.search("content", None, 10);
        assert!(!results.is_empty());
        assert_eq!(results[0].title, "my cool note");
    }

    #[test]
    fn test_search_snippet_highlighting() {
        let mut index = SearchIndex::new();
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
        let mut index = SearchIndex::new();
        index.update_note("test.md", "Some content without the target term");

        let results = index.search("quantum", None, 10);
        assert!(results.is_empty());
    }

    #[test]
    fn test_search_workspace_scoping() {
        let mut index = SearchIndex::new();
        index.update_note("/Docs/notes/rust.md", "Rust programming guide");
        index.update_note("/Docs/notes/python.md", "Python scripting guide");
        index.update_note("/Other/notes/rust.md", "Rust advanced topics");

        let results = index.search("rust", Some("/Docs/"), 10);
        assert_eq!(results.len(), 1);
        assert!(results[0].path.starts_with("/Docs/"));
    }

    #[test]
    fn test_search_tags_field() {
        let mut index = SearchIndex::new();
        index.update_note(
            "note.md",
            "---\ntags: [rust, programming]\n---\nA note about coding",
        );

        let results = index.search("rust", None, 10);
        assert!(!results.is_empty());
    }

    #[test]
    fn test_search_limit() {
        let mut index = SearchIndex::new();
        for i in 0..20 {
            index.update_note(
                &format!("note{}.md", i),
                &format!("This note is about search testing number {}", i),
            );
        }

        let results = index.search("search", None, 5);
        assert!(results.len() <= 5);
    }
}

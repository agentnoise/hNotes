//! §77 Sources: what you read, watch or study, kept in one `Sources`
//! database beside your reading notes.
//!
//! The database (`<folder>/sources.hnotesdb`, `folder` being Today's reading
//! folder) is the record: Title, Note (a link to the source's note), Type,
//! Author, Status (To read / Reading / Read), Started, Finished, Link, Rating.
//! Each source's note, made from the "Source" note template, holds only the
//! reading notes. The statuses avoid "Done", so the database is never taken
//! for a task database (its unread books would show as open tasks).

use std::collections::HashSet;
use std::io;
use std::ops::ControlFlow;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::databases::{generate_id, ColumnDef, ColumnType, HnotesDatabase, COL_ID_PREFIX};
use crate::storage::path_util::PathUtil;

/// The database's name; its file is `sources.hnotesdb`.
pub const DB_NAME: &str = "Sources";
pub const STATUSES: [&str; 3] = ["To read", "Reading", "Read"];
pub const TYPES: [&str; 6] = ["Book", "Article", "Video", "Course", "Paper", "Podcast"];
/// The note template a new source's note is made from.
pub const TEMPLATE_NAME: &str = "Source";
const DEFAULT_TEMPLATE: &str = "> [!summary] What it's about\n> \n\n## Notes\n\n";

fn bad(msg: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, msg.into())
}

/// One row of the Sources database.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Source {
    pub row_id: String,
    pub title: String,
    /// The source's note, workspace-relative (empty when the row has none).
    pub note: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub author: String,
    pub status: String,
    pub started: String,
    pub finished: String,
    pub link: String,
    pub rating: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct SourcesList {
    /// The database, when there is one.
    pub db_path: Option<String>,
    pub sources: Vec<Source>,
}

#[derive(Debug, Deserialize)]
pub struct NewSource {
    pub title: String,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub link: String,
    #[serde(default)]
    pub status: String,
}

/// A note that could be added to Sources, with the status its folder suggests.
#[derive(Debug, Serialize, PartialEq)]
pub struct Candidate {
    pub path: String,
    pub title: String,
    pub status: String,
}

fn columns() -> Vec<ColumnDef> {
    let col = |name: &str, column_type: ColumnType, options: &[&str]| ColumnDef {
        id: generate_id(COL_ID_PREFIX),
        name: name.to_string(),
        column_type,
        options: options.iter().map(|o| o.to_string()).collect(),
    };
    vec![
        col("Title", ColumnType::Text, &[]),
        col("Note", ColumnType::NoteLink, &[]),
        col("Type", ColumnType::Select, &TYPES),
        col("Author", ColumnType::Text, &[]),
        col("Status", ColumnType::Select, &STATUSES),
        col("Started", ColumnType::Date, &[]),
        col("Finished", ColumnType::Date, &[]),
        col("Link", ColumnType::Url, &[]),
        col("Rating", ColumnType::Number, &[]),
    ]
}

fn clean_folder(folder: &str) -> io::Result<String> {
    let f = folder.trim().trim_matches('/').to_string();
    if f.split('/').any(|s| s.starts_with('.') || s == "..") {
        return Err(bad("That folder can't be used"));
    }
    Ok(f)
}

fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() { name.to_string() } else { format!("{folder}/{name}") }
}

/// The Sources database in `folder`, if there is one (any letter case).
pub fn find_db(root: &Path, folder: &str) -> io::Result<Option<String>> {
    let folder = clean_folder(folder)?;
    let dir = if folder.is_empty() { root.to_path_buf() } else { PathUtil::sanitize_path(root, &folder)? };
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(None) };
    let want = format!("{}{}", DB_NAME.to_lowercase(), crate::databases::HNOTESDB_EXT);
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.eq_ignore_ascii_case(&want) && e.path().is_file() {
            return Ok(Some(join(&folder, &name)));
        }
    }
    Ok(None)
}

/// The Sources database in `folder`, created if missing. `true` = just made.
pub fn ensure_db(root: &Path, folder: &str) -> io::Result<(String, bool)> {
    if let Some(p) = find_db(root, folder)? {
        return Ok((p, false));
    }
    let folder = clean_folder(folder)?;
    let (_, path) = crate::databases::storage::create_database_with_columns(
        root,
        DB_NAME,
        (!folder.is_empty()).then_some(folder.as_str()),
        Some(columns()),
    )?;
    let ext = crate::databases::HNOTESDB_EXT;
    let path = if path.ends_with(ext) { path } else { format!("{path}{ext}") };
    Ok((path, true))
}

/// Column ids by name (case-insensitive).
struct Cols<'a>(&'a HnotesDatabase);

impl Cols<'_> {
    fn id(&self, name: &str) -> Option<&str> {
        self.0.schema.columns.iter().find(|c| c.name.trim().eq_ignore_ascii_case(name)).map(|c| c.id.as_str())
    }
    fn text(&self, fields: &Map<String, Value>, name: &str) -> String {
        match self.id(name).and_then(|id| fields.get(id)) {
            Some(Value::String(s)) => s.trim().to_string(),
            Some(Value::Number(n)) => n.to_string(),
            _ => String::new(),
        }
    }
    fn set(&self, fields: &mut Map<String, Value>, name: &str, value: Value) {
        if let Some(id) = self.id(name) {
            fields.insert(id.to_string(), value);
        }
    }
}

fn note_of(cols: &Cols, fields: &Map<String, Value>) -> String {
    let n = cols.text(fields, "Note");
    n.trim_start_matches("[[").trim_end_matches("]]").trim().to_string()
}

/// Every row of the Sources database in `folder` (none when it has none).
pub fn list(root: &Path, folder: &str) -> io::Result<SourcesList> {
    let Some(db_path) = find_db(root, folder)? else {
        return Ok(SourcesList { db_path: None, sources: vec![] });
    };
    let db = crate::databases::storage::get_database(root, &db_path)?;
    let cols = Cols(&db);
    let sources = db
        .rows
        .iter()
        .map(|r| {
            let f = &r.fields;
            let rating = cols.id("Rating").and_then(|id| f.get(id)).and_then(|v| match v {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => s.trim().parse().ok(),
                _ => None,
            });
            Source {
                row_id: r.id.clone(),
                title: cols.text(f, "Title"),
                note: note_of(&cols, f),
                kind: cols.text(f, "Type"),
                author: cols.text(f, "Author"),
                status: cols.text(f, "Status"),
                started: cols.text(f, "Started"),
                finished: cols.text(f, "Finished"),
                link: cols.text(f, "Link"),
                rating,
            }
        })
        .collect();
    Ok(SourcesList { db_path: Some(db_path), sources })
}

fn check_status(status: &str) -> io::Result<String> {
    let s = status.trim();
    if s.is_empty() {
        return Ok("Reading".into());
    }
    STATUSES
        .iter()
        .find(|o| o.eq_ignore_ascii_case(s))
        .map(|o| o.to_string())
        .ok_or_else(|| bad(format!("Status must be one of: {}", STATUSES.join(", "))))
}

/// The "Source" note template, creating the built-in one if the workspace
/// has none. Returns its path and whether it was just made.
pub fn ensure_template(root: &Path) -> io::Result<(String, bool)> {
    if let Some(t) = crate::templates::storage::list_templates(root)?
        .notes
        .into_iter()
        .find(|t| t.name.eq_ignore_ascii_case(TEMPLATE_NAME))
    {
        return Ok((t.path, false));
    }
    let rel = format!(
        "{}/{}/{}.md",
        crate::templates::TEMPLATES_DIR,
        crate::templates::NOTE_TEMPLATES_SUBDIR,
        TEMPLATE_NAME
    );
    let full = root.join(&rel);
    if let Some(dir) = full.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&full, DEFAULT_TEMPLATE)?;
    Ok((rel, true))
}

fn row_fields(db: &HnotesDatabase, title: &str, note: &str, status: &str) -> Map<String, Value> {
    let cols = Cols(db);
    let mut f = Map::new();
    cols.set(&mut f, "Title", json!(title));
    cols.set(&mut f, "Note", json!(note));
    cols.set(&mut f, "Status", json!(status));
    f
}

/// Make a source: its note (from the Source template) in `notes_folder`,
/// and a row in the Sources database in `folder`. Returns the note's and
/// the database's paths.
/// Returns the note's path, the database's path and the new row.
pub fn add(
    root: &Path,
    folder: &str,
    notes_folder: &str,
    new: &NewSource,
) -> io::Result<(String, String, crate::databases::DatabaseRow)> {
    let title = new.title.trim();
    if title.is_empty() {
        return Err(bad("Give the source a title"));
    }
    if title.contains(['/', '\\']) || title.starts_with('.') {
        return Err(bad("A title can't contain / or \\ or start with a dot"));
    }
    let status = check_status(&new.status)?;
    let kind = new.kind.trim();
    if !kind.is_empty() && !TYPES.iter().any(|t| t.eq_ignore_ascii_case(kind)) {
        return Err(bad(format!("Type must be one of: {}", TYPES.join(", "))));
    }
    let notes_folder = clean_folder(notes_folder)?;
    let (template, _) = ensure_template(root)?;
    let made = crate::templates::storage::instantiate_template(
        root,
        &template,
        title,
        (!notes_folder.is_empty()).then_some(notes_folder.as_str()),
    )?;
    let (db_path, _) = ensure_db(root, folder)?;
    let db = crate::databases::storage::get_database(root, &db_path)?;
    let cols = Cols(&db);
    let mut f = row_fields(&db, title, &made.path, &status);
    if let Some(t) = TYPES.iter().find(|t| t.eq_ignore_ascii_case(kind)) {
        cols.set(&mut f, "Type", json!(t));
    }
    if !new.author.trim().is_empty() {
        cols.set(&mut f, "Author", json!(new.author.trim()));
    }
    if !new.link.trim().is_empty() {
        cols.set(&mut f, "Link", json!(new.link.trim()));
    }
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    if status != "To read" {
        cols.set(&mut f, "Started", json!(today));
    }
    if status == "Read" {
        cols.set(&mut f, "Finished", json!(today));
    }
    let row = crate::databases::storage::create_row(root, &db_path, Some(f))?;
    Ok((made.path, db_path, row))
}

/// The status a note's folders suggest: `Completed` → Read, `Current` →
/// Reading, `To read` → To read; otherwise Reading.
pub fn status_from_folders(rel_dir: &str) -> &'static str {
    for seg in rel_dir.rsplit('/') {
        let s = seg.trim().to_lowercase();
        match s.as_str() {
            "completed" | "complete" | "finished" | "done" | "read" | "archive" | "archived" => return "Read",
            "current" | "reading" | "in progress" | "active" => return "Reading",
            "to read" | "to-read" | "queue" | "backlog" | "later" | "wishlist" | "want to read" => return "To read",
            _ => {}
        }
    }
    "Reading"
}

/// Notes in `notes_folder` (and below) not yet in the Sources database in
/// `folder`, each with the status its folders suggest.
pub fn candidates(root: &Path, folder: &str, notes_folder: &str) -> io::Result<Vec<Candidate>> {
    let notes_folder = clean_folder(notes_folder)?;
    let linked: HashSet<String> =
        list(root, folder)?.sources.into_iter().map(|s| s.note).filter(|n| !n.is_empty()).collect();
    let canonical = crate::storage::path_util::canonicalize(root)?;
    let base = if notes_folder.is_empty() { canonical.clone() } else { PathUtil::sanitize_path(&canonical, &notes_folder)? };
    if !base.is_dir() {
        return Ok(vec![]);
    }
    let mut out = Vec::new();
    let _ = crate::storage::helpers::walk_workspace(&base, &canonical, |abs, rel, _| {
        let rel_s = rel.to_string_lossy().replace('\\', "/");
        if abs.is_file() && rel_s.to_lowercase().ends_with(".md") && !linked.contains(&rel_s) {
            let title = abs.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let dir = rel_s.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
            let inside = dir.strip_prefix(notes_folder.as_str()).unwrap_or(dir);
            out.push(Candidate { path: rel_s.clone(), title, status: status_from_folders(inside).to_string() });
        }
        ControlFlow::Continue(())
    });
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Add existing notes as sources (title = the note's name). Notes already
/// in the database, missing, hidden or not markdown are skipped. Returns
/// the database's path and how many rows were added.
/// Returns the database's path and the rows added.
pub fn add_existing(
    root: &Path,
    folder: &str,
    notes: &[(String, String)],
) -> io::Result<(String, Vec<crate::databases::DatabaseRow>)> {
    let mut checked = Vec::new();
    for (path, status) in notes {
        let p = path.trim().trim_matches('/').to_string();
        if p.is_empty() || p.split('/').any(|s| s.starts_with('.') || s == "..") || !p.to_lowercase().ends_with(".md") {
            continue;
        }
        if !PathUtil::sanitize_path(root, &p).map(|f| f.is_file()).unwrap_or(false) {
            continue;
        }
        checked.push((p, check_status(status)?));
    }
    let (db_path, _) = ensure_db(root, folder)?;
    let mut linked: HashSet<String> = list(root, folder)?.sources.into_iter().map(|s| s.note).collect();
    let db = crate::databases::storage::get_database(root, &db_path)?;
    let mut added = Vec::new();
    for (path, status) in checked {
        if !linked.insert(path.clone()) {
            continue;
        }
        let title = path.rsplit('/').next().unwrap_or(&path).trim_end_matches(".md").to_string();
        added.push(crate::databases::storage::create_row(root, &db_path, Some(row_fields(&db, &title, &path, &status)))?);
    }
    Ok((db_path, added))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn ws() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        for (p, c) in [
            ("Learning/Reading/Completed/Subterranean Fire.md", "# Part 1\n"),
            ("Learning/Reading/Current/Socialist Reading List.md", "list"),
            ("Learning/Reading/Loose.md", "x"),
            ("Learning/Reading/.Reading.md", "page"),
        ] {
            fs::create_dir_all(r.join(p).parent().unwrap()).unwrap();
            fs::write(r.join(p), c).unwrap();
        }
        d
    }

    #[test]
    fn statuses_never_look_like_tasks() {
        assert!(crate::databases::task_rows::detect(&columns()).is_none());
    }

    #[test]
    fn adds_a_source_and_lists_it() {
        let d = ws();
        let r = d.path();
        assert_eq!(list(r, "Learning").unwrap().db_path, None);
        let new = NewSource {
            title: "Debt".into(),
            kind: "book".into(),
            author: "David Graeber".into(),
            link: String::new(),
            status: String::new(),
        };
        let (note, db, _) = add(r, "Learning", "Learning/Reading", &new).unwrap();
        assert_eq!(note, "Learning/Reading/Debt.md");
        assert_eq!(db, "Learning/sources.hnotesdb");
        assert!(fs::read_to_string(r.join(&note)).unwrap().starts_with("> [!summary]"));
        let all = list(r, "Learning").unwrap();
        assert_eq!(all.db_path.as_deref(), Some("Learning/sources.hnotesdb"));
        let s = &all.sources[0];
        assert_eq!((s.title.as_str(), s.note.as_str(), s.kind.as_str()), ("Debt", "Learning/Reading/Debt.md", "Book"));
        assert_eq!((s.author.as_str(), s.status.as_str()), ("David Graeber", "Reading"));
        assert_eq!(s.started.len(), 10);
        assert!(s.finished.is_empty());

        // Same title again: the note exists, nothing is added.
        let err = add(r, "Learning", "Learning/Reading", &new).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(list(r, "Learning").unwrap().sources.len(), 1);
        for (title, status, kind) in [("", "", ""), ("a/b", "", ""), ("X", "Done", ""), ("X", "", "Movie")] {
            let n = NewSource { title: title.into(), kind: kind.into(), author: String::new(), link: String::new(), status: status.into() };
            assert_eq!(add(r, "Learning", "Learning/Reading", &n).unwrap_err().kind(), io::ErrorKind::InvalidInput);
        }
        // A workspace's own Source template is used as it is.
        assert!(!ensure_template(r).unwrap().1);
    }

    #[test]
    fn existing_notes_get_a_status_from_their_folder() {
        let d = ws();
        let r = d.path();
        let c = candidates(r, "Learning", "Learning/Reading").unwrap();
        let got: Vec<_> = c.iter().map(|c| (c.title.as_str(), c.status.as_str())).collect();
        assert_eq!(got, [("Subterranean Fire", "Read"), ("Socialist Reading List", "Reading"), ("Loose", "Reading")]);

        let pick = vec![
            ("Learning/Reading/Completed/Subterranean Fire.md".to_string(), "Read".to_string()),
            ("Learning/Reading/Loose.md".to_string(), "To read".to_string()),
            ("Learning/Reading/.Reading.md".to_string(), "Read".to_string()),
            ("Learning/Nope.md".to_string(), "Read".to_string()),
        ];
        let (db, added) = add_existing(r, "Learning", &pick).unwrap();
        assert_eq!((db.as_str(), added.len()), ("Learning/sources.hnotesdb", 2));
        // Added notes are no longer offered, and aren't added twice.
        assert_eq!(candidates(r, "Learning", "Learning/Reading").unwrap().len(), 1);
        assert!(add_existing(r, "Learning", &pick).unwrap().1.is_empty());
        let all = list(r, "Learning").unwrap().sources;
        assert_eq!(all.iter().map(|s| s.status.as_str()).collect::<Vec<_>>(), ["Read", "To read"]);
    }

    #[test]
    fn folder_names_suggest_a_status() {
        assert_eq!(status_from_folders("Completed"), "Read");
        assert_eq!(status_from_folders("Books/To read"), "To read");
        assert_eq!(status_from_folders("Current/Part 1"), "Reading");
        assert_eq!(status_from_folders(""), "Reading");
    }
}

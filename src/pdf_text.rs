//! Search inside PDFs (§55 Phase 3): page text, comments and file names.
//!
//! Each workspace has a full-text index in `.hnotes/pdf-text.db`, derived
//! from the PDFs and their annotations and rebuilt when it's missing. Nothing
//! has to report changes to it: [`refresh`] compares it with disk before each
//! search, so moves, git pulls and edits made elsewhere are all picked up.
//!
//! PDFs are read by a child process (`hnotes-backend pdf-text <file>`), since
//! a malformed one can crash the parser or keep it busy forever.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use crate::databases::sqlite::rusqlite_to_io as sql_err;
use crate::storage::helpers::walk_workspace;
use crate::storage::path_util::to_slash;
use crate::storage::pdf_sidecar::sidecar_path;

const MAX_PDF_BYTES: u64 = 200 * 1024 * 1024;
#[cfg(not(test))]
const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// Results from one PDF, so a long manual doesn't fill the list.
const MAX_HITS_PER_PDF: usize = 3;

/// Raise to have every index rebuilt.
const VERSION: i64 = 1;
const SCHEMA: &str = "
CREATE TABLE files (
    id    INTEGER PRIMARY KEY,
    path  TEXT NOT NULL UNIQUE,
    stamp TEXT NOT NULL,          -- size and time of the PDF
    notes TEXT NOT NULL,          -- and of its annotations
    done  INTEGER NOT NULL        -- 0: its pages are still to be read
);
CREATE TABLE texts (
    id   INTEGER PRIMARY KEY,     -- the rowid in `body`
    file INTEGER NOT NULL REFERENCES files(id),
    page INTEGER,                 -- NULL for the file's name
    anno TEXT                     -- an annotation's id
);
CREATE INDEX texts_file ON texts(file);
CREATE VIRTUAL TABLE body USING fts5(text);
";

/// A place in a PDF that matches a search.
#[derive(Debug, Clone, PartialEq)]
pub struct PdfHit {
    pub path: String,
    /// `None` when the file's name matched.
    pub page: Option<u32>,
    pub anno: Option<String>,
    /// HTML, with matches in `<mark>`.
    pub snippet: String,
}

// ---- reading a PDF --------------------------------------------------------

/// `hnotes-backend pdf-text <file>`: print the text of each page, as JSON
/// `[[page, "text"], …]`. Exit code 1 when the file can't be read.
pub fn run_cli(args: &[String]) -> i32 {
    let Some(path) = args.first() else {
        eprintln!("usage: hnotes-backend pdf-text <file.pdf>");
        return 2;
    };
    match read_pages(Path::new(path)) {
        Ok(pages) => {
            println!("{}", serde_json::to_string(&pages).unwrap_or_default());
            0
        }
        Err(e) => {
            eprintln!("can't read {path}: {e}");
            1
        }
    }
}

/// The pages that have text. One that can't be parsed is left out.
fn read_pages(path: &Path) -> Result<Vec<(u32, String)>, String> {
    let mut doc = pdf_extract::Document::load(path).map_err(|e| e.to_string())?;
    if doc.is_encrypted() {
        // Many PDFs are encrypted with no password, only to forbid editing.
        doc.decrypt("").map_err(|e| e.to_string())?;
    }
    let mut pages = Vec::new();
    for page in doc.get_pages().into_keys() {
        let read = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut text = String::new();
            let mut out = pdf_extract::PlainTextOutput::new(&mut text);
            pdf_extract::output_doc_page(&doc, &mut out, page).map(|()| text).ok()
        }));
        let text = read.ok().flatten().unwrap_or_default();
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if !text.is_empty() {
            pages.push((page, text));
        }
    }
    Ok(pages)
}

/// [`read_pages`] in a child process. The outer error means no child could be
/// run, the inner one that this PDF can't be read.
#[cfg(not(test))]
fn read_pages_apart(path: &Path) -> io::Result<Result<Vec<(u32, String)>, String>> {
    use std::process::{Command, Stdio};
    let mut command = Command::new(std::env::current_exe()?);
    command.arg("pdf-text").arg(path).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    run_with_timeout(command, READ_TIMEOUT).map(|out| out.and_then(|out| serde_json::from_slice(&out).map_err(|e| e.to_string())))
}

#[cfg(test)]
fn read_pages_apart(path: &Path) -> io::Result<Result<Vec<(u32, String)>, String>> {
    Ok(read_pages(path))
}

/// What `command` prints, unless it fails or takes longer than `timeout`.
fn run_with_timeout(mut command: std::process::Command, timeout: Duration) -> io::Result<Result<Vec<u8>, String>> {
    let mut child = command.spawn()?;
    let mut stdout = child.stdout.take().ok_or_else(|| io::Error::other("no output pipe"))?;
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        stdout.read_to_end(&mut out).map(|_| out)
    });
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if start.elapsed() > timeout {
            child.kill()?;
            child.wait()?;
            return Ok(Err("it took too long".into()));
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let out = reader.join().map_err(|_| io::Error::other("reading the output failed"))??;
    Ok(if status.success() { Ok(out) } else { Err(format!("the reader stopped ({status})")) })
}

// ---- the index ------------------------------------------------------------

fn index_path(root: &Path) -> PathBuf {
    root.join(".hnotes").join("pdf-text.db")
}

fn open(root: &Path) -> io::Result<Connection> {
    let path = index_path(root);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    open_file(&path).or_else(|e| {
        // Damaged, or from another version: it's only a cache.
        tracing::warn!(path = %path.display(), error = %e, "PDF index unreadable; rebuilding it");
        for suffix in ["", "-wal", "-shm"] {
            let _ = fs::remove_file(format!("{}{suffix}", path.display()));
        }
        open_file(&path)
    })
}

fn open_file(path: &Path) -> io::Result<Connection> {
    let conn = Connection::open(path).map_err(sql_err)?;
    conn.busy_timeout(Duration::from_secs(5)).map_err(sql_err)?;
    conn.pragma_update(None, "journal_mode", "WAL").map_err(sql_err)?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(sql_err)?;
    match version {
        VERSION => {}
        0 => conn.execute_batch(&format!("BEGIN;{SCHEMA}PRAGMA user_version = {VERSION};COMMIT;")).map_err(sql_err)?,
        other => return Err(io::Error::other(format!("version {other}"))),
    }
    Ok(conn)
}

/// Size and modification time, or "" when there is no such file.
fn stamp(meta: io::Result<fs::Metadata>) -> String {
    let Ok(meta) = meta else { return String::new() };
    let time = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
    format!("{}:{time}", meta.len())
}

struct Row {
    id: i64,
    stamp: String,
    notes: String,
}

/// One refresh at a time: two would both add the same new file.
static REFRESH: Mutex<()> = Mutex::new(());

/// Bring the index in line with the PDFs on disk, except for the text of new
/// ones, which [`read_new`] adds. `None` when the workspace has no PDFs.
fn refresh(root: &Path) -> io::Result<Option<Connection>> {
    let _one = REFRESH.lock().unwrap_or_else(PoisonError::into_inner);
    let mut on_disk: HashMap<String, (String, String)> = HashMap::new();
    let _ = walk_workspace(root, root, |abs, rel, _| {
        if abs.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
            let rel = to_slash(rel);
            let notes = stamp(fs::metadata(sidecar_path(root, &rel)));
            on_disk.insert(rel, (stamp(fs::metadata(abs)), notes));
        }
        ControlFlow::Continue(())
    })?;
    if on_disk.is_empty() && !index_path(root).exists() {
        return Ok(None);
    }

    let mut conn = open(root)?;
    let mut known: HashMap<String, Row> = {
        let mut query = conn.prepare("SELECT path, id, stamp, notes FROM files").map_err(sql_err)?;
        let rows = query.query_map([], |r| Ok((r.get(0)?, Row { id: r.get(1)?, stamp: r.get(2)?, notes: r.get(3)? })));
        let rows: Result<_, _> = rows.map_err(sql_err)?.collect();
        rows.map_err(sql_err)?
    };
    let same = known.len() == on_disk.len()
        && on_disk.iter().all(|(path, (stamp, notes))| known.get(path).is_some_and(|k| k.stamp == *stamp && k.notes == *notes));
    if same {
        return Ok(Some(conn));
    }

    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(sql_err)?;
    // A PDF that is gone while the same file is new elsewhere has moved.
    let mut gone: Vec<(String, Row)> = Vec::new();
    for path in known.keys().filter(|p| !on_disk.contains_key(*p)).cloned().collect::<Vec<_>>() {
        gone.extend(known.remove(&path).map(|row| (path, row)));
    }
    for (path, (stamp, notes)) in &on_disk {
        let mut row = known.remove(path);
        let mut renamed = false;
        if row.is_none() {
            if let Some(i) = gone.iter().position(|(_, row)| row.stamp == *stamp) {
                let (_, old) = gone.swap_remove(i);
                tx.execute("UPDATE files SET path = ? WHERE id = ?", params![path, old.id]).map_err(sql_err)?;
                renamed = true;
                row = Some(old);
            }
        }
        let id = match &row {
            Some(row) => row.id,
            None => {
                tx.execute("INSERT INTO files (path, stamp, notes, done) VALUES (?, ?, ?, 0)", params![path, stamp, notes])
                    .map_err(sql_err)?;
                tx.last_insert_rowid()
            }
        };
        if row.as_ref().is_some_and(|r| r.stamp != *stamp) {
            // The old pages stay until the new ones are read.
            tx.execute("UPDATE files SET stamp = ?, done = 0 WHERE id = ?", params![stamp, id]).map_err(sql_err)?;
        }
        if row.is_none() || renamed {
            remove_texts(&tx, id, "page IS NULL")?;
            let name = path.rsplit('/').next().unwrap_or(path);
            add_text(&tx, id, None, None, name)?;
        }
        if row.is_none_or(|r| r.notes != *notes) {
            tx.execute("UPDATE files SET notes = ? WHERE id = ?", params![notes, id]).map_err(sql_err)?;
            remove_texts(&tx, id, "anno IS NOT NULL")?;
            for (page, anno, text) in read_annotations(root, path) {
                add_text(&tx, id, Some(page), Some(&anno), &text)?;
            }
        }
    }
    for (_, row) in gone {
        remove_texts(&tx, row.id, "1")?;
        tx.execute("DELETE FROM files WHERE id = ?", [row.id]).map_err(sql_err)?;
    }
    tx.commit().map_err(sql_err)?;
    Ok(Some(conn))
}

fn add_text(conn: &Connection, file: i64, page: Option<u32>, anno: Option<&str>, text: &str) -> io::Result<()> {
    conn.execute("INSERT INTO texts (file, page, anno) VALUES (?, ?, ?)", params![file, page, anno]).map_err(sql_err)?;
    conn.execute("INSERT INTO body (rowid, text) VALUES (?, ?)", params![conn.last_insert_rowid(), text]).map_err(sql_err)?;
    Ok(())
}

/// Remove a file's texts that match `which`, a condition on `texts`.
fn remove_texts(conn: &Connection, file: i64, which: &str) -> io::Result<()> {
    conn.execute(&format!("DELETE FROM body WHERE rowid IN (SELECT id FROM texts WHERE file = ? AND {which})"), [file]).map_err(sql_err)?;
    conn.execute(&format!("DELETE FROM texts WHERE file = ? AND {which}"), [file]).map_err(sql_err)?;
    Ok(())
}

/// Page, id and text (the comment, then the highlighted words) of each
/// annotation that has any.
fn read_annotations(root: &Path, pdf: &str) -> Vec<(u32, String, String)> {
    let doc: Value = fs::read(sidecar_path(root, pdf)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let annotations = doc["annotations"].as_array().map(Vec::as_slice).unwrap_or_default();
    annotations
        .iter()
        .filter_map(|a| {
            let page = u32::try_from(a["page"].as_u64()?).ok()?;
            let texts = [&a["comment"], &a["selected_text"]].map(|t| t.as_str().unwrap_or("").trim());
            let text = texts.into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" — ");
            (!text.is_empty()).then(|| (page, a["id"].as_str().unwrap_or("").to_string(), text))
        })
        .collect()
}

/// Read the pages of PDFs that are new or changed.
fn read_new(root: &Path, conn: &mut Connection) -> io::Result<()> {
    loop {
        // Smallest first (a stamp starts with the size), so a huge one doesn't
        // keep the rest waiting.
        let sql = "SELECT id, path, stamp FROM files WHERE done = 0 ORDER BY CAST(stamp AS INTEGER), id LIMIT 1";
        let next = conn.query_row(sql, [], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        });
        let Some((id, path, stamp)) = next.optional().map_err(sql_err)? else { return Ok(()) };
        let file = root.join(&path);
        let read = match fs::metadata(&file) {
            Ok(meta) if meta.len() > MAX_PDF_BYTES => Err("it's too large".to_string()),
            _ => read_pages_apart(&file)?,
        };
        let pages = read.unwrap_or_else(|error| {
            tracing::warn!(path = %file.display(), %error, "PDF can't be searched, except by its name and comments");
            Vec::new()
        });
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(sql_err)?;
        // Not if the file was changed or removed meanwhile.
        if tx.execute("UPDATE files SET done = 1 WHERE id = ? AND stamp = ?", params![id, stamp]).map_err(sql_err)? == 1 {
            remove_texts(&tx, id, "page IS NOT NULL AND anno IS NULL")?;
            for (page, text) in &pages {
                add_text(&tx, id, Some(*page), None, text)?;
            }
        }
        tx.commit().map_err(sql_err)?;
    }
}

/// Workspaces whose new PDFs are being read right now.
static READING: LazyLock<Mutex<HashSet<PathBuf>>> = LazyLock::new(Mutex::default);

/// Bring a workspace's index up to date, reading any new PDFs. Does nothing
/// when that is already under way; then the answer is `false`.
pub fn sync(root: &Path) -> bool {
    struct Turn<'a>(&'a Path);
    impl Drop for Turn<'_> {
        fn drop(&mut self) {
            READING.lock().unwrap_or_else(PoisonError::into_inner).remove(self.0);
        }
    }
    if !READING.lock().unwrap_or_else(PoisonError::into_inner).insert(root.to_path_buf()) {
        return false;
    }
    let _turn = Turn(root);
    let result = refresh(root).and_then(|conn| conn.map_or(Ok(()), |mut conn| read_new(root, &mut conn)));
    if let Err(e) = result {
        tracing::warn!(root = %root.display(), error = %e, "Updating the PDF index failed");
    }
    true
}

/// Whether some PDFs are still to be read, after a [`refresh`].
pub fn needs_reading(root: &Path) -> io::Result<bool> {
    let Some(conn) = refresh(root)? else { return Ok(false) };
    conn.query_row("SELECT EXISTS (SELECT 1 FROM files WHERE done = 0)", [], |r| r.get(0)).map_err(sql_err)
}

// ---- searching ------------------------------------------------------------

/// The FTS5 query for what the user typed: every word, `"a phrase"`, and
/// `-without`. `None` when there is nothing to look for.
fn match_query(input: &str) -> Option<String> {
    let input = &input.replace('\0', " "); // it would end the query
    let mut wanted = Vec::new();
    let mut unwanted = Vec::new();
    for (i, part) in input.split('"').enumerate() {
        let terms: Vec<&str> = if i % 2 == 1 { vec![part] } else { part.split_whitespace().collect() };
        for term in terms {
            // `-"a phrase"`: the dash is all that's left of the part before.
            if !term.contains(char::is_alphanumeric) || matches!(term, "AND" | "OR" | "NOT") {
                continue;
            }
            let dash_before = i % 2 == 1 && input.split('"').nth(i - 1).is_some_and(|b| b == "-" || b.ends_with(" -"));
            let is_unwanted = dash_before || (i % 2 == 0 && term.starts_with('-'));
            if is_unwanted { &mut unwanted } else { &mut wanted }.push(format!("\"{term}\""));
        }
    }
    if wanted.is_empty() {
        return None;
    }
    let mut query = format!("({})", wanted.join(" AND "));
    for term in unwanted {
        query += &format!(" NOT {term}");
    }
    Some(query)
}

/// Places in the workspace's PDFs that match, best first. A page counts when
/// it has every word.
pub fn search(root: &Path, input: &str, limit: usize) -> io::Result<Vec<PdfHit>> {
    let Some(query) = match_query(input) else { return Ok(Vec::new()) };
    if !index_path(root).exists() {
        return Ok(Vec::new());
    }
    let conn = open(root)?;
    let mut found = conn
        .prepare(
            "SELECT t.id, f.id, f.path, t.page, t.anno FROM body JOIN texts t ON t.id = body.rowid \
             JOIN files f ON f.id = t.file WHERE body MATCH ? ORDER BY rank",
        )
        .map_err(sql_err)?;
    // Comes with the matches marked by characters no page text contains.
    let mut snippet = conn
        .prepare("SELECT snippet(body, 0, char(1), char(2), '…', 28) FROM body WHERE body MATCH ? AND rowid = ?")
        .map_err(sql_err)?;
    let rows = found
        .query_map([&query], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get(2)?, r.get::<_, Option<u32>>(3)?, r.get::<_, Option<String>>(4)?))
        })
        .map_err(sql_err)?;
    let mut hits: Vec<PdfHit> = Vec::new();
    // Per file: how many hits, and the pages they are on.
    let mut taken: HashMap<i64, Vec<Option<u32>>> = HashMap::new();
    for row in rows {
        if hits.len() == limit {
            break;
        }
        let (text_id, file, path, page, anno) = row.map_err(sql_err)?;
        let pages = taken.entry(file).or_default();
        // A highlight repeats its page's text: one of the two will do.
        if pages.len() == MAX_HITS_PER_PDF || pages.contains(&page) {
            continue;
        }
        pages.push(page);
        let text: String = snippet.query_row(params![query, text_id], |r| r.get(0)).map_err(sql_err)?;
        let text = text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        hits.push(PdfHit { path, page, anno, snippet: text.replace('\u{1}', "<mark>").replace('\u{2}', "</mark>") });
    }
    Ok(hits)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A PDF with a line of text on each page.
    pub(crate) fn pdf(pages: &[&str]) -> Vec<u8> {
        let kids: Vec<String> = (0..pages.len()).map(|i| format!("{} 0 R", 4 + i * 2)).collect();
        let mut objects = vec![
            "<</Type/Catalog/Pages 2 0 R>>".to_string(),
            format!("<</Type/Pages/Kids[{}]/Count {}>>", kids.join(" "), pages.len()),
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>".to_string(),
        ];
        for (i, text) in pages.iter().enumerate() {
            let stream = format!("BT /F1 12 Tf 72 700 Td ({text}) Tj ET");
            objects.push(format!(
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents {} 0 R>>",
                5 + i * 2
            ));
            objects.push(format!("<</Length {}>>stream\n{stream}\nendstream", stream.len()));
        }
        let mut out = "%PDF-1.4\n".to_string();
        let mut at = Vec::new();
        for (i, object) in objects.iter().enumerate() {
            at.push(out.len());
            out += &format!("{} 0 obj{object}endobj\n", i + 1);
        }
        let xref = out.len();
        out += &format!("xref\n0 {}\n0000000000 65535 f \n", at.len() + 1);
        for a in &at {
            out += &format!("{a:010} 00000 n \n");
        }
        out += &format!("trailer<</Size {}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF", at.len() + 1);
        out.into_bytes()
    }

    fn find(root: &Path, query: &str) -> Vec<(String, Option<u32>, Option<String>)> {
        sync(root);
        search(root, query, 20).unwrap().into_iter().map(|h| (h.path, h.page, h.anno)).collect()
    }

    fn at(path: &str, page: u32) -> (String, Option<u32>, Option<String>) {
        (path.to_string(), Some(page), None)
    }

    #[test]
    fn finds_pages_and_follows_the_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(find(root, "torque").is_empty());
        assert!(!root.join(".hnotes").exists(), "no index without PDFs");

        fs::create_dir(root.join("Shop")).unwrap();
        fs::write(root.join("Shop/lathe-manual.pdf"), pdf(&["Safety first", "Set the torque < 5 & check"])).unwrap();
        assert_eq!(find(root, "TORQUE check"), [at("Shop/lathe-manual.pdf", 2)]);
        assert_eq!(search(root, "torque", 9).unwrap()[0].snippet, "Set the <mark>torque</mark> &lt; 5 &amp; check");
        // Every word has to be on the page.
        assert!(find(root, "safety torque").is_empty());
        // By name.
        assert_eq!(find(root, "lathe"), [("Shop/lathe-manual.pdf".to_string(), None, None)]);

        // Moved: found at the new path, without reading it again.
        fs::rename(root.join("Shop"), root.join("Archive")).unwrap();
        fs::rename(root.join("Archive/lathe-manual.pdf"), root.join("Archive/mill.pdf")).unwrap();
        assert!(!needs_reading(root).unwrap());
        assert_eq!(find(root, "torque"), [at("Archive/mill.pdf", 2)]);
        assert!(find(root, "lathe").is_empty());

        // Replaced, then deleted.
        fs::write(root.join("Archive/mill.pdf"), pdf(&["Feed rate table"])).unwrap();
        assert!(needs_reading(root).unwrap());
        assert_eq!(find(root, "feed"), [at("Archive/mill.pdf", 1)]);
        assert!(find(root, "torque").is_empty());
        fs::remove_file(root.join("Archive/mill.pdf")).unwrap();
        assert!(find(root, "feed").is_empty());
    }

    #[test]
    fn finds_annotations() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("a.pdf"), pdf(&["Belt tension chart", "Belt sizes"])).unwrap();
        let sidecar = sidecar_path(root, "a.pdf");
        fs::create_dir_all(sidecar.parent().unwrap()).unwrap();
        let doc = |comment: &str| format!(r#"{{"annotations":[{{"id":"h1","type":"highlight","page":2,"comment":"{comment}","selected_text":"Belt sizes"}},{{"id":"n1","page":1,"comment":""}},{{"id":7}}]}}"#);
        fs::write(&sidecar, doc("order spares")).unwrap();
        let highlight = ("a.pdf".to_string(), Some(2), Some("h1".to_string()));
        assert_eq!(find(root, "spares"), std::slice::from_ref(&highlight));
        // The page and the highlight on it count once.
        assert_eq!(find(root, "belt").len(), 2);
        fs::write(&sidecar, doc("bought them all")).unwrap();
        assert!(find(root, "spares").is_empty());
        assert_eq!(find(root, "bought"), [highlight]);
    }

    #[test]
    fn copes_with_bad_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("broken.pdf"), "not a pdf").unwrap();
        fs::write(root.join("Good.PDF"), pdf(&["Bearing list"; 9])).unwrap();
        assert_eq!(find(root, "bearing").len(), MAX_HITS_PER_PDF);
        assert_eq!(find(root, "broken"), [("broken.pdf".to_string(), None, None)]);
        // It isn't tried again and again.
        assert!(!needs_reading(root).unwrap());
        // A damaged index is made anew.
        for suffix in ["-wal", "-shm"] {
            let _ = fs::remove_file(root.join(format!(".hnotes/pdf-text.db{suffix}")));
        }
        fs::write(index_path(root), "garbage ".repeat(1000)).unwrap();
        assert_eq!(find(root, "bearing").len(), MAX_HITS_PER_PDF);
    }

    #[test]
    fn reads_what_was_typed() {
        for (typed, query) in [
            ("desk  lamp", "(\"desk\" AND \"lamp\")"),
            ("\"desk lamp\" -oak", "(\"desk lamp\") NOT \"-oak\""),
            ("oak -\"desk lamp\"", "(\"oak\") NOT \"desk lamp\""),
            ("A4 AND (b* OR c:d)", "(\"A4\" AND \"(b*\" AND \"c:d)\")"),
            ("half \"open quote", "(\"half\" AND \"open quote\")"),
        ] {
            assert_eq!(match_query(typed).as_deref(), Some(query), "{typed}");
        }
        assert_eq!(match_query("-only - \"\" *"), None);
        // SQLite takes them all.
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.pdf"), pdf(&["Oak desk", "Oak lamp"])).unwrap();
        assert_eq!(find(dir.path(), "oak -desk"), [at("a.pdf", 2)]);
        for odd in ["(oak*", "oak^2", "text:oak", "NEAR(oak desk)", "oak\u{0}", "o'ak"] {
            search(dir.path(), odd, 5).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn stops_a_reader_that_hangs() {
        use std::process::{Command, Stdio};
        let run = |script: &str| {
            let mut c = Command::new("sh");
            c.args(["-c", script]).stdout(Stdio::piped());
            run_with_timeout(c, Duration::from_millis(300)).unwrap()
        };
        assert_eq!(run("printf hi").unwrap(), b"hi");
        assert!(run("exit 1").is_err());
        assert!(run("exec sleep 30").unwrap_err().contains("too long"));
    }
}

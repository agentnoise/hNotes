//! Live statistics for a folder's overview page.
//!
//! Computed on request from the filesystem, the §53 task index and the
//! folder's databases (row counts, and open rows of task databases, §71). Nothing is written: the overview note itself stays the
//! user's own text, and these numbers are drawn above it by the frontend.
//!
//! Hidden entries (dot-prefixed: overview notes, `.hnotes/`, `.trash/`) are
//! skipped by `walk_workspace`, so counts reflect what the file tree shows.

use std::collections::BTreeMap;
use std::io;
use std::ops::ControlFlow;
use std::path::Path;

use rusqlite::params;
use serde::Serialize;

use super::helpers::{overview_note_name, walk_workspace};
use super::path_util::PathUtil;
use super::types::{NOTE_EXT, PDF_EXT, WHITEBOARD_EXT, WNOTE_EXT};
use crate::databases::sqlite::{open_db_readonly, rusqlite_to_io};
use crate::databases::task_rows::{read_task_rows, TaskRow};

/// Recently changed notes returned.
pub const RECENT_LIMIT: usize = 8;
/// Open tasks listed (the total is always counted in full).
pub const OPEN_TASK_LIMIT: usize = 10;
/// Database tasks due within this many days (or overdue) are listed first.
pub const DUE_SOON_DAYS: i64 = 7;

const DB_EXT: &str = "hnotesdb";

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct FileCounts {
    pub notes: u64,
    pub databases: u64,
    pub whiteboards: u64,
    pub written_notes: u64,
    pub pdfs: u64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RecentNote {
    pub path: String,
    pub name: String,
    /// Unix milliseconds.
    pub modified: i64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct SubfolderStat {
    pub name: String,
    pub path: String,
    /// Notes anywhere below this subfolder.
    pub notes: u64,
    /// Unix milliseconds of the newest file below it, if any.
    pub last_modified: Option<i64>,
    pub overview_path: Option<String>,
    /// Open tasks below this subfolder: markdown checkboxes (§53 index) and
    /// open rows of task databases (§71).
    pub open_tasks: i64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct DatabaseStat {
    pub name: String,
    pub path: String,
    /// `None` when the file could not be read as a database.
    pub rows: Option<i64>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TaskSource {
    /// A `- [ ]` line in a note (§53 index).
    Markdown,
    /// An open row of a task database (§71).
    Database,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct OpenTask {
    /// The note, or the database file.
    pub path: String,
    pub text: String,
    pub source: TaskSource,
    /// Markdown tasks: 1-based line in the note.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_number: Option<i64>,
    /// Database tasks: the row.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_id: Option<String>,
    /// Database tasks: the status as stored (`None` = no status set).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// Database tasks: the due date (`YYYY-MM-DD`), when set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
}

/// Which tasks [`build_with`] counts and lists. Only tasks are filtered:
/// files, notes and databases are always counted and listed.
#[derive(Debug, Default, Clone)]
pub struct OverviewOptions {
    /// Leave out tasks under any folder named `Archived` (any case, any depth).
    pub skip_archived_tasks: bool,
    /// When non-empty, only tasks under these folders (workspace-relative).
    pub task_folders: Vec<String>,
    /// Leave out tasks under these folders (workspace-relative).
    pub skip_task_folders: Vec<String>,
}

/// Whether `rel` (a file path) is inside `folder` (or `folder` is the root).
fn is_under(rel: &str, folder: &str) -> bool {
    let folder = folder.trim_matches('/');
    folder.is_empty() || rel.strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

impl OverviewOptions {
    /// Whether the task in file `rel` passes these options.
    pub fn allows_task(&self, rel: &str) -> bool {
        if self.skip_archived_tasks && in_archived(rel) {
            return false;
        }
        if !self.task_folders.is_empty() && !self.task_folders.iter().any(|f| is_under(rel, f)) {
            return false;
        }
        !self.skip_task_folders.iter().any(|f| !f.trim_matches('/').is_empty() && is_under(rel, f))
    }
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct TaskStats {
    pub open: i64,
    pub done: i64,
    /// At most [`OPEN_TASK_LIMIT`]: database tasks overdue or due within
    /// [`DUE_SOON_DAYS`] first (soonest first), then the rest, most recently
    /// changed first.
    pub open_items: Vec<OpenTask>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct FolderOverview {
    /// Workspace-relative folder path, `/`-separated (`""` = workspace root).
    pub folder: String,
    pub name: String,
    /// Counts for everything below the folder, recursively.
    pub counts: FileCounts,
    /// Unix milliseconds of the newest file below the folder.
    pub last_modified: Option<i64>,
    pub recent: Vec<RecentNote>,
    /// Immediate subfolders, by name.
    pub subfolders: Vec<SubfolderStat>,
    /// Databases anywhere below the folder, by path.
    pub databases: Vec<DatabaseStat>,
    /// Markdown checkbox tasks (§53 index) and task-database rows (§71) below the folder.
    pub tasks: TaskStats,
}

fn rel_string(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn modified_millis(entry: &std::fs::DirEntry) -> Option<i64> {
    let t = entry.metadata().ok()?.modified().ok()?;
    let d = t.duration_since(std::time::UNIX_EPOCH).ok()?;
    i64::try_from(d.as_millis()).ok()
}


/// A task waiting to be ranked into `open_items`.
struct Candidate {
    task: OpenTask,
    /// Unix milliseconds: the note's or the row's last change.
    modified: i64,
}

/// Open/done tallies while walking.
#[derive(Default)]
struct TaskTally {
    open: i64,
    done: i64,
    /// Immediate subfolder name -> open tasks below it.
    by_sub: BTreeMap<String, i64>,
    candidates: Vec<Candidate>,
}

impl TaskTally {
    fn add(&mut self, sub: Option<&str>, done: bool, candidate: impl FnOnce() -> Candidate) {
        if done {
            self.done += 1;
            return;
        }
        self.open += 1;
        if let Some(s) = sub {
            *self.by_sub.entry(s.to_string()).or_insert(0) += 1;
        }
        self.candidates.push(candidate());
    }
}

/// Whether `rel` (a file path) sits under a folder named `Archived`.
fn in_archived(rel: &str) -> bool {
    let mut parts: Vec<&str> = rel.split('/').collect();
    parts.pop();
    parts.iter().any(|p| p.eq_ignore_ascii_case("archived"))
}

/// The immediate subfolder of `folder_rel` that `rel` sits under, if any.
fn subfolder_of<'a>(folder_rel: &str, rel: &'a str) -> Option<&'a str> {
    let inner = if folder_rel.is_empty() {
        rel
    } else {
        rel.strip_prefix(folder_rel)?.strip_prefix('/')?
    };
    inner.split_once('/').map(|(first, _)| first)
}

/// Build the overview for `folder` (workspace-relative; `""` for the root).
///
/// # Errors
/// `InvalidInput`/`PermissionDenied` for a path outside the workspace,
/// `NotFound` when the folder does not exist or is not a directory.
pub fn build_with(root: &Path, folder: &str, opts: &OverviewOptions) -> io::Result<FolderOverview> {
    let folder = folder.trim_matches('/');
    let canonical_root = crate::storage::path_util::canonicalize(root)?;
    let dir = if folder.is_empty() {
        canonical_root.clone()
    } else {
        PathUtil::sanitize_path(&canonical_root, folder)?
    };
    if !dir.is_dir() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "Folder not found"));
    }
    let folder_rel = rel_string(dir.strip_prefix(&canonical_root).unwrap_or(Path::new("")));
    let name = dir
        .file_name()
        .filter(|_| !folder_rel.is_empty())
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();

    let mut counts = FileCounts::default();
    let mut last_modified: Option<i64> = None;
    let mut recent: Vec<RecentNote> = Vec::new();
    let mut databases: Vec<DatabaseStat> = Vec::new();
    // Subfolder name -> (notes, last_modified).
    let mut sub: BTreeMap<String, (u64, Option<i64>)> = BTreeMap::new();
    let mut tally = TaskTally::default();

    // Immediate subfolders are listed even when empty.
    for entry in std::fs::read_dir(&dir)? {
        let entry = entry?;
        let n = entry.file_name().to_string_lossy().into_owned();
        if !n.starts_with('.') && entry.path().is_dir() {
            sub.insert(n, (0, None));
        }
    }

    walk_workspace(&dir, &canonical_root, |abs, rel, entry| {
        let rel_s = rel_string(rel);
        let modified = modified_millis(entry);
        let ext = abs.extension().and_then(|s| s.to_str()).unwrap_or("");
        let is_note = ext == NOTE_EXT;
        match ext {
            NOTE_EXT => counts.notes += 1,
            DB_EXT => counts.databases += 1,
            WHITEBOARD_EXT => counts.whiteboards += 1,
            WNOTE_EXT => counts.written_notes += 1,
            PDF_EXT => counts.pdfs += 1,
            _ => {}
        }
        if let Some(m) = modified {
            last_modified = Some(last_modified.map_or(m, |l| l.max(m)));
        }
        // Which immediate subfolder (if any) this file sits under.
        if let Some(first) = subfolder_of(&folder_rel, &rel_s) {
            if let Some(s) = sub.get_mut(first) {
                if is_note {
                    s.0 += 1;
                }
                if let Some(m) = modified {
                    s.1 = Some(s.1.map_or(m, |l| l.max(m)));
                }
            }
        }
        if is_note {
            if let Some(m) = modified {
                let note_name = abs
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default();
                recent.push(RecentNote { path: rel_s.clone(), name: note_name, modified: m });
            }
        } else if ext == DB_EXT {
            let db_name = abs
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            let (rows, task_rows) = read_database(abs);
            if let Some(task_rows) = task_rows {
                if opts.allows_task(&rel_s) {
                    let first = subfolder_of(&folder_rel, &rel_s).filter(|f| sub.contains_key(*f));
                    for row in task_rows {
                        let changed = chrono::DateTime::parse_from_rfc3339(&row.updated_at)
                            .map(|t| t.timestamp_millis())
                            .ok()
                            .or(modified)
                            .unwrap_or(0);
                        let path = rel_s.clone();
                        tally.add(first, row.done, || Candidate {
                            task: OpenTask {
                                path,
                                text: row.title,
                                source: TaskSource::Database,
                                line_number: None,
                                row_id: Some(row.row_id),
                                status: row.status,
                                due: row.due,
                            },
                            modified: changed,
                        });
                    }
                }
            }
            databases.push(DatabaseStat { name: db_name, path: rel_s, rows });
        }
        ControlFlow::Continue(())
    })
    .map(|_| ())?;

    recent.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.path.cmp(&b.path)));
    recent.truncate(RECENT_LIMIT);
    databases.sort_by(|a, b| a.path.cmp(&b.path));

    // Markdown tasks from the §53 index; a missing or unreadable index adds none.
    let _ = add_markdown_tasks(&canonical_root, &folder_rel, opts, &sub, &mut tally);
    let subfolders = sub
        .into_iter()
        .map(|(n, (notes, lm))| {
            let path = if folder_rel.is_empty() { n.clone() } else { format!("{folder_rel}/{n}") };
            let ov = overview_note_name(&n);
            let overview_path = dir.join(&n).join(&ov).is_file().then(|| format!("{path}/{ov}"));
            let open_tasks = tally.by_sub.get(&n).copied().unwrap_or(0);
            SubfolderStat { name: n, path, notes, last_modified: lm, overview_path, open_tasks }
        })
        .collect();

    let today = chrono::Local::now().date_naive();
    let tasks = TaskStats { open: tally.open, done: tally.done, open_items: rank(tally.candidates, today) };

    Ok(FolderOverview {
        folder: folder_rel,
        name,
        counts,
        last_modified,
        recent,
        subfolders,
        databases,
        tasks,
    })
}

/// Row count of an `.hnotesdb` and, for a task database (§71), its rows as
/// tasks. Opened read-only; `(None, None)` if unreadable.
fn read_database(db: &Path) -> (Option<i64>, Option<Vec<TaskRow>>) {
    let Ok(conn) = open_db_readonly(db) else {
        return (None, None);
    };
    let rows = conn.query_row("SELECT COUNT(*) FROM data", [], |r| r.get(0)).ok();
    let tasks = read_task_rows(&conn).ok().flatten();
    (rows, tasks)
}

/// Add the §53 index's tasks below `folder_rel` to `tally`. A missing index
/// means no markdown tasks yet.
fn add_markdown_tasks(
    root: &Path,
    folder_rel: &str,
    opts: &OverviewOptions,
    sub: &BTreeMap<String, (u64, Option<i64>)>,
    tally: &mut TaskTally,
) -> io::Result<()> {
    let sidecar = crate::tasks::storage::sidecar_path_for_root(root);
    if !sidecar.is_file() {
        return Ok(());
    }
    let conn = open_db_readonly(&sidecar)?;
    // Prefix match without LIKE, so `_`/`%` in folder names are literal.
    let prefix = if folder_rel.is_empty() { String::new() } else { format!("{folder_rel}/") };
    let mut stmt = conn
        .prepare(
            "SELECT path, line_number, text, done, note_modified FROM tasks \
             WHERE substr(path, 1, length(?1)) = ?1 ORDER BY path, line_number",
        )
        .map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map(params![prefix], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, bool>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })
        .map_err(rusqlite_to_io)?;
    for row in rows {
        let (path, line_number, text, done, note_modified) = row.map_err(rusqlite_to_io)?;
        if !opts.allows_task(&path) {
            continue;
        }
        let first = subfolder_of(folder_rel, &path).filter(|f| sub.contains_key(*f)).map(str::to_string);
        tally.add(first.as_deref(), done, || Candidate {
            task: OpenTask {
                path,
                text,
                source: TaskSource::Markdown,
                line_number: Some(line_number),
                row_id: None,
                status: None,
                due: None,
            },
            // The index stores seconds.
            modified: note_modified.saturating_mul(1000),
        });
    }
    Ok(())
}

/// Order open tasks for `open_items` and keep the first [`OPEN_TASK_LIMIT`]:
/// tasks overdue or due within [`DUE_SOON_DAYS`] of `today` first (soonest
/// first), then everything else, most recently changed first.
fn rank(mut candidates: Vec<Candidate>, today: chrono::NaiveDate) -> Vec<OpenTask> {
    let soon = today + chrono::Duration::days(DUE_SOON_DAYS);
    let due_soon = |c: &Candidate| {
        c.task
            .due
            .as_deref()
            .and_then(|d| chrono::NaiveDate::parse_from_str(d.get(..10).unwrap_or(d), "%Y-%m-%d").ok())
            .filter(|d| *d <= soon)
    };
    candidates.sort_by(|a, b| {
        let (da, db) = (due_soon(a), due_soon(b));
        // Some(date) before None; earlier dates first.
        match (da, db) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => b.modified.cmp(&a.modified),
        }
        .then_with(|| a.task.path.cmp(&b.task.path))
        .then_with(|| a.task.line_number.cmp(&b.task.line_number))
    });
    candidates.truncate(OPEN_TASK_LIMIT);
    candidates.into_iter().map(|c| c.task).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn build(root: &Path, folder: &str) -> io::Result<FolderOverview> {
        build_with(root, folder, &OverviewOptions::default())
    }

    fn write(root: &Path, rel: &str, content: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    }

    fn vault() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        write(r, "Projects/.Projects.md", "overview text");
        write(r, "Projects/Plan.md", "# Plan");
        write(r, "Projects/Active/Box/Build log.md", "log");
        write(r, "Projects/Active/.Active.md", "");
        write(r, "Projects/Active/Lamp.md", "lamp");
        write(r, "Projects/Board.whiteboard", "{}");
        write(r, "Projects/Archived/.keep", "");
        write(r, "Journal/today.md", "x");
        write(r, ".hnotes/config/editor.json", "{}");
        dir
    }

    #[test]
    fn counts_files_recursively_and_skips_hidden() {
        let v = vault();
        let o = build(v.path(), "Projects").unwrap();
        assert_eq!(o.folder, "Projects");
        assert_eq!(o.name, "Projects");
        // Plan, Build log, Lamp — not the two overview notes.
        assert_eq!(o.counts.notes, 3);
        assert_eq!(o.counts.whiteboards, 1);
        assert!(o.last_modified.is_some());
    }

    #[test]
    fn lists_immediate_subfolders_with_their_counts() {
        let v = vault();
        let o = build(v.path(), "Projects/").unwrap();
        let names: Vec<_> = o.subfolders.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["Active", "Archived"]);
        let active = &o.subfolders[0];
        assert_eq!(active.path, "Projects/Active");
        assert_eq!(active.notes, 2);
        assert_eq!(active.overview_path.as_deref(), Some("Projects/Active/.Active.md"));
        let archived = &o.subfolders[1];
        assert_eq!(archived.notes, 0);
        assert_eq!(archived.overview_path, None);
    }

    #[test]
    fn recent_notes_are_newest_first_and_capped() {
        let v = vault();
        for i in 0..12 {
            write(v.path(), &format!("Many/n{i:02}.md"), "x");
            let t = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000 + i);
            fs::File::options()
                .write(true)
                .open(v.path().join(format!("Many/n{i:02}.md")))
                .unwrap()
                .set_modified(t)
                .unwrap();
        }
        let o = build(v.path(), "Many").unwrap();
        assert_eq!(o.recent.len(), RECENT_LIMIT);
        assert_eq!(o.recent[0].name, "n11");
        assert_eq!(o.recent[0].path, "Many/n11.md");
        assert!(o.recent.windows(2).all(|w| w[0].modified >= w[1].modified));
    }

    #[test]
    fn counts_database_rows_read_only() {
        let v = vault();
        let db = v.path().join("Projects/Active/Task.hnotesdb");
        {
            let conn = crate::databases::sqlite::open_db(&db).unwrap();
            for i in 0..3 {
                conn.execute(
                    "INSERT INTO data (_row_id, _created_at, _updated_at, _position) VALUES (?, 'x', 'x', ?)",
                    params![format!("r{i}"), i],
                )
                .unwrap();
            }
        }
        write(v.path(), "Projects/Broken.hnotesdb", "not sqlite");
        let o = build(v.path(), "Projects").unwrap();
        assert_eq!(o.counts.databases, 2);
        assert_eq!(
            o.databases,
            vec![
                DatabaseStat { name: "Task".into(), path: "Projects/Active/Task.hnotesdb".into(), rows: Some(3) },
                DatabaseStat { name: "Broken".into(), path: "Projects/Broken.hnotesdb".into(), rows: None },
            ]
        );
    }

    #[test]
    fn task_stats_come_from_the_index_for_this_folder_only() {
        let v = vault();
        let sidecar = crate::tasks::storage::sidecar_path_for_root(v.path());
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Plan.md", "- [ ] cut\n- [x] sand\n- [ ] oil\n", &[], 2).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects_old/x.md", "- [ ] not mine\n", &[], 3).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Journal/today.md", "- [ ] other\n", &[], 4).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Active/Box/Build log.md", "- [ ] glue\n- [ ] clamp\n- [x] cut\n", &[], 5).unwrap();
        let o = build(v.path(), "Projects").unwrap();
        assert_eq!((o.tasks.open, o.tasks.done), (4, 2));
        // Per subfolder: Active has the two Build log tasks; Plan.md sits
        // directly in Projects so it belongs to no subfolder.
        assert_eq!(o.subfolders[0].open_tasks, 2);
        assert_eq!(o.subfolders[1].open_tasks, 0);
        let texts: Vec<_> = o.tasks.open_items.iter().map(|t| t.text.as_str()).collect();
        // Newest note first (Build log, modified 5), then Plan.md.
        assert_eq!(texts, ["glue", "clamp", "cut", "oil"]);
        // Whole workspace sees all six open tasks; the root's subfolders split them.
        let root = build(v.path(), "").unwrap();
        assert_eq!(root.tasks.open, 6);
        let by: Vec<_> = root.subfolders.iter().map(|s| (s.name.as_str(), s.open_tasks)).collect();
        assert_eq!(by, [("Journal", 1), ("Projects", 4)]);
    }

    /// A task database like the ones the kanban uses: Task / Status / Due Date.
    fn task_db(root: &Path, rel: &str, rows: &[(&str, Option<&str>, Option<&str>, &str)]) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let conn = crate::databases::sqlite::open_db(&path).unwrap();
        let cols = [
            ("col_t", "Task", "text", "[]"),
            ("col_s", "Status", "select", r#"["To Do","In Progress","Done"]"#),
            ("col_d", "Due Date", "date", "[]"),
        ];
        for (i, (id, name, t, o)) in cols.iter().enumerate() {
            conn.execute(
                "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, name, t, o, i as i64],
            )
            .unwrap();
            conn.execute(&format!("ALTER TABLE data ADD COLUMN {id} TEXT"), []).unwrap();
        }
        for (i, (title, status, due, updated)) in rows.iter().enumerate() {
            conn.execute(
                "INSERT INTO data (_row_id, _created_at, _updated_at, _position, col_t, col_s, col_d) \
                 VALUES (?1, 'x', ?2, ?3, ?4, ?5, ?6)",
                params![format!("row_{i}"), updated, i as i64, title, status, due],
            )
            .unwrap();
        }
    }

    #[test]
    fn database_tasks_count_alongside_markdown_tasks() {
        let v = vault();
        let sidecar = crate::tasks::storage::sidecar_path_for_root(v.path());
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Active/Box/Build log.md", "- [ ] glue\n- [x] cut\n", &[], 1_000)
            .unwrap();
        task_db(
            v.path(),
            "Projects/Active/Box/Task.hnotesdb",
            &[
                ("Sand", Some("To Do"), None, "2026-01-01T00:00:00Z"),
                ("Oil", Some("In Progress"), None, "2026-01-02T00:00:00Z"),
                ("Cut", Some("Done"), None, "2026-01-03T00:00:00Z"),
                ("Plan", None, None, "2026-01-04T00:00:00Z"),
            ],
        );
        task_db(v.path(), "Projects/Task.hnotesdb", &[("Top", Some("To Do"), None, "2026-01-05T00:00:00Z")]);
        let o = build(v.path(), "Projects").unwrap();
        // Markdown 1 open/1 done; databases 4 open (no status counts as open)/1 done.
        assert_eq!((o.tasks.open, o.tasks.done), (5, 2));
        // Active holds Box; Projects/Task.hnotesdb sits directly in Projects.
        assert_eq!(o.subfolders[0].open_tasks, 4);
        let db: Vec<_> = o
            .tasks
            .open_items
            .iter()
            .filter(|t| t.source == TaskSource::Database)
            .map(|t| (t.text.as_str(), t.status.as_deref(), t.row_id.as_deref()))
            .collect();
        // Most recently changed first.
        assert_eq!(
            db,
            [
                ("Top", Some("To Do"), Some("row_0")),
                ("Plan", None, Some("row_3")),
                ("Oil", Some("In Progress"), Some("row_1")),
                ("Sand", Some("To Do"), Some("row_0")),
            ]
        );
        let json = serde_json::to_value(&o.tasks.open_items[0]).unwrap();
        assert_eq!(json["source"], "database");
        assert!(json.get("line_number").is_none());
        let md = o.tasks.open_items.iter().find(|t| t.source == TaskSource::Markdown).unwrap();
        assert_eq!((md.text.as_str(), md.line_number), ("glue", Some(1)));
        assert_eq!(serde_json::to_value(md).unwrap()["source"], "markdown");
    }

    #[test]
    fn tasks_due_soon_come_first() {
        let v = vault();
        let today = chrono::Local::now().date_naive();
        let day = |n: i64| (today + chrono::Duration::days(n)).format("%Y-%m-%d").to_string();
        let (late, soon, later) = (day(-3), day(2), day(30));
        task_db(
            v.path(),
            "Projects/Task.hnotesdb",
            &[
                ("Later", Some("To Do"), Some(&later), "2026-01-09T00:00:00Z"),
                ("Soon", Some("To Do"), Some(&soon), "2026-01-01T00:00:00Z"),
                ("Overdue", Some("To Do"), Some(&late), "2026-01-01T00:00:00Z"),
                ("Undated", Some("To Do"), None, "2026-01-05T00:00:00Z"),
            ],
        );
        let o = build(v.path(), "Projects").unwrap();
        let texts: Vec<_> = o.tasks.open_items.iter().map(|t| t.text.as_str()).collect();
        // Overdue and due-soon by date; then the rest by last change.
        assert_eq!(texts, ["Overdue", "Soon", "Later", "Undated"]);
    }

    #[test]
    fn skip_archived_tasks_leaves_out_archived_folders_only_for_tasks() {
        let v = vault();
        let sidecar = crate::tasks::storage::sidecar_path_for_root(v.path());
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/archived/Old/n.md", "- [ ] old md\n", &[], 1).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Plan.md", "- [ ] live md\n", &[], 2).unwrap();
        task_db(v.path(), "Projects/Archived/Lamp/Task.hnotesdb", &[("old db", Some("To Do"), None, "2026-01-01T00:00:00Z")]);
        task_db(v.path(), "Projects/Active/Task.hnotesdb", &[("live db", Some("To Do"), None, "2026-01-01T00:00:00Z")]);
        // A note *named* Archived is not a folder.
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Archived.md", "- [ ] named\n", &[], 3).unwrap();

        let all = build(v.path(), "").unwrap();
        assert_eq!(all.tasks.open, 5);
        let opts = OverviewOptions { skip_archived_tasks: true, ..Default::default() };
        let o = build_with(v.path(), "", &opts).unwrap();
        let mut texts: Vec<_> = o.tasks.open_items.iter().map(|t| t.text.as_str()).collect();
        texts.sort_unstable();
        assert_eq!(texts, ["live db", "live md", "named"]);
        assert_eq!(o.tasks.open, 3);
        // Databases and file counts are unchanged.
        assert_eq!(o.counts.databases, 2);
        assert_eq!(o.databases.len(), 2);
    }

    #[test]
    fn task_folders_and_skip_task_folders_choose_where_tasks_come_from() {
        let v = vault();
        let sidecar = crate::tasks::storage::sidecar_path_for_root(v.path());
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Active/Box/n.md", "- [ ] active\n", &[], 1).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Potential Projects/Idea/n.md", "- [ ] potential\n", &[], 1).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Projects/Activeish.md", "- [ ] sibling\n", &[], 1).unwrap();
        crate::tasks::storage::upsert_for_note(&sidecar, "Journal/today.md", "- [ ] journal\n", &[], 1).unwrap();
        task_db(v.path(), "Projects/Potential Projects/Idea/Task.hnotesdb", &[("potential db", Some("To Do"), None, "2026-01-01T00:00:00Z")]);
        let texts = |opts: OverviewOptions| {
            let o = build_with(v.path(), "", &opts).unwrap();
            let mut t: Vec<String> = o.tasks.open_items.iter().map(|t| t.text.clone()).collect();
            t.sort_unstable();
            assert_eq!(o.tasks.open as usize, t.len());
            t
        };
        // Only these folders; a folder prefix doesn't match a sibling name.
        let only = OverviewOptions { task_folders: vec!["Projects/Active".into(), "/Journal/".into()], ..Default::default() };
        assert_eq!(texts(only), ["active", "journal"]);
        // Everything except one folder (database tasks too).
        let skip = OverviewOptions { skip_task_folders: vec!["Projects/Potential Projects".into()], ..Default::default() };
        assert_eq!(texts(skip), ["active", "journal", "sibling"]);
        // Both: inside Projects, but not Potential Projects.
        let both = OverviewOptions {
            task_folders: vec!["Projects".into()],
            skip_task_folders: vec!["Projects/Potential Projects".into(), String::new()],
            ..Default::default()
        };
        assert_eq!(texts(both), ["active", "sibling"]);
        // The files themselves are still counted.
        assert_eq!(build_with(v.path(), "", &OverviewOptions { task_folders: vec!["Journal".into()], ..Default::default() }).unwrap().counts.databases, 1);
    }

    #[test]
    fn a_database_without_a_done_option_has_no_tasks() {
        let v = vault();
        let db = v.path().join("Projects/Parts.hnotesdb");
        let conn = crate::databases::sqlite::open_db(&db).unwrap();
        conn.execute(
            "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES ('col_s', 'Status', 'select', '[\"In stock\",\"Ordered\"]', 0)",
            [],
        )
        .unwrap();
        conn.execute("ALTER TABLE data ADD COLUMN col_s TEXT", []).unwrap();
        conn.execute("INSERT INTO data (_row_id, _created_at, _updated_at, _position, col_s) VALUES ('r', 'x', 'x', 0, 'Ordered')", [])
            .unwrap();
        drop(conn);
        let o = build(v.path(), "Projects").unwrap();
        assert_eq!((o.tasks.open, o.tasks.done), (0, 0));
        assert_eq!(o.databases[0].rows, Some(1));
    }

    #[test]
    fn no_task_index_means_zero_tasks() {
        let v = vault();
        assert_eq!(build(v.path(), "Projects").unwrap().tasks, TaskStats::default());
    }

    #[test]
    fn root_overview_has_empty_folder_and_name() {
        let v = vault();
        let o = build(v.path(), "").unwrap();
        assert_eq!((o.folder.as_str(), o.name.as_str()), ("", ""));
        assert_eq!(o.counts.notes, 4);
        let names: Vec<_> = o.subfolders.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["Journal", "Projects"]);
        assert_eq!(o.subfolders[1].path, "Projects");
    }

    #[test]
    fn rejects_missing_folders_files_and_escapes() {
        let v = vault();
        assert_eq!(build(v.path(), "Nope").unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_eq!(build(v.path(), "Projects/Plan.md").unwrap_err().kind(), io::ErrorKind::NotFound);
        assert!(build(v.path(), "../").is_err());
    }

    #[test]
    fn writes_nothing() {
        let v = vault();
        let before: Vec<_> = walk(v.path());
        build(v.path(), "Projects").unwrap();
        assert_eq!(walk(v.path()), before);
    }

    fn walk(p: &Path) -> Vec<(String, u64)> {
        let mut out = Vec::new();
        for e in fs::read_dir(p).unwrap() {
            let e = e.unwrap();
            if e.path().is_dir() {
                out.extend(walk(&e.path()));
            } else {
                out.push((e.path().display().to_string(), e.metadata().unwrap().len()));
            }
        }
        out.sort();
        out
    }
}

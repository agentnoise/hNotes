//! Live statistics for a folder's overview page.
//!
//! Computed on request from the filesystem, the §53 task index and the
//! folder's databases. Nothing is written: the overview note itself stays the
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

/// Recently changed notes returned.
pub const RECENT_LIMIT: usize = 8;
/// Open tasks listed (the total is always counted in full).
pub const OPEN_TASK_LIMIT: usize = 10;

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
    /// Open markdown tasks below this subfolder (§53 index).
    pub open_tasks: i64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct DatabaseStat {
    pub name: String,
    pub path: String,
    /// `None` when the file could not be read as a database.
    pub rows: Option<i64>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct OpenTask {
    pub path: String,
    pub line_number: i64,
    pub text: String,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct TaskStats {
    pub open: i64,
    pub done: i64,
    /// Newest notes' open tasks first, at most [`OPEN_TASK_LIMIT`].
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
    /// Markdown checkbox tasks (§53 index) below the folder.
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

/// Build the overview for `folder` (workspace-relative; `""` for the root).
///
/// # Errors
/// `InvalidInput`/`PermissionDenied` for a path outside the workspace,
/// `NotFound` when the folder does not exist or is not a directory.
pub fn build(root: &Path, folder: &str) -> io::Result<FolderOverview> {
    let folder = folder.trim_matches('/');
    let canonical_root = root.canonicalize()?;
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
        let inner = if folder_rel.is_empty() {
            rel_s.as_str()
        } else {
            rel_s.strip_prefix(&format!("{folder_rel}/")).unwrap_or(&rel_s)
        };
        if let Some((first, _)) = inner.split_once('/') {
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
            databases.push(DatabaseStat { name: db_name, path: rel_s, rows: count_rows(abs) });
        }
        ControlFlow::Continue(())
    })
    .map(|_| ())?;

    recent.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.path.cmp(&b.path)));
    recent.truncate(RECENT_LIMIT);
    databases.sort_by(|a, b| a.path.cmp(&b.path));

    let open_by_sub = open_tasks_by_subfolder(&canonical_root, &folder_rel).unwrap_or_default();
    let subfolders = sub
        .into_iter()
        .map(|(n, (notes, lm))| {
            let path = if folder_rel.is_empty() { n.clone() } else { format!("{folder_rel}/{n}") };
            let ov = overview_note_name(&n);
            let overview_path = dir.join(&n).join(&ov).is_file().then(|| format!("{path}/{ov}"));
            let open_tasks = open_by_sub.get(&n).copied().unwrap_or(0);
            SubfolderStat { name: n, path, notes, last_modified: lm, overview_path, open_tasks }
        })
        .collect();

    let tasks = task_stats(&canonical_root, &folder_rel).unwrap_or_default();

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

/// Open-task counts below `folder_rel`, keyed by immediate subfolder name.
/// Tasks in notes directly inside the folder are not counted here.
fn open_tasks_by_subfolder(root: &Path, folder_rel: &str) -> io::Result<BTreeMap<String, i64>> {
    let sidecar = crate::tasks::storage::sidecar_path_for_root(root);
    let mut out = BTreeMap::new();
    if !sidecar.is_file() {
        return Ok(out);
    }
    let conn = open_db_readonly(&sidecar)?;
    let prefix = if folder_rel.is_empty() { String::new() } else { format!("{folder_rel}/") };
    let mut stmt = conn
        .prepare(
            "SELECT path, COUNT(*) FROM tasks \
             WHERE done = 0 AND substr(path, 1, length(?1)) = ?1 GROUP BY path",
        )
        .map_err(rusqlite_to_io)?;
    let rows = stmt
        .query_map(params![prefix], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
        .map_err(rusqlite_to_io)?;
    for row in rows {
        let (path, n) = row.map_err(rusqlite_to_io)?;
        if let Some((first, _)) = path[prefix.len()..].split_once('/') {
            *out.entry(first.to_string()).or_insert(0) += n;
        }
    }
    Ok(out)
}

/// Row count of an `.hnotesdb`, opened read-only. `None` if unreadable.
fn count_rows(db: &Path) -> Option<i64> {
    let conn = open_db_readonly(db).ok()?;
    conn.query_row("SELECT COUNT(*) FROM data", [], |r| r.get(0)).ok()
}

/// Open/done counts and the newest open tasks below `folder_rel`, from the
/// §53 sidecar. A missing sidecar means no indexed tasks yet.
fn task_stats(root: &Path, folder_rel: &str) -> io::Result<TaskStats> {
    let sidecar = crate::tasks::storage::sidecar_path_for_root(root);
    if !sidecar.is_file() {
        return Ok(TaskStats::default());
    }
    let conn = open_db_readonly(&sidecar)?;
    // Prefix match without LIKE, so `_`/`%` in folder names are literal.
    let prefix = if folder_rel.is_empty() { String::new() } else { format!("{folder_rel}/") };
    let filter = "substr(path, 1, length(?1)) = ?1";
    let (open, done): (i64, i64) = conn
        .query_row(
            &format!(
                "SELECT COALESCE(SUM(done = 0), 0), COALESCE(SUM(done != 0), 0) \
                 FROM tasks WHERE {filter}"
            ),
            params![prefix],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(rusqlite_to_io)?;
    let mut stmt = conn
        .prepare(&format!(
            "SELECT path, line_number, text FROM tasks WHERE done = 0 AND {filter} \
             ORDER BY note_modified DESC, path, line_number LIMIT ?2"
        ))
        .map_err(rusqlite_to_io)?;
    let open_items = stmt
        .query_map(params![prefix, OPEN_TASK_LIMIT as i64], |r| {
            Ok(OpenTask { path: r.get(0)?, line_number: r.get(1)?, text: r.get(2)? })
        })
        .map_err(rusqlite_to_io)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(rusqlite_to_io)?;
    Ok(TaskStats { open, done, open_items })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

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

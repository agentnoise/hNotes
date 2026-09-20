//! §62 — git operations over a workspace root, via libgit2 (the `git2` crate).
//!
//! Each workspace root is its own repository. v1 supports: init (with a
//! sensible `.gitignore`), status, and a manual "commit everything" that first
//! dual-writes a deterministic `.sql` dump beside each user `.hnotesdb` so
//! databases get diffable history (the binaries are git-ignored). Push/pull and
//! history/restore land in later phases.

use std::io;
use std::path::{Path, PathBuf};

use git2::{Cred, IndexAddOption, PushOptions, RemoteCallbacks, Repository, Signature};

use super::dump;

/// `.gitignore` hnotes writes on init: derived indexes and binary databases are
/// excluded; databases are versioned through their `.sql` dumps instead.
const GITIGNORE: &str = "\
# hnotes-managed — derived indexes (rebuilt from notes), never versioned
.hnotes/
.hnotes_embeddings.db
.hnotes_embeddings.db-wal
.hnotes_embeddings.db-shm

# Binary SQLite databases — versioned via their .sql dumps (tracked) instead
*.hnotesdb
*.hnotesdb-wal
*.hnotesdb-shm

# transient
*.tmp
";

/// A snapshot of a workspace repo's state for the status endpoint.
#[derive(Debug, Clone, serde::Serialize, Default)]
pub struct RepoStatus {
    pub initialized: bool,
    /// Uncommitted changes present (staged or in the working tree, excluding
    /// ignored files).
    pub dirty: bool,
    /// Number of changed paths (best-effort count for the UI).
    pub changed: usize,
    /// Total commits on HEAD, or 0 when there are none yet.
    pub commits: usize,
    /// Short summary of HEAD, or None before the first commit.
    pub head_summary: Option<String>,
}

fn io_err(e: git2::Error) -> io::Error {
    io::Error::other(format!("git: {}", e.message()))
}

/// Whether `root` already contains a git repository.
pub fn is_repo(root: &Path) -> bool {
    Repository::open(root).is_ok()
}

/// Initialize a repo at `root` (idempotent) and write the hnotes `.gitignore`
/// if one isn't present.
pub fn init(root: &Path) -> io::Result<()> {
    Repository::init(root).map_err(io_err)?;
    let gitignore = root.join(".gitignore");
    if !gitignore.exists() {
        std::fs::write(&gitignore, GITIGNORE)?;
    }
    Ok(())
}

/// Author/committer signature: the repo's configured identity, else a stable
/// hnotes default (so commits work on a machine with no global git identity).
fn signature(repo: &Repository) -> Result<Signature<'static>, git2::Error> {
    repo.signature()
        .or_else(|_| Signature::now("hnotes", "hnotes@localhost"))
}

/// Recursively collect user `.hnotesdb` files under `root`, skipping dot-dirs
/// (`.git`, `.hnotes`, …) — those are derived/internal and never dumped.
fn collect_user_dbs(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) {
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
            collect_user_dbs(root, &path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("hnotesdb") {
            out.push(path);
        }
    }
}

/// Export a `.sql` dump beside every user database (dual-write). Best-effort
/// per file: a failed export is logged and skipped rather than aborting the
/// whole commit.
fn export_all_dumps(root: &Path) -> io::Result<()> {
    let mut dbs = Vec::new();
    collect_user_dbs(root, root, &mut dbs);
    for db in dbs {
        match dump::export_db_to_sql(&db) {
            Ok(sql) => {
                let dump_path = dump::dump_path_for(&db);
                crate::storage::helpers::atomic_write_bytes(&dump_path, sql.as_bytes())?;
            }
            Err(e) => {
                tracing::warn!(db = %db.display(), error = %e, "§62 db dump export failed; skipping");
            }
        }
    }
    Ok(())
}

/// Current status of the workspace repo.
pub fn status(root: &Path) -> io::Result<RepoStatus> {
    let repo = match Repository::open(root) {
        Ok(r) => r,
        Err(_) => return Ok(RepoStatus::default()), // not a repo yet
    };

    let mut opts = git2::StatusOptions::new();
    opts.include_ignored(false).include_untracked(true);
    let statuses = repo.statuses(Some(&mut opts)).map_err(io_err)?;
    let changed = statuses
        .iter()
        .filter(|e| !e.status().is_empty() && !e.status().contains(git2::Status::IGNORED))
        .count();

    let (commits, head_summary) = match repo.head().ok().and_then(|h| h.target()) {
        Some(oid) => {
            let mut count = 0usize;
            let mut summary = None;
            if let Ok(commit) = repo.find_commit(oid) {
                summary = commit.summary().map(|s| s.to_string());
            }
            if let Ok(mut walk) = repo.revwalk() {
                if walk.push(oid).is_ok() {
                    count = walk.filter_map(|r| r.ok()).count();
                }
            }
            (count, summary)
        }
        None => (0, None),
    };

    Ok(RepoStatus {
        initialized: true,
        dirty: changed > 0,
        changed,
        commits,
        head_summary,
    })
}

/// Dual-write DB dumps, stage everything (honoring `.gitignore`), and commit.
/// Returns the new commit's short id, or `None` when there was nothing to
/// commit.
pub fn commit_all(root: &Path, message: &str) -> io::Result<Option<String>> {
    export_all_dumps(root)?;
    let repo = Repository::open(root).map_err(io_err)?;

    let mut index = repo.index().map_err(io_err)?;
    // add_all honors .gitignore (no FORCE), so binary .hnotesdb are skipped
    // while their .sql dumps and notes/canvases are staged. It also records
    // deletions of tracked files.
    index
        .add_all(["*"].iter(), IndexAddOption::DEFAULT, None)
        .map_err(io_err)?;
    index.write().map_err(io_err)?;
    let tree_id = index.write_tree().map_err(io_err)?;
    let tree = repo.find_tree(tree_id).map_err(io_err)?;

    let parent_commit = repo
        .head()
        .ok()
        .and_then(|h| h.target())
        .and_then(|oid| repo.find_commit(oid).ok());

    // Nothing changed since the last commit → no-op.
    if let Some(parent) = &parent_commit {
        if parent.tree_id() == tree_id {
            return Ok(None);
        }
    }

    let sig = signature(&repo).map_err(io_err)?;
    let msg = if message.trim().is_empty() { "Update notes" } else { message.trim() };
    let parents: Vec<&git2::Commit> = parent_commit.iter().collect();
    let oid = repo
        .commit(Some("HEAD"), &sig, &sig, msg, &tree, &parents)
        .map_err(io_err)?;

    Ok(Some(format!("{:.8}", oid)))
}

/// One commit in a history listing.
#[derive(Debug, Clone, serde::Serialize)]
pub struct CommitInfo {
    /// Short id (for display).
    pub id: String,
    /// Full 40-char id (for diff/restore requests).
    pub full_id: String,
    pub summary: String,
    pub author: String,
    /// Commit time, Unix epoch seconds.
    pub timestamp: i64,
}

/// The blob oid at `path` in `tree`, or None when the path isn't present.
fn path_oid(tree: &git2::Tree, path: &str) -> Option<git2::Oid> {
    tree.get_path(Path::new(path)).ok().map(|e| e.id())
}

/// Whether `commit` changed `path` relative to its first parent (added,
/// removed, or modified). The initial commit "touches" any path it contains.
fn commit_touched(commit: &git2::Commit, path: &str) -> bool {
    let this = commit.tree().ok().and_then(|t| path_oid(&t, path));
    match commit.parent(0) {
        Ok(parent) => {
            let prev = parent.tree().ok().and_then(|t| path_oid(&t, path));
            this != prev
        }
        Err(_) => this.is_some(), // root commit
    }
}

/// Commit history, newest first. When `path` is given, only commits that
/// changed that file are returned (per-note history).
pub fn log(root: &Path, path: Option<&str>, limit: usize) -> io::Result<Vec<CommitInfo>> {
    let repo = match Repository::open(root) {
        Ok(r) => r,
        Err(_) => return Ok(Vec::new()),
    };
    let mut walk = repo.revwalk().map_err(io_err)?;
    if walk.push_head().is_err() {
        return Ok(Vec::new()); // no commits yet
    }
    walk.set_sorting(git2::Sort::TIME).map_err(io_err)?;

    let mut out = Vec::new();
    for oid in walk {
        let oid = match oid {
            Ok(o) => o,
            Err(_) => continue,
        };
        let commit = match repo.find_commit(oid) {
            Ok(c) => c,
            Err(_) => continue,
        };
        if let Some(p) = path {
            if !commit_touched(&commit, p) {
                continue;
            }
        }
        out.push(CommitInfo {
            id: format!("{:.8}", oid),
            full_id: oid.to_string(),
            summary: commit.summary().unwrap_or("").to_string(),
            author: commit.author().name().unwrap_or("").to_string(),
            timestamp: commit.time().seconds(),
        });
        if out.len() >= limit {
            break;
        }
    }
    Ok(out)
}

/// Unified diff for `path` at commit `rev` versus its first parent.
pub fn diff_for(root: &Path, rev: &str, path: &str) -> io::Result<String> {
    let repo = Repository::open(root).map_err(io_err)?;
    let commit = repo
        .revparse_single(rev)
        .and_then(|o| o.peel_to_commit())
        .map_err(io_err)?;
    let tree = commit.tree().map_err(io_err)?;
    let parent_tree = commit.parent(0).ok().and_then(|p| p.tree().ok());

    let mut opts = git2::DiffOptions::new();
    opts.pathspec(path);
    let diff = repo
        .diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut opts))
        .map_err(io_err)?;

    let mut buf = String::new();
    diff.print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
        match line.origin() {
            '+' | '-' | ' ' => buf.push(line.origin()),
            _ => {}
        }
        buf.push_str(std::str::from_utf8(line.content()).unwrap_or(""));
        true
    })
    .map_err(io_err)?;
    Ok(buf)
}

/// Restore `path` to its content at commit `rev`, writing it into the working
/// tree. When restoring a database's `.sql` dump, also rebuild the binary DB
/// from it so the change is live.
pub fn restore(root: &Path, rev: &str, path: &str) -> io::Result<()> {
    let repo = Repository::open(root).map_err(io_err)?;
    let commit = repo
        .revparse_single(rev)
        .and_then(|o| o.peel_to_commit())
        .map_err(io_err)?;
    let tree = commit.tree().map_err(io_err)?;
    let entry = tree
        .get_path(Path::new(path))
        .map_err(|e| io::Error::new(io::ErrorKind::NotFound, format!("git: {}", e.message())))?;
    let obj = entry.to_object(&repo).map_err(io_err)?;
    let blob = obj
        .as_blob()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "path is not a file at that revision"))?;

    let dest = root.join(path);
    crate::storage::helpers::atomic_write_bytes(&dest, blob.content())?;

    // Restoring a DB dump rebuilds the binary so the workspace stays consistent.
    if path.ends_with(".hnotesdb.sql") {
        let db_path = root.join(path.trim_end_matches(".sql"));
        if let Ok(sql) = std::str::from_utf8(blob.content()) {
            dump::import_sql_to_db(sql, &db_path)?;
        }
    }
    Ok(())
}

/// The "origin" remote URL, if one is configured. Non-secret (a well-formed
/// URL never carries the token — that lives in the encrypted creds store).
pub fn get_remote_url(root: &Path) -> io::Result<Option<String>> {
    let repo = Repository::open(root).map_err(io_err)?;
    Ok(repo
        .find_remote("origin")
        .ok()
        .and_then(|r| r.url().map(String::from)))
}

/// Set (or create) the "origin" remote URL.
pub fn set_remote_url(root: &Path, url: &str) -> io::Result<()> {
    let repo = Repository::open(root).map_err(io_err)?;
    if repo.find_remote("origin").is_ok() {
        repo.remote_set_url("origin", url).map_err(io_err)?;
    } else {
        repo.remote("origin", url).map_err(io_err)?;
    }
    Ok(())
}

/// The short name of the current branch (falls back to "master" on a detached
/// or unborn HEAD so the first push has a sensible target).
fn current_branch(repo: &Repository) -> String {
    repo.head()
        .ok()
        .and_then(|h| h.shorthand().map(String::from))
        .unwrap_or_else(|| "master".to_string())
}

/// Push the current branch to `origin` over HTTPS, authenticating with a
/// username + Personal Access Token. Returns the branch that was pushed.
pub fn push(root: &Path, username: &str, token: &str) -> io::Result<String> {
    let repo = Repository::open(root).map_err(io_err)?;
    let mut remote = repo.find_remote("origin").map_err(|_| {
        io::Error::new(
            io::ErrorKind::NotFound,
            "no 'origin' remote — set a remote URL first",
        )
    })?;

    let branch = current_branch(&repo);
    let refspec = format!("refs/heads/{b}:refs/heads/{b}", b = branch);

    let mut callbacks = RemoteCallbacks::new();
    let (user, pass) = (username.to_string(), token.to_string());
    callbacks.credentials(move |_url, _user_from_url, _allowed| {
        Cred::userpass_plaintext(&user, &pass)
    });

    let mut opts = PushOptions::new();
    opts.remote_callbacks(callbacks);
    remote
        .push(&[refspec.as_str()], Some(&mut opts))
        .map_err(io_err)?;
    Ok(branch)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, content: &str) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, content).unwrap();
    }

    #[test]
    fn init_creates_repo_and_gitignore() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!is_repo(dir.path()));
        init(dir.path()).unwrap();
        assert!(is_repo(dir.path()));
        assert!(dir.path().join(".gitignore").exists());
        let st = status(dir.path()).unwrap();
        assert!(st.initialized);
        assert_eq!(st.commits, 0);
    }

    #[test]
    fn remote_url_set_get_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        assert_eq!(get_remote_url(root).unwrap(), None);
        set_remote_url(root, "https://example.com/me/repo.git").unwrap();
        assert_eq!(
            get_remote_url(root).unwrap().as_deref(),
            Some("https://example.com/me/repo.git")
        );
        // Updating replaces, doesn't duplicate.
        set_remote_url(root, "https://example.com/me/other.git").unwrap();
        assert_eq!(
            get_remote_url(root).unwrap().as_deref(),
            Some("https://example.com/me/other.git")
        );
    }

    #[test]
    fn commit_versions_notes_and_dumps_dbs_but_ignores_binaries() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        write(root, "note.md", "# hello");
        // A user database with one row.
        let db = root.join("projects/tracker.hnotesdb");
        std::fs::create_dir_all(db.parent().unwrap()).unwrap();
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch("CREATE TABLE t(id INTEGER); INSERT INTO t VALUES(1);").unwrap();
        drop(conn);

        let oid = commit_all(root, "first").unwrap();
        assert!(oid.is_some());

        // The .sql dump was written and tracked; the binary is ignored.
        assert!(db.with_extension("hnotesdb.sql").exists());
        let repo = Repository::open(root).unwrap();
        let head = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(head.get_path(Path::new("note.md")).is_ok());
        assert!(head.get_path(Path::new("projects/tracker.hnotesdb.sql")).is_ok());
        assert!(head.get_path(Path::new("projects/tracker.hnotesdb")).is_err()); // ignored

        // Clean tree right after commit.
        assert!(!status(root).unwrap().dirty);
        // Second commit with no changes is a no-op.
        assert!(commit_all(root, "again").unwrap().is_none());
    }

    #[test]
    fn log_diff_restore_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        write(root, "note.md", "line one\n");
        commit_all(root, "v1").unwrap();
        write(root, "note.md", "line one\nline two\n");
        commit_all(root, "v2").unwrap();

        // Per-path history: newest first, both commits touched note.md.
        let commits = log(root, Some("note.md"), 10).unwrap();
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].summary, "v2");
        assert_eq!(commits[1].summary, "v1");

        // Diff of the latest commit shows the added line.
        let diff = diff_for(root, &commits[0].full_id, "note.md").unwrap();
        assert!(diff.contains("+line two"), "diff should show the added line:\n{diff}");

        // Restore the v1 revision → working file reverts.
        restore(root, &commits[1].full_id, "note.md").unwrap();
        assert_eq!(std::fs::read_to_string(root.join("note.md")).unwrap(), "line one\n");
    }
}

//! §62 — git operations over a workspace root, via libgit2 (the `git2` crate).
//!
//! Each workspace root is its own repository. v1 supports: init (with a
//! sensible `.gitignore`), status, and a manual "commit everything". Databases
//! are versioned through their §78 text twins (`<db>.hnotesdb.jsonl`, see
//! `databases::twin`); the SQLite binaries are git-ignored and rebuilt from the
//! twins after a pull, a restore, or on startup. Older repos carried `.sql`
//! dumps (`dump.rs`): they're still read when no twin exists, and the next
//! commit replaces them with twins.

use std::io;
use std::path::{Path, PathBuf};

use git2::build::CheckoutBuilder;
use git2::{
    Cred, FetchOptions, FileFavor, IndexAddOption, MergeOptions, PushOptions, RemoteCallbacks,
    Repository, Signature,
};

use super::dump;

/// `.gitignore` hnotes writes on init: derived indexes and binary databases are
/// excluded; databases are versioned through their `.jsonl` text twins instead.
/// Inside `.hnotes/`, user-authored data stays tracked: workspace config
/// (`config/`) and PDF annotations (`pdf-annotations/`).
const GITIGNORE: &str = "\
# hnotes-managed — derived indexes (rebuilt from notes), never versioned
.hnotes/*
!.hnotes/config/
!.hnotes/pdf-annotations/
.hnotes_embeddings.db
.hnotes_embeddings.db-wal
.hnotes_embeddings.db-shm

# Binary SQLite databases — versioned via their .jsonl text twins (tracked) instead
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
    /// Commits HEAD is ahead of its `origin` tracking branch (unpushed). 0 when
    /// there's no fetched upstream to compare against.
    pub ahead: usize,
    /// Commits HEAD is behind its `origin` tracking branch (unpulled). Reflects
    /// the last fetch — call fetch/pull to refresh.
    pub behind: usize,
}

fn io_err(e: git2::Error) -> io::Error {
    io::Error::other(format!("git: {}", e.message()))
}

/// Whether `root` already contains a git repository.
pub fn is_repo(root: &Path) -> bool {
    Repository::open(root).is_ok()
}

/// First line of the block hnotes writes into `.gitignore`; marks the file
/// (or at least that block) as hnotes-managed.
const GITIGNORE_HEADER: &str = "# hnotes-managed";

/// The line older hnotes versions wrote, which ignored ALL of `.hnotes/`
/// (including the user's workspace config and PDF annotations).
const LEGACY_HNOTES_LINE: &str = ".hnotes/";

/// Lines that replace [`LEGACY_HNOTES_LINE`].
const HNOTES_LINES: [&str; 3] = [".hnotes/*", "!.hnotes/config/", "!.hnotes/pdf-annotations/"];

/// Initialize a repo at `root` (idempotent) and write the hnotes `.gitignore`
/// (or bring an older hnotes-written one up to date).
pub fn init(root: &Path) -> io::Result<()> {
    Repository::init(root).map_err(io_err)?;
    ensure_gitignore(root)
}

/// Write the hnotes `.gitignore` if missing; otherwise migrate an older
/// hnotes-written one, replacing its blanket `.hnotes/` line with rules that
/// keep `.hnotes/config/` and `.hnotes/pdf-annotations/` tracked. Only a
/// `.hnotes/` line that follows the hnotes header is touched, so a
/// `.gitignore` the user wrote themselves is never rewritten. Idempotent.
pub fn ensure_gitignore(root: &Path) -> io::Result<()> {
    let path = root.join(".gitignore");
    let text = match std::fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return std::fs::write(&path, GITIGNORE);
        }
        Err(e) => return Err(e),
    };
    let mut in_hnotes_block = false;
    let mut changed = false;
    let mut out: Vec<&str> = Vec::new();
    for line in text.lines() {
        if line.starts_with(GITIGNORE_HEADER) {
            in_hnotes_block = true;
        } else if line.trim().is_empty() {
            in_hnotes_block = false;
        }
        if in_hnotes_block && line.trim() == LEGACY_HNOTES_LINE {
            out.extend(HNOTES_LINES);
            changed = true;
        } else {
            out.push(line);
        }
    }
    if !changed {
        return Ok(());
    }
    let mut new_text = out.join("\n");
    if text.ends_with('\n') {
        new_text.push('\n');
    }
    crate::storage::helpers::atomic_write_bytes(&path, new_text.as_bytes())
}

/// Author/committer signature: the repo's configured identity, else a stable
/// hnotes default (so commits work on a machine with no global git identity).
fn signature(repo: &Repository) -> Result<Signature<'static>, git2::Error> {
    repo.signature()
        .or_else(|_| Signature::now("hnotes", "hnotes@localhost"))
}

/// Current status of the workspace repo.
pub fn status(root: &Path) -> io::Result<RepoStatus> {
    let repo = match Repository::open(root) {
        Ok(r) => r,
        Err(_) => return Ok(RepoStatus::default()), // not a repo yet
    };
    // Bring an older hnotes .gitignore up to date first, so the change count
    // already includes newly-tracked workspace config / PDF annotations.
    ensure_gitignore(root)?;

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

    let (ahead, behind) = ahead_behind(&repo).unwrap_or((0, 0));

    Ok(RepoStatus {
        initialized: true,
        dirty: changed > 0,
        changed,
        commits,
        head_summary,
        ahead,
        behind,
    })
}

/// Commits HEAD is ahead/behind its `origin/<branch>` tracking ref, based on
/// the last fetch. `None` when there's no HEAD or no fetched upstream.
fn ahead_behind(repo: &Repository) -> Option<(usize, usize)> {
    let local = repo.head().ok()?.target()?;
    let branch = repo.head().ok()?.shorthand()?.to_string();
    let upstream = repo
        .find_reference(&format!("refs/remotes/origin/{branch}"))
        .ok()?
        .target()?;
    repo.graph_ahead_behind(local, upstream).ok()
}

/// Refresh database text twins, stage everything (honoring `.gitignore`), and commit.
/// Returns the new commit's short id, or `None` when there was nothing to
/// commit.
pub fn commit_all(root: &Path, message: &str) -> io::Result<Option<String>> {
    ensure_gitignore(root)?;
    // Legacy `.sql` dumps with no twin yet: make sure their database exists
    // before exporting it (a clone of an older repo).
    rebuild_dbs_from_dumps(root, true)?;
    crate::databases::twin::export_all(root)?;
    let repo = Repository::open(root).map_err(io_err)?;

    let mut index = repo.index().map_err(io_err)?;
    // add_all honors .gitignore (no FORCE), so binary .hnotesdb are skipped
    // while their .jsonl twins and notes/canvases are staged (and removed .sql
    // dumps are recorded as deletions). It also records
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
/// tree. When restoring a database's text twin (or an older `.sql` dump), also
/// rebuild the binary DB from it so the change is live.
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

    // Restoring a database's text rebuilds the binary so the change is live.
    if path.ends_with(".hnotesdb.jsonl") {
        crate::databases::twin::sync_one(&dest)?;
    } else if path.ends_with(".hnotesdb.sql") {
        let db_path = root.join(path.trim_end_matches(".sql"));
        if let Ok(sql) = std::str::from_utf8(blob.content()) {
            dump::import_sql_to_db(sql, &db_path)?;
            // Keep the twin in step with what was restored.
            crate::databases::twin::export(&db_path)?;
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

/// Remote callbacks that authenticate with an HTTPS username + token.
fn auth_callbacks(username: &str, token: &str) -> RemoteCallbacks<'static> {
    let (user, pass) = (username.to_string(), token.to_string());
    let mut cbs = RemoteCallbacks::new();
    cbs.credentials(move |_url, _user_from_url, _allowed| Cred::userpass_plaintext(&user, &pass));
    cbs
}

fn origin<'a>(repo: &'a Repository) -> io::Result<git2::Remote<'a>> {
    repo.find_remote("origin").map_err(|_| {
        io::Error::new(
            io::ErrorKind::NotFound,
            "no 'origin' remote — set a remote URL first",
        )
    })
}

/// Push the current branch to `origin` over HTTPS, authenticating with a
/// username + Personal Access Token. Returns the branch that was pushed.
pub fn push(root: &Path, username: &str, token: &str) -> io::Result<String> {
    let repo = Repository::open(root).map_err(io_err)?;
    let mut remote = origin(&repo)?;
    let branch = current_branch(&repo);
    let refspec = format!("refs/heads/{b}:refs/heads/{b}", b = branch);

    let mut opts = PushOptions::new();
    opts.remote_callbacks(auth_callbacks(username, token));
    remote
        .push(&[refspec.as_str()], Some(&mut opts))
        .map_err(io_err)?;
    Ok(branch)
}

/// Fetch the current branch from `origin`, updating its remote-tracking ref
/// (`refs/remotes/origin/<branch>`) so ahead/behind counts reflect the remote.
pub fn fetch(root: &Path, username: &str, token: &str) -> io::Result<()> {
    let repo = Repository::open(root).map_err(io_err)?;
    let mut remote = origin(&repo)?;
    let branch = current_branch(&repo);
    // Explicit refspec so the tracking ref updates even on a repo that was never
    // cloned (our `remote add` doesn't configure fetch refspecs).
    let refspec = format!("+refs/heads/{b}:refs/remotes/origin/{b}", b = branch);

    let mut opts = FetchOptions::new();
    opts.remote_callbacks(auth_callbacks(username, token));
    remote
        .fetch(&[refspec.as_str()], Some(&mut opts), None)
        .map_err(io_err)?;
    Ok(())
}

/// Result of a pull.
#[derive(Debug, Clone, serde::Serialize)]
pub struct PullOutcome {
    pub branch: String,
    /// The working tree changed (fast-forward or merge). False when already
    /// up to date.
    pub changed: bool,
    /// A merge commit was created because local and remote had diverged.
    pub merged: bool,
    /// Paths where local and remote both changed. Local content was kept
    /// (last-writer-wins); the remote version is preserved as `<path>.conflict`
    /// (for a modify/delete conflict where the remote deleted, there is no
    /// remote version to preserve, so only the path is reported).
    pub conflicts: Vec<String>,
    /// Every path the pull added, changed or deleted (the commit before
    /// against the commit after), for re-indexing. Not sent to the client.
    #[serde(skip)]
    pub touched: Vec<String>,
}

/// Fetch then integrate `origin` into the current branch. Fast-forwards when
/// possible; on a diverged history it performs a **last-writer-wins merge**:
/// local content wins every conflict, and the remote's conflicting version is
/// written alongside as `<path>.conflict` so nothing is lost. The merge is
/// recorded as a normal two-parent commit. Binary databases are rebuilt from
/// their text twins afterward.
pub fn pull(root: &Path, username: &str, token: &str) -> io::Result<PullOutcome> {
    fetch(root, username, token)?;
    let repo = Repository::open(root).map_err(io_err)?;
    let branch = current_branch(&repo);
    let refname = format!("refs/heads/{branch}");

    let upstream_ref = format!("refs/remotes/origin/{branch}");
    let upstream = repo
        .find_reference(&upstream_ref)
        .map_err(|_| io::Error::new(io::ErrorKind::NotFound, "nothing fetched from origin yet"))?;
    let fetch_oid = upstream
        .target()
        .ok_or_else(|| io::Error::other("origin ref has no target"))?;
    let annotated = repo
        .reference_to_annotated_commit(&upstream)
        .map_err(io_err)?;

    let (analysis, _) = repo.merge_analysis(&[&annotated]).map_err(io_err)?;
    // Where HEAD was, to list what the pull changes (none on an unborn branch).
    let before = repo.head().ok().and_then(|h| h.target());

    if analysis.is_up_to_date() {
        return Ok(PullOutcome {
            branch,
            changed: false,
            merged: false,
            conflicts: Vec::new(),
            touched: Vec::new(),
        });
    }

    if analysis.is_fast_forward() || analysis.is_unborn() {
        // Move the branch ref to the fetched commit, sync the working tree, and
        // rebuild databases from their text.
        match repo.find_reference(&refname) {
            Ok(mut r) => {
                r.set_target(fetch_oid, "pull: fast-forward").map_err(io_err)?;
            }
            Err(_) => {
                // Unborn branch (no local commits yet) — create it at the tip.
                repo.reference(&refname, fetch_oid, true, "pull: create from origin")
                    .map_err(io_err)?;
            }
        }
        repo.set_head(&refname).map_err(io_err)?;
        repo.checkout_head(Some(CheckoutBuilder::new().force()))
            .map_err(io_err)?;
        sync_databases(root, false)?;
        let touched = touched_paths(&repo, before)?;
        return Ok(PullOutcome {
            branch,
            changed: true,
            merged: false,
            conflicts: Vec::new(),
            touched,
        });
    }

    // Diverged → last-writer-wins merge.
    let local_commit = repo.head().map_err(io_err)?.peel_to_commit().map_err(io_err)?;
    let remote_commit = upstream.peel_to_commit().map_err(io_err)?;

    // 1) A plain merge surfaces the conflicts and lets us capture the remote's
    //    side of each before we discard it in favour of local content.
    let conflict_index = repo
        .merge_commits(&local_commit, &remote_commit, None)
        .map_err(io_err)?;
    let mut conflicts: Vec<String> = Vec::new();
    let mut to_preserve: Vec<(String, git2::Oid)> = Vec::new();
    if conflict_index.has_conflicts() {
        for c in conflict_index.conflicts().map_err(io_err)? {
            let c = c.map_err(io_err)?;
            if let Some(their) = c.their {
                // Remote has a version worth keeping → write it as `.conflict`.
                to_preserve.push((String::from_utf8_lossy(&their.path).into_owned(), their.id));
            } else if let Some(our) = c.our {
                // Remote deleted; local kept. Report the path, nothing to save.
                conflicts.push(String::from_utf8_lossy(&our.path).into_owned());
            }
        }
    }

    // 2) Re-merge favouring local content so the tree is clean (no markers).
    let mut opts = MergeOptions::new();
    opts.file_favor(FileFavor::Ours);
    let mut merged_index = repo
        .merge_commits(&local_commit, &remote_commit, Some(&opts))
        .map_err(io_err)?;
    let tree_oid = merged_index.write_tree_to(&repo).map_err(io_err)?;
    let tree = repo.find_tree(tree_oid).map_err(io_err)?;

    // 3) Record the merge as a two-parent commit and sync the working tree.
    let sig = signature(&repo).map_err(io_err)?;
    let msg = if to_preserve.is_empty() && conflicts.is_empty() {
        "Merge origin".to_string()
    } else {
        format!(
            "Merge origin (local kept for {} conflict(s); remote saved as .conflict)",
            to_preserve.len() + conflicts.len()
        )
    };
    repo.commit(Some(&refname), &sig, &sig, &msg, &tree, &[&local_commit, &remote_commit])
        .map_err(io_err)?;
    repo.set_head(&refname).map_err(io_err)?;
    repo.checkout_head(Some(CheckoutBuilder::new().force()))
        .map_err(io_err)?;

    // 4) Preserve each remote version as an (untracked) `<path>.conflict` file,
    //    after checkout so it isn't clobbered.
    for (path, oid) in to_preserve {
        let blob = repo.find_blob(oid).map_err(io_err)?;
        let dest = root.join(format!("{path}.conflict"));
        crate::storage::helpers::atomic_write_bytes(&dest, blob.content())?;
        conflicts.push(path);
    }

    sync_databases(root, false)?;
    let touched = touched_paths(&repo, before)?;
    Ok(PullOutcome {
        branch,
        changed: true,
        merged: true,
        conflicts,
        touched,
    })
}

/// Paths that differ between the commit `before` (none: an empty tree) and
/// the current HEAD: added, changed and deleted files, both sides of a rename.
fn touched_paths(repo: &Repository, before: Option<git2::Oid>) -> io::Result<Vec<String>> {
    let old_tree = match before {
        Some(oid) => Some(repo.find_commit(oid).and_then(|c| c.tree()).map_err(io_err)?),
        None => None,
    };
    let new_tree = repo.head().and_then(|h| h.peel_to_tree()).map_err(io_err)?;
    let diff = repo.diff_tree_to_tree(old_tree.as_ref(), Some(&new_tree), None).map_err(io_err)?;
    let mut paths: Vec<String> = Vec::new();
    for delta in diff.deltas() {
        for path in [delta.old_file().path(), delta.new_file().path()].into_iter().flatten() {
            let path = path.to_string_lossy().replace('\\', "/");
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
    }
    Ok(paths)
}

/// Remove the `origin` remote (the "disconnect" action). Idempotent.
pub fn remove_remote(root: &Path) -> io::Result<()> {
    let repo = Repository::open(root).map_err(io_err)?;
    if repo.find_remote("origin").is_ok() {
        repo.remote_delete("origin").map_err(io_err)?;
    }
    Ok(())
}

/// Bring every binary database in line with the text in the working tree:
/// older `.sql` dumps that have no twin yet, then the §78 twins. After a pull,
/// and on startup for a git workspace (a fresh clone has no binaries).
/// `dumps_only_when_missing`: on startup a `.sql` dump is older than the
/// database beside it, so it only fills in a missing one; after a pull it
/// may be newer (pulled from an older hnotes), so it replaces it.
pub fn sync_databases(root: &Path, dumps_only_when_missing: bool) -> io::Result<usize> {
    rebuild_dbs_from_dumps(root, dumps_only_when_missing)?;
    Ok(crate::databases::twin::sync_from_text(root))
}

/// Collect `*.hnotesdb.sql` dump files under `root`, skipping dot-dirs.
fn collect_sql_dumps(dir: &Path, out: &mut Vec<PathBuf>) {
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
            collect_sql_dumps(&path, out);
        } else if name.ends_with(".hnotesdb.sql") {
            out.push(path);
        }
    }
}

/// Rebuild each binary `.hnotesdb` from an older `.sql` dump, for dumps with
/// no text twin beside them yet (a twin, once there, is what's read).
/// Best-effort per file: a failure is logged and skipped.
fn rebuild_dbs_from_dumps(root: &Path, only_when_missing: bool) -> io::Result<()> {
    let mut dumps = Vec::new();
    collect_sql_dumps(root, &mut dumps);
    for dump_path in dumps {
        let db_path = dump_path.with_extension(""); // drop trailing ".sql"
        if crate::databases::twin::twin_path(&db_path).exists() || (only_when_missing && db_path.exists()) {
            continue;
        }
        match std::fs::read_to_string(&dump_path) {
            Ok(sql) => {
                if let Err(e) = dump::import_sql_to_db(&sql, &db_path) {
                    tracing::warn!(db = %db_path.display(), error = %e, "§62 pull: db rebuild failed; skipping");
                }
            }
            Err(e) => {
                tracing::warn!(dump = %dump_path.display(), error = %e, "§62 pull: reading dump failed; skipping");
            }
        }
    }
    Ok(())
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

    fn ignored(root: &Path, rel: &str) -> bool {
        Repository::open(root).unwrap().is_path_ignored(rel).unwrap()
    }

    #[test]
    fn gitignore_tracks_config_and_annotations_but_not_caches() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        assert!(!ignored(root, ".hnotes/config/ai-prompts.json"));
        assert!(!ignored(root, ".hnotes/pdf-annotations/research--paper.pdf.json"));
        assert!(ignored(root, ".hnotes/tasks.hnotesdb"));
        assert!(ignored(root, ".hnotes/plugins/clipper/state.json"));
        assert!(ignored(root, ".hnotes_embeddings.db"));
        assert!(!ignored(root, "notes/hello.md"));
    }

    #[test]
    fn commit_includes_workspace_config() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        write(root, ".hnotes/config/editor.json", "{\"dropCap\":false}");
        write(root, ".hnotes/tasks.hnotesdb", "cache");
        commit_all(root, "settings").unwrap().expect("a commit");
        let repo = Repository::open(root).unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_path(Path::new(".hnotes/config/editor.json")).is_ok());
        assert!(tree.get_path(Path::new(".hnotes/tasks.hnotesdb")).is_err());
    }

    #[test]
    fn legacy_gitignore_is_migrated_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        Repository::init(root).unwrap();
        let legacy = "# hnotes-managed — derived indexes (rebuilt from notes), never versioned\n.hnotes/\n.hnotes_embeddings.db\n\n# mine\nscratch/\n";
        std::fs::write(root.join(".gitignore"), legacy).unwrap();
        assert!(ignored(root, ".hnotes/config/editor.json"));

        ensure_gitignore(root).unwrap();
        let text = std::fs::read_to_string(root.join(".gitignore")).unwrap();
        assert!(!text.lines().any(|l| l == ".hnotes/"), "legacy line removed: {text}");
        assert!(text.contains("scratch/"), "user lines kept: {text}");
        assert!(!ignored(root, ".hnotes/config/editor.json"));
        assert!(ignored(root, ".hnotes/tasks.hnotesdb"));
        assert!(ignored(root, "scratch/x"));

        // Idempotent.
        ensure_gitignore(root).unwrap();
        assert_eq!(std::fs::read_to_string(root.join(".gitignore")).unwrap(), text);
    }

    #[test]
    fn user_owned_gitignore_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        Repository::init(root).unwrap();
        // No hnotes header: the user wrote this file, so don't rewrite it.
        let mine = ".hnotes/\nbuild/\n";
        std::fs::write(root.join(".gitignore"), mine).unwrap();
        ensure_gitignore(root).unwrap();
        assert_eq!(std::fs::read_to_string(root.join(".gitignore")).unwrap(), mine);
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

    /// The short branch name of a repo (after at least one commit).
    fn branch_of(root: &Path) -> String {
        let r = Repository::open(root).unwrap();
        let head = r.head().unwrap();
        let name = head.shorthand().unwrap().to_string();
        name
    }

    #[test]
    fn fetch_updates_ahead_behind() {
        let remote = tempfile::tempdir().unwrap();
        Repository::init_bare(remote.path()).unwrap();
        let remote_url = remote.path().to_str().unwrap();

        let ws = tempfile::tempdir().unwrap();
        init(ws.path()).unwrap();
        write(ws.path(), "a.md", "one");
        commit_all(ws.path(), "c1").unwrap();
        set_remote_url(ws.path(), remote_url).unwrap();
        push(ws.path(), "x", "x").unwrap();

        // No tracking ref before a fetch.
        let st = status(ws.path()).unwrap();
        assert_eq!((st.ahead, st.behind), (0, 0));

        fetch(ws.path(), "x", "x").unwrap();
        assert_eq!(
            {
                let s = status(ws.path()).unwrap();
                (s.ahead, s.behind)
            },
            (0, 0)
        );

        // A new local commit is one ahead of the (unmoved) tracking ref.
        write(ws.path(), "b.md", "two");
        commit_all(ws.path(), "c2").unwrap();
        let st = status(ws.path()).unwrap();
        assert_eq!((st.ahead, st.behind), (1, 0));
    }

    #[test]
    fn pull_fast_forwards_and_reports_changed() {
        let remote = tempfile::tempdir().unwrap();
        Repository::init_bare(remote.path()).unwrap();
        let remote_url = remote.path().to_str().unwrap();

        // Producer repo: one commit, pushed.
        let ws1 = tempfile::tempdir().unwrap();
        init(ws1.path()).unwrap();
        write(ws1.path(), "note.md", "v1");
        write(ws1.path(), "gone.md", "deleted next");
        commit_all(ws1.path(), "c1").unwrap();
        set_remote_url(ws1.path(), remote_url).unwrap();
        push(ws1.path(), "x", "x").unwrap();

        // Point the bare repo's HEAD at the pushed branch so clone checks it out
        // (avoids init.defaultBranch ambiguity between "master"/"main").
        let branch = branch_of(ws1.path());
        Repository::open_bare(remote.path())
            .unwrap()
            .set_head(&format!("refs/heads/{branch}"))
            .unwrap();

        // Consumer repo: clone.
        let ws2 = tempfile::tempdir().unwrap();
        Repository::clone(remote_url, ws2.path()).unwrap();
        assert_eq!(
            std::fs::read_to_string(ws2.path().join("note.md")).unwrap(),
            "v1"
        );

        // Producer commits again and pushes.
        write(ws1.path(), "note.md", "v2");
        write(ws1.path(), "added.md", "new");
        std::fs::remove_file(ws1.path().join("gone.md")).unwrap();
        commit_all(ws1.path(), "c2").unwrap();
        push(ws1.path(), "x", "x").unwrap();

        // Consumer fast-forwards on pull, and reports what changed.
        let out = pull(ws2.path(), "x", "x").unwrap();
        assert!(out.changed && !out.merged && out.conflicts.is_empty());
        let mut touched = out.touched.clone();
        touched.sort();
        assert_eq!(touched, vec!["added.md".to_string(), "gone.md".to_string(), "note.md".to_string()]);
        assert!(!ws2.path().join("gone.md").exists());
        assert_eq!(
            std::fs::read_to_string(ws2.path().join("note.md")).unwrap(),
            "v2"
        );

        // Second pull is a no-op.
        let out = pull(ws2.path(), "x", "x").unwrap();
        assert!(!out.changed);
    }

    #[test]
    fn pull_diverged_keeps_local_and_saves_remote_conflict() {
        let remote = tempfile::tempdir().unwrap();
        Repository::init_bare(remote.path()).unwrap();
        let remote_url = remote.path().to_str().unwrap();

        // Common base commit, pushed.
        let ws1 = tempfile::tempdir().unwrap();
        init(ws1.path()).unwrap();
        write(ws1.path(), "note.md", "base");
        commit_all(ws1.path(), "base").unwrap();
        set_remote_url(ws1.path(), remote_url).unwrap();
        push(ws1.path(), "x", "x").unwrap();
        let branch = branch_of(ws1.path());
        Repository::open_bare(remote.path())
            .unwrap()
            .set_head(&format!("refs/heads/{branch}"))
            .unwrap();

        // Consumer clones the base.
        let ws2 = tempfile::tempdir().unwrap();
        Repository::clone(remote_url, ws2.path()).unwrap();

        // Both sides edit the SAME file → divergence. The remote also adds a
        // note.
        write(ws1.path(), "note.md", "remote-change");
        write(ws1.path(), "remote-only.md", "from remote");
        commit_all(ws1.path(), "remote edit").unwrap();
        push(ws1.path(), "x", "x").unwrap();

        write(ws2.path(), "note.md", "local-change");
        commit_all(ws2.path(), "local edit").unwrap();

        // Pull merges last-writer-wins: local content stays, remote preserved.
        let out = pull(ws2.path(), "x", "x").unwrap();
        assert!(out.changed && out.merged);
        assert_eq!(out.conflicts, vec!["note.md".to_string()]);
        // Only what the merge changed on disk: note.md kept its local text.
        assert_eq!(out.touched, vec!["remote-only.md".to_string()]);
        assert_eq!(
            std::fs::read_to_string(ws2.path().join("note.md")).unwrap(),
            "local-change"
        );
        assert_eq!(
            std::fs::read_to_string(ws2.path().join("note.md.conflict")).unwrap(),
            "remote-change"
        );

        // The merge is a real two-parent commit.
        let repo = Repository::open(ws2.path()).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.parent_count(), 2);

        // Now up to date relative to origin's tip (local is ahead by the merge).
        let out = pull(ws2.path(), "x", "x").unwrap();
        assert!(!out.changed);
    }

    #[test]
    fn commit_versions_notes_and_db_text_but_ignores_binaries() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        write(root, "note.md", "# hello");
        let p = tracker_db(root);
        // An older dump beside it is replaced by the text twin.
        write(root, "projects/tracker.hnotesdb.sql", "-- old dump");
        let db = root.join(format!("{p}.hnotesdb"));

        let oid = commit_all(root, "first").unwrap();
        assert!(oid.is_some());

        let repo = Repository::open(root).unwrap();
        let head = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(head.get_path(Path::new("note.md")).is_ok());
        assert!(head.get_path(Path::new("projects/tracker.hnotesdb.jsonl")).is_ok());
        assert!(head.get_path(Path::new("projects/tracker.hnotesdb.sql")).is_err());
        assert!(!db.with_extension("hnotesdb.sql").exists());
        assert!(head.get_path(Path::new("projects/tracker.hnotesdb")).is_err()); // ignored

        // Clean tree right after commit.
        assert!(!status(root).unwrap().dirty);
        // Second commit with no changes is a no-op.
        assert!(commit_all(root, "again").unwrap().is_none());
    }

    /// A `projects/tracker` database with one row; returns its db path.
    fn tracker_db(root: &Path) -> String {
        use crate::databases::{storage, ColumnDef, ColumnType};
        let cols = vec![ColumnDef { id: "col_t".into(), name: "Task".into(), column_type: ColumnType::Text, options: vec![] }];
        let (_, p) = storage::create_database_with_columns(root, "Tracker", Some("projects"), Some(cols)).unwrap();
        let mut f = serde_json::Map::new();
        f.insert("col_t".into(), serde_json::json!("Sand the top"));
        storage::create_row(root, &p, Some(f)).unwrap();
        p
    }

    fn tasks_in(root: &Path, p: &str) -> Vec<String> {
        crate::databases::storage::get_database(root, p)
            .unwrap()
            .rows
            .iter()
            .map(|r| r.fields["col_t"].as_str().unwrap_or("").to_string())
            .collect()
    }

    #[test]
    fn restoring_db_text_rebuilds_the_database_and_a_clone_gets_it_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        init(root).unwrap();
        let p = tracker_db(root);
        let first = commit_all(root, "v1").unwrap().unwrap();
        let mut f = serde_json::Map::new();
        f.insert("col_t".into(), serde_json::json!("Oil it"));
        crate::databases::storage::create_row(root, &p, Some(f)).unwrap();
        commit_all(root, "v2").unwrap();
        assert_eq!(tasks_in(root, &p).len(), 2);

        restore(root, &first, "projects/tracker.hnotesdb.jsonl").unwrap();
        assert_eq!(tasks_in(root, &p), vec!["Sand the top"]);

        // A fresh clone has only the text; startup sync builds the database.
        std::fs::remove_file(root.join(format!("{p}.hnotesdb"))).unwrap();
        assert_eq!(sync_databases(root, true).unwrap(), 1);
        assert_eq!(tasks_in(root, &p), vec!["Sand the top"]);
        assert_eq!(sync_databases(root, true).unwrap(), 0);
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

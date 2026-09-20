//! §62 Git Integration (Versioning) — back a workspace with a git repository.
//!
//! Core feature (not a plugin). v1: init + status + manual "commit now" over
//! the workspace root via libgit2 (`repo`), with a deterministic `.sql` dump
//! written beside each user database so binaries get diffable history
//! (`dump`). History/restore and remote push/pull are later phases.

pub mod creds;
pub mod dump;
pub mod repo;

pub use creds::GitCredStore;
pub use repo::{
    commit_all, diff_for, fetch, get_remote_url, init, is_repo, log, pull, push, remove_remote,
    restore, set_remote_url, status, CommitInfo, PullOutcome, RepoStatus,
};

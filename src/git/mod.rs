//! §62 Git Integration (Versioning) — back a workspace with a git repository.
//!
//! Core feature (not a plugin). v1: init + status + manual "commit now" over
//! the workspace root via libgit2 (`repo`), with a deterministic `.sql` dump
//! written beside each user database so binaries get diffable history
//! (`dump`). History/restore and remote push/pull are later phases.

pub mod dump;
pub mod repo;

pub use repo::{commit_all, diff_for, init, is_repo, log, restore, status, CommitInfo, RepoStatus};

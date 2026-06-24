//! §53 Task aggregation — index `- [ ]` / `- [x]` checkbox lines from every
//! `.md` note into a per-workspace sidecar SQLite database
//! (`<root>/.hnotes/tasks.hnotesdb`), queryable through the unified `query`
//! engine (`from: .hnotes/tasks` or the `$tasks` alias). Markdown stays the
//! source of truth; this index is a derived, read-only projection.

pub mod extractor;
pub mod storage;

pub use storage::{
    build_from_workspace_root, needs_full_walk, remove_prefix, rename_path, sidecar_path_for_root,
    upsert_for_note,
};

//! API handlers for in-note databases.
//!
//! Provides path-based routing for database CRUD operations.
//! Since Axum wildcards can only appear at the end of a path,
//! sub-actions (rows, reorder, query) are parsed from the wildcard path
//! inside the handlers.
//!
//! Route patterns (implemented via wildcard + internal dispatch):
//! - `POST /api/v1/databases`          → create_database
//! - `GET /api/v1/databases/*path`      → get_database
//! - `PUT /api/v1/databases/*path`     → update_database or update_row
//! - `DELETE /api/v1/databases/*path`  → delete_database or delete_row
//! - `POST /api/v1/databases/*path`   → create_row / reorder_rows / query
//!
//! The wildcard `*path` can be:
//! - `projects/tracker`              → database file path
//! - `projects/tracker/rows`         → row collection
//! - `projects/tracker/rows/row_id`  → specific row
//! - `projects/tracker/rows/delete`, `…/restore` → several rows (POST)
//! - `projects/tracker/reorder`      → reorder action
//! - `projects/tracker/query`        → embed-SQL query (single-DB or multi-source)
//!
//! Split 2026-06-07 (Pattern 8 backend). The original 990-LOC databases.rs
//! was decomposed into per-concern modules:
//!   types.rs    — request/response structs + column-type parsing
//!   path.rs     — DatabasePathAction enum + parse_database_path + validators
//!   crud.rs     — create / get / delete handlers
//!   update.rs   — PUT dispatcher + decomposed apply_* mutators
//!   subpath.rs  — POST dispatcher for rows / reorder / query

mod crud;
mod path;
mod subpath;
pub(crate) mod tasks;
mod types;
mod update;

pub(crate) use crud::delete_rows;
pub use crud::{create_database, delete_database, get_database};
pub use subpath::post_database_subpath;
pub use tasks::set_task_done;
pub use update::update_database;
pub use types::{CreateDatabaseRequest, UpdateDatabaseRequest};

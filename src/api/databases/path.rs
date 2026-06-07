// Wildcard-path parsing for the `/databases/*path` routes.
//
// Axum wildcards can only appear at the end of a path, so what would
// normally be separate routes (`/databases/<path>`, `/databases/<path>/rows`,
// `/databases/<path>/rows/<row_id>`, `/databases/<path>/reorder`,
// `/databases/<path>/query`) all funnel into one wildcard and are
// distinguished here by suffix matching.

use crate::api::error::AppError;

/// Parsed database path with optional sub-action.
#[derive(Debug, Clone)]
pub enum DatabasePathAction {
    /// Database-level operation: path like "projects/tracker"
    Database { db_path: String },
    /// Row collection: path like "projects/tracker/rows"
    Rows { db_path: String },
    /// Single row: path like "projects/tracker/rows/row_123"
    Row { db_path: String, row_id: String },
    /// Reorder: path like "projects/tracker/reorder"
    Reorder { db_path: String },
    /// Embed query: path like "projects/tracker/query"
    Query { db_path: String },
}

/// Parse a wildcard path into a DatabasePathAction.
///
/// Supported patterns:
/// - `projects/tracker`       → Database
/// - `projects/tracker/rows`  → Rows
/// - `projects/tracker/rows/row_123` → Row
/// - `projects/tracker/reorder` → Reorder
/// - `projects/tracker/query` → Query
pub fn parse_database_path(wildcard_path: &str) -> Result<DatabasePathAction, AppError> {
    let path = wildcard_path.trim();
    if path.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Database path cannot be empty"),
            "Database path cannot be empty".to_string(),
        ));
    }

    // Check for /reorder suffix
    if let Some(db_path) = path.strip_suffix("/reorder") {
        if !db_path.is_empty() {
            validate_database_path(db_path)?;
            return Ok(DatabasePathAction::Reorder {
                db_path: db_path.to_string(),
            });
        }
    }

    // Check for /query suffix (embed query endpoint).
    if let Some(db_path) = path.strip_suffix("/query") {
        if !db_path.is_empty() {
            validate_database_path(db_path)?;
            return Ok(DatabasePathAction::Query {
                db_path: db_path.to_string(),
            });
        }
    }

    // Check for /rows suffix or /rows/<row_id>
    if let Some(rest) = path.strip_suffix("/rows") {
        // Must be "something/rows" — the something is the db_path
        if !rest.is_empty() {
            let db_path = rest.trim_end_matches('/');
            validate_database_path(db_path)?;
            return Ok(DatabasePathAction::Rows {
                db_path: db_path.to_string(),
            });
        }
    }

    // Check for /rows/<row_id> pattern
    if let Some(idx) = path.rfind("/rows/") {
        let db_path = &path[..idx];
        let row_id = &path[idx + 6..]; // skip "/rows/"
        if !db_path.is_empty() && !row_id.is_empty() {
            validate_database_path(db_path)?;
            validate_row_id(row_id)?;
            return Ok(DatabasePathAction::Row {
                db_path: db_path.to_string(),
                row_id: row_id.to_string(),
            });
        }
    }

    // Default: database-level operation
    validate_database_path(path)?;
    Ok(DatabasePathAction::Database {
        db_path: path.to_string(),
    })
}

/// Validate a database path by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
pub(super) fn validate_database_path(path: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_db_path(path)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// Validate a row ID by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
pub(super) fn validate_row_id(id: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_row_id(id)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// Validate a database name by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
pub(super) fn validate_database_name(name: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_db_name(name)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

/// Validate a folder path by delegating to the storage layer and wrapping
/// the result as an `AppError` with a safe user-facing message.
pub(super) fn validate_folder_path(path: &str) -> Result<(), AppError> {
    crate::databases::storage::validate_folder_path(path)
        .map_err(|e| { let msg = e.to_string(); AppError::user(e, msg) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_database_path_valid() {
        assert!(validate_database_path("projects/tracker").is_ok());
        assert!(validate_database_path("my-db").is_ok());
    }

    #[test]
    fn test_validate_database_path_empty() {
        assert!(validate_database_path("").is_err());
    }

    #[test]
    fn test_validate_database_path_traversal() {
        assert!(validate_database_path("../etc").is_err());
        assert!(validate_database_path("foo/../bar").is_err());
        assert!(validate_database_path("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_database_path_null_bytes() {
        assert!(validate_database_path("db_\0test").is_err());
    }

    #[test]
    fn test_validate_row_id_valid() {
        assert!(validate_row_id("row_01HZ3K4N5P").is_ok());
    }

    #[test]
    fn test_validate_row_id_empty() {
        assert!(validate_row_id("").is_err());
    }

    #[test]
    fn test_validate_row_id_traversal() {
        assert!(validate_row_id("../etc").is_err());
        assert!(validate_row_id("foo/bar").is_err());
        assert!(validate_row_id("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_row_id_null_bytes() {
        assert!(validate_row_id("row_\0test").is_err());
    }

    #[test]
    fn test_validate_database_name_valid() {
        assert!(validate_database_name("Project Tracker").is_ok());
    }

    #[test]
    fn test_validate_database_name_empty() {
        assert!(validate_database_name("").is_err());
        assert!(validate_database_name("   ").is_err());
    }

    #[test]
    fn test_validate_database_name_null_bytes() {
        assert!(validate_database_name("test\0name").is_err());
    }

    #[test]
    fn test_validate_folder_path_valid() {
        assert!(validate_folder_path("projects").is_ok());
        assert!(validate_folder_path("").is_ok());
        assert!(validate_folder_path("projects/sub").is_ok());
    }

    #[test]
    fn test_validate_folder_path_traversal() {
        assert!(validate_folder_path("../etc").is_err());
        assert!(validate_folder_path("foo/../bar").is_err());
        assert!(validate_folder_path("foo\\bar").is_err());
    }

    #[test]
    fn test_validate_folder_path_null_bytes() {
        assert!(validate_folder_path("test\0path").is_err());
    }

    #[test]
    fn test_parse_database_path_database() {
        match parse_database_path("projects/tracker") {
            Ok(DatabasePathAction::Database { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Database action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_rows() {
        match parse_database_path("projects/tracker/rows") {
            Ok(DatabasePathAction::Rows { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Rows action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_row() {
        match parse_database_path("projects/tracker/rows/row_123") {
            Ok(DatabasePathAction::Row { db_path, row_id }) => {
                assert_eq!(db_path, "projects/tracker");
                assert_eq!(row_id, "row_123");
            }
            other => panic!("Expected Row action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_reorder() {
        match parse_database_path("projects/tracker/reorder") {
            Ok(DatabasePathAction::Reorder { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Reorder action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_empty() {
        assert!(parse_database_path("").is_err());
    }

    #[test]
    fn test_parse_database_path_traversal() {
        assert!(parse_database_path("../etc").is_err());
    }

    #[test]
    fn test_parse_database_path_simple() {
        match parse_database_path("tracker") {
            Ok(DatabasePathAction::Database { db_path }) => {
                assert_eq!(db_path, "tracker");
            }
            other => panic!("Expected Database action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_nested_row() {
        match parse_database_path("projects/team/tracker/rows/row_abc") {
            Ok(DatabasePathAction::Row { db_path, row_id }) => {
                assert_eq!(db_path, "projects/team/tracker");
                assert_eq!(row_id, "row_abc");
            }
            other => panic!("Expected Row action, got {:?}", other),
        }
    }

    #[test]
    fn test_parse_database_path_query() {
        match parse_database_path("projects/tracker/query") {
            Ok(DatabasePathAction::Query { db_path }) => {
                assert_eq!(db_path, "projects/tracker");
            }
            other => panic!("Expected Query action, got {:?}", other),
        }
    }
}

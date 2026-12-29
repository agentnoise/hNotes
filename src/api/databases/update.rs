// PUT /api/v1/databases/*path handler.
//
// Two shapes share the route: a database-level update (rename, schema
// changes, view/sort/filter config, batched row writes) and a single-row
// update (`/rows/<row_id>`). The dispatcher routes to one of two handlers
// by parsed action; the database-level handler then walks the optional
// `Some(...)` fields in `UpdateDatabaseRequest` and applies each mutation
// via a small per-concern `apply_*` helper.

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::state::{blocking, AppState};
use crate::databases::HnotesDatabase;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use std::collections::HashMap;
use std::collections::HashSet;

use super::path::{parse_database_path, DatabasePathAction};
use super::types::{
    ColumnDefRequest, ColumnUpdateRequest, RowUpdate, UpdateDatabaseRequest,
};

/// PUT /api/v1/databases/*path - Update database or a row.
pub async fn update_database(
    State(state): State<AppState>,
    Path(wildcard_path): Path<String>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<UpdateDatabaseRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let action = parse_database_path(&wildcard_path)?;
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    match action {
        DatabasePathAction::Database { db_path } => {
            handle_update_database(root_dir, db_path, body).await
        }
        DatabasePathAction::Row { db_path, row_id } => {
            handle_update_row(&state, root_dir, db_path, row_id, body).await
        }
        _ => Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "PUT only supports database-level or row-level paths",
            ),
            "PUT only supports database-level or row-level paths".to_string(),
        )),
    }
}

async fn handle_update_database(
    root_dir: std::path::PathBuf,
    db_path: String,
    body: UpdateDatabaseRequest,
) -> Result<Json<serde_json::Value>, AppError> {
    // Early type-validation so a bad column type fails before we enter the
    // blocking pool (and before any disk read happens).
    if let Some(ref add_columns) = body.add_columns {
        for col in add_columns {
            super::types::parse_column_type(&col.column_type)?;
        }
    }

    let db = blocking(move || {
        let mut db = crate::databases::storage::get_database(&root_dir, &db_path)?;

        apply_rename(&mut db, body.name);
        apply_add_columns(&mut db, body.add_columns)?;
        apply_rename_columns(&mut db, body.rename_columns);
        apply_remove_columns(&mut db, body.remove_columns);
        apply_reorder_columns(&mut db, body.reorder_columns)?;
        apply_update_columns(&mut db, body.update_columns);
        apply_default_view(&mut db, body.default_view)?;
        if let Some(tasks) = body.tasks {
            db.schema.tasks = tasks;
        }
        apply_sort(&mut db, body.sort)?;
        apply_filters(&mut db, body.filters);
        apply_row_updates(&mut db, body.row_updates);

        crate::databases::storage::write_database_atomic(&root_dir, &db_path, &db)?;
        Ok::<HnotesDatabase, AppError>(db)
    })
    .await??;

    Ok(Json(serde_json::to_value(&db).map_err(|e| {
        AppError::new(std::io::Error::other(format!("Serialization error: {}", e)))
    })?))
}

fn apply_rename(db: &mut HnotesDatabase, name: Option<String>) {
    if let Some(name) = name {
        db.schema.name = name;
    }
}

fn apply_add_columns(
    db: &mut HnotesDatabase,
    add_columns: Option<Vec<ColumnDefRequest>>,
) -> Result<(), AppError> {
    let Some(add_columns) = add_columns else { return Ok(()); };
    for col_req in add_columns {
        let col_def = col_req.into_column_def()?;
        db.schema.columns.push(col_def);
    }
    Ok(())
}

fn apply_rename_columns(db: &mut HnotesDatabase, rename_map: Option<HashMap<String, String>>) {
    let Some(rename_map) = rename_map else { return; };
    for col in &mut db.schema.columns {
        if let Some(new_name) = rename_map.get(&col.id) {
            col.name = new_name.clone();
        }
    }
}

fn apply_remove_columns(db: &mut HnotesDatabase, remove_columns: Option<Vec<String>>) {
    let Some(remove_ids) = remove_columns else { return; };
    let remove_set: HashSet<String> = remove_ids.into_iter().collect();
    db.schema.columns.retain(|c| !remove_set.contains(&c.id));
    // Also remove row data for removed columns
    for row in &mut db.rows {
        for col_id in &remove_set {
            row.fields.remove(col_id);
        }
    }
}

fn apply_reorder_columns(
    db: &mut HnotesDatabase,
    reorder_columns: Option<Vec<String>>,
) -> Result<(), AppError> {
    let Some(new_order) = reorder_columns else { return Ok(()); };
    let current_ids: HashSet<String> =
        db.schema.columns.iter().map(|c| c.id.clone()).collect();
    let new_ids: HashSet<String> = new_order.iter().cloned().collect();
    if current_ids != new_ids {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "reorder_columns must contain all current column IDs and no extra IDs",
            ),
            "reorder_columns must contain all current column IDs and no extra IDs".to_string(),
        ));
    }
    let mut reordered = Vec::with_capacity(new_order.len());
    for col_id in &new_order {
        if let Some(col) = db.schema.columns.iter().find(|c| c.id == *col_id) {
            reordered.push(col.clone());
        }
    }
    db.schema.columns = reordered;
    Ok(())
}

fn apply_update_columns(
    db: &mut HnotesDatabase,
    update_columns: Option<HashMap<String, ColumnUpdateRequest>>,
) {
    let Some(update_map) = update_columns else { return; };
    for (col_id, update) in &update_map {
        if let Some(col) = db.schema.columns.iter_mut().find(|c| c.id == *col_id) {
            if let Some(ref options) = update.options {
                col.options = options.clone();
            }
        }
    }
}

fn apply_default_view(
    db: &mut HnotesDatabase,
    default_view: Option<String>,
) -> Result<(), AppError> {
    let Some(default_view) = default_view else { return Ok(()); };
    if default_view != "table" && default_view != "kanban" {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "default_view must be 'table' or 'kanban'",
            ),
            "default_view must be 'table' or 'kanban'".to_string(),
        ));
    }
    db.schema.default_view = default_view;
    Ok(())
}

fn apply_sort(
    db: &mut HnotesDatabase,
    sort: Option<Option<crate::databases::SortConfig>>,
) -> Result<(), AppError> {
    let Some(sort) = sort else { return Ok(()); };
    if let Some(ref cfg) = sort {
        if cfg.direction != "asc" && cfg.direction != "desc" {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Sort direction must be \"asc\" or \"desc\"",
                ),
                "Sort direction must be \"asc\" or \"desc\"".to_string(),
            ));
        }
    }
    db.schema.sort = sort;
    Ok(())
}

fn apply_filters(
    db: &mut HnotesDatabase,
    filters: Option<Vec<crate::databases::FilterConfig>>,
) {
    if let Some(filters) = filters {
        db.schema.filters = filters;
    }
}

fn apply_row_updates(db: &mut HnotesDatabase, row_updates: Option<Vec<RowUpdate>>) {
    let Some(row_updates) = row_updates else { return; };
    let now = chrono::Utc::now().to_rfc3339();
    for update in row_updates {
        if let Some(row) = db.rows.iter_mut().find(|r| r.id == update.row_id) {
            for (key, value) in update.fields {
                row.fields.insert(key, value);
            }
            row.updated_at = now.clone();
        }
    }
}

async fn handle_update_row(
    state: &AppState,
    root_dir: std::path::PathBuf,
    db_path: String,
    row_id: String,
    body: UpdateDatabaseRequest,
) -> Result<Json<serde_json::Value>, AppError> {
    // Accept either {"fields": {...}} (direct) or {"row_updates": [{...}]} (batch)
    let fields = if let Some(direct_fields) = body.fields {
        direct_fields
    } else if let Some(row_updates) = body.row_updates {
        if let Some(update) = row_updates.into_iter().find(|u| u.row_id == row_id) {
            update.fields
        } else {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("Row {} not found in row_updates", row_id),
                ),
                format!("Row {} not found in row_updates", row_id),
            ));
        }
    } else {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Row update requires either 'fields' or 'row_updates' in the request body",
            ),
            "Row update requires either 'fields' or 'row_updates' in the request body"
                .to_string(),
        ));
    };

    let (root_c, db_c, id_c) = (root_dir.clone(), db_path.clone(), row_id.clone());
    let updated_row = blocking(move || {
        crate::databases::storage::update_row(&root_c, &db_c, &id_c, fields)
    })
    .await??;
    state.plugin_runtime.dispatch_event(
        crate::plugins::runtime::PluginEvent::row("database.row_updated", &crate::databases::storage::ensure_hnotesdb_ext(&db_path), &row_id)
            .with_row(&updated_row),
        Some(root_dir),
    );

    Ok(Json(serde_json::to_value(&updated_row).map_err(|e| {
        AppError::new(std::io::Error::other(format!("Serialization error: {}", e)))
    })?))
}

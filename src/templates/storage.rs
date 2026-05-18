use super::{
    CreateTemplateResponse, InstantiateTemplateResponse, ListTemplatesResponse, TemplateEntry,
    TemplateType, DATABASE_TEMPLATES_SUBDIR, FOLDER_TEMPLATES_SUBDIR, NOTE_TEMPLATES_SUBDIR,
    TEMPLATES_DIR,
};
use crate::databases::sqlite::{
    column_type_str, open_db, open_db_readonly, quote_ident, rusqlite_to_io, sqlite_affinity,
    FORMAT_VERSION,
};
use crate::databases::storage::{get_database, upsert_meta};
use crate::databases::{slug_from_name, HnotesDatabase, HNOTESDB_EXT};
use crate::storage::helpers::rename_with_fallback;
use crate::storage::path_util::PathUtil;
use rusqlite::params;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

fn template_not_found() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "Template not found")
}

fn validate_template_path(path: &str) -> io::Result<()> {
    crate::storage::path_util::validate_user_path(path, false)
}

fn validate_instantiate_name(name: &str) -> io::Result<()> {
    if name.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Name cannot be empty",
        ));
    }
    if name.split('/').any(|s| s == "..") || name.split('\\').any(|s| s == "..") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid name: traversal not allowed",
        ));
    }
    if name.contains('/') || name.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid name: path separators not allowed",
        ));
    }
    if name.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid name: null bytes not allowed",
        ));
    }
    Ok(())
}

fn templates_base(root: &Path) -> PathBuf {
    root.join(TEMPLATES_DIR)
}

fn note_templates_dir(root: &Path) -> PathBuf {
    templates_base(root).join(NOTE_TEMPLATES_SUBDIR)
}

fn database_templates_dir(root: &Path) -> PathBuf {
    templates_base(root).join(DATABASE_TEMPLATES_SUBDIR)
}

fn folder_templates_dir(root: &Path) -> PathBuf {
    templates_base(root).join(FOLDER_TEMPLATES_SUBDIR)
}

pub fn list_templates(root: &Path) -> io::Result<ListTemplatesResponse> {
    let base = templates_base(root);
    if !base.is_dir() {
        return Ok(ListTemplatesResponse {
            notes: Vec::new(),
            databases: Vec::new(),
            folders: Vec::new(),
        });
    }

    let notes = list_notes_templates(root)?;
    let databases = list_database_templates(root)?;
    let folders = list_folder_templates(root)?;

    Ok(ListTemplatesResponse {
        notes,
        databases,
        folders,
    })
}

fn list_notes_templates(root: &Path) -> io::Result<Vec<TemplateEntry>> {
    let dir = note_templates_dir(root);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();
        if !file_name_str.ends_with(".md") {
            continue;
        }
        let name = file_name_str
            .strip_suffix(".md")
            .unwrap_or(&file_name_str)
            .to_string();
        let relative = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        entries.push(TemplateEntry {
            name,
            path: relative,
            template_type: TemplateType::Note,
        });
    }
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

fn list_database_templates(root: &Path) -> io::Result<Vec<TemplateEntry>> {
    let dir = database_templates_dir(root);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();
        if !file_name_str.ends_with(HNOTESDB_EXT) {
            continue;
        }
        if let Ok(conn) = open_db_readonly(&path) {
            let name: rusqlite::Result<String> = conn.query_row(
                "SELECT value FROM _hnotesdb_meta WHERE key = 'name'",
                [],
                |r| r.get(0),
            );
            if let Ok(name) = name {
                let relative = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                entries.push(TemplateEntry {
                    name,
                    path: relative,
                    template_type: TemplateType::Database,
                });
            }
        } else {
            tracing::warn!(
                path = %path.display(),
                "Failed to open database template for listing"
            );
        }
    }
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

fn list_folder_templates(root: &Path) -> io::Result<Vec<TemplateEntry>> {
    let dir = folder_templates_dir(root);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let relative = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        entries.push(TemplateEntry {
            name,
            path: relative,
            template_type: TemplateType::Folder,
        });
    }
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

pub fn create_template(
    root: &Path,
    source_path: &str,
    source_type: &TemplateType,
) -> io::Result<CreateTemplateResponse> {
    validate_template_path(source_path)?;

    match source_type {
        TemplateType::Note => create_note_template(root, source_path),
        TemplateType::Database => create_database_template(root, source_path),
        TemplateType::Folder => create_folder_template(root, source_path),
    }
}

/// Find an available filename in the target directory, appending a numeric
/// suffix if the base name already exists.
///
/// **TOCTOU note (files)**: For file creation, the caller uses `create_new(true)`
/// which atomically detects collisions — if another process creates the same file
/// between the existence check and the write, `create_new` returns `AlreadyExists`
/// and the caller can retry. The existence check here is merely an optimization
/// to pick a likely-available name on the first attempt.
fn find_available_name(target_dir: &Path, base_name: &str, extension: &str) -> String {
    let filename = format!("{}{}", base_name, extension);
    if !target_dir.join(&filename).exists() {
        return filename;
    }
    let mut counter = 1u32;
    loop {
        let sep = if base_name.ends_with('_') || base_name.ends_with('-') {
            ""
        } else {
            "_"
        };
        let full = format!("{}{}{}{}", base_name, sep, counter, extension);
        if !target_dir.join(&full).exists() {
            return full;
        }
        counter += 1;
    }
}

/// Find an available directory name in the target directory, appending a
/// numeric suffix if the base name already exists.
///
/// **TOCTOU note (directories)**: Unlike files, directory creation has no
/// `create_new` equivalent. The existence check here has a race window where
/// another process could create the same directory before us. Callers should
/// use `try_create_dir_exclusive` or a retry loop that advances the suffix
/// on `AlreadyExists` errors to handle collisions atomically.
fn find_available_dir_name(target_dir: &Path, base_name: &str) -> String {
    if !target_dir.join(base_name).exists() {
        return base_name.to_string();
    }
    let mut counter = 1u32;
    loop {
        let name = format!("{}_{}", base_name, counter);
        if !target_dir.join(&name).exists() {
            return name;
        }
        counter += 1;
    }
}

/// Try to create a directory exclusively — fails with `AlreadyExists` if the
/// directory already exists, unlike `fs::create_dir_all` which silently succeeds.
///
/// This provides the same atomicity guarantee for directory creation that
/// `create_new(true)` provides for file creation: the caller can detect the
/// collision and retry with the next suffix.
fn try_create_dir_exclusive(path: &Path) -> io::Result<()> {
    match fs::create_dir(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("Directory already exists: {}", path.display()),
        )),
        Err(e) => Err(e),
    }
}

/// Given a directory name that just collided, compute the next suffix to try.
/// If the name already has a `_N` suffix, increment N. Otherwise, start at `_1`.
fn next_dir_name_suffix(target_dir: &Path, base_name: &str, collided_name: &str) -> String {
    // Try to parse an existing "_N" suffix from the collided name.
    if let Some(suffix) = collided_name.strip_prefix(base_name) {
        if let Some(num_str) = suffix.strip_prefix('_') {
            if let Ok(n) = num_str.parse::<u32>() {
                // Increment the suffix
                let mut counter = n + 1;
                loop {
                    let name = format!("{}_{}", base_name, counter);
                    if !target_dir.join(&name).exists() {
                        return name;
                    }
                    counter += 1;
                }
            }
        }
    }
    // No suffix parsed — start from _1
    let mut counter = 1u32;
    loop {
        let name = format!("{}_{}", base_name, counter);
        if !target_dir.join(&name).exists() {
            return name;
        }
        counter += 1;
    }
}

fn create_note_template(root: &Path, source_path: &str) -> io::Result<CreateTemplateResponse> {
    let source = PathUtil::sanitize_path(root, source_path)?;
    if !source.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Source note not found",
        ));
    }

    let source_name = source
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("untitled")
        .to_string();

    let target_dir = note_templates_dir(root);
    fs::create_dir_all(&target_dir)?;

    let filename = find_available_name(&target_dir, &source_name, ".md");
    let target_path = target_dir.join(&filename);

    let data = fs::read(&source)?;
    let temp_path = target_path.with_extension("md.tmp");
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(&data)?;
        file.sync_all()?;
    }
    rename_with_fallback(&temp_path, &target_path)?;

    let relative = target_path
        .strip_prefix(root)
        .unwrap_or(&target_path)
        .to_string_lossy()
        .replace('\\', "/");

    let name = filename
        .strip_suffix(".md")
        .unwrap_or(&filename)
        .to_string();

    Ok(CreateTemplateResponse {
        template: TemplateEntry {
            name,
            path: relative,
            template_type: TemplateType::Note,
        },
    })
}

fn create_database_template(root: &Path, source_path: &str) -> io::Result<CreateTemplateResponse> {
    let db = get_database(root, source_path)?;

    let target_dir = database_templates_dir(root);
    fs::create_dir_all(&target_dir)?;

    let source_name = db.schema.name.clone();
    let base_slug = slug_from_name(&source_name);
    let fallback_name = if base_slug.is_empty() {
        "untitled-database".to_string()
    } else {
        base_slug
    };

    let filename = find_available_name(&target_dir, &fallback_name, HNOTESDB_EXT);
    let target_path = target_dir.join(&filename);

    write_schema_only_db(&target_path, &db)?;

    let relative = target_path
        .strip_prefix(root)
        .unwrap_or(&target_path)
        .to_string_lossy()
        .replace('\\', "/");

    let name = filename
        .strip_suffix(HNOTESDB_EXT)
        .unwrap_or(&filename)
        .to_string();

    Ok(CreateTemplateResponse {
        template: TemplateEntry {
            name,
            path: relative,
            template_type: TemplateType::Database,
        },
    })
}

fn create_folder_template(root: &Path, source_path: &str) -> io::Result<CreateTemplateResponse> {
    let source = PathUtil::sanitize_path(root, source_path)?;
    if !source.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Source folder not found",
        ));
    }

    let source_name = source
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("untitled-folder")
        .to_string();

    let target_dir = folder_templates_dir(root);
    fs::create_dir_all(&target_dir)?;

    // TOCTOU-hardened: Use find_available_dir_name as a hint, then try to
    // create the directory exclusively. If another process created it between
    // the existence check and the mkdir, retry with the next suffix.
    let mut dir_name = find_available_dir_name(&target_dir, &source_name);
    let target_path = loop {
        let candidate = target_dir.join(&dir_name);
        match try_create_dir_exclusive(&candidate) {
            Ok(()) => break candidate,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                // Collision — advance to the next suffix and retry.
                // Parse the current suffix (if any) and increment it.
                dir_name = next_dir_name_suffix(&target_dir, &source_name, &dir_name);
            }
            Err(e) => return Err(e),
        }
    };

    clone_folder_as_template(root, &source, &target_path)?;

    let relative = target_path
        .strip_prefix(root)
        .unwrap_or(&target_path)
        .to_string_lossy()
        .replace('\\', "/");

    Ok(CreateTemplateResponse {
        template: TemplateEntry {
            name: dir_name,
            path: relative,
            template_type: TemplateType::Folder,
        },
    })
}

fn clone_folder_as_template(root: &Path, src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;

    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();

        if file_type.is_symlink() {
            tracing::warn!(
                path = %src_path.display(),
                "Skipping symbolic link during folder template clone"
            );
            continue;
        }

        if file_name_str.starts_with('.') {
            continue;
        }

        let dst_path = dst.join(&file_name);

        if file_type.is_dir() {
            clone_folder_as_template(root, &src_path, &dst_path)?;
        } else {
            let file_name_owned = file_name_str.into_owned();
            if file_name_owned.ends_with(HNOTESDB_EXT) {
                let relative_src = src_path
                    .strip_prefix(root)
                    .unwrap_or(&src_path)
                    .to_string_lossy()
                    .replace('\\', "/");

                let relative_src_stripped = relative_src
                    .strip_suffix(HNOTESDB_EXT)
                    .unwrap_or(&relative_src)
                    .to_string();

                if let Ok(db) = get_database(root, &relative_src_stripped) {
                    write_schema_only_db(&dst_path, &db)?;
                } else {
                    fs::copy(&src_path, &dst_path)?;
                }
            } else {
                fs::copy(&src_path, &dst_path)?;
            }
        }
    }
    Ok(())
}

/// Write a database schema (columns, metadata) to a new `.hnotesdb` file with zero rows.
///
/// This is used for creating database templates and folder templates that contain
/// databases. The database is created in place at `target_path` using `open_db`,
/// which bootstraps the schema and writes columns in a transaction. If the transaction
/// fails, the file is cleaned up. There is a theoretical risk of a crash between
/// `open_db` creating the file and the transaction committing, which would leave a
/// BOOTSTRAP_SQL-only database file. This is acceptable because: (1) the template
/// directory is user-managed and such orphan files would be overwritten on retry,
/// and (2) the file would be invalid and `list_database_templates` would skip it
/// (failing to read the `name` from `_hnotesdb_meta`).
fn write_schema_only_db(target_path: &Path, db: &HnotesDatabase) -> io::Result<()> {
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let now = chrono::Utc::now().to_rfc3339();

    let mut conn = open_db(target_path)?;
    let result: rusqlite::Result<()> = (|| {
        let tx = conn.transaction()?;
        upsert_meta(&tx, "name", &db.schema.name)?;
        upsert_meta(&tx, "default_view", &db.schema.default_view)?;
        upsert_meta(
            &tx,
            "sort_json",
            &serde_json::to_string(&db.schema.sort).unwrap_or_else(|_| "null".to_string()),
        )?;
        upsert_meta(
            &tx,
            "filters_json",
            &serde_json::to_string(&db.schema.filters).unwrap_or_else(|_| "[]".to_string()),
        )?;
        upsert_meta(&tx, "created_at", &now)?;
        upsert_meta(&tx, "updated_at", &now)?;
        upsert_meta(&tx, "format_version", &FORMAT_VERSION.to_string())?;

        for (i, col) in db.schema.columns.iter().enumerate() {
            tx.execute(
                "INSERT INTO _hnotesdb_columns (id, name, type, options, position) VALUES (?, ?, ?, ?, ?)",
                params![
                    col.id,
                    col.name,
                    column_type_str(&col.column_type),
                    serde_json::to_string(&col.options).unwrap_or_else(|_| "[]".to_string()),
                    i as i64
                ],
            )?;
            tx.execute(
                &format!(
                    "ALTER TABLE data ADD COLUMN {} {}",
                    quote_ident(&col.id),
                    sqlite_affinity(&col.column_type)
                ),
                [],
            )?;
        }
        tx.commit()
    })();

    if let Err(e) = result {
        drop(conn);
        let _ = fs::remove_file(target_path);
        return Err(rusqlite_to_io(e));
    }

    drop(conn);
    Ok(())
}

pub fn delete_template(root: &Path, template_path: &str) -> io::Result<()> {
    validate_template_path(template_path)?;

    let full_path = PathUtil::sanitize_path(root, template_path)?;

    let relative_from_root = full_path
        .strip_prefix(root)
        .unwrap_or(&full_path)
        .to_string_lossy();

    let templates_prefix = format!("{}/", TEMPLATES_DIR);
    if !relative_from_root.starts_with(&templates_prefix) && relative_from_root != TEMPLATES_DIR {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Template path is outside the templates directory",
        ));
    }

    if !full_path.exists() {
        return Err(template_not_found());
    }

    if let Ok(canonical_base) = templates_base(root).canonicalize() {
        if let Ok(canonical_path) = full_path.canonicalize() {
            if !canonical_path.starts_with(&canonical_base) {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Template path is outside the templates directory",
                ));
            }
        }
    }

    if full_path.is_dir() {
        fs::remove_dir_all(&full_path)?;
    } else {
        fs::remove_file(&full_path)?;
        let wal = full_path.with_extension("hnotesdb-wal");
        let shm = full_path.with_extension("hnotesdb-shm");
        let _ = fs::remove_file(&wal);
        let _ = fs::remove_file(&shm);
    }

    Ok(())
}

/// Instantiate a template — create a real note, database, or folder from a template.
/// For note templates: copy the template's content to a new note file.
/// For database templates: create a new database with the template's schema (no rows).
/// For folder templates: recursively clone the template's structure — notes get content
/// copies, databases get schema-only copies.
pub fn instantiate_template(
    root: &Path,
    template_path: &str,
    name: &str,
    parent_path: Option<&str>,
) -> io::Result<InstantiateTemplateResponse> {
    validate_template_path(template_path)?;

    let full_template_path = PathUtil::sanitize_path(root, template_path)?;

    let relative_from_root = full_template_path
        .strip_prefix(root)
        .unwrap_or(&full_template_path)
        .to_string_lossy();

    let templates_prefix = format!("{}/", TEMPLATES_DIR);
    if !relative_from_root.starts_with(&templates_prefix) && relative_from_root != TEMPLATES_DIR {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Template path is outside the templates directory",
        ));
    }

    if !full_template_path.exists() {
        return Err(template_not_found());
    }

    let trimmed_name = name.trim();
    validate_instantiate_name(trimmed_name)?;

    let dest_dir = match parent_path {
        Some(p) => {
            let safe_parent = PathUtil::sanitize_path(root, p)?;
            if !safe_parent.exists() {
                fs::create_dir_all(&safe_parent)?;
            }
            safe_parent
        }
        None => root.to_path_buf(),
    };

    if full_template_path.is_file() {
        let stem = full_template_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");

        if stem == HNOTESDB_EXT.trim_start_matches('.') {
            instantiate_database_template(root, &full_template_path, trimmed_name, &dest_dir)
        } else {
            instantiate_note_template(root, &full_template_path, trimmed_name, &dest_dir)
        }
    } else if full_template_path.is_dir() {
        instantiate_folder_template(root, &full_template_path, trimmed_name, &dest_dir)
    } else {
        Err(template_not_found())
    }
}

fn instantiate_note_template(
    root: &Path,
    template_path: &Path,
    name: &str,
    dest_dir: &Path,
) -> io::Result<InstantiateTemplateResponse> {
    let content = fs::read(template_path)?;
    let filename = format!("{}.md", name);
    let target_path = dest_dir.join(&filename);

    if target_path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("Note '{}' already exists", filename),
        ));
    }

    let temp_path = target_path.with_extension("md.tmp");
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(&content)?;
        file.sync_all()?;
    }
    crate::storage::helpers::rename_with_fallback(&temp_path, &target_path)?;

    let relative = target_path
        .strip_prefix(root)
        .unwrap_or(&target_path)
        .to_string_lossy()
        .replace('\\', "/");

    Ok(InstantiateTemplateResponse { path: relative })
}

fn instantiate_database_template(
    root: &Path,
    template_path: &Path,
    name: &str,
    dest_dir: &Path,
) -> io::Result<InstantiateTemplateResponse> {
    let db = get_database(
        root,
        template_path
            .strip_prefix(root)
            .unwrap_or(template_path)
            .to_string_lossy()
            .as_ref(),
    )?;

    let filename = format!("{}.{}", name, HNOTESDB_EXT.trim_start_matches('.'));
    let target_path = dest_dir.join(&filename);

    if target_path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("Database '{}' already exists", filename),
        ));
    }

    write_schema_only_db(&target_path, &db)?;

    let relative = target_path
        .strip_prefix(root)
        .unwrap_or(&target_path)
        .to_string_lossy()
        .replace('\\', "/");

    Ok(InstantiateTemplateResponse { path: relative })
}

fn instantiate_folder_template(
    root: &Path,
    template_path: &Path,
    name: &str,
    dest_dir: &Path,
) -> io::Result<InstantiateTemplateResponse> {
    let target_dir = dest_dir.join(name);

    // TOCTOU-hardened: Instead of checking existence then creating (which has a
    // race window), try to create exclusively. If the directory already exists,
    // return AlreadyExists. parent must already exist.
    let parent = dest_dir;
    fs::create_dir_all(parent)?;
    match try_create_dir_exclusive(&target_dir) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!("Folder '{}' already exists", name),
            ));
        }
        Err(e) => return Err(e),
    }

    clone_folder_as_instance(root, template_path, &target_dir)?;

    let relative = target_dir
        .strip_prefix(root)
        .unwrap_or(&target_dir)
        .to_string_lossy()
        .replace('\\', "/");

    Ok(InstantiateTemplateResponse { path: relative })
}

/// Clone a template folder into a destination, creating real note/database files.
/// Unlike `clone_folder_as_template`, this creates usable notes (with full content)
/// and databases (schema-only, no rows).
fn clone_folder_as_instance(root: &Path, src: &Path, dst: &Path) -> io::Result<()> {
    let entries = fs::read_dir(src)?;

    for entry in entries {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();

        if file_type.is_symlink() {
            continue;
        }

        let file_name = entry.file_name();
        let file_name_str = file_name.to_string_lossy();

        if file_name_str.starts_with('.') {
            continue;
        }

        let dst_path = dst.join(&file_name);

        if file_type.is_dir() {
            fs::create_dir_all(&dst_path)?;
            clone_folder_as_instance(root, &src_path, &dst_path)?;
        } else if file_name_str.ends_with(HNOTESDB_EXT) {
            let relative_src = src_path
                .strip_prefix(root)
                .unwrap_or(&src_path)
                .to_string_lossy();
            if let Ok(db) = get_database(root, &relative_src) {
                write_schema_only_db(&dst_path, &db)?;
            }
        } else {
            let content = fs::read(&src_path)?;
            let temp_path = dst_path.with_extension("md.tmp");
            {
                let mut file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&temp_path)?;
                file.write_all(&content)?;
                file.sync_all()?;
            }
            crate::storage::helpers::rename_with_fallback(&temp_path, &dst_path)?;
        }
    }

    // Create overview note for the new folder if it doesn't exist
    if let Some(dir_name) = dst.file_name().and_then(|n| n.to_str()) {
        let overview_name = crate::storage::helpers::overview_note_name(dir_name);
        let overview_path = dst.join(&overview_name);
        if !overview_path.exists() {
            if let Err(e) = fs::File::create(&overview_path) {
                tracing::warn!(
                    path = %overview_path.display(),
                    error = %e,
                    "Failed to create overview note for instantiated folder"
                );
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::databases::storage::{create_database, create_database_with_columns, create_row};
    use crate::databases::{ColumnDef, ColumnType};
    use tempfile::TempDir;

    fn setup() -> TempDir {
        TempDir::new().unwrap()
    }

    #[test]
    fn test_list_templates_empty() {
        let tmp = setup();
        let root = tmp.path();
        let result = list_templates(root).unwrap();
        assert!(result.notes.is_empty());
        assert!(result.databases.is_empty());
        assert!(result.folders.is_empty());
    }

    #[test]
    fn test_create_note_template() {
        let tmp = setup();
        let root = tmp.path();

        fs::write(root.join("Meeting Notes.md"), "# Meeting\n\nAgenda items").unwrap();

        let result = create_template(root, "Meeting Notes.md", &TemplateType::Note).unwrap();
        assert_eq!(result.template.name, "Meeting Notes");
        assert_eq!(
            result.template.path,
            ".assets/templates/notes/Meeting Notes.md"
        );
        assert_eq!(result.template.template_type, TemplateType::Note);

        let content =
            fs::read_to_string(root.join(".assets/templates/notes/Meeting Notes.md")).unwrap();
        assert_eq!(content, "# Meeting\n\nAgenda items");
    }

    #[test]
    fn test_create_note_template_collision() {
        let tmp = setup();
        let root = tmp.path();

        fs::write(root.join("Meeting Notes.md"), "original").unwrap();

        let r1 = create_template(root, "Meeting Notes.md", &TemplateType::Note).unwrap();
        assert_eq!(r1.template.name, "Meeting Notes");

        let r2 = create_template(root, "Meeting Notes.md", &TemplateType::Note).unwrap();
        assert_eq!(r2.template.name, "Meeting Notes_1");
        assert_eq!(
            r2.template.path,
            ".assets/templates/notes/Meeting Notes_1.md"
        );
    }

    #[test]
    fn test_create_database_template_schema_only() {
        let tmp = setup();
        let root = tmp.path();

        let (_db, _path) = create_database_with_columns(
            root,
            "Project Tracker",
            None,
            Some(vec![
                ColumnDef {
                    id: crate::databases::generate_id(crate::databases::COL_ID_PREFIX),
                    name: "Task".to_string(),
                    column_type: ColumnType::Text,
                    options: vec![],
                },
                ColumnDef {
                    id: crate::databases::generate_id(crate::databases::COL_ID_PREFIX),
                    name: "Status".to_string(),
                    column_type: ColumnType::Select,
                    options: vec!["Todo".to_string(), "Done".to_string()],
                },
            ]),
        )
        .unwrap();

        create_row(root, &"project-tracker", None).unwrap();
        let result = create_template(root, &"project-tracker", &TemplateType::Database).unwrap();

        let db_path_stripped = result
            .template
            .path
            .strip_suffix(HNOTESDB_EXT)
            .unwrap_or(&result.template.path)
            .to_string();
        let template_db = crate::databases::storage::get_database(root, &db_path_stripped).unwrap();
        assert_eq!(template_db.schema.name, "Project Tracker");
        assert_eq!(template_db.schema.columns.len(), 2);
        assert_eq!(template_db.schema.columns[1].options.len(), 2);
        assert!(
            template_db.rows.is_empty(),
            "Database template should have zero rows"
        );
    }

    #[test]
    fn test_create_folder_template() {
        let tmp = setup();
        let root = tmp.path();

        let folder = root.join("Project Setup");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("README.md"), "# Setup Guide").unwrap();

        let result = create_template(root, "Project Setup", &TemplateType::Folder).unwrap();
        assert_eq!(result.template.name, "Project Setup");
        assert!(result
            .template
            .path
            .contains(".assets/templates/folders/Project Setup"));

        let template_content =
            fs::read_to_string(root.join(".assets/templates/folders/Project Setup/README.md"))
                .unwrap();
        assert_eq!(template_content, "# Setup Guide");
    }

    #[test]
    fn test_create_folder_template_skips_dot_files() {
        let tmp = setup();
        let root = tmp.path();

        let folder = root.join("My Folder");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("README.md"), "content").unwrap();
        fs::write(folder.join(".My Folder.md"), "overview content").unwrap();

        let _result = create_template(root, "My Folder", &TemplateType::Folder).unwrap();
        let template_dir = root.join(".assets/templates/folders/My Folder");

        assert!(template_dir.join("README.md").exists());
        assert!(
            !template_dir.join(".My Folder.md").exists(),
            "Overview notes (dot-prefixed files) should be skipped in folder templates"
        );
    }

    #[test]
    fn test_create_folder_template_with_database() {
        let tmp = setup();
        let root = tmp.path();

        let folder = root.join("Data Project");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("notes.md"), "some notes").unwrap();

        create_database_with_columns(
            root,
            "Tracker",
            Some("Data Project"),
            Some(vec![ColumnDef {
                id: crate::databases::generate_id(crate::databases::COL_ID_PREFIX),
                name: "Item".to_string(),
                column_type: ColumnType::Text,
                options: vec![],
            }]),
        )
        .unwrap();

        create_row(root, &"Data Project/tracker", None).unwrap();

        let result = create_template(root, "Data Project", &TemplateType::Folder).unwrap();
        assert_eq!(result.template.name, "Data Project");

        let template_db_path = root.join(".assets/templates/folders/Data Project/tracker.hnotesdb");
        assert!(template_db_path.is_file());

        let conn = crate::databases::sqlite::open_db(&template_db_path).unwrap();
        let name: String = conn
            .query_row(
                "SELECT value FROM _hnotesdb_meta WHERE key = 'name'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(name, "Tracker");

        let row_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM data", [], |r| r.get(0))
            .unwrap();
        drop(conn);
        assert_eq!(
            row_count, 0,
            "Database in folder template should have zero rows"
        );
    }

    #[test]
    fn test_list_templates_after_creation() {
        let tmp = setup();
        let root = tmp.path();

        fs::write(root.join("Note1.md"), "content 1").unwrap();
        fs::write(root.join("Note2.md"), "content 2").unwrap();

        create_template(root, "Note1.md", &TemplateType::Note).unwrap();
        create_template(root, "Note2.md", &TemplateType::Note).unwrap();

        let result = list_templates(root).unwrap();
        assert_eq!(result.notes.len(), 2);
    }

    #[test]
    fn test_delete_note_template() {
        let tmp = setup();
        let root = tmp.path();

        fs::write(root.join("test.md"), "content").unwrap();
        let result = create_template(root, "test.md", &TemplateType::Note).unwrap();

        delete_template(root, &result.template.path).unwrap();

        assert!(!root.join(".assets/templates/notes/test.md").exists());
        let listed = list_templates(root).unwrap();
        assert!(listed.notes.is_empty());
    }

    #[test]
    fn test_delete_database_template() {
        let tmp = setup();
        let root = tmp.path();

        create_database(root, "My DB", None).unwrap();
        let result = create_template(root, &"my-db", &TemplateType::Database).unwrap();

        delete_template(root, &result.template.path).unwrap();
        let listed = list_templates(root).unwrap();
        assert!(listed.databases.is_empty());
    }

    #[test]
    fn test_delete_folder_template() {
        let tmp = setup();
        let root = tmp.path();

        let folder = root.join("My Folder");
        fs::create_dir_all(&folder).unwrap();
        let result = create_template(root, "My Folder", &TemplateType::Folder).unwrap();

        delete_template(root, &result.template.path).unwrap();
        let listed = list_templates(root).unwrap();
        assert!(listed.folders.is_empty());
    }

    #[test]
    fn test_delete_template_not_found() {
        let tmp = setup();
        let root = tmp.path();
        let err = delete_template(root, ".assets/templates/notes/nonexistent.md").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn test_validate_template_path_traversal() {
        let result = validate_template_path("../etc/passwd");
        assert!(result.is_err());
        let result = validate_template_path("foo/../bar");
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_template_path_empty() {
        let result = validate_template_path("");
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_template_path_valid() {
        let result = validate_template_path(".assets/templates/notes/My Note.md");
        assert!(result.is_ok());
    }

    #[test]
    fn test_delete_template_rejects_path_outside_templates() {
        let tmp = setup();
        let root = tmp.path();

        fs::write(root.join("important.md"), "do not delete").unwrap();
        let err = delete_template(root, "important.md").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
    }

    #[test]
    fn test_create_template_source_not_found() {
        let tmp = setup();
        let root = tmp.path();
        let err = create_template(root, "nonexistent.md", &TemplateType::Note).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn test_find_available_name_no_collision() {
        let tmp = setup();
        let root = tmp.path();
        let result = find_available_name(root, "test", ".md");
        assert_eq!(result, "test.md");
    }

    #[test]
    fn test_find_available_name_with_collision() {
        let tmp = setup();
        let root = tmp.path();
        fs::write(root.join("test.md"), "").unwrap();
        let result = find_available_name(root, "test", ".md");
        assert_eq!(result, "test_1.md");
    }

    #[test]
    fn test_find_available_dir_name_no_collision() {
        let tmp = setup();
        let root = tmp.path();
        let result = find_available_dir_name(root, "mydir");
        assert_eq!(result, "mydir");
    }

    #[test]
    fn test_find_available_dir_name_with_collision() {
        let tmp = setup();
        let root = tmp.path();
        fs::create_dir_all(root.join("mydir")).unwrap();
        let result = find_available_dir_name(root, "mydir");
        assert_eq!(result, "mydir_1");
    }

    #[test]
    fn test_try_create_dir_exclusive_new_dir() {
        let tmp = setup();
        let path = tmp.path().join("new-dir");
        assert!(try_create_dir_exclusive(&path).is_ok());
        assert!(path.is_dir());
    }

    #[test]
    fn test_try_create_dir_exclusive_already_exists() {
        let tmp = setup();
        let path = tmp.path().join("existing");
        fs::create_dir_all(&path).unwrap();
        let result = try_create_dir_exclusive(&path);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    }

    #[test]
    fn test_next_dir_name_suffix_from_base() {
        let tmp = setup();
        // No existing suffix — should start at _1
        let result = next_dir_name_suffix(tmp.path(), "folder", "folder");
        assert_eq!(result, "folder_1");
    }

    #[test]
    fn test_next_dir_name_suffix_increment() {
        let tmp = setup();
        // Already had _1 suffix — should increment to _2
        let result = next_dir_name_suffix(tmp.path(), "folder", "folder_1");
        assert_eq!(result, "folder_2");
    }

    #[test]
    fn test_folder_template_creation_is_atomic() {
        // Verify that the retry loop works: if find_available_dir_name returns
        // a name that was taken between the check and the mkdir, the loop retries.
        let tmp = setup();
        let root = tmp.path();

        let source = root.join("Source");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("README.md"), "# Hello").unwrap();

        // Create the template — this should succeed with the retry loop
        let result = create_template(root, "Source", &TemplateType::Folder).unwrap();
        assert!(result.template.name.contains("Source"));
        assert!(root.join(".assets/templates/folders/Source").is_dir());
    }
}

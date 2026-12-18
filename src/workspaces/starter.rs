//! Starter folders for a new workspace (§73).
//!
//! When a workspace is created on an **empty** folder with
//! `starter_folders: true`, it starts with a small layout that the rest of
//! the app already knows how to use:
//!
//! - `Inbox` for quick captures,
//! - `Projects/Active` and `Projects/Archived` (Today lists active projects
//!   and skips archived tasks),
//! - `Journal/Daily` (where daily notes go),
//! - `Learning/Reading/Current` and `Completed` (Today lists current reading).
//!
//! Each folder's overview note (its folder page) gets one line saying what
//! the folder is for. The Today settings (`today.json`) and the daily-note
//! folder point at these folders, so Today and daily notes work at once.
//!
//! A folder that already holds anything visible is left alone: pointing a
//! workspace at an existing vault never adds folders to it.

use std::io;
use std::path::Path;

use crate::storage::helpers::overview_note_name;
use crate::storage::{workspace_config, StorageEngine};

/// Workspace setting holding the daily-note folder (see the frontend's
/// `dailyNote.svelte.ts`).
pub const DAILY_NOTE_FOLDER_KEY: &str = "daily_note_folder";
pub const DAILY_FOLDER: &str = "Journal/Daily";
pub const PROJECTS_FOLDER: &str = "Projects/Active";
pub const READING_FOLDER: &str = "Learning/Reading/Current";

/// Folders in creation order (parents first), with what each is for.
pub const STARTER_FOLDERS: &[(&str, &str)] = &[
    ("Inbox", "Quick captures land here. Sort them into a project or Learning when you have a minute."),
    ("Projects", "One folder per project: in Active while you work on it, in Archived when it's done or shelved."),
    ("Projects/Active", "Projects in progress. Their open tasks show on Today."),
    ("Projects/Archived", "Finished or shelved projects. Their tasks stay off Today."),
    ("Journal", "Daily notes and anything else that belongs to a date."),
    ("Journal/Daily", "Each day's note is made here (Settings → Daily Notes)."),
    ("Learning", "What you're studying: courses, references and reading notes."),
    ("Learning/Reading", "A note per book: in Current while you read it, in Completed when you finish."),
    ("Learning/Reading/Current", "Books you're reading now. They show on Today."),
    ("Learning/Reading/Completed", "Books you've finished."),
];

/// True when `root` holds nothing but hidden entries (`.hnotes-workspace`,
/// `.hnotes/`, `.git`…). A missing folder counts as empty.
pub fn is_empty_vault(root: &Path) -> io::Result<bool> {
    let entries = match std::fs::read_dir(root) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(true),
        Err(e) => return Err(e),
    };
    for entry in entries {
        if !entry?.file_name().to_string_lossy().starts_with('.') {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Create the starter folders under `root` and point the Today settings at
/// them (only if `today.json` doesn't exist yet). Folders that already exist
/// are kept as they are. The caller checks [`is_empty_vault`] first.
pub fn create(storage: &StorageEngine, root: &Path) -> io::Result<()> {
    for (folder, about) in STARTER_FOLDERS {
        match storage.create_folder_at(root, folder) {
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
        let name = folder.rsplit('/').next().unwrap_or(folder);
        let overview = format!("{folder}/{}", overview_note_name(name));
        // create_folder_at made the overview note empty; give it its line.
        storage.write_note_at(root, &overview, &format!("{about}\n"), None)?;
    }
    if !workspace_config::config_dir(root).join("today.json").exists() {
        workspace_config::write(
            root,
            "today",
            &serde_json::json!({
                "projectsFolder": PROJECTS_FOLDER,
                "readingFolder": READING_FOLDER,
                "taskFolders": [],
                "skipTaskFolders": [],
                "skipArchivedTasks": true,
            }),
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_entries_dont_count() {
        let dir = tempfile::tempdir().unwrap();
        assert!(is_empty_vault(dir.path()).unwrap());
        std::fs::write(dir.path().join(".hnotes-workspace"), "x").unwrap();
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        assert!(is_empty_vault(dir.path()).unwrap());
        std::fs::write(dir.path().join("Note.md"), "x").unwrap();
        assert!(!is_empty_vault(dir.path()).unwrap());
        assert!(is_empty_vault(&dir.path().join("missing")).unwrap());
    }

    #[test]
    fn creates_folders_pages_and_today_settings() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let storage = StorageEngine::new(root.to_path_buf());
        create(&storage, root).unwrap();
        for (folder, about) in STARTER_FOLDERS {
            assert!(root.join(folder).is_dir(), "{folder}");
            let name = folder.rsplit('/').next().unwrap();
            let page = std::fs::read_to_string(root.join(folder).join(overview_note_name(name))).unwrap();
            assert_eq!(page.trim(), *about);
        }
        let today = workspace_config::read_all(root).unwrap()["today"].clone();
        assert_eq!(today["projectsFolder"], PROJECTS_FOLDER);
        assert_eq!(today["readingFolder"], READING_FOLDER);
        assert_eq!(today["skipArchivedTasks"], true);
    }

    #[test]
    fn keeps_existing_folders_and_today_settings() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let storage = StorageEngine::new(root.to_path_buf());
        std::fs::create_dir_all(root.join("Inbox")).unwrap();
        std::fs::write(root.join("Inbox/.Inbox.md"), "Mine.\n").unwrap();
        workspace_config::write(root, "today", &serde_json::json!({ "projectsFolder": "Work" })).unwrap();
        create(&storage, root).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("Inbox/.Inbox.md")).unwrap(), "Mine.\n");
        assert_eq!(workspace_config::read_all(root).unwrap()["today"]["projectsFolder"], "Work");
        assert!(root.join("Projects/Active").is_dir());
    }
}

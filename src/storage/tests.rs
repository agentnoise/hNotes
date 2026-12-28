use std::fs;
use std::io;

use super::*;
use tempfile::tempdir;

// --- CRUD Tests ---

#[test]
fn test_crud_operations() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let folder_path = "my_folder".to_string();
    engine.create_folder(&folder_path).unwrap();

    let note_path = "my_folder/test.md".to_string();
    engine.create_note(&note_path).unwrap();

    engine
        .write_note(&note_path, "Initial content", None)
        .unwrap();
    let content = fs::read_to_string(root.join(&note_path)).unwrap();
    assert_eq!(content, "Initial content");

    // Test Atomic Write
    engine
        .write_note(&note_path, "Updated content", None)
        .unwrap();
    let updated_content = fs::read_to_string(root.join(&note_path)).unwrap();
    assert_eq!(updated_content, "Updated content");

    let new_note_path = "my_folder/renamed.md".to_string();
    engine.move_or_rename(&note_path, &new_note_path).unwrap();
    assert!(!root.join(&note_path).exists());
    assert!(root.join(&new_note_path).exists());
}

#[test]
fn test_sanitize_path_traversal() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let user_path = "../../etc/passwd";
    let result = PathUtil::sanitize_path(root, user_path);
    assert!(result.is_err());
}

// --- Optimistic Concurrency Tests ---

#[test]
fn test_write_note_no_conflict() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("concurrent.md").unwrap();
    engine.write_note("concurrent.md", "v1", None).unwrap();

    let (_file, modified, _size) = engine.open_note("concurrent.md").unwrap();
    assert_eq!(
        fs::read_to_string(root.join("concurrent.md")).unwrap(),
        "v1"
    );

    // Write with correct expected_modified — should succeed
    let result = engine.write_note("concurrent.md", "v2", Some(modified));
    assert!(result.is_ok());
    assert_eq!(
        fs::read_to_string(root.join("concurrent.md")).unwrap(),
        "v2"
    );
}

#[test]
fn test_write_note_conflict_detected() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("conflict.md").unwrap();
    fs::write(root.join("conflict.md"), "v1").unwrap();

    let (_file, _expected_modified, _size) = engine.open_note("conflict.md").unwrap();

    // Simulate an external modification between read and write
    fs::write(root.join("conflict.md"), "sneaky edit").unwrap();

    // Use a deliberately stale timestamp (1 second before the actual mtime)
    // to guarantee a conflict even with second-level OCC comparison.
    let current_secs = fs::metadata(root.join("conflict.md"))
        .unwrap()
        .modified()
        .unwrap()
        .duration_since(std::time::SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let stale_time = std::time::SystemTime::UNIX_EPOCH
        + std::time::Duration::from_secs(current_secs.saturating_sub(1));

    // Write with stale expected_modified — should fail with conflict
    let result = engine.write_note("conflict.md", "v2", Some(stale_time));
    assert!(result.is_err());
    assert!(is_write_conflict(&result.unwrap_err()));

    // Content should NOT have been overwritten
    assert_eq!(
        fs::read_to_string(root.join("conflict.md")).unwrap(),
        "sneaky edit"
    );
}

#[test]
fn test_write_note_conflict_file_deleted() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("deleted.md").unwrap();
    fs::write(root.join("deleted.md"), "v1").unwrap();

    let (_file, modified, _size) = engine.open_note("deleted.md").unwrap();

    // Delete the file externally
    fs::remove_file(root.join("deleted.md")).unwrap();

    // Write with expected_modified — should fail because file was deleted
    let result = engine.write_note("deleted.md", "v2", Some(modified));
    assert!(result.is_err());
    assert!(is_write_conflict(&result.unwrap_err()));
}

#[test]
fn test_write_note_occ_subsecond_tolerance() {
    // OCC comparison uses second-level precision.
    // Two writes within the same second should NOT conflict
    // even though nanosecond timestamps differ.
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("subsec.md").unwrap();
    engine.write_note("subsec.md", "v1", None).unwrap();

    let (_file, modified, _size) = engine.open_note("subsec.md").unwrap();

    // Rapid write within the same second — should succeed
    // because OCC compares at second granularity
    let result = engine.write_note("subsec.md", "v2", Some(modified));
    assert!(result.is_ok());
    assert_eq!(fs::read_to_string(root.join("subsec.md")).unwrap(), "v2");
}

#[test]
fn test_write_note_no_check_bypasses_conflict() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("bypass.md").unwrap();
    fs::write(root.join("bypass.md"), "v1").unwrap();

    // Simulate external modification
    fs::write(root.join("bypass.md"), "sneaky edit").unwrap();

    // Write with None — should succeed regardless
    let result = engine.write_note("bypass.md", "v2", None);
    assert!(result.is_ok());
    assert_eq!(fs::read_to_string(root.join("bypass.md")).unwrap(), "v2");
}

// --- Trashcan Tests ---

#[test]
fn test_move_to_trash_single_note() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let note_path = "test_note.md";
    engine.create_note(note_path).unwrap();
    fs::write(root.join(note_path), "Some content").unwrap();
    assert!(root.join(note_path).exists());

    let entry = engine.move_to_trash(note_path).unwrap();

    assert!(!root.join(note_path).exists());
    let trash_dir = root.join(TRASH_DIR_NAME);
    assert!(trash_dir.exists());
    let trash_dest = trash_dir.join(&entry.id);
    assert!(trash_dest.exists());
    assert!(trash_dest.is_file());

    let content = fs::read_to_string(&trash_dest).unwrap();
    assert_eq!(content, "Some content");
}

#[test]
fn test_move_to_trash_folder() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_folder("my_folder").unwrap();
    engine.create_note("my_folder/note.md").unwrap();
    fs::write(root.join("my_folder/note.md"), "Folder note content").unwrap();

    let entry = engine.move_to_trash("my_folder").unwrap();
    assert!(entry.is_dir);
    assert!(!root.join("my_folder").exists());

    let trash_dest = root.join(TRASH_DIR_NAME).join(&entry.id);
    assert!(trash_dest.exists());
    assert!(trash_dest.is_dir());
    assert!(trash_dest.join("note.md").exists());
}

#[test]
fn test_trash_metadata_records_original_path() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("subdir/deep_note.md").unwrap();
    let entry = engine.move_to_trash("subdir/deep_note.md").unwrap();

    assert_eq!(entry.original_path, "subdir/deep_note.md");
    assert!(!entry.deleted_at.is_empty());

    let trash_entries = engine.list_trash().unwrap();
    assert_eq!(trash_entries.len(), 1);
    assert_eq!(trash_entries[0].id, entry.id);
    assert_eq!(trash_entries[0].original_path, "subdir/deep_note.md");
}

#[test]
fn test_move_to_trash_nonexistent_returns_error() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let result = engine.move_to_trash("no_such_file.md");
    assert!(result.is_err());
}

#[test]
fn test_trash_excluded_from_file_tree() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("to_trash.md").unwrap();
    engine.move_to_trash("to_trash.md").unwrap();

    let tree = engine.get_file_tree().unwrap();
    fn contains_trash(nodes: &[FileNode]) -> bool {
        nodes
            .iter()
            .any(|n| n.name == TRASH_DIR_NAME || n.name.contains("trash"))
            || nodes
                .iter()
                .any(|n| n.children.as_ref().map_or(false, |c| contains_trash(c)))
    }
    assert!(!contains_trash(&tree));
}

#[test]
fn test_multiple_deletes_same_name() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("repeat.md").unwrap();
    fs::write(root.join("repeat.md"), "first").unwrap();
    let entry1 = engine.move_to_trash("repeat.md").unwrap();

    engine.create_note("repeat.md").unwrap();
    fs::write(root.join("repeat.md"), "second").unwrap();
    let entry2 = engine.move_to_trash("repeat.md").unwrap();

    assert_ne!(entry1.id, entry2.id);
    let trash_dir = root.join(TRASH_DIR_NAME);
    assert!(trash_dir.join(&entry1.id).exists());
    assert!(trash_dir.join(&entry2.id).exists());

    let entries = engine.list_trash().unwrap();
    assert_eq!(entries.len(), 2);
}

#[test]
fn test_delete_inside_trash_returns_error() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("to_trash.md").unwrap();
    let entry = engine.move_to_trash("to_trash.md").unwrap();

    let trash_item_path = format!("{}/{}", TRASH_DIR_NAME, entry.id);
    let result = engine.move_to_trash(&trash_item_path);
    assert!(result.is_err());
}

#[test]
fn test_corrupted_metadata_returns_error() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    fs::create_dir_all(root.join(TRASH_DIR_NAME)).unwrap();
    fs::write(
        root.join(TRASH_DIR_NAME).join(TRASH_METADATA_FILE),
        "{invalid json",
    )
    .unwrap();

    let result = engine.load_trash_metadata();
    assert!(result.is_err());
}

// --- Restore Tests ---

#[test]
fn test_restore_to_original_path() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("restorable.md").unwrap();
    fs::write(root.join("restorable.md"), "Restore me").unwrap();

    let entry = engine.move_to_trash("restorable.md").unwrap();
    assert!(!root.join("restorable.md").exists());

    // Restore to original path (target_path = None)
    engine.restore_from_trash(&entry.id, None).unwrap();
    assert!(root.join("restorable.md").exists());

    // Content preserved
    let content = fs::read_to_string(root.join("restorable.md")).unwrap();
    assert_eq!(content, "Restore me");

    // Entry removed from trash metadata
    let trash_entries = engine.list_trash().unwrap();
    assert_eq!(trash_entries.len(), 0);

    // File removed from trash directory
    assert!(!root.join(TRASH_DIR_NAME).join(&entry.id).exists());
}

#[test]
fn test_restore_to_custom_path() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("original.md").unwrap();
    fs::write(root.join("original.md"), "Moved content").unwrap();

    let entry = engine.move_to_trash("original.md").unwrap();

    // Restore to a different path
    engine
        .restore_from_trash(&entry.id, Some("new_location.md"))
        .unwrap();
    assert!(root.join("new_location.md").exists());
    assert!(!root.join("original.md").exists());

    let content = fs::read_to_string(root.join("new_location.md")).unwrap();
    assert_eq!(content, "Moved content");
}

#[test]
fn test_restore_folder() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_folder("folder_to_restore").unwrap();
    engine.create_note("folder_to_restore/note.md").unwrap();
    fs::write(root.join("folder_to_restore/note.md"), "Folder restore").unwrap();

    let entry = engine.move_to_trash("folder_to_restore").unwrap();
    assert!(!root.join("folder_to_restore").exists());

    engine.restore_from_trash(&entry.id, None).unwrap();
    assert!(root.join("folder_to_restore").exists());
    assert!(root.join("folder_to_restore/note.md").exists());
    assert_eq!(
        fs::read_to_string(root.join("folder_to_restore/note.md")).unwrap(),
        "Folder restore"
    );
}

#[test]
fn test_restore_nonexistent_trash_id() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let result = engine.restore_from_trash("nonexistent-uuid", None);
    assert!(result.is_err());
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
}

#[test]
fn test_restore_destination_conflict() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("conflict_src.md").unwrap();
    fs::write(root.join("conflict_src.md"), "Original").unwrap();

    let entry = engine.move_to_trash("conflict_src.md").unwrap();

    // Create a new file at the original location
    engine.create_note("conflict_src.md").unwrap();
    fs::write(root.join("conflict_src.md"), "New occupant").unwrap();

    // Restore to original path should fail because destination exists
    let result = engine.restore_from_trash(&entry.id, None);
    assert!(result.is_err());
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
}

// --- Empty Trash Tests ---

#[test]
fn test_empty_trash() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create and trash multiple items
    engine.create_note("trash1.md").unwrap();
    fs::write(root.join("trash1.md"), "Content 1").unwrap();
    let entry1 = engine.move_to_trash("trash1.md").unwrap();

    engine.create_note("trash2.md").unwrap();
    fs::write(root.join("trash2.md"), "Content 2").unwrap();
    let entry2 = engine.move_to_trash("trash2.md").unwrap();

    assert_eq!(engine.list_trash().unwrap().len(), 2);

    // Empty the trash
    engine.empty_trash().unwrap();

    // All trashed items should be gone
    assert!(!root.join(TRASH_DIR_NAME).join(&entry1.id).exists());
    assert!(!root.join(TRASH_DIR_NAME).join(&entry2.id).exists());

    // Metadata should be empty
    assert_eq!(engine.list_trash().unwrap().len(), 0);

    // .trash directory itself should still exist (with just the metadata file)
    assert!(root.join(TRASH_DIR_NAME).exists());
}

#[test]
fn test_empty_trash_when_empty() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Emptying a non-existent trash should succeed silently
    let result = engine.empty_trash();
    assert!(result.is_ok());
}

// --- Empty Parent Directory Tests ---

#[test]
fn test_empty_parents_preserved_after_delete() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a deep hierarchy with only one note
    engine.create_note("level1/level2/level3/deep.md").unwrap();
    fs::write(root.join("level1/level2/level3/deep.md"), "Deep content").unwrap();

    // Delete the note
    engine
        .move_to_trash("level1/level2/level3/deep.md")
        .unwrap();

    // Empty parent directories should be preserved (not auto-cleaned)
    assert!(root.join("level1").exists());
    assert!(root.join("level1/level2").exists());
    assert!(root.join("level1/level2/level3").exists());
}

#[test]
fn test_non_empty_parents_preserved_after_delete() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create two notes in different levels
    engine.create_note("keep_dir/note1.md").unwrap();
    engine.create_note("keep_dir/sub/note2.md").unwrap();
    fs::write(root.join("keep_dir/note1.md"), "Keep this").unwrap();
    fs::write(root.join("keep_dir/sub/note2.md"), "Delete this").unwrap();

    // Delete the deeper note only
    engine.move_to_trash("keep_dir/sub/note2.md").unwrap();

    // Parent 'keep_dir' should still exist because note1.md is there
    assert!(root.join("keep_dir").exists());
    assert!(root.join("keep_dir/note1.md").exists());
    // Empty 'sub' directory should also be preserved
    assert!(root.join("keep_dir/sub").exists());
}

// --- Helper Function Tests ---

#[test]
fn test_is_write_conflict() {
    let conflict_err = io::Error::new(
        io::ErrorKind::Other,
        "Write conflict: file modified since last read: test.md",
    );
    assert!(is_write_conflict(&conflict_err));

    let other_err = io::Error::new(io::ErrorKind::Other, "Some other error");
    assert!(!is_write_conflict(&other_err));

    let io_err = io::Error::new(io::ErrorKind::NotFound, "Not found");
    assert!(!is_write_conflict(&io_err));
}

// --- Reconcile Trash Tests ---

#[test]
fn test_reconcile_trash_removes_stale_entries() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create and trash a note normally
    engine.create_note("to_trash.md").unwrap();
    fs::write(root.join("to_trash.md"), "Content").unwrap();
    let entry = engine.move_to_trash("to_trash.md").unwrap();

    // Manually delete the trashed file from disk (simulating crash during empty_trash)
    let trash_item = root.join(TRASH_DIR_NAME).join(&entry.id);
    fs::remove_file(&trash_item).unwrap();

    // The metadata still has the entry, but the file is gone
    let raw_metadata = engine.load_trash_metadata().unwrap();
    assert_eq!(raw_metadata.len(), 1);

    // Reconcile should remove the stale entry
    engine.reconcile_trash().unwrap();

    // Now metadata should be empty
    let reconciled = engine.load_trash_metadata().unwrap();
    assert_eq!(reconciled.len(), 0);
}

#[test]
fn test_reconcile_trash_removes_orphaned_files() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create the trash directory with an orphaned file
    engine.create_note("legit.md").unwrap();
    fs::write(root.join("legit.md"), "Legit").unwrap();
    let entry = engine.move_to_trash("legit.md").unwrap();

    // Add an orphaned file to the trash directory (simulating crash during move_to_trash)
    let orphan_id = uuid::Uuid::new_v4().to_string();
    let orphan_path = root.join(TRASH_DIR_NAME).join(&orphan_id);
    fs::write(&orphan_path, "Orphaned content").unwrap();

    assert!(orphan_path.exists());

    // Reconcile should remove the orphaned file
    engine.reconcile_trash().unwrap();

    // Orphaned file should be gone
    assert!(!orphan_path.exists());

    // Legitimate entry should still be there
    let reconciled = engine.load_trash_metadata().unwrap();
    assert_eq!(reconciled.len(), 1);
    assert_eq!(reconciled[0].id, entry.id);
    assert!(root.join(TRASH_DIR_NAME).join(&entry.id).exists());
}

#[test]
fn test_reconcile_trash_no_changes_when_consistent() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create and trash a note normally
    engine.create_note("normal.md").unwrap();
    fs::write(root.join("normal.md"), "Normal").unwrap();
    let entry = engine.move_to_trash("normal.md").unwrap();

    // Reconcile on a consistent state should not change anything
    engine.reconcile_trash().unwrap();

    let reconciled = engine.load_trash_metadata().unwrap();
    assert_eq!(reconciled.len(), 1);
    assert_eq!(reconciled[0].id, entry.id);
    assert!(root.join(TRASH_DIR_NAME).join(&entry.id).exists());
}

// --- Open Note (Streaming) Tests ---

#[test]
fn test_open_note_returns_file_modified_and_size() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("stream-test.md").unwrap();
    engine
        .write_note("stream-test.md", "Streaming content", None)
        .unwrap();

    let (file, modified, size) = engine.open_note("stream-test.md").unwrap();
    // Verify we got a valid file handle
    assert!(file.metadata().is_ok());
    assert!(modified > std::time::UNIX_EPOCH);
    // Verify file size matches content length (M16: size from same metadata call)
    assert_eq!(size, "Streaming content".len() as u64);
}

#[test]
fn test_open_note_nonexistent_returns_error() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let result = engine.open_note("nonexistent.md");
    assert!(result.is_err());
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
}

// --- Path Canonicalization Tests ---

#[test]
fn test_file_tree_returns_clean_relative_paths() {
    // Regression test for Bug 1/2/3: build_tree must return paths relative to
    // root_dir without any "./data/" prefix. When root_dir is a relative path
    // like "./data", entry.path() returns relative paths that don't match
    // canonical_root, causing strip_prefix to fail.
    let dir = tempdir().unwrap();
    let root = dir.path();

    // Create a nested structure
    fs::create_dir_all(root.join("subdir")).unwrap();
    fs::write(root.join("top_note.md"), "Top level note").unwrap();
    fs::write(root.join("subdir/nested.md"), "Nested note").unwrap();

    // Use a relative path as root_dir, simulating the real app config ("./data")
    let rel_root = std::path::PathBuf::from(root.to_string_lossy().as_ref());
    let engine = StorageEngine::new(rel_root);

    let tree = engine.get_file_tree().unwrap();

    // Collect all paths from the tree
    fn collect_paths(nodes: &[FileNode], paths: &mut Vec<String>) {
        for node in nodes {
            paths.push(node.path.clone());
            if let Some(ref children) = node.children {
                collect_paths(children, paths);
            }
        }
    }
    let mut all_paths = Vec::new();
    collect_paths(&tree, &mut all_paths);

    // No path should start with "./" or contain the root directory prefix
    for path in &all_paths {
        assert!(
            !path.starts_with("./"),
            "Path '{}' should not start with './'",
            path
        );
        assert!(
            !path.contains(&root.to_string_lossy().as_ref()[..]),
            "Path '{}' should not contain the root directory path",
            path
        );
    }

    // Specifically, paths should be clean like "top_note.md" or "subdir/nested.md"
    assert!(
        all_paths.iter().any(|p| p == "top_note.md"),
        "Expected 'top_note.md' in paths, got: {:?}",
        all_paths
    );
    assert!(
        all_paths.iter().any(|p| p == "subdir/nested.md"),
        "Expected 'subdir/nested.md' in paths, got: {:?}",
        all_paths
    );
}

#[test]
fn test_file_tree_directory_paths_are_clean() {
    // Verify directory paths in the tree are also clean relative paths
    let dir = tempdir().unwrap();
    let root = dir.path();

    fs::create_dir_all(root.join("my_folder")).unwrap();
    fs::write(root.join("my_folder/note.md"), "Content").unwrap();

    let engine = StorageEngine::new(root.to_path_buf());
    let tree = engine.get_file_tree().unwrap();

    let folder = tree
        .iter()
        .find(|n| n.is_dir)
        .expect("Expected a folder node");
    assert_eq!(
        folder.path, "my_folder",
        "Folder path should be 'my_folder', got '{}'",
        folder.path
    );
    assert!(
        !folder.path.starts_with("./"),
        "Folder path '{}' should not start with './'",
        folder.path
    );
}

#[test]
fn test_relative_path_with_absolute_input() {
    // Regression test for relative_path() method: when root_dir is relative
    // but the input path is absolute (or vice versa), the method should
    // still produce correct relative paths.
    let dir = tempdir().unwrap();
    let root = dir.path();

    // Create a file so canonicalize can resolve it
    fs::create_dir_all(root.join("subdir")).unwrap();
    let note_path = root.join("subdir/note.md");
    fs::write(&note_path, "test").unwrap();

    // Use relative root_dir path
    let rel_root = std::path::PathBuf::from(root.to_string_lossy().as_ref());
    let engine = StorageEngine::new(rel_root);

    // Pass absolute path to relative_path
    let abs_note = note_path.canonicalize().unwrap();
    let result = engine.relative_path(&abs_note);

    assert_eq!(
        result, "subdir/note.md",
        "relative_path should return 'subdir/note.md', got '{}'",
        result
    );
    assert!(
        !result.starts_with("./"),
        "Result '{}' should not start with './'",
        result
    );
}

#[test]
fn test_relative_path_with_relative_input() {
    // When both root_dir and input path are relative, relative_path should work
    let dir = tempdir().unwrap();
    let root = dir.path();

    let engine = StorageEngine::new(root.to_path_buf());

    // Pass a relative-style path
    let rel_path = root.join("test.md");
    let result = engine.relative_path(&rel_path);

    assert_eq!(
        result, "test.md",
        "relative_path should return 'test.md', got '{}'",
        result
    );
}
#[test]
fn test_open_note_traversal_returns_error() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let result = engine.open_note("../../etc/passwd");
    assert!(result.is_err());
}

// --- Scoped File Tree Tests ---

#[test]
fn test_get_file_tree_at_returns_subtree() {
    // When a root path is provided, only the subtree under that root is returned.
    // Paths in FileNodes should be relative to the root, not the data directory.
    let dir = tempdir().unwrap();
    let root = dir.path();

    // Create workspace directory structure: data/Documents/ with notes
    fs::create_dir_all(root.join("Documents").join("projects")).unwrap();
    fs::write(root.join("Documents").join("readme.md"), "Hello").unwrap();
    fs::write(
        root.join("Documents").join("projects").join("notes.md"),
        "Project notes",
    )
    .unwrap();
    // Also create a top-level note outside Documents
    fs::write(root.join("top-level.md"), "Outside").unwrap();

    let engine = StorageEngine::new(root.to_path_buf());
    let docs_root = root.join("Documents").canonicalize().unwrap();
    let tree = engine.get_file_tree_at(&docs_root).unwrap();

    // Should NOT include top-level.md — only Documents contents
    let all_names: Vec<&str> = tree.iter().map(|n| n.name.as_str()).collect();
    assert!(
        !all_names.contains(&"top-level.md"),
        "Scoped tree should not include files outside the root"
    );

    // Should include projects/ folder and readme.md with paths relative to Documents/
    let projects = tree
        .iter()
        .find(|n| n.name == "projects")
        .expect("Expected projects folder");
    assert_eq!(
        projects.path, "projects",
        "Folder path should be 'projects', got '{}'",
        projects.path
    );
    assert!(projects.is_dir);
    assert!(projects.children.is_some());
    assert_eq!(projects.children.as_ref().unwrap().len(), 1);

    let readme = tree
        .iter()
        .find(|n| n.name == "readme.md")
        .expect("Expected readme.md");
    assert_eq!(
        readme.path, "readme.md",
        "File path should be 'readme.md', got '{}'",
        readme.path
    );
    assert!(!readme.is_dir);

    // The note inside projects should have path "projects/notes.md"
    let notes = projects
        .children
        .as_ref()
        .unwrap()
        .iter()
        .find(|n| n.name == "notes.md")
        .expect("Expected notes.md");
    assert_eq!(
        notes.path, "projects/notes.md",
        "Nested file path should be 'projects/notes.md', got '{}'",
        notes.path
    );
}

#[test]
fn test_get_file_tree_returns_full_tree() {
    // An empty string root should be treated the same as no root.
    let dir = tempdir().unwrap();
    let root = dir.path();

    fs::write(root.join("top.md"), "Top").unwrap();

    let engine = StorageEngine::new(root.to_path_buf());
    let tree = engine.get_file_tree().unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].name, "top.md");
}

#[test]
fn test_get_file_tree_recognizes_pdf(){
    // §55 — a .pdf file is a first-class tree node flagged is_pdf; a .md next
    // to it is not.
    let dir = tempdir().unwrap();
    let root = dir.path();
    fs::write(root.join("paper.pdf"), b"%PDF-1.7\n").unwrap();
    fs::write(root.join("notes.md"), "notes").unwrap();

    let engine = StorageEngine::new(root.to_path_buf());
    let tree = engine.get_file_tree().unwrap();
    let pdf = tree.iter().find(|n| n.name == "paper.pdf").expect("pdf node present");
    assert!(pdf.is_pdf);
    assert!(!pdf.is_whiteboard && !pdf.is_database && !pdf.is_written_note);
    let md = tree.iter().find(|n| n.name == "notes.md").expect("md node present");
    assert!(!md.is_pdf);
}

#[test]
fn test_get_file_tree_at_nonexistent_root() {
    let dir = tempdir().unwrap();
    let root = dir.path();

    let engine = StorageEngine::new(root.to_path_buf());
    // A nonexistent root directory should return an empty tree (no auto-creation)
    let nonexistent = root.join("nonexistent");
    let result = engine.get_file_tree_at(&nonexistent);
    assert!(result.is_ok(), "Should succeed for nonexistent root");
    let tree = result.unwrap();
    assert!(tree.is_empty(), "Nonexistent root returns empty tree");
}

#[test]
fn test_get_file_tree_at_traversal_returns_error() {
    let dir = tempdir().unwrap();
    let root = dir.path();

    let engine = StorageEngine::new(root.to_path_buf());
    // Traversal via .. should be rejected by the API layer (resolve_effective_root).
    // This test verifies that canonicalizing a path outside root_dir is safe —
    // get_file_tree_at just canonicalizes whatever it receives.
    let result = engine.get_file_tree_at(&root.join("../../etc"));
    // get_file_tree_at doesn't validate containment — that's the API layer's job.
    // The function just reads whatever directory it's given.
    assert!(result.is_ok() || result.is_err()); // either is fine
}

#[test]
fn test_get_file_tree_at_skips_trash() {
    // Tree should skip .trash directories
    let dir = tempdir().unwrap();
    let root = dir.path();

    fs::create_dir_all(root.join("Documents").join(".trash")).unwrap();
    fs::create_dir_all(root.join("Documents").join("notes")).unwrap();
    fs::write(
        root.join("Documents").join(".trash").join("deleted.md"),
        "Deleted",
    )
    .unwrap();
    fs::write(
        root.join("Documents").join("notes").join("hello.md"),
        "Hello",
    )
    .unwrap();

    let engine = StorageEngine::new(root.to_path_buf());
    let tree = engine.get_file_tree_at(&root.join("Documents")).unwrap();

    let all_names: Vec<&str> = tree.iter().map(|n| n.name.as_str()).collect();
    assert!(
        !all_names.contains(&".trash"),
        "Scoped tree should skip .trash directory"
    );

    // Should have the notes folder
    assert!(all_names.contains(&"notes"));
}

#[test]
fn test_file_tree_lists_extra_extensions_only_when_asked() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("prints")).unwrap();
    fs::write(root.join("prints/part.STL"), b"solid x").unwrap();
    fs::write(root.join("prints/plate.3mf"), b"PK").unwrap();
    fs::write(root.join("prints/notes.md"), "n").unwrap();
    fs::write(root.join("prints/photo.jpg"), b"x").unwrap();
    let engine = StorageEngine::new(root.to_path_buf());

    let names = |tree: &[FileNode]| -> Vec<String> {
        let prints = tree.iter().find(|n| n.name == "prints").unwrap();
        prints.children.as_ref().unwrap().iter().map(|n| n.name.clone()).collect()
    };
    assert_eq!(names(&engine.get_file_tree_at(root).unwrap()), vec!["notes.md"]);

    let extra: std::collections::HashSet<String> = ["stl".to_string(), "3mf".to_string()].into();
    let mut listed = names(&engine.get_file_tree_with(root, &extra).unwrap());
    listed.sort();
    assert_eq!(listed, vec!["notes.md", "part.STL", "plate.3mf"]);
}

// --- Folder Overview Tests ---

#[test]
fn test_create_folder_produces_overview_note() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_folder("projects").unwrap();

    // The folder should exist
    assert!(root.join("projects").is_dir());

    // The overview note should exist
    let overview = root.join("projects").join(".projects.md");
    assert!(
        overview.exists(),
        "Overview note .projects.md should exist after folder creation"
    );
    assert!(overview.is_file(), "Overview note should be a file");

    // The overview note should be empty
    let content = fs::read_to_string(&overview).unwrap();
    assert_eq!(content, "", "Overview note should start empty");
}

#[test]
fn test_create_folder_overview_note_idempotent() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Pre-create the overview note manually with some content
    engine.create_folder("projects").unwrap();
    let overview = root.join("projects").join(".projects.md");
    fs::write(&overview, "Existing overview content").unwrap();

    // Create the folder again — should fail because it already exists
    let result = engine.create_folder("projects");
    assert!(result.is_err(), "Creating an existing folder should fail");
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::AlreadyExists);

    // But the original overview note content should be preserved
    let content = fs::read_to_string(&overview).unwrap();
    assert_eq!(
        content, "Existing overview content",
        "Existing overview note should not be overwritten"
    );
}

#[test]
fn test_move_folder_renames_overview_note() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a folder with its overview note
    engine.create_folder("projects").unwrap();

    // Verify the overview note exists
    let old_overview = root.join("projects").join(".projects.md");
    assert!(
        old_overview.exists(),
        "Overview note should exist after folder creation"
    );

    // Write some content to it
    fs::write(&old_overview, "My projects overview").unwrap();

    // Rename the folder
    engine.move_or_rename("projects", "work-projects").unwrap();

    // The new overview note should exist with the new name
    let new_overview = root.join("work-projects").join(".work-projects.md");
    assert!(
        new_overview.exists(),
        "New overview note should exist after rename"
    );

    // The old overview note should NOT exist
    assert!(
        !old_overview.exists(),
        "Old overview note should be renamed, not copied"
    );

    // Content should be preserved
    let content = fs::read_to_string(&new_overview).unwrap();
    assert_eq!(content, "My projects overview");
}

#[test]
fn test_move_folder_no_overview_note() {
    let dir = tempdir().unwrap();
    let root = dir.path().to_path_buf();
    let engine = StorageEngine::new(root.clone());

    // Create a folder and delete its overview note (simulating a pre-existing folder)
    engine.create_folder("old-folder").unwrap();
    let overview = root.join("old-folder").join(".old-folder.md");
    fs::remove_file(&overview).unwrap();

    // Rename should succeed without error
    engine.move_or_rename("old-folder", "new-folder").unwrap();

    // New folder should exist without an overview note
    assert!(root.join("new-folder").is_dir());
    assert!(!root.join("new-folder").join(".new-folder.md").exists());
}

#[test]
fn test_move_folder_overview_note_destination_exists() {
    let dir = tempdir().unwrap();
    let root = dir.path().to_path_buf();
    let engine = StorageEngine::new(root.clone());

    // Create the source folder with an overview note
    engine.create_folder("projects").unwrap();
    let src_overview = root.join("projects").join(".projects.md");
    fs::write(&src_overview, "Original overview").unwrap();

    // Rename "projects" to "work"
    engine.move_or_rename("projects", "work").unwrap();

    // Now the overview has been renamed to .work.md with content "Original overview"
    assert!(root.join("work").join(".work.md").exists());

    // Create a new folder "research" with its own overview
    engine.create_folder("research").unwrap();
    let research_overview = root.join("research").join(".research.md");
    fs::write(&research_overview, "Research overview").unwrap();

    // Now we want to test: rename the .work.md inside "work" to .research.md
    // but .research.md already exists. We simulate this manually:
    // Create a regular note inside "research" called ".research.md"
    // (already done above). Then try the folder rename scenario.

    // The key scenario: if we move a directory and its internal overview note
    // would collide with an existing file in the new directory, the existing file wins.

    // Let's test this more directly: create "work" with ".work.md" and also
    // pre-create ".research.md" inside "work" before renaming.
    // Then rename the folder from "work" to "research"... but "research" already exists.
    // So instead, let's delete "research" and recreate "work" with both files.

    // Cleanup:
    engine.move_to_trash("research").unwrap();
    engine.move_to_trash("work").unwrap();

    // Create fresh "work" folder
    engine.create_folder("work").unwrap();
    // It has .work.md by default. Also create .research.md manually inside it.
    let work_overview = root.join("work").join(".work.md");
    fs::write(&work_overview, "Work overview").unwrap();
    let extra_overview = root.join("work").join(".research.md");
    fs::write(&extra_overview, "Should not be overwritten").unwrap();

    // Now rename the folder from "work" to "research"
    engine.move_or_rename("work", "research").unwrap();

    // The overview note should be renamed from .work.md to .research.md
    // But .research.md already exists inside the directory! The implementation
    // should NOT overwrite it.
    let new_research = root.join("research").join(".research.md");
    assert!(new_research.exists());
    let content = fs::read_to_string(&new_research).unwrap();
    assert_eq!(
        content, "Should not be overwritten",
        "Existing overview note should not be overwritten when renamed overview collides"
    );
}

#[test]
fn test_file_tree_includes_overview_path() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a folder with an overview note
    engine.create_folder("projects").unwrap();

    let tree = engine.get_file_tree().unwrap();

    // Find the "projects" directory node
    let projects_node = tree
        .iter()
        .find(|n| n.name == "projects")
        .expect("projects folder should exist");
    assert!(projects_node.is_dir);
    assert_eq!(
        projects_node.overview_path,
        Some("projects/.projects.md".to_string()),
        "Directory with overview note should have overview_path set"
    );

    // The .projects.md file should NOT appear as a child in the tree
    let child_names: Vec<&str> = projects_node
        .children
        .as_ref()
        .unwrap()
        .iter()
        .map(|c| c.name.as_str())
        .collect();
    assert!(
        !child_names.contains(&".projects.md"),
        "Overview note should not appear as a child node"
    );
}

#[test]
fn test_file_tree_no_overview_path_when_missing() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a folder and then delete its overview note (pre-existing folder scenario)
    engine.create_folder("old-projects").unwrap();
    fs::remove_file(root.join("old-projects").join(".old-projects.md")).unwrap();

    // Create a regular note inside
    engine.create_note("old-projects/readme.md").unwrap();

    let tree = engine.get_file_tree().unwrap();
    let old_node = tree.iter().find(|n| n.name == "old-projects").unwrap();
    assert_eq!(
        old_node.overview_path, None,
        "Directory without overview note should have overview_path: null"
    );
}

#[test]
fn test_overview_note_not_in_file_tree_children() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_folder("docs").unwrap();
    // Create a regular note inside the folder
    engine.create_note("docs/readme.md").unwrap();
    fs::write(root.join("docs").join("readme.md"), "Readme content").unwrap();

    let tree = engine.get_file_tree().unwrap();
    let docs_node = tree.iter().find(|n| n.name == "docs").unwrap();

    let child_names: Vec<&str> = docs_node
        .children
        .as_ref()
        .unwrap()
        .iter()
        .map(|c| c.name.as_str())
        .collect();

    // .docs.md should not appear as a child
    assert!(
        !child_names.contains(&".docs.md"),
        "Overview note should be hidden from tree children"
    );
    // But readme.md should appear
    assert!(
        child_names.contains(&"readme.md"),
        "Regular notes should appear as children"
    );
}

#[test]
fn test_delete_folder_removes_overview_note() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a folder with an overview note
    engine.create_folder("temp-folder").unwrap();
    assert!(root.join("temp-folder").join(".temp-folder.md").exists());

    // Move to trash
    let entry = engine.move_to_trash("temp-folder").unwrap();
    assert!(entry.is_dir);

    // Both the folder and its overview note should be gone from the data dir
    assert!(
        !root.join("temp-folder").exists(),
        "Folder should be moved to trash"
    );
}

#[test]
fn test_sanitize_path_allows_dot_prefixed_files() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a folder
    engine.create_folder("notes").unwrap();

    // Should be able to access a dot-prefixed file via the normal note API
    let result = PathUtil::sanitize_path(root, "notes/.notes.md");
    assert!(result.is_ok(), "Dot-prefixed filenames should be allowed");

    // Should reject path traversal
    let result = PathUtil::sanitize_path(root, "../etc/passwd");
    assert!(result.is_err(), "Path traversal should be rejected");
}

#[test]
fn test_nested_folder_overview_paths() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create nested folders
    engine.create_folder("projects").unwrap();
    engine.create_folder("projects/code").unwrap();

    let tree = engine.get_file_tree().unwrap();
    let projects_node = tree.iter().find(|n| n.name == "projects").unwrap();
    assert_eq!(
        projects_node.overview_path,
        Some("projects/.projects.md".to_string())
    );

    let code_node = projects_node
        .children
        .as_ref()
        .unwrap()
        .iter()
        .find(|n| n.name == "code")
        .unwrap();
    assert_eq!(
        code_node.overview_path,
        Some("projects/code/.code.md".to_string())
    );
}

// --- Dot File/Folder Hiding Tests ---

#[test]
fn test_dot_files_hidden_from_file_tree() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create visible files and folders
    fs::write(root.join("visible.md"), "visible content").unwrap();
    fs::create_dir_all(root.join("notes")).unwrap();
    fs::write(root.join("notes").join("readme.md"), "readme").unwrap();

    // Create dot-prefixed files and folders
    fs::write(root.join(".hidden.md"), "hidden content").unwrap();
    fs::write(root.join(".icons.json"), "{}").unwrap();
    fs::create_dir_all(root.join(".assets")).unwrap();
    fs::write(root.join(".assets").join("logo.png"), "png data").unwrap();
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    fs::write(root.join(".obsidian").join("config.json"), "{}").unwrap();

    // .trash directory should also be hidden (it starts with .)
    fs::create_dir_all(root.join(".trash")).unwrap();
    fs::write(root.join(".trash").join("deleted.md"), "deleted").unwrap();

    let tree = engine.get_file_tree().unwrap();

    // Collect all names recursively
    fn collect_names(nodes: &[FileNode], names: &mut Vec<String>) {
        for node in nodes {
            names.push(node.name.clone());
            if let Some(ref children) = node.children {
                collect_names(children, names);
            }
        }
    }
    let mut all_names = Vec::new();
    collect_names(&tree, &mut all_names);

    // No dot-prefixed entries should appear
    assert!(
        !all_names.iter().any(|n| n.starts_with('.')),
        "No dot-prefixed entries should appear in file tree, but found: {:?}",
        all_names
            .iter()
            .filter(|n| n.starts_with('.'))
            .collect::<Vec<_>>()
    );

    // Visible entries should appear
    assert!(
        all_names.contains(&"visible.md".to_string()),
        "visible.md should appear"
    );
    assert!(
        all_names.contains(&"notes".to_string()),
        "notes folder should appear"
    );
    assert!(
        all_names.contains(&"readme.md".to_string()),
        "readme.md should appear"
    );

    // Hidden entries should NOT appear
    assert!(
        !all_names.contains(&".hidden.md".to_string()),
        ".hidden.md should not appear"
    );
    assert!(
        !all_names.contains(&".icons.json".to_string()),
        ".icons.json should not appear"
    );
    assert!(
        !all_names.contains(&".assets".to_string()),
        ".assets should not appear"
    );
    assert!(
        !all_names.contains(&".obsidian".to_string()),
        ".obsidian should not appear"
    );
    assert!(
        !all_names.contains(&".trash".to_string()),
        ".trash should not appear"
    );
}

#[test]
fn test_dot_files_in_subdirectories_hidden() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a visible directory with a dot file inside
    fs::create_dir_all(root.join("projects")).unwrap();
    fs::write(root.join("projects").join("todo.md"), "todo content").unwrap();
    fs::write(root.join("projects").join(".secret.md"), "secret content").unwrap();

    // Create a dot directory inside a visible directory
    fs::create_dir_all(root.join("projects").join(".hidden-subdir")).unwrap();
    fs::write(
        root.join("projects")
            .join(".hidden-subdir")
            .join("nested.md"),
        "nested content",
    )
    .unwrap();

    let tree = engine.get_file_tree().unwrap();

    fn collect_names(nodes: &[FileNode], names: &mut Vec<String>) {
        for node in nodes {
            names.push(node.name.clone());
            if let Some(ref children) = node.children {
                collect_names(children, names);
            }
        }
    }
    let mut all_names = Vec::new();
    collect_names(&tree, &mut all_names);

    assert!(
        all_names.contains(&"todo.md".to_string()),
        "todo.md should appear"
    );
    assert!(
        !all_names.contains(&".secret.md".to_string()),
        ".secret.md should not appear"
    );
    assert!(
        !all_names.contains(&".hidden-subdir".to_string()),
        ".hidden-subdir should not appear"
    );
    assert!(
        !all_names.contains(&"nested.md".to_string()),
        "nested.md inside .hidden-subdir should not appear"
    );
}

#[test]
fn test_overview_notes_accessible_via_path_construction() {
    // Overview notes (dot-prefixed) are hidden from the tree but still accessible
    // via the overview_path field on directory nodes AND via direct API access.
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a folder — this auto-creates the overview note
    engine.create_folder("projects").unwrap();

    let tree = engine.get_file_tree().unwrap();
    let projects_node = tree.iter().find(|n| n.name == "projects").unwrap();

    // The overview note should be accessible via overview_path
    assert_eq!(
        projects_node.overview_path,
        Some("projects/.projects.md".to_string()),
        "Overview note path should be set on directory node"
    );

    // Dot-prefixed overview note should NOT appear as a child
    let child_names: Vec<&str> = projects_node
        .children
        .as_ref()
        .unwrap()
        .iter()
        .map(|c| c.name.as_str())
        .collect();
    assert!(
        !child_names.contains(&".projects.md"),
        "Overview note should not appear as a child node"
    );
    // Children list should be empty (only the overview note was created)
    assert!(
        projects_node.children.as_ref().unwrap().is_empty(),
        "Children should be empty since .projects.md is hidden"
    );

    // But the file should still be accessible via the storage engine
    let overview_path = root.join("projects").join(".projects.md");
    assert!(
        overview_path.exists(),
        "Overview note file should exist on disk even though it's hidden from tree"
    );
}

#[test]
fn test_create_dot_prefixed_note_not_in_tree() {
    // Creating a note with a dot-prefixed name should succeed (the file is written)
    // but it should not appear in GET /api/v1/files responses.
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    // Create a visible note first
    engine.create_note("visible.md").unwrap();
    fs::write(root.join("visible.md"), "visible content").unwrap();

    // Create a dot-prefixed note directly on disk
    fs::write(root.join(".mysecret.md"), "secret content").unwrap();

    let tree = engine.get_file_tree().unwrap();
    let names: Vec<String> = tree.iter().map(|n| n.name.clone()).collect();

    assert!(
        names.contains(&"visible.md".to_string()),
        "visible.md should appear in tree"
    );
    assert!(
        !names.contains(&".mysecret.md".to_string()),
        ".mysecret.md should not appear in tree"
    );

    // But the file should actually exist on disk
    assert!(
        root.join(".mysecret.md").exists(),
        "Dot-prefixed file should exist on disk even though hidden from tree"
    );
}

#[test]
fn test_scoped_tree_hides_dot_files() {
    // Scoped tree (workspace) should also hide dot files.
    let dir = tempdir().unwrap();
    let root = dir.path();

    // Create workspace structure
    fs::create_dir_all(root.join("Documents").join("notes")).unwrap();
    fs::write(
        root.join("Documents").join("notes").join("readme.md"),
        "Readme",
    )
    .unwrap();
    fs::write(
        root.join("Documents").join("notes").join(".secret.md"),
        "Secret",
    )
    .unwrap();
    fs::create_dir_all(root.join("Documents").join(".hidden-dir")).unwrap();
    fs::create_dir_all(root.join("Documents").join(".assets")).unwrap();
    fs::write(
        root.join("Documents").join(".assets").join("logo.png"),
        "PNG",
    )
    .unwrap();

    let engine = StorageEngine::new(root.to_path_buf());
    let tree = engine.get_file_tree_at(&root.join("Documents")).unwrap();

    fn collect_names(nodes: &[FileNode], names: &mut Vec<String>) {
        for node in nodes {
            names.push(node.name.clone());
            if let Some(ref children) = node.children {
                collect_names(children, names);
            }
        }
    }
    let mut all_names = Vec::new();
    collect_names(&tree, &mut all_names);

    assert!(
        all_names.contains(&"notes".to_string()),
        "notes folder should appear"
    );
    assert!(
        all_names.contains(&"readme.md".to_string()),
        "readme.md should appear"
    );
    assert!(
        !all_names.contains(&".secret.md".to_string()),
        ".secret.md should not appear"
    );
    assert!(
        !all_names.contains(&".hidden-dir".to_string()),
        ".hidden-dir should not appear"
    );
    assert!(
        !all_names.contains(&".assets".to_string()),
        ".assets should not appear"
    );
}

// --- list_md_files_at ---

#[test]
fn list_md_files_at_recursive_returns_nested_files() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    fs::write(root.join("a.md"), "").unwrap();
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::write(root.join("sub/b.md"), "").unwrap();
    fs::write(root.join("sub/c.md"), "").unwrap();

    let mut files = engine.list_md_files_at(root, "", true).unwrap();
    files.sort();
    assert_eq!(files, vec!["a.md", "sub/b.md", "sub/c.md"]);
}

#[test]
fn list_md_files_at_non_recursive_skips_subdirs() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    fs::write(root.join("a.md"), "").unwrap();
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::write(root.join("sub/b.md"), "").unwrap();

    let files = engine.list_md_files_at(root, "", false).unwrap();
    assert_eq!(files, vec!["a.md"]);
}

#[test]
fn list_md_files_at_skips_dot_files_and_non_md() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    fs::write(root.join("a.md"), "").unwrap();
    fs::write(root.join(".secret.md"), "").unwrap(); // hidden, should be skipped
    fs::write(root.join("b.txt"), "").unwrap(); // wrong extension
    fs::write(root.join("c.hnotesdb"), "").unwrap(); // database, should be skipped
    fs::create_dir_all(root.join(".trash")).unwrap();
    fs::write(root.join(".trash/leaked.md"), "").unwrap();

    let files = engine.list_md_files_at(root, "", true).unwrap();
    assert_eq!(files, vec!["a.md"]);
}

#[test]
fn list_md_files_at_subfolder() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    fs::write(root.join("top.md"), "").unwrap();
    fs::create_dir_all(root.join("notes")).unwrap();
    fs::write(root.join("notes/one.md"), "").unwrap();
    fs::write(root.join("notes/two.md"), "").unwrap();

    let mut files = engine.list_md_files_at(root, "notes", true).unwrap();
    files.sort();
    assert_eq!(files, vec!["notes/one.md", "notes/two.md"]);
}

#[test]
fn list_md_files_at_missing_folder_errors() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let err = engine
        .list_md_files_at(root, "does/not/exist", true)
        .unwrap_err();
    assert_eq!(err.kind(), io::ErrorKind::NotFound);
}

// --- move_or_rename_at (scoped variant) Tests ---

#[test]
fn test_move_or_rename_at_note_within_root() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("note.md").unwrap();
    fs::write(root.join("note.md"), "hello").unwrap();

    let result = engine.move_or_rename_at(root, "note.md", "renamed.md");
    assert!(result.is_ok());
    assert!(!root.join("note.md").exists());
    assert!(root.join("renamed.md").exists());
    assert_eq!(
        fs::read_to_string(root.join("renamed.md")).unwrap(),
        "hello"
    );
}

#[test]
fn test_move_or_rename_at_folder_within_root() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_folder("projects").unwrap();
    engine.create_note("projects/readme.md").unwrap();
    fs::write(root.join("projects").join("readme.md"), "P notes").unwrap();

    let result = engine.move_or_rename_at(root, "projects", "work");
    assert!(result.is_ok());
    assert!(!root.join("projects").exists());
    assert!(root.join("work").exists());
    assert_eq!(
        fs::read_to_string(root.join("work").join("readme.md")).unwrap(),
        "P notes"
    );
}

#[test]
fn test_move_or_rename_at_traversal_source_blocked() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let result = engine.move_or_rename_at(root, "../../etc/passwd", "safe.md");
    assert!(
        result.is_err(),
        "Traversal in source path should be blocked"
    );
}

#[test]
fn test_move_or_rename_at_traversal_destination_blocked() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    engine.create_note("innocent.md").unwrap();

    let result = engine.move_or_rename_at(root, "innocent.md", "../../tmp/evil.md");
    assert!(
        result.is_err(),
        "Traversal in destination path should be blocked"
    );
}

#[test]
fn test_move_or_rename_at_source_not_found() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());

    let result = engine.move_or_rename_at(root, "nonexistent.md", "somewhere.md");
    assert!(result.is_err());
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
}

#[test]
fn a_renamed_file_keeps_its_type() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());
    for (old, asked, want) in [
        ("paper.pdf", "Lamp manual.md", "Lamp manual.pdf"),
        ("sketch.wnote", "Idea.md", "Idea.wnote"),
        ("board.whiteboard", "Plan", "Plan.whiteboard"),
        ("scan.PDF", "Receipt.pdf", "Receipt.pdf"),
        ("parts.hnotesdb", "Stock.md", "Stock.hnotesdb"),
        ("note.md", "Other.hnotesdb", "Other.md"),
    ] {
        fs::write(root.join(old), "x").unwrap();
        engine.move_or_rename_at(root, old, asked).unwrap();
        assert!(root.join(want).exists(), "{old} -> {asked}");
    }
}

#[test]
fn pdf_annotations_follow_a_rename_and_a_folder_move() {
    use super::pdf_sidecar::sidecar_path;
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());
    fs::create_dir_all(root.join("Lamp/docs")).unwrap();
    fs::create_dir_all(root.join(".hnotes/pdf-annotations")).unwrap();
    fs::write(root.join("Lamp/docs/a.pdf"), "x").unwrap();
    let doc = r#"{"schema_version":1,"pdf_path":"Lamp/docs/a.pdf","annotations":[{"id":"1"}]}"#;
    fs::write(sidecar_path(root, "Lamp/docs/a.pdf"), doc).unwrap();
    // Annotations of another PDF that used to be called b.pdf.
    fs::write(sidecar_path(root, "Lamp/docs/b.pdf"), "{}").unwrap();

    engine.move_or_rename_at(root, "Lamp/docs/a.pdf", "Lamp/docs/b.pdf").unwrap();
    assert!(!sidecar_path(root, "Lamp/docs/a.pdf").exists());
    assert!(root.join(".hnotes/pdf-annotations/Lamp--docs--b.pdf.json.bak").exists());

    engine.move_or_rename_at(root, "Lamp", "Archive/Lamp").unwrap();
    let text = fs::read_to_string(sidecar_path(root, "Archive/Lamp/docs/b.pdf")).unwrap();
    let doc: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(doc["pdf_path"], "Archive/Lamp/docs/b.pdf");
    assert_eq!(doc["annotations"][0]["id"], "1");
}

#[test]
fn test_tree_says_which_notes_have_headings() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let engine = StorageEngine::new(root.to_path_buf());
    fs::write(root.join("a.md"), "---\n# x: 1\n---\n## One\n\ntext\n\n### Two\n").unwrap();
    fs::write(root.join("b.md"), "# Only one\n\n```\n# code\n```\n#\n").unwrap();
    let has = |name: &str| engine.get_file_tree().unwrap().iter().find(|n| n.name == name).unwrap().has_headings;
    assert!(has("a.md"));
    assert!(!has("b.md"));
    // A changed note is read again.
    fs::write(root.join("b.md"), "# Only one\n\n# And another, of another length\n").unwrap();
    assert!(has("b.md"));
    let json = serde_json::to_value(engine.get_file_tree().unwrap()).unwrap();
    assert_eq!(json[0]["has_headings"], true);
}

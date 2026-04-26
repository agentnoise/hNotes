# File & Data Management Goals

**Objective**: Implement a robust, hierarchical file storage system that ensures data integrity via atomic writes and provides a safety net through a soft-delete trashcan mechanism.

**Reference**: `requirements.md` -> Phase 1: File & Data Management (CRUD)

---

### [x] Goal 1: Hierarchical Storage Engine
- **Tasks**:
    - Implement a directory walker to map the physical disk structure into a JSON-serializable tree.
    - Create logic to ensure all created notes are forced to have the `.md` extension.
    - Implement validation to prevent "directory traversal" (e.g., blocking `..` in paths).
- **Acceptance Criteria**:
    - A function can return a full tree of the data directory.
    - Attempting to create a file outside the data root via the API returns a 403/400 error.
- **Priority**: P0
- **Dependencies**: Infrastructure Goal 4 (Path Handling)

### [x] Goal 2: Note & Folder CRUD Operations
- **Tasks**:
    - [x] Implement `create_note(path)` and `create_folder(path)` functions.
    - [x] Implement `read_note(path)` using a buffered stream for performance.
    - [x] Implement `rename_note(old_path, new_path)` and `move_note(old_path, new_path)`.
    - [x] Implement recursive folder deletion: `move_to_trash` for a folder moves the folder and all its contained notes/subfolders to trash together.
- **Acceptance Criteria**:
    - Files and folders can be created, read, and moved on the filesystem.
    - Moving a folder recursively moves all contained notes.
    - Deleting a folder moves the folder and all its children to trash as a single unit.
- **Status**: ✅ Complete — all CRUD operations implemented and tested. Recursive folder deletion verified: deleting a folder moves all sub-notes/subfolders to trash together.
- **Priority**: P0
- **Dependencies**: Goal 1

### [x] Goal 3: Atomic Write Implementation
- **Tasks**:
    - Implement a save sequence: Write content to `.tmp` file $\rightarrow$ Sync to disk $\rightarrow$ Rename `.tmp` to target `.md`.
    - Ensure the temporary file is created in the same directory as the target to guarantee atomic rename on Unix/Windows.
- **Acceptance Criteria**:
    - Interruption during write does not leave the original file corrupted or empty.
    - Unit tests simulate a crash during write and verify the original file remains intact.
- **Priority**: P0
- **Dependencies**: Goal 2

### [x] Goal 4: Trashcan Logic (Soft Delete)
- **Tasks**:
    - Create a hidden `.trash` directory at the root of the data folder.
    - Implement a delete function that moves the file/folder to `.trash` instead of using `std::fs::remove_file`.
    - Store a metadata file (e.g., `.trash_metadata.json`) mapping trashed files to their original paths and deletion timestamps.
- **Acceptance Criteria**:
    - Deleting a note removes it from the main tree but keeps it in `.trash`.
    - Metadata correctly tracks where the file came from.
- **Priority**: P1
- **Dependencies**: Goal 2

### [x] Goal 5: Trash Recovery & Cleanup
- **Tasks**:
    - Implement `restore_from_trash(trash_id, target_path)` using the metadata mapping.
    - Implement `empty_trash()` to permanently delete all contents of the `.trash` directory.
- **Acceptance Criteria**:
    - Restored files return to their original location or a user-specified one.
    - Emptying trash permanently removes files from the disk.
- **Priority**: P1
- **Dependencies**: Goal 4

### [x] Goal 6: Concurrency Control
- **Tasks**:
    - Implement a file-locking mechanism (using `fd-lock` or similar) or optimistic concurrency (checking last-modified timestamp before write).
    - Handle "Write Conflict" scenarios by returning a specific error to the API layer.
- **Acceptance Criteria**:
    - Two simultaneous write requests to the same file do not result in data interleaving.
    - The system detects and rejects an update if the file was modified since it was last read.
- **Priority**: P2
- **Dependencies**: Goal 3
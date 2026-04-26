# API Endpoints Goals

**Objective**: Implement a clean, performant REST API that exposes the backend's file and note management capabilities to the frontend, ensuring secure path handling and efficient data streaming.

**Reference**: `requirements.md` -> Phase 1: API Endpoints (Proposed)

---

### [x] Goal 1: REST API Foundation
- **Tasks**:
    - Select and initialize a high-performance Rust web framework (e.g., Axum).
    - Implement a global error handling middleware to map internal Rust errors to appropriate HTTP status codes (400, 403, 404, 500).
    - Integrate the `tracing` logging system into the request/response pipeline.
- **Acceptance Criteria**:
    - The server starts and responds to a health check endpoint (`/api/health`).
    - Requests are logged with their method, path, and resulting status code.
- **Priority**: P0
- **Dependencies**: Infrastructure Goal 1, 2

### [x] Goal 2: File Tree Endpoint
- **Tasks**:
    - Implement `GET /api/files` to invoke the Hierarchical Storage Engine.
    - Define a JSON schema for the folder/file tree that includes names, paths, types (file/folder), and timestamps.
- **Acceptance Criteria**:
    - The endpoint returns a 200 OK with a valid JSON representation of the storage root.
    - The tree structure correctly reflects the current disk state.
- **Priority**: P0
- **Dependencies**: File Management Goal 1

### [x] Goal 3: Note Retrieval Endpoint
- **Tasks**:
    - Implement `GET /api/notes/{path}`.
    - Ensure the path is sanitized and validated against the data root.
    - Stream the markdown content directly from the filesystem to the response body to minimize memory overhead.
- **Acceptance Criteria**:
    - Requesting a valid path returns the file content as plain text/markdown.
    - Requesting a non-existent path returns a 404 Not Found.
- **Priority**: P0
- **Dependencies**: File Management Goal 2

### [x] Goal 4: Note Creation Endpoint
- **Tasks**:
    - Implement `POST /api/notes` to create a new note or folder.
    - Accept a JSON payload containing the target path and optional initial content.
    - Validate that the path does not already exist before creation.
- **Acceptance Criteria**:
    - A successful request creates the file/folder on disk and returns 201 Created.
    - Attempting to create a file in a non-existent directory returns a 400 Bad Request.
- **Priority**: P0
- **Dependencies**: File Management Goal 2

### [x] Goal 5: Note Update Endpoint
- **Tasks**:
    - Implement `PUT /api/notes/{path}`.
    - Integrate the Atomic Write logic to ensure content is saved safely.
    - Implement a check for concurrency conflicts (e.g., using `If-Match` headers or timestamps).
- **Acceptance Criteria**:
    - A successful update replaces the note content without corruption.
    - A conflict (simultaneous edit) returns a 409 Conflict status.
- **Priority**: P0
- **Dependencies**: File Management Goal 3, 6

### [x] Goal 6: Note Deletion (Trash) Endpoint
- **Tasks**:
    - Implement `DELETE /api/notes/{path}`.
    - Invoke the soft-delete logic to move the target to the `.trash` directory.
- **Acceptance Criteria**:
    - The file is removed from the main tree and successfully moved to the `.trash` folder.
    - The API returns 204 No Content upon success.
- **Priority**: P1
- **Dependencies**: File Management Goal 4

### [x] Goal 7: Trash Restoration Endpoint
- **Tasks**:
    - Implement `POST /api/trash/restore`.
    - Accept a payload identifying the file in trash and the target destination path.
- **Acceptance Criteria**:
    - The file is moved from `.trash` back to the active notes area.
    - The trash metadata is updated to reflect the restoration.
- **Priority**: P1
- **Dependencies**: File Management Goal 5

### [x] Goal 8: Trash Emptying Endpoint
- **Tasks**:
    - Implement `DELETE /api/trash/empty`.
    - Permanently delete all files and folders within the `.trash` directory.
- **Acceptance Criteria**:
    - All items in the `.trash` folder are physically removed from the disk.
    - The API returns 204 No Content upon success.
- **Priority**: P1

---

### [x] Goal 9: UpdateNoteResponse Modified Timestamp
- **Tasks**:
    - [x] Add `modified: u64` (epoch seconds) field to `UpdateNoteResponse` in `src/api/notes.rs`.
    - [x] After atomic write in `write_note`, return the file's new modification time.
    - [x] Update `PUT /api/notes/*path` response to include `{"path": "...", "modified": 1712851200}`.
    - [x] Update `documentation/api.md` with the new response schema.
    - [x] Add unit test verifying modified timestamp is returned and accurate.
- **Acceptance Criteria**:
    - `PUT /api/notes/*path` returns `{"path": "...", "modified": <epoch_secs>}` with 200 OK.
    - The `modified` value matches the file's actual mtime on disk.
- **Priority**: P0
- **Dependencies**: Goal 5
- **Rationale**: Frontend auto-save needs the new modified timestamp for the next OCC write without a separate GET request.
- **Status**: ✅ Implemented — `UpdateNoteResponse { path, modified }` returned by PUT endpoint, frontend uses `result.modified` for OCC loop.

### [x] Goal 10: FileNode Timestamps and Size
- **Tasks**:
    - [x] Add `modified: Option<u64>`, `created: Option<u64>`, `size: Option<u64>` fields to `FileNode` in `src/storage/types.rs`.
    - [x] Update `build_tree` in `src/storage/tree.rs` to populate these fields from `fs::metadata`.
    - [x] Directories: `modified` and `created` populated, `size` is `None`.
    - [x] Files: all three fields populated.
    - [x] Update `documentation/api.md` with the new `GET /api/files` response schema.
    - [x] Add unit tests verifying timestamp and size fields.
- **Acceptance Criteria**:
    - `GET /api/files` returns FileNode objects with `modified`, `created`, and `size` fields.
    - File timestamps and sizes match actual filesystem values.
- **Priority**: P1
- **Dependencies**: Goal 2
- **Rationale**: Frontend file tree needs timestamps for display without N+1 individual note fetches.
- **Status**: ✅ Complete — `FileNode` struct includes all three fields; `build_tree()` populates them from `fs::metadata()`.

### [x] Goal 11: API Versioning
- **Tasks**:
    - [x] Add `/api/v1/` prefix to all routes except `/api/health` (container health check).
    - [x] Update `router()` in `src/api/mod.rs` to use versioned paths.
    - [x] Update `documentation/api.md` with versioned paths.
    - [x] Update all API integration tests to use versioned paths.
- **Acceptance Criteria**:
    - All endpoints accessible at `/api/v1/...` paths.
    - `/api/health` remains unversioned for container HEALTHCHECK.
    - Old `/api/...` paths may optionally redirect or return 410 Gone.
- **Priority**: P1
- **Dependencies**: None
- **Rationale**: Breaking change already documented on GET /api/notes/*path; versioning prevents future frontend breakage.

### [x] Goal 12: Content Field Validation on Update
- **Tasks**:
    - [x] Add null byte validation to `UpdateNoteRequest.content` in `update_note` handler.
    - [x] Reuse `validate_path` pattern: reject content containing `\0` with 400 Bad Request.
    - [x] Add unit test for null byte content rejection.
- **Acceptance Criteria**:
    - `PUT /api/notes/*path` with null bytes in content returns 400 Bad Request.
- **Priority**: P2
- **Dependencies**: Goal 5
- **Rationale**: Defensive programming; null bytes can cause storage/rendering edge cases.
- **Status**: ✅ Complete — `validate_content()` in `src/api/notes.rs` rejects null bytes in both `create_note` and `update_note` handlers. Unit tests exist.


### [ ] Goal 13: Configurable CORS Origin
- **Tasks**:
    - Add `cors_origin: String` field to `Settings` in `src/config.rs` (default: `"*"`).
    - Update `main.rs` to read `cors_origin` and apply to `CorsLayer`.
    - When `cors_origin` is `"*"`, use `Any`; otherwise, parse as comma-separated origins.
    - Update documentation.
- **Acceptance Criteria**:
    - `HNOTES_CORS_ORIGIN=*` allows all origins (default, dev).
    - `HNOTES_CORS_ORIGIN=https://app.example.com` restricts to specific origin.
- **Priority**: P2
- **Dependencies**: Infrastructure Goal 1
- **Rationale**: Production deployments need restricted CORS; dev needs permissive CORS.

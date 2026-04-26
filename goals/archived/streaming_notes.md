# P0-2: Streaming Note Retrieval

## Goal
Implement streaming note retrieval for GET /api/notes/*path to minimize memory overhead for large files.

## Tasks
- [x] Implement streaming read using `tokio::fs::File` and `tokio_util::io::ReaderStream`
- [x] Add `open_note()` method to StorageEngine returning `(std::fs::File, SystemTime)` (TOCTOU-safe)
- [x] Add streaming response endpoint in `api/notes.rs` with Content-Type, Last-Modified, Content-Length, X-Modified-Time headers
- [x] Keep `read_note_with_metadata` for metadata (documented as future use)
- [x] Add unit tests for streaming behavior (path traversal, subfolder, streaming content)
- [x] Update API documentation
- [x] Bump version to 0.5.0 → 0.5.1
- [x] Code review round 3: 2 CRITICAL, 5 MODERATE, 4 MINOR issues found
- [x] Fix C3: TOCTOU race condition eliminated (return file handle from open_note)
- [x] Fix C4: Error kind masking moot (no async File::open call)
- [x] Fix M11-M15 and m12-m15
- [x] Code review round 4: **APPROVED**

## Acceptance Criteria
- GET /api/notes/*path streams file content without loading entire file into memory ✅
- Response Content-Type is `text/markdown; charset=utf-8` ✅
- Modified time metadata available via `X-Modified-Time` and `Last-Modified` headers ✅
- Content-Length header included ✅
- Existing tests continue to pass ✅
- New tests cover streaming behavior ✅

## Files Changed
- `/a0/usr/projects/project_1/src/storage/crud.rs` — Added `open_note()` returning `(std::fs::File, SystemTime)`
- `/a0/usr/projects/project_1/src/api/notes.rs` — Rewrote `get_note()` to stream with headers
- `/a0/usr/projects/project_1/src/api/tests.rs` — Updated and added streaming tests
- `/a0/usr/projects/project_1/src/storage/tests.rs` — Added 3 `open_note` tests
- `/a0/usr/projects/project_1/src/storage/types.rs` — Documented `NoteContent` as future use
- `/a0/usr/projects/project_1/Cargo.toml` — Added `tokio-util`, version bumped to 0.5.1
- `/a0/usr/projects/project_1/documentation/api.md` — Updated streaming endpoint docs
- `/a0/usr/projects/project_1/documentation/streaming_note_retrieval.md` — New feature docs

## Code Review Status
- Round 3 (v0.5.0): changes_requested (C3: TOCTOU race, C4: error masking)
- Round 4 (v0.5.1): **APPROVED**

## Non-Blocking Deferred Items
- ~~M16: Redundant `metadata()` syscall in `get_note()`~~ — **FIXED in v0.6.5**: `open_note()` now returns `(File, SystemTime, u64)` with file size, eliminating redundant syscall
- ~~M17: Blocking `std_file.metadata()` runs outside `spawn_blocking`~~ — **FIXED in v0.6.5**: All metadata operations now inside `open_note()` which runs within `spawn_blocking`
- m16: Residual benign `is_file()` check before `File::open()` in `open_note()`
- m17: `u64→i64` cast in `format_http_date()` — acceptable, necessary for `chrono::DateTime::from_timestamp()` API
- m18: Breaking change documented but no tracked versioning plan

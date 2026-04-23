# P0-2: Streaming Note Retrieval — Feature Documentation

## Overview

The GET `/api/notes/*path` endpoint streams markdown content directly from the filesystem to the response body, minimizing memory overhead for large note files.

## Implementation Details

### Architecture

The streaming implementation uses a single-phase approach that eliminates the TOCTOU race condition present in earlier versions:

1. **Synchronous file open and metadata retrieval** (`StorageEngine::open_note`)
   - Path sanitization uses `PathUtil::sanitize_path()` (synchronous, CPU-bound)
   - Validates file existence and opens the file handle
   - Reads modification time and file size from the same `metadata()` call (M16: avoids redundant syscall)
   - Returns `(std::fs::File, SystemTime, u64)` — the file handle, modification time, and size in bytes

2. **Async streaming** (`get_note` handler)
   - Converts `std::fs::File` to `tokio::fs::File` via `from_std()` (no second open call)
   - Uses `tokio_util::io::ReaderStream` for streaming
   - Wraps in `axum::body::Body::from_stream()` for response

### Response Headers

The streaming response includes the following headers:

| Header | Description | Format |
|--------|-------------|--------|
| `Content-Type` | MIME type | `text/markdown; charset=utf-8` |
| `X-Modified-Time` | Last modification time | Unix epoch seconds (e.g., `1712851200`) |
| `Last-Modified` | HTTP-standard modification time | RFC 7232 HTTP-date (e.g., `Thu, 11 Apr 2024 12:00:00 GMT`) |
| `Content-Length` | Response body size in bytes | Decimal integer |

### Breaking Change Note

**BREAKING CHANGE**: This endpoint changed from returning JSON to streaming raw markdown with `Content-Type: text/markdown`. API versioning (e.g., `/api/v1/`) should be added in a future release to manage such changes gracefully.

### Response Format Change

**Previously (JSON)**:
```json
{
  "content": "# My Note\nHello world",
  "modified": 1712851200
}
```

**Now (Streaming)**:
- **Content-Type**: `text/markdown; charset=utf-8`
- **X-Modified-Time**: `1712851200` (Unix epoch seconds)
- **Last-Modified**: `Thu, 11 Apr 2024 12:00:00 GMT` (RFC 7232)
- **Content-Length**: `15` (body size in bytes)
- **Body**: Raw markdown content streamed from filesystem

### Modified Files (v0.5.1 → v0.6.5)

| File | Change |
|------|--------|
| `Cargo.toml` | Version bumped to 0.5.1; `tokio-util` dependency at 0.7 |
| `src/storage/crud.rs` | `open_note()` now returns `(std::fs::File, SystemTime, u64)` — file handle, mtime, and size from single metadata call (M16: eliminates redundant syscall) |
| `src/api/notes.rs` | Removed unused `NoteResponse` struct; added `Last-Modified` and `Content-Length` headers; added `format_http_date()` helper; `.unwrap()` → `.expect()`; pre-epoch fallback uses 0 instead of current time; breaking change comment added; M16: file_size from `open_note()` instead of second `metadata()` call |
| `src/api/tests.rs` | Added `test_read_note_streaming_subfolder` (M14), `test_path_traversal_blocked_get_streaming` (M13); updated streaming test to check `Last-Modified` and `Content-Length` headers |
| `src/storage/tests.rs` | Updated `test_open_note_returns_file_and_modified` → `test_open_note_returns_file_modified_and_size` for new return type; added size assertion |
| `src/storage/types.rs` | `NoteContent` documented as retained for future use |

### Key Design Decisions

- **TOCTOU elimination (C3/C4)**: The file handle is opened synchronously within `open_note()` alongside path validation and metadata retrieval, then converted to `tokio::fs::File` via `from_std()`. This eliminates the race window between validation and async file opening, and preserves proper error kinds (no more masking all errors as `NotFound`).
- **RFC 7232 compliance (M15)**: `Last-Modified` header added alongside custom `X-Modified-Time` for HTTP standard compliance. Uses `chrono` for reliable date formatting.
- **Content-Length (m14)**: Response includes `Content-Length` header for client-side progress indication.
- **Pre-epoch safety (m13)**: Modification time fallback uses epoch 0 instead of current time for pre-epoch timestamps.
- **Breaking change documentation (M11)**: Comment noting the JSON→streaming change and future need for API versioning.
- **Dead code cleanup (M12)**: Removed unused `NoteResponse` struct; documented remaining `NoteContent`, `read_note`, and `read_note_with_metadata` as retained for future use.
- **NoteContent retained**: The `NoteContent` struct and `read_note_with_metadata` are kept with `#[allow(dead_code)]` for potential future use.

## Testing

### API Tests (`src/api/tests.rs`)
- `test_read_note_streaming`: Verifies Content-Type, X-Modified-Time, Last-Modified (RFC 7232 format), Content-Length headers, and streaming body content
- `test_read_note_streaming_subfolder`: Verifies streaming works for notes in subdirectories
- `test_path_traversal_blocked_get_streaming`: Verifies path traversal attacks are blocked on GET streaming endpoint

### Storage Tests (`src/storage/tests.rs`)
- `test_open_note_returns_file_modified_and_size`: Validates file handle, modification time, and file size returned from single metadata call
- `test_open_note_nonexistent_returns_error`: Validates NotFound error for missing files
- `test_open_note_traversal_returns_error`: Validates path traversal rejection

## Client Migration Guide

Clients previously consuming JSON responses from GET `/api/notes/*path` must update to:

1. Read `X-Modified-Time` header instead of `modified` JSON field
2. Read response body as raw markdown instead of parsing JSON `content` field
3. Optionally use `Last-Modified` header for HTTP-standard modification time
4. Use `Content-Length` header for progress indication
5. Use `X-Modified-Time` value as `expected_modified` in subsequent PUT requests for optimistic concurrency

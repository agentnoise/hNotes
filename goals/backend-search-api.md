---
goal_id: backend-search-api
phase: Middle
priority: P2
status: not_started
owner_skill: hnotes-backend-dev
depends_on: [backend-mvp-api-endpoints]
requirements_refs:
  - requirements.md#2-search--organization
---

# Backend Search API (Tantivy)

## Objective
Implement a full-text search API using tantivy (Rust-native search engine) that indexes all `.md` files and provides a fast, scalable search endpoint for the frontend. This enables Goal 12 (Full-text Search) on the frontend.

## Tasks
1. Add `tantivy` dependency to `Cargo.toml`.
2. Create a search index module (`src/search/mod.rs`, `src/search/index.rs`) that:
   - Builds a tantivy index over all `.md` files in the data directory on startup.
   - Defines a schema with fields: `path` (stored text), `title` (stored text), `content` (text, tokenized), `modified` (stored i64).
3. Create `src/search/watcher.rs` to incrementally update the index when notes are created, updated, or deleted (hook into existing CRUD operations).
4. Add `GET /api/v1/search?q=` endpoint in `src/api/search.rs`:
   - Query parameter `q` for search terms.
   - Returns JSON array of `{path, title, snippet, score}` ranked by relevance.
   - Empty query returns 400 Bad Request.
   - Returns 200 with empty array if no results.
5. Register the search route in `src/api/mod.rs`.
6. Pass the search index via `AppState` to the API handler.
7. Write unit tests for index creation, incremental updates, and the search endpoint.
8. Document the search API in `documentation/search_api.md`.
9. Bump version in `Cargo.toml`.

## Acceptance Criteria
- [ ] `GET /api/v1/search?q=test` returns 200 with a JSON array of matching notes, each containing `path`, `title`, `snippet`, and `score`.
- [ ] `GET /api/v1/search?q=` (empty) returns 400 Bad Request.
- [ ] `GET /api/v1/search?q=nonexistent` returns 200 with an empty array `[]`.
- [ ] Creating a new note updates the search index within 1 second.
- [ ] Updating a note re-indexes it (old content no longer appears for removed terms).
- [ ] Deleting a note removes it from the search index.
- [ ] Search results return within 100ms for workspaces with up to 500 notes.
- [ ] All existing tests continue to pass.

## Out of Scope
- Advanced search features (boolean queries, field-specific search, faceted search).
- Search result pagination (can be added later).
- Multi-language tokenization (English tokenizer is acceptable for now).
- Search index persistence to disk (in-memory index rebuilt on startup is acceptable for Phase 2).

## Notes
- Tantivy is a Rust-native full-text search engine, similar to Lucene but with zero external dependencies.
- The index can be kept in memory for Phase 2 (rebuilt on startup). Disk persistence can be added in Phase 3 for faster startup with large note collections.
- Incremental index updates should be triggered from the existing CRUD operations (create_note, update_note, delete_note) to avoid a separate file watcher.

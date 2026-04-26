---
goal_id: backend-tag-api
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-backend-dev
depends_on: [backend-mvp-api-endpoints]
requirements_refs:
  - requirements.md#2-search--organization
---

# Backend Tag API

## Objective
Implement a tag extraction and indexing API that scans all `.md` files for `#tag` syntax, builds a tag index with note counts, and exposes it via API endpoints. This enables Goal 13 (Tagging System) on the frontend.

## Tasks
1. Create a tag extraction module (`src/tags/mod.rs`, `src/tags/extractor.rs`) that parses `#tag` syntax from markdown content.
2. Define tag extraction rules:
   - A tag is a `#` followed by one or more word characters (`[a-zA-Z0-9_-]+`).
   - Tags inside code blocks (fenced or inline) are excluded.
   - Heading markers (`# `, `## `, etc.) are NOT treated as tags.
   - Tags in YAML frontmatter are excluded.
3. Create `src/tags/index.rs` to build a tag index mapping each tag to a list of note paths.
4. Rebuild the tag index on startup by scanning all `.md` files.
5. Incrementally update the index when notes are created, updated, or deleted (hook into existing CRUD operations).
6. Add tag API endpoints in `src/api/tags.rs`:
   - `GET /api/v1/tags` — Return all unique tags with note counts: `[{tag: "tagname", count: 5}, ...]`.
   - `GET /api/v1/tags/{tag}` — Return all notes containing a specific tag: `[{path: "notes/example.md", title: "Example"}, ...]`.
7. Register tag routes in `src/api/mod.rs`.
8. Pass the tag index via `AppState` to the API handler.
9. Write unit tests for tag extraction, index building, incremental updates, and API endpoints.
10. Document the tag API in `documentation/tag_api.md`.
11. Bump version in `Cargo.toml`.

## Acceptance Criteria
- [x] `GET /api/v1/tags` returns 200 with a JSON array of `{tag, count}` objects sorted by count descending.
- [x] `GET /api/v1/tags/example` returns 200 with a JSON array of note paths containing the `#example` tag.
- [x] `GET /api/v1/tags/nonexistent` returns 200 with an empty array `[]`.
- [x] Tags inside code blocks and headings are NOT extracted.
- [x] Creating a note with `#newtag` updates the tag index (appears in `/api/v1/tags`).
- [x] Updating a note to remove a tag removes it from the index.
- [x] Deleting a note removes its tags from the index (counts decrement, tags with 0 notes are removed).
- [x] All existing tests continue to pass.

## Out of Scope
- Nested/hierarchical tags (e.g., `#parent/child`).
- Tag autocomplete (frontend responsibility).
- Tag color or metadata (just names and counts for Phase 2).
- Tag-based search (use the full-text search API for that).

## Notes
- Tag extraction runs on the backend so the frontend doesn't need to download all note content to build the tag index.
- The tag index can be kept in memory for Phase 2 (rebuilt on startup). Persistence can be added in Phase 3 if needed.
- Consider whether the tag index should be part of the search module (tantivy can index tags as a field) or a separate module. A separate module is simpler and keeps concerns separated.

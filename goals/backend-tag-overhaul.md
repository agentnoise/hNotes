---
goal_id: backend-tag-overhaul
phase: Middle
priority: P1
status: not_started
owner_skill: hnotes-backend-dev
depends_on: [backend-dot-file-hiding]
requirements_refs:
  - requirements.md#9-tagging-system-frontmatter-only
---

# Goal 9a: Backend — Tag Overhaul (Frontmatter-Only Tags)

## Objective

Rewrite the backend tag extraction system to parse tags exclusively from the `tags:` field in YAML frontmatter. Remove the inline `#tag` extraction logic. The `Frontmatter` struct gains a `tags: Option<Vec<String>>` field. The in-memory tag index continues to work but indexes only frontmatter-declared tags. This is a clean replacement — no migration needed since no real user data exists.

## Tasks

1. **Add `tags` field to the `Frontmatter` struct** in `src/frontmatter/mod.rs`: `pub tags: Option<Vec<String>>`. The YAML key is `tags`, accepting both array format (`tags: [a, b, c]`) and newline-delimited format.

2. **Rewrite `src/tags/extractor.rs`** to parse `tags` from YAML frontmatter instead of scanning content for `#tag` patterns. The new extractor reads the note's frontmatter, extracts the `tags` field, and returns a `Vec<String>` of tag values.

3. **Update the tag index** (`src/tags/index.rs`) to use the new extractor. The index should rebuild incrementally on create/update/delete/move, same as before, but now only from frontmatter tags.

4. **Remove inline tag detection code**: delete any parsing that scans note body content for `#tag` patterns. Inline `#tag` occurrences are treated as plain text.

5. **Update the tags API endpoints** to reflect frontmatter-only tags: `GET /api/v1/tags` returns all unique tags from all notes' frontmatter, `GET /api/v1/tags/:tag` returns notes that have that tag in their frontmatter.

6. **Write tests** for:
   - `tags: [design, ideas]` in frontmatter → `vec!["design", "ideas"]`.
   - `tags:` not present in frontmatter → empty vec, no tags.
   - Notes with `#tag` in body content but no `tags:` frontmatter → no tags extracted.
   - Tag index incremental update: creating/updating/deleting a note updates the tag index.
   - Moving a note preserves its tags in the index under the new path.

7. **Bump version** in `Cargo.toml`.

## Acceptance Criteria

- [ ] A note with `tags: [design, ideas]` in its YAML frontmatter has tags `["design", "ideas"]` returned by `GET /api/v1/tags`.
- [ ] A note with `#design` in its body content but no `tags:` frontmatter has zero tags returned.
- [ ] `GET /api/v1/tags` returns the union of all `tags:` values from all notes' frontmatter.
- [ ] `GET /api/v1/tags/design` returns only notes that have `design` in their `tags:` frontmatter.
- [ ] Creating a note with `tags: [new-tag]` updates the tag index such that `GET /api/v1/tags` includes `"new-tag"`.
- [ ] Updating a note's `tags:` frontmatter field (adding/removing/changing tags) is reflected in subsequent `GET /api/v1/tags` responses.
- [ ] Deleting a note removes its tags from the index (if no other notes share those tags, the tag disappears from `GET /api/v1/tags`).
- [ ] Inline `#tag` occurrences in note content are not extracted as tags.
- [ ] All 229+ existing backend tests continue to pass.

## Out of Scope

- Frontend tag UI changes (handled by `frontend-tag-overhaul` goal).
- Tag editing via the Attributes modal (handled by `frontend-attributes-modal` goal).
- Migration of existing inline tags to frontmatter (no real data, clean replacement).
- Tag autocomplete or suggestion system.

## Notes

- The `tags:` frontmatter field supports both inline array format (`tags: [a, b, c]`) and multi-line format (`tags:\n  - a\n  - b`).
- Tags are stored as plain strings. No validation is imposed on tag content beyond non-empty and non-whitespace.
- The tag index is rebuilt on startup and updated incrementally. No persistent storage for the index itself.
# Tagging System — Frontmatter-Only Tags

**Version**: 0.11.0  
**Last Updated**: 2026-04-29

## Overview

The tagging system provides tag extraction, indexing, and querying for the hnotes application. Tags are extracted **exclusively** from the `tags:` field in YAML frontmatter. Inline `#tag` syntax in note content is treated as plain text — not parsed, not indexed, not rendered as tag badges.

The backend extracts tags from frontmatter, maintains an in-memory tag index, and serves tag queries via the API. The frontend displays tags in a panel and provides tag-based note filtering.

## Extraction Rules (v0.11.0+)

Tags are extracted from the `tags:` field in YAML frontmatter only:

```markdown
---
tags: [design, ideas, rust]
---
Note content with #hashtag is plain text, not a tag.
```

### What IS a tag
- Any string in the `tags:` frontmatter array (e.g., `tags: [rust, web, systems]`)
- Multi-line format is also supported:
  ```yaml
  tags:
    - rust
    - web
    - systems
  ```

### What is NOT a tag (since v0.11.0)
- `#tag` in note body content — treated as plain text
- Tags without frontmatter — notes without a `tags:` field have zero tags
- Empty tag strings are filtered out

### Migration Note

Previous versions (pre-0.11.0) extracted tags from inline `#tag` syntax in note body content. This behavior has been removed. Since no real user data exists, this is a clean replacement with no migration needed.

## Backend Architecture

### Frontmatter Parser (`src/frontmatter/mod.rs`)

The `Frontmatter` struct now includes a `tags: Option<Vec<String>>` field:

```rust
pub struct Frontmatter {
    pub banner: Option<String>,
    pub tags: Option<Vec<String>>,
}
```

The parser uses `serde_yaml` to deserialize the `tags:` field, supporting both inline array and multi-line YAML formats.

### Tag Extractor (`src/tags/extractor.rs`)

The extractor reads frontmatter via `parse_frontmatter()` and returns tags from the `tags` field:

```rust
pub fn extract_tags(content: &str) -> HashSet<String>
```

### Tag Index (`src/tags/index.rs`)

The in-memory `TagIndex` maps tag names to note paths. It is:
- Built on startup by scanning all `.md` files (skipping dot-prefixed entries)
- Updated incrementally on note create, update, delete, and move operations
- Not persisted to disk (rebuilt on each restart)

### Tag API (`src/api/tags.rs`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/v1/tags` | All tags with note counts, sorted by count descending |
| GET | `/api/v1/tags/{tag}` | Notes containing the specified tag |

## Frontend (Future Work)

The frontend tag system is being updated to support frontmatter-only tags:
- Remove TipTap `tagExtension` that rendered inline `#tag` as badges
- Remove `[data-tag]` click handler and `.tag-badge` CSS from NoteViewer
- Add tags editor via toolbar button, `/tags` slash command, and Attributes modal
- Make tags panel collapsible (collapsed by default)

## Test Coverage

- **`frontmatter/mod.rs`**: 13 tests (banner extraction + tags extraction, array/multiline/missing/empty)
- **`tags/extractor.rs`**: 12 tests (frontmatter-only extraction, inline #tag ignored, trimming, empty filtering)
- **`tags/index.rs`**: 22 tests (build, update, remove, prefix removal, inline #tag not indexed)
- **`api/tags.rs`**: Integration tests for tag listing and tag-to-notes lookup

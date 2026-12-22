# Tagging System — Frontmatter-Only Tags

**Version**: 0.11.1  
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

## Keeping tags and search up to date

hnotes keeps a list of which notes have which tags, a search index and the open-tasks list, so the Tags panel, search and Today don't have to read every note each time. These follow every change you make in hnotes. Changes made to the files another way are handled like this (hnotes 0.59 and later):

- **Git pull and restore**: the notes a pull adds, changes or deletes, and a restored note, are re-indexed straight away.
- **Edits while hnotes is stopped** (another editor, Syncthing, `git pull` on the server): on the next start, hnotes re-reads the notes changed since it last saved its indexes and drops deleted ones. This runs in the background, so for a moment after starting, tags and search can show the old state.
- **Edits while hnotes is running, outside hnotes**: not noticed until the next start. To catch up straight away, open **Settings → Workspaces** and press **Rebuild indexes** under "Tags and search". It re-reads every note of the active workspace and reports how many it read and removed.

Semantic search has its own **Reindex now** button in Settings → Embeddings.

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
- Saved to disk (`.tag-index.json` in the data folder) on every change and loaded from there on startup; built by scanning all `.md` files (skipping dot-prefixed entries) when there is no saved copy
- Updated incrementally on note create, update, delete, and move operations, and after AI chat, plugin and git writes (see "Keeping tags and search up to date" below)

### Tag API (`src/api/tags.rs`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/v1/tags` | All tags with note counts, sorted by count descending |
| GET | `/api/v1/tags/{tag}` | Notes containing the specified tag |

## Frontend

The frontend tag system supports frontmatter-only tags (v0.9.0+):

- **TipTap `tagExtension` removed** — inline `#tag` renders as plain text, not as styled badges
- **`[data-tag]` click handler and `.tag-badge` CSS removed** from `NoteViewer.svelte`
- **TagsEditor popover** — accessible via the "🏷️ Tags" toolbar button and the `/tags` slash command. Reads current tags from frontmatter using `extractTags()`, adds/removes tags via `setTagsInFrontmatter()` and writes back through the `noteEditor` store
- **TagsPanel collapsible** — collapsed by default with a clickable header, chevron toggle, and tag count badge. Expand/collapse state is persisted to localStorage. Clicking a tag filters notes by that tag
- **Frontmatter utilities** — `extractTags()`, `setFrontmatterKey()`, `setTagsInFrontmatter()`, `removeFrontmatterKey()` in `frontmatter.ts` for programmatic YAML editing

## Test Coverage

### Backend
- **`frontmatter/mod.rs`**: 13 tests (banner extraction + tags extraction, array/multiline/missing/empty)
- **`tags/extractor.rs`**: 12 tests (frontmatter-only extraction, inline #tag ignored, trimming, empty filtering)
- **`tags/index.rs`**: 22 tests (build, update, remove, prefix removal, inline #tag not indexed)
- **`api/tags.rs`**: Integration tests for tag listing and tag-to-notes lookup

### Frontend
- **`frontmatter.test.ts`**: 74 tests (including extractTags, setTagsInFrontmatter, setFrontmatterKey, removeFrontmatterKey)
- **`tagsEditor.test.ts`**: 9 tests (open/close/toggle/reset)
- **`markdown.test.ts`**: 8 tests confirming inline #tag renders as plain text (no tag-badge, no data-tag)
- **`slashCommandItems.test.ts`**: Tags command included in slash menu

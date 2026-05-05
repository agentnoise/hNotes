# Full-Text Search API

## Overview

The search API provides full-text search across all markdown notes in a workspace using a Tantivy-based search index. The index is built in memory on server startup and incrementally updated when notes are created, updated, deleted, or moved.

## Endpoint

### `GET /api/v1/search`

Search for notes matching a query string.

**Query Parameters:**

| Parameter | Type   | Required | Description                                                      |
| --------- | ------ | -------- | ---------------------------------------------------------------- |
| `q`       | string | Yes      | Search terms. Must not be empty.                                 |
| `root`    | string | No       | Absolute workspace root path. Filters results to this workspace. |

**Response:** `200 OK`

```json
{
  "results": [
    {
      "path": "projects/search.md",
      "title": "search",
      "snippet": "full-text <mark>search</mark> index for all notes",
      "score": 3.54
    }
  ]
}
```

**Fields:**

| Field     | Type   | Description                                           |
| --------- | ------ | ----------------------------------------------------- |
| `path`    | string | Relative path of the matching note (workspace-scoped) |
| `title`   | string | Human-readable title derived from the filename        |
| `snippet` | string | Text snippet with `<mark>` tags around matching terms |
| `score`   | float  | Relevance score (higher = more relevant)              |

**Error Responses:**

| Status | Condition                     |
| ------ | ----------------------------- |
| 400    | Query `q` is empty or missing |
| 404    | Invalid workspace `root` path |

**Limits:**

- Maximum 50 results per query
- Snippets are limited to approximately 200 characters
- Search is scoped to the specified workspace (via `?root=` parameter)
- If no `root` is specified, searches the default data directory

## Search Index

### Architecture

- **Engine:** [Tantivy](https://github.com/quickwit-oss/tantivy) 0.22 (Rust-native full-text search, similar to Apache Lucene)
- **Storage:** In-memory, rebuilt on server startup
- **Index fields:**
  - `path` — exact-match indexed (STRING), stored
  - `title` — full-text indexed, stored
  - `content` — full-text indexed, stored (frontmatter stripped)
  - `tags` — full-text indexed, stored (comma-separated frontmatter tags)
  - `modified` — integer indexed, stored (epoch seconds)

### Incremental Updates

The search index is updated on every note CRUD operation:

| Operation          | Index Update                                                   |
| ------------------ | -------------------------------------------------------------- |
| Create note        | Add new document to index                                      |
| Update note        | Delete old document, add new document with updated content     |
| Delete note        | Remove document from index                                     |
| Move/rename note   | Remove old path entry, add new path entry (re-indexes content) |
| Move/rename folder | Remove all child entries under old prefix, re-index children   |

### Workspace Scoping

When a `?root=` parameter is provided, search results are filtered to only include notes under that workspace root. The path field stores the workspace-scoped path (e.g., `/home/user/notes/project.md`) so prefix matching works correctly across multiple workspaces.

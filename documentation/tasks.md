# Task Aggregation

Every `- [ ]` / `- [x]` checkbox across your notes is indexed into a
per-workspace sidecar database, so you can pull "all open tasks" (filtered by
note tags, folder, etc.) into one note with a `query` fence (§53).

**Markdown stays the source of truth.** The index is a read-only, derived
projection — rebuilt whenever a note is saved. You complete a task by toggling
the checkbox in the source note, not by editing the query result.

## How to query tasks

Use the **`/Tasks`** slash command, which inserts a ready-made `query` fence, or
write one yourself:

````
```query
from: $tasks
sql: SELECT text, path, line_number
     FROM tasks
     WHERE done = 0
     ORDER BY note_modified DESC
     LIMIT 50
```
````

- **`from: $tasks`** is a system alias for the sidecar; **`from: .hnotes/tasks`**
  is the equivalent explicit path. Either works.
- Results are **read-only** (the query is over the `tasks` table, not an editable
  database), so there are no inline cell editors.

## The `tasks` table

| Column | Meaning |
|---|---|
| `text` | Task text after the `- [ ] ` / `- [x] ` marker |
| `done` | `0` = open, `1` = completed |
| `path` | Source note path (relative to the workspace root) |
| `line_number` | 1-based line in the source note |
| `tags` | JSON array of the **source note's** frontmatter tags |
| `note_modified` | Source note's modified time (epoch seconds) |

Example queries:

```sql
-- Open tasks from notes tagged "project-x"
SELECT text, path FROM tasks WHERE done = 0 AND tags LIKE '%"project-x"%'

-- Open tasks under a folder
SELECT text, path FROM tasks WHERE done = 0 AND path LIKE 'work/%'

-- Completion count by note
SELECT path, SUM(done) AS done, COUNT(*) AS total FROM tasks GROUP BY path
```

## How it stays in sync

- Saving / creating a note re-extracts its checkboxes into the index; deleting or
  moving a note updates the index accordingly. All best-effort — an indexing
  hiccup never fails the note operation.
- On startup, each workspace's sidecar is built if missing or rebuilt if its last
  full walk is older than 7 days.

## v1 limits

- **Frontmatter tags only** — inline metadata (`📅 due`, `#inline-tag`, `!high`,
  `@assignee`) is Phase 3.
- **No subtask hierarchy** — nested checkboxes are flattened into separate rows.
- **No click-to-source yet** — the query shows `path` + `line_number`; a generic
  "click a row to open the note" affordance is the next frontend step.

## Implementation

- Backend: `src/tasks/` (`extractor.rs` line-based checkbox parser,
  `storage.rs` `TaskIndex` over `<root>/.hnotes/tasks.hnotesdb`). Built via
  `databases::sqlite::open_db` (so it carries the standard `_hnotesdb_*` tables
  and is queryable as a normal database); a fixed `tasks` table sits on top.
- Hooks: `src/api/notes.rs` (`reindex_note_tasks` / `remove_note_tasks` /
  `rename_note_tasks`) on create/update/delete/move; startup walk in `main.rs`.
- Query routing: `$tasks` → `.hnotes/tasks` in `src/api/notequery.rs`
  (`post_query`); the rest reuses the unified `/query` → `query_database` path.
- Frontend: the `/Tasks` slash command (`@utils/slashCommandItems.ts`).

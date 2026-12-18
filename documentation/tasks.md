# Task Aggregation

Every `- [ ]` / `- [x]` checkbox across your notes is indexed into a
per-workspace sidecar database, so you can pull "all open tasks" (filtered by
note tags, folder, etc.) into one note with a `query` fence (§53). Rows of task
databases (§71: a Status select column with a Done option) are in the same
`tasks` table, so one query lists both.

**Markdown stays the source of truth.** The index is a read-only, derived
projection — rebuilt whenever a note is saved. You complete a task by toggling
the checkbox in the source note, not by editing the query result.

## Typing a task

In the editor, type `[ ] ` (or `[x] ` for a done task) at the start of a line
or a bullet: `- [ ] Buy oil` typed in one go becomes a checkbox. Enter starts
the next checkbox; Enter on an empty one ends the list. A list of checkboxes
saves one per line, without blank lines between them.

## How to query tasks

Use the **`/tasks-open`** slash command, which inserts a ready-made `query` fence, or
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

- **`from: $tasks`** is every task: the sidecar's checkboxes plus every task
  database's rows, gathered when the query runs. **`from: .hnotes/tasks`** is
  the sidecar alone (checkboxes only, no `source`/`status`/`due`/`row_id`/`folder`).
- Results are **read-only** (the query is over the `tasks` table, not an editable
  database), so there are no inline cell editors.

### Starter templates (`/tasks-*`)

A family of slash commands insert ready-made queries over `$tasks`:

| Command                 | Query                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/tasks-open`           | Open tasks with status and due date, soonest due first, then newest                                                                                                                                                                                                                                                                                                              |
| `/tasks-done-this-week` | Tasks completed in the last 7 days. **Note:** `note_modified` is the _source note's_ mtime — a proxy for completion time, not a true completion timestamp (true timestamps are Phase 3).                                                                                                                                                                                  |
| `/tasks-by-tag`         | Open tasks ordered by the source note's frontmatter tags. `tags` is a JSON-string column — filter with `tags LIKE '%"project-x"%'`.                                                                                                                                                                                                                                       |
| `/tasks-chart`          | A `view: chart` pie of open vs done counts. Uses a `sql:` escape hatch (`SELECT done, COUNT(*) AS count FROM tasks GROUP BY done`) because the tasks sidecar is a fixed-schema system table whose `_hnotesdb_columns` is empty — the default chart builder's bracket-quoted `[done]` can't resolve against it. The `x: done` / `y: count` lines still drive the renderer. |

Each inserts a `query` codeBlock with `from: $tasks` + the appropriate `sql:` /
`view:` / `chart:` lines.

## The `tasks` table

| Column          | Meaning                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------- |
| `text`          | Task text after the `- [ ] ` / `- [x] ` marker; a database task's title (Task/Name/Title)      |
| `done`          | `0` = open, `1` = completed (database: the status is a done option)                            |
| `path`          | Source note, or the database file (`…/task.hnotesdb`)                                          |
| `line_number`   | 1-based line in the source note; empty for database tasks                                      |
| `tags`          | JSON array of the **source note's** frontmatter tags; `[]` for database tasks                  |
| `note_modified` | Source note's modified time; a database task's last change (epoch seconds)                     |
| `source`        | `markdown` or `database` (`$tasks` only)                                                       |
| `status`, `due` | A database task's status and due date (`YYYY-MM-DD`); empty for checkboxes (`$tasks` only)     |
| `row_id`        | A database task's row id (`$tasks` only)                                                       |
| `folder`        | The folder holding the note or database, e.g. `Projects/Active/Lamp` (`$tasks` only)           |

Example queries:

```sql
-- Open tasks from notes tagged "project-x"
SELECT text, path FROM tasks WHERE done = 0 AND tags LIKE '%"project-x"%'

-- Open tasks under a folder
SELECT text, path FROM tasks WHERE done = 0 AND path LIKE 'work/%'

-- Completion count by note
SELECT path, SUM(done) AS done, COUNT(*) AS total FROM tasks GROUP BY path

-- Overdue database tasks across every project
SELECT text, status, due, folder FROM tasks
WHERE source = 'database' AND done = 0 AND due < date('now') ORDER BY due
```

Clicking a database task's row opens its database.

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

## Go to source (Phase 2)

Click a row in any `query` result that surfaces a `path` column to open the
source note in a tab. When a `line_number` column is present alongside `path`,
the editor also scrolls to that line and places the cursor there.

This is **generic** — it works for any `query` surfacing those columns, not
just tasks. The `/tasks-*` slash-command family (Phase 2b) inserts ready-made
queries that include `path` + `line_number`.

| View    | Behaviour                                                                         |
| ------- | --------------------------------------------------------------------------------- |
| `table` | Whole row is clickable (hover highlight); keyboard-focusable (Tab + Enter/Space). |
| `list`  | The label is a link.                                                              |
| `board` | Each card is a link.                                                              |

The line scroll is a one-shot: `QueryEmbed` records `{path, line}` in the
`pendingScroll` store on click, and `NoteEditor` consumes it after the doc
loads. Non-matching entries are left intact so a stale pending scroll can't
hijack a different note. Re-clicking a row for the **already-active** note
also scrolls (a sibling `$effect` in `NoteEditor` watches the pending store
and drives the existing editor directly when the path matches). Cursor
placement uses TipTap's `scrollIntoView()` command so the viewport follows
the new selection.

## Implementation

- Backend: `src/tasks/` (`extractor.rs` line-based checkbox parser,
  `storage.rs` `TaskIndex` over `<root>/.hnotes/tasks.hnotesdb`). Built via
  `databases::sqlite::open_db` (so it carries the standard `_hnotesdb_*` tables
  and is queryable as a normal database); a fixed `tasks` table sits on top.
- Hooks: `src/api/notes.rs` (`reindex_note_tasks` / `remove_note_tasks` /
  `rename_note_tasks`) on create/update/delete/move; startup walk in `main.rs`.
- Query routing: `notequery::run_unified` sends `$tasks` to `run_tasks`, which
  builds an in-memory `tasks` table from the sidecar plus every task database
  (`databases::task_rows::read_task_rows`, walked like the file tree, so hidden
  folders are skipped) and runs the read-only SELECT over it; `.hnotes/tasks`
  goes to `query_database` on the sidecar.
- Frontend: the `/tasks-*` slash commands (`@utils/slashCommandItems.ts`);
  go-to-source affordance in `@components/QueryEmbed.svelte`; line→ProseMirror
  mapping in `@utils/lineScroll.ts`; one-shot pending-scroll store in
  `@stores/pendingScroll.svelte`.

## Changelog

- **v0.42.1** — Phase 2a: generic go-to-source affordance in `QueryEmbed`
  (visible `path` column → clickable rows across table/list/board; pending
  scroll store).
- **v0.42.2** — Phase 2a-bis: line scroll to source. `NoteEditor` consumes the
  pending scroll target after the doc loads; pure line→position mapping in
  `@utils/lineScroll.ts`.
- **v0.42.3** — Phase 2b: `/tasks-*` starter-query family.
- **v0.42.4** — Review round 4 fixes: `/tasks-chart` template corrected to
  use a `sql:` escape hatch (the default chart builder's `[done]` can't
  resolve against the fixed-schema sidecar); `NoteEditor` pending-scroll now
  uses TipTap's `scrollIntoView()` command instead of a broken DOM query;
  same-tab re-click now scrolls the live editor via a sibling `$effect`;
  `frontmatterLineCount` robust to a missing trailing newline; table-view
  rows are keyboard-focusable (Tab + Enter/Space).

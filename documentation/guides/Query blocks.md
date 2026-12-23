# Query Fence (Unified Query Engine)

A single ```` ```query ```` fenced code block that runs a live query over a
**source** — either the note vault (`from: notes`) or a **database** (`from:
<path>`) — and renders the results as a **table, list, board, or chart**. It
replaces the old `dbquery` / `dataviz` / `notequery` fences with one syntax and
one renderer (§67).

Insert one with the **`/Query`** slash command, or type a fenced block whose
info string is `query`.

## Quick start

````
```query
from: notes
where: status = draft
sort: created desc
fields: name, status, created
view: table
```
````

This lists every markdown note whose frontmatter `status` is `draft`, newest
first, as a clickable table. Click a row to open the note. Edit a note's
`status` and save — the table re-runs automatically.

## Syntax reference

Each line is `key: value`. Blank lines, `#` comments, and `--` comments are
ignored. All keys are optional **except `from:`**.

| Key | Applies to | Description |
|---|---|---|
| `from:` | **required** | Source: `notes`, or a database path (e.g. `projects/tasks.hnotesdb`). |
| `folder:` | notes | Restrict to notes in this folder subtree. |
| `tag:` | notes | Restrict to notes carrying this tag. |
| `where:` | both | A filter predicate. **Repeatable** — multiple `where:` lines are AND-combined. |
| `sort:` | both | `key [asc\|desc]` (default `asc`). |
| `limit:` | both | Maximum rows (positive integer). |
| `fields:` | both | Comma-separated columns to display. |
| `view:` | both | `table` (default), `list`, `board`, or `chart`. |
| `board:` | both | Group-by column. **Required** when `view: board`. |
| `chart:` | both | Chart type. **Required** when `view: chart`. One of `bar`, `line`, `pie`, `scatter`, `area`, `heatmap`, `treemap`. |
| `x:` | both | Chart X column. **Required** when `view: chart`. |
| `y:` | both | Chart Y: an aggregate (`count`, `avg`, `sum`, `min`, `max`) **or** a column name. Required when `view: chart`. |
| `sql:` | both | **Escape hatch** — a raw `SELECT` used verbatim. It can run over several lines, up to the next `key:` line. When present, all shape keys above are ignored. |

Column/field names must match `[A-Za-z0-9_][A-Za-z0-9_-]*`.

## Columns

What you can put in `fields:`, `where:`, `sort:`, `board:`, `x:`, `y:`:

**`from: notes`** — implicit columns plus any frontmatter key:

| Column | Meaning |
|---|---|
| `name` | File name (no extension) |
| `path` | Path within the workspace |
| `folder` | Containing folder |
| `created` / `modified` | Timestamps — displayed as local datetimes (`YYYY-MM-DD HH:MM`); filter/sort use the raw epoch-ms value |
| `word_count` | Body word count |
| `tags` | Comma-joined tags |
| *any other* | A frontmatter key (resolved via `json_extract`) |

`created`, `modified`, and `word_count` compare numerically; frontmatter values
compare as strings.

**`from: <database>`** — the database's own logical column names (e.g.
`Status`, `title`). They're resolved to the underlying column IDs server-side.

## Filters

`where:` predicates are `key op value`:

| Operator | Example |
|---|---|
| `=` `!=` | `where: status = draft` |
| `>` `<` `>=` `<=` | `where: word_count >= 200` |
| `contains` | `where: title contains plan` (substring match) |

Notes-only shortcuts:

```
from: notes
folder: research/papers     # this folder and its descendants
tag: idea                   # notes tagged #idea
where: status != done
```

## Views

### table (default)

Shows the `fields:` columns. For databases the cells are **editable** when the
result is editable; for notes the row is **read-only and opens the note** on
click.

```query
from: notes
fields: name, status, created
sort: created desc
view: table
```

### list

One row per result (its `name`), click to open (notes).

```query
from: notes
where: status = draft
view: list
```

### board

Kanban columns grouped by `board:`.

```query
from: notes
where: status != done
fields: name, status
view: board
board: status
```

### chart

Renders with Chart.js. `count` aggregates by `x`; a column `y` plots X vs Y.

```query
from: notes
view: chart
chart: bar
x: status
y: count
```

```query
from: projects/tasks.hnotesdb
view: chart
chart: pie
x: Status
y: count
```

## Raw SQL escape hatch

For anything the shape keys can't express, write SQL directly. It runs verbatim
(read-only, single `SELECT`) against the source's table — `notes` for `from:
notes`, `data` for a database. Frontmatter is in the `fm` JSON column.

```query
from: notes
sql: SELECT name, json_extract(fm, '$.priority') AS priority
     FROM notes WHERE json_extract(fm, '$.priority') IN ('high','urgent')
```

## Behaviour

- **Read-only vs editable**: notes results are read-only (click to open the
  note); database results allow inline cell edits, written back to the database.
- **Live refresh**: a query re-runs when its source changes — note saves for
  `from: notes`, database edits for a database source.
- **Errors**: a malformed config (bad `where:`, missing `from:`, etc.) renders a
  red inline message under the fence rather than running.

## v1 limits

- **One source per query** — no cross-source joins (the old multi-source
  `@from` glob from `dbquery` is not carried over).
- **Charts**: only `count` is a meaningful aggregate; `avg/sum/min/max` emit
  `AGG(*)` (dataviz parity). A note's non-count chart `y` is cast to a number.
- **Frontmatter typing** is conservative — values are strings except the numeric
  implicit note columns.

## Implementation

- Parser + SQL builder: `frontend/src/utils/queryConfig.ts`
  (`parseQueryFence`, `buildQuerySQL`).
- Renderer: `frontend/src/components/QueryEmbed.svelte`; chart via
  `dataviz/ChartRenderer.svelte`. Dispatched by
  `database/CodeBlockNodeView.svelte` for `language === 'query'`.
- API: `runUnifiedQuery(from, sql, root?)` → `POST /query`.
- Backend: `src/api/notequery.rs` (`post_query`) routes `from` to
  `src/notequery/` (note projection) or `databases::query_database`.
- Live refresh: `frontend/src/stores/notesRevision.svelte`.

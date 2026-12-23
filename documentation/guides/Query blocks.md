# Query blocks

A query block lists notes or database rows that match what you ask for, as a table, a list, a board or a chart. It stays in your note, and follows the changes you make in hnotes.

## Make one

Type `/query` and press Enter, or make a code block with the language `query`:

````
```query
from: notes
where: status = draft
sort: created desc
fields: name, status, created
```
````

This lists every note that has the attribute `status` set to `draft`, newest first. Click one to open it.

## Settings

Write one per line. Only `from:` is required.

| Setting | What it does | Example |
|---|---|---|
| `from:` | Where to look: `notes`, a database, or `$tasks` (see [Tasks](Tasks.md)) | `from: Projects/jobs.hnotesdb` |
| `folder:` | Only notes in this folder and the folders below it | `folder: Projects/Lamp` |
| `tag:` | Only notes with this tag | `tag: idea` |
| `where:` | Only what matches a condition. Repeat it to add more: all of them must match | `where: status != done` |
| `sort:` | The order. Add `desc` for highest or newest first | `sort: modified desc` |
| `limit:` | At most this many | `limit: 10` |
| `fields:` | The columns to show | `fields: name, created` |
| `view:` | `table`, `list`, `board` or `chart`. A table if you leave it out | `view: list` |

`folder:` and `tag:` are for notes only. A line starting with `#` is a remark, and is skipped.

When you rename or move a folder or database in hnotes, the block follows. See [Wikilinks and backlinks](Wikilinks%20and%20backlinks.md).

## Columns

Use these in `fields:`, `where:` and `sort:`.

For notes: `name`, `path`, `folder`, `created`, `modified`, `word_count` and `tags`, and any of your own [Attributes](Attributes.md).

For a database: its column names. Capitals count in the path after `from:`. The file of a new database is named in small letters, so Jobs is `jobs.hnotesdb`.

## Conditions

| Condition | Matches |
|---|---|
| `where: status = draft` | exactly this |
| `where: status != done` | anything else; notes without a `status` are left out too |
| `where: word_count >= 200` | also `>`, `<` and `<=` |
| `where: name contains lamp` | this text anywhere in it |

Attributes are compared as text, so dates work with `<` and `>` when they're written like `2026-12-23`.

## Views

**Table.** Click a note's row to open it. The cells of a database can be edited right there, and the change is saved in the database.

**List.** Just the names. Click a note to open it.

**Board.** Cards grouped by the column you name in `board:`. Cards can't be dragged.

```
from: notes
view: board
board: status
```

**Chart.** Name the kind in `chart:`, what to group by in `x:`, and use `y: count` to count them. The kinds are `bar`, `line`, `pie`, `scatter`, `area`, `heatmap` and `treemap`.

```
from: notes
view: chart
chart: bar
x: status
y: count
```

To combine a column's numbers instead of counting, use `sum`, `avg`, `min` or `max` with the column's name, as in `y: sum(Hours)`. To plot two number columns against each other, name the second one in `y:`.

## SQL

For anything else, write the query yourself in SQL. It can run over several lines, up to the next setting:

```
from: Projects/jobs.hnotesdb
sql: SELECT [Task], [Due date]
     FROM data
     WHERE [Due date] < date('now')
     ORDER BY [Due date]
view: list
```

- The table is called `notes` for notes, `data` for a database and `tasks` for `$tasks`.
- Put a database's column names in square brackets.
- Read a note's attribute with `json_extract(fm, '$.status')`.
- Add `path` in a query on notes to make the rows clickable.
- With `sql:`, the settings `folder:`, `tag:`, `where:`, `sort:`, `limit:` and `fields:` are ignored.

A query can only read, and it looks in one place at a time.

## If it doesn't work

A mistake shows as a red message under the block, saying what's wrong.

Blocks with the language `dbquery`, `dataviz` or `notequery`, from old versions of hnotes, show as plain code. Rewrite them as `query` blocks.

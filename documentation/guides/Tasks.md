# Tasks

A task is either a checkbox in a note or a row in a task database. hnotes gathers both, so you can see everything that's open in one place: on [Today](Today.md), on a folder's page, or in a list you put in any note.

## Checkboxes in notes

Type `[ ] ` at the start of a line to make a checkbox, or `[x] ` for one that's already done. Enter starts the next one, and Enter on an empty one ends the list. You can also pick **Task List** from the [Slash commands](Slash%20commands.md).

In the file a checkbox is a line starting with `- [ ]` or `- [x]`. Lines like that in a code block don't count.

## Task databases

A database holds tasks when it has a select column with a "done" option, such as `Done`, `Completed` or `Cancelled`. A column named `Status` is used if there is one. Each row with a title is a task, and it's open until its status is one of the done options. If the database has a date column, that's the due date.

Rows without a title are left out.

Some databases have a status but aren't a to-do list, such as orders or parts. Open the database, click **Columns** and untick **Count the rows as tasks**. Its rows then stay off [Today](Today.md), folder pages and task lists.

## List tasks in a note

Type `/` and pick one of these:

| Command | What you get |
|---|---|
| Open Task | All open tasks, soonest due first |
| Tasks Done This Week | Checked-off tasks in notes that changed in the last 7 days, and database tasks that did |
| Tasks By Tag | Open tasks, in order of their note's tags |
| Tasks Chart | A pie chart of open and done tasks |

hnotes doesn't record when a checkbox was ticked. That's why **Tasks Done This Week** goes by the last change to the note, and can include older ones.

Click a task in the list to open its note at that line. A database task opens its database. To tick a task, open it, or use the checkboxes on [Today](Today.md).

The list follows the changes you make in hnotes while it's on screen.

## Make your own list

Each command puts a query block in the note, and you can change it. This one shows overdue tasks from databases:

````
```query
from: $tasks
sql: SELECT text, due, folder, path
     FROM tasks
     WHERE done = 0 AND due < date('now')
     ORDER BY due
```
````

After `WHERE` you can combine conditions with `AND`:

| Condition | Tasks |
|---|---|
| `done = 0` | that are open (`done = 1` for done) |
| `folder = 'Projects/Lamp'` | in one folder |
| `path LIKE 'Projects/%'` | anywhere below a folder |
| `tags LIKE '%"garden"%'` | in notes with the tag `garden` |
| `status = 'In Progress'` | in databases, with this status |

Include `path` after `SELECT` to make the tasks clickable, and `line_number` to jump to the right line. The full list of columns:

| Column | What it holds |
|---|---|
| `text` | The task |
| `done` | `0` for open, `1` for done |
| `path`, `folder` | The note or database, and the folder it's in |
| `line_number` | The line in the note; empty for database tasks |
| `tags` | The note's tags; empty for database tasks |
| `status`, `due` | From the database; empty for checkboxes |
| `source` | `markdown` for a checkbox, `database` for a row |
| `note_modified` | When the note or row last changed, in seconds since 1970 |

See [Query blocks](Query%20blocks.md) for showing the result as a list, a board or a chart.

## What isn't supported

- Due dates, priorities or tags written in a checkbox's text. They're just text. Use a task database for tasks that need a date.
- Subtasks. An indented checkbox is listed as a task of its own.

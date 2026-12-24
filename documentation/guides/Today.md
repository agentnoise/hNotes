# Today

Today is the page hnotes opens on. It gathers what you are working on now in
one place, so you can start writing without hunting for the right note.

Open it with **Today** at the bottom of the sidebar, or go to `/today`.
Opening hnotes at its plain address shows Today; the tabs you had open are
still there behind it.

## Today's note

The top of the page is today's daily note, ready to type in. It uses the
folder, name format and template from **Settings → Daily Notes**.

- Looking at Today never creates or changes a file. The note is created when
  you first type in it.
- If a daily-note template is set, a **Start today's note** button appears
  instead, so the note starts from the template.
- Changes save about a second after you stop typing. If the note was changed
  somewhere else in the meantime, Today stops saving and asks you to open it.
- **Open** opens the note in its own tab.

## Sections

| Section | What it shows |
|---------|---------------|
| Pinned | Notes and folders you pinned. Pin from a note's page with the bookmark button next to its title; unpin there or with × on Today. A pin whose note was deleted shows as *missing*. Moving or renaming a pinned note keeps the pin. |
| Active projects | Each folder inside your projects folder, newest change first, with its note count and open tasks (checkboxes and task-database rows). |
| Open tasks | Unchecked checkboxes (`- [ ]`) and open rows of task databases (see below), from the folders chosen in Settings (by default the whole workspace except folders named `Archived`). Database tasks due within a week or overdue come first; then the most recently changed. Database tasks show their status, due date and project folder; clicking one opens the database. |
| Currently reading | With a Sources database (see [Sources](Sources.md)) in the reading folder: the sources marked Reading, the number to read and a link to all sources; **+ New source**. Without one: the most recently changed notes in your reading folder. |
| Recently changed | The notes changed most recently in the workspace. |

In the Notebook layout, each section's name is in the margin beside its list.
The icons and small squares have the color of the folder a page or task is in,
overdue tasks are red, and a task without a due date shows where it lives. Click
**Active projects** or **Currently reading** to go to that folder.

## Task databases

A database counts as a task database when it has a select column (the one
named **Status**, or else the first select column — the one the kanban groups
by) with a **Done** option. `Complete`, `Completed`, `Finished`, `Cancelled`
and `Won't do` count as done too. Every row whose status isn't one of those is
an open task, including rows with no status. The task's name comes from the
**Task**, **Name** or **Title** column, and its due date from the first date
column. Rows with no name are left out, so a blank card added by accident
doesn't show up as a task. No setup is needed.

## Choosing where tasks come from

**Settings → Today → Open tasks** decides which tasks Today shows:

- **Only from**: list folders to take tasks from only those. Empty means the
  whole workspace.
- **Leave out**: tasks inside these folders never show, for example
  `Projects/Potential Projects`.
- **Leave out folders named Archived**: on by default. Skips any folder named
  `Archived`, at any depth.

A folder includes everything inside it. These settings only affect Today; a
folder's own page always counts every task inside it.

## Settings

**Settings → Today** chooses the two section folders (and where Open tasks
come from, above):

- **Projects folder**: by default the first of `Projects/Active` or
  `Projects` that exists.
- **Reading folder**: by default the first of `Learning` or `Reading` that
  exists.

Pins and all these settings are saved in the workspace
(`.hnotes/config/pins.json` and `.hnotes/config/today.json`), so they travel
with it and are tracked by git.

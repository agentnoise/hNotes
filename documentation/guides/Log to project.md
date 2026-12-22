# Log to project (§76)

A line written in the journal can also go into a project's build log, without moving it: the text stays in the note, a copy goes under the day's date in the project's `Log.md`, and each links to the other.

## Using it

1. In a note (often the daily note, in its tab or in Today's daily-note box), select text, or just put the cursor in a paragraph.
2. Choose **Log to project…** from the editor toolbar's **⋯** menu, or **Log to Project…** in the command palette (Ctrl+/).
3. The dialog shows the entry (editable markdown), the day it goes under, and the projects: the folders in Today's projects folder (Settings → Today; default `Projects/Active`, then `Projects`), most recently changed first. Type to filter, then Enter or click a project.

The day is the note's own date when its name is one (`2026-12-18.md`, a daily note), else today; it can be changed in the dialog.

After logging:

- The project's `Log.md` gets the entry under `## YYYY-MM-DD`, ending in `(from [[<the note>|<its name>]])`. The note is created on first use (`# <Project> log`). A day already in the log gets the entry at the end of its section; a new day goes before the first later day, so a log kept oldest first stays in order.
- The note gets ` → [[<project>/Log#YYYY-MM-DD|<Project>]]` after the logged text (after the selection, or at the end of the paragraph). Logging the same paragraph again leaves out those links from the copy.

New projects made from the built-in Project template start with an empty `Log.md`. An existing workspace's own Project template is not changed; the log is created the first time something is logged.

## API

`POST /api/v1/project-log?root=` with `{ project, text, date?, source? }`:

- `project`: the project folder, workspace-relative; must exist and not be hidden.
- `text`: markdown; not empty.
- `date`: `YYYY-MM-DD`, default the server's today.
- `source`: the note the text came from, linked from the entry.

Returns `{ log_path, date, link, project_name, created }`, where `link` is `<project>/Log#YYYY-MM-DD` (the wikilink target the editor inserts). An existing `log.md` in any letter case is reused. The note is written through `notes::create_note` / `notes::update_note` (indexes, plugin events), and a log changed since it was read is refused, not overwritten.

MCP: the `log_to_project` tool (Write keys) does the same, taking a project folder name (looked up in Today's projects folder) or path. When that day has a daily note (the workspace's daily-note folder, matched by date as in §75), the entry links to it and the daily note gets a line `Logged to [[<project>/Log#YYYY-MM-DD|<Project>]]: <first line>`.

Code: `src/mdtext/mod.rs` (`add_log_entry`, `entry_with_source`, shared `append_text`), `src/api/project_log.rs`, `src/api/mcp/write.rs`; frontend `@stores/logToProject.svelte`, `@utils/projectLog`, `@api/projectLog`, `LogToProjectModal.svelte`.

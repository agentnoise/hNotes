# Log to project

A line written in the journal can also go into a project's build log, without moving it: the text stays in the note, a copy goes under the day's date in the project's `Log.md`, and each links to the other.

## Using it

1. In a note (often the daily note, in its tab or in Today's daily-note box), select text, or just put the cursor in a paragraph.
2. Choose **Log to project…** from the editor toolbar's **⋯** menu (in the Notebook layout, the notebook button at the top of the page), or **Log to Project…** in the command palette (Ctrl+/).
3. The dialog shows the entry (editable markdown), the day it goes under, and the projects: the folders in Today's projects folder (Settings → Today; default `Projects/Active`, then `Projects`), most recently changed first. Type to filter, then Enter or click a project.

The day is the note's own date when its name is one (`2026-12-18.md`, a daily note), else today; it can be changed in the dialog.

After logging:

- The project's `Log.md` gets the entry under `## YYYY-MM-DD`, ending in `(from [[<the note>|<its name>]])`. The note is created on first use (`# <Project> log`). A day already in the log gets the entry at the end of its section; a new day goes before the first later day, so a log kept oldest first stays in order.
- The note gets ` → [[<project>/Log#YYYY-MM-DD|<Project>]]` after the logged text (after the selection, or at the end of the paragraph). Logging the same paragraph again leaves out those links from the copy.

New projects made from the built-in Project template start with an empty `Log.md`. An existing workspace's own Project template is not changed; the log is created the first time something is logged.


## From an AI app

An app connected over MCP can log to a project too, if its key can write. When that day has a daily note, the entry links to it, and the daily note gets a line that links back. See [Connecting AI apps (MCP)](Connecting%20AI%20apps%20%28MCP%29.md).

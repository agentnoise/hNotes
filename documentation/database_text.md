# Databases as text in git (§78)

In a git workspace each database has a readable text copy beside it, `<name>.hnotesdb.jsonl`. Git tracks the text, not the SQLite file. The SQLite file stays where it is as the working copy: the app reads and writes it as before.

## What the text looks like

One JSON object per line:

```text
{"hnotesdb":1,"meta":{"created_at":"…","default_view":"table","filters_json":"[]","format_version":"1","name":"Task","sort_json":"null","updated_at":"…"}}
{"column":"col_0ebf…","name":"Task","type":"text","options":[],"position":0}
{"column":"col_6bb6…","name":"Status","type":"select","options":["To Do","In Progress","Done"],"position":1}
{"row":"row_3a18…","position":0,"created":"…","updated":"…","fields":{"Task":"Wire the switch","Status":"Done"}}
```

- The first line is the database's settings, then one line per column (in column order), then one line per row.
- Rows are sorted by row id, not by their place in the table, so a row keeps its line. A diff shows exactly which rows changed, and two devices that edit different rows merge cleanly.
- Fields are keyed by column name. When two columns share a name, those columns use their ids instead. Empty cells are left out.
- The text holds everything in the database (settings, column ids, positions, timestamps), so rebuilding from it gives back the same database.

## When it's written

- After every save in a git workspace (a workspace whose folder has `.git`): adding, changing, deleting or reordering rows, changing columns, creating a database. Outside git, no text files are written.
- On every commit, for all databases (this catches any written another way). The same commit removes the older `.hnotesdb.sql` dumps that earlier versions kept and records their deletion.
- Renaming or moving a database moves its text with it. Trashing and restoring take it along, like the `-wal` / `-shm` files.

## When the database is rebuilt from it

The database remembers the hash of the text it matches (meta `twin_hash`, which is not exported). When the text no longer matches, the database is rebuilt from the text:

- **After a pull** (fast-forward or merge).
- **After restoring** a database's `.jsonl` from history.
- **On startup**, for each git workspace: this covers a fresh clone (text only, no databases yet) and a pull or checkout done outside the app.

If the text doesn't parse (for example, conflict markers from a merge done outside the app), it is skipped and logged, and the database is left as it was. A text written by a newer hnotes (`"hnotesdb"` above 1) is skipped the same way.

Older repos: a `.hnotesdb.sql` dump with no text beside it is still read. After a pull it rebuilds the database as before. On startup and at commit it is used only to fill in a missing database. The next commit then writes the text and drops the dump.

Merges: pulls keep the existing last-writer-wins rule (local wins conflicting lines, and the remote version is saved as `.conflict`). Because each row is its own line, edits to different rows on two devices both survive.

## Where things live

- The text files are hidden from the file tree. Only `.md`, `.hnotesdb`, whiteboards, written notes and PDFs are listed.
- Databases inside dot-folders (`.hnotes/`, `.assets/` templates) get no text and are not tracked.
- `.gitignore` is unchanged: `*.hnotesdb`, `*.hnotesdb-wal` and `*.hnotesdb-shm` stay ignored, and `*.jsonl` is not ignored.

Code: `src/databases/twin.rs` (`to_text`, `from_text`, `export`, `export_all`, `sync_one`, `sync_from_text`, `after_write`); hooks in `databases/storage.rs` (each write), `storage/crud.rs` (move/rename), `storage/trash.rs` (side files); `git/repo.rs` (`commit_all`, `restore`, `pull`, `sync_databases`); startup in `main.rs`. `git/dump.rs` now only reads old dumps.

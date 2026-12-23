# Wikilinks and backlinks

Link one note to another by putting its name in double brackets: `[[Lamp project]]`.

## Make a link

Type `[[` and start typing a name. Pick from the list with the arrow keys and Enter, or click. You can link to notes, databases and whiteboards.

| Write | Goes to |
|---|---|
| `[[Lamp project]]` | The note with that name, in any folder |
| `[[Projects/Lamp/Notes]]` | That exact note, for when several share a name |
| `[[Lamp project\|the lamp]]` | The same note, shown as "the lamp" |
| `[[manual.pdf#page=5]]` | Page 5 of a PDF |

Capital letters don't matter.

To show a note's text inside another note, instead of a link, see [Embedding notes](Embedding%20notes.md).

## Links to notes that don't exist yet

Click one, and hnotes offers to create the note. That lets you link first and write later.

## Renaming and moving

When you rename or move a note, database, PDF or folder in the file tree, links to it are updated in notes, folder pages, comments on PDFs and **Note Link** database columns. So are the `from:`, `folder:` and `where: folder` / `where: path` lines of [Query blocks](Query%20blocks.md), and text compared with `path` or `folder` in their `sql:` line. A message says how many files changed. Links that still work are left as they are, and an alias keeps its text.

If another note already has the new name, the link gets the full path, so it still opens the right one.

These aren't updated:

- Links inside code, and paths in a plugin's block.
- Other text in a query block's `sql:` line, such as a path that is part of a calculation, or `LIKE 'Shop%'` when another folder's name also starts with `Shop`.
- Links to a new name that contains `#`, `|` or `]`: links can't use those characters. hnotes warns you, and renaming it back fixes them.
- Files renamed outside hnotes.

## See what links here

**Linked from**, at the end of a note, lists the notes, databases and PDF comments that link to it, each with the line the link is in. Click one to open it. The list isn't there when nothing links to the note, and links inside code don't count.

For the whole picture, open the [Graph view](Graph%20view.md) and double-click a note to see only the notes connected to it. The arrows show which way each link goes.

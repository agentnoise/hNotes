# Embedding notes

Show another note, or one section of it, inside the note you're writing. It's a live view, not a copy: when the other note changes, so does what you see.

## Embed a note

Type an exclamation mark and then a link, on a line of its own:

| Type | You see |
|---|---|
| `![[Lamp wiring]]` | The whole note |
| `![[Lamp wiring#Parts]]` | Only the section under the heading "Parts", with its subheadings |

It turns into an embed when you type the last `]]`.

Names work as in any link: see [Wikilinks and backlinks](Wikilinks%20and%20backlinks.md). If two notes have the same name, write the folder too, as in `![[Projects/Lamp/Notes]]`. Capitals don't matter.

If you rename the other note in hnotes, the embed follows. If you change the heading, it doesn't, so change it in the embed too.

## Edit what's embedded

An embed can't be edited in place. Click its name at the top to open the note, and change it there.

## If something's missing

- **Note not found** or **Section not found:** check the spelling of the name or heading.
- **A note can't embed itself:** the embed points at the note it's in.
- **An embed inside the embedded note shows as a link:** embeds go one level deep.

You can embed a whole note or a section, but not a single paragraph.

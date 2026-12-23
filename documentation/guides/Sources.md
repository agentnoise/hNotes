# Sources

One database of what you read, watch or study, beside your reading notes. The database is the record (title, author, type, status, dates, link, rating); each source's note holds only your notes on it.

## Where things live

- **The database:** `<reading folder>/sources.hnotesdb`, named "Sources". The reading folder is Today's (Settings → Today; default `Learning`, then `Reading`).
- **Source notes:** one note per source, in `<reading folder>/Reading` when that folder exists, else the reading folder; the dialog lets you pick another folder.
- **The template:** new notes come from the note template named **Source** (`.assets/templates/notes/Source.md`), created on first use with a summary callout and a `## Notes` heading. Edit it like any other template.

Columns: **Title** (text), **Note** (link to the source's note), **Type** (Book, Article, Video, Course, Paper, Podcast), **Author**, **Status** (To read / Reading / Read), **Started**, **Finished** (dates), **Link** (URL), **Rating** (number). Don't add a status called "Done": the database would then count as a task database, and unread books would show as open tasks on Today.

## Using it

- **New source:** Today's "Currently reading" **+ New source**, or the palette (**New Source**). Title, type, status, author, link and the folder for the note. Adding creates the note, adds the row (Started = today unless "To read"; Finished = today when "Read") and opens the note. A note with that title already in the folder is refused, and nothing is added.
- **Add existing notes:** from the New source dialog, Today's hint, or the palette (**Add Existing Notes to Sources**). Lists the notes in the notes folder (and below) that aren't in Sources yet, ticked, each with the status its folders suggest (`Completed`/`Finished`/`Read`/`Archive` → Read, `Current`/`Reading` → Reading, `To read`/`Queue`/`Backlog` → To read, else Reading). Ticked notes get a row (title = the note's name); nothing moves.
- **Status:** change it in the database. The old `Current` / `Completed` folders aren't needed any more but are left alone.
- **Today → Currently reading:** with a Sources database, lists the sources marked Reading (most recently started first, with author and start date; click opens the note), the number to read, and **All sources** (opens the database). Without one, it shows the reading folder's recently changed notes as before.


Don't rename the columns: hnotes finds them by name.

# PDFs

PDFs can sit anywhere in a workspace, next to your notes. Click one in the file tree to read it, mark it up and search it. hnotes never changes the PDF itself.

To add PDFs, drag them onto a folder in the file tree: see [Import and export](Import%20and%20export.md).

## Marking up

- **Highlight:** choose the pen in the toolbar, then select text on the page.
- **Sticky note:** choose the note in the toolbar, then click where it should go.

Click a highlight or note to write a comment, change its color, copy a link to it or delete it. A comment can hold `[[links]]` to notes.

Highlights and notes are saved in the workspace, and move along when you rename or move the PDF in hnotes.

## Search

The normal search (`Ctrl+K`) looks in PDFs too:

- the text of every page;
- your comments, and the text you highlighted;
- the file's name.

A result shows the page, and a click opens the PDF there. A page is found when it has all the words you typed. Put words in quotes to find them side by side, as in `"spindle bearing"`, and put `-` before a word to leave out pages that have it. At most three results come from the same PDF.

New PDFs are read when you first search after adding them. That usually takes less than a second. If it takes longer, the search says so and adds the results when they're ready.

These are only found by their name and your comments:

- scanned PDFs, which are pictures of pages without text;
- PDFs that need a password to open;
- PDFs over 200 MB.

If you use search by meaning, PDFs come up under **Best match** and **Exact words**, not under **Similar meaning**.

## Links

`[[manual.pdf]]` in a note opens the PDF, and `[[manual.pdf#page=5]]` opens it at page 5. Type `/pdf` to pick one from a list. See [Wikilinks and backlinks](Wikilinks%20and%20backlinks.md).

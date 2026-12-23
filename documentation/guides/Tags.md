# Tags

Tags group notes that belong together, whatever folder they're in.

## Tag a note

Click **+** under the note's title, type the tag and press Enter. The box stays open so you can add another; press Esc when you're done. The × on a tag removes it.

When the title area is folded up small, click **Tags** first.

Typing `#something` in the text doesn't make a tag. It stays as plain text.

## Find notes by tag

Open **Tags** near the bottom of the sidebar. It lists every tag with the number of notes that use it. Click a tag to see its notes, and click a note to open it. The × clears the choice.

You can also show only one tag in the [Graph view](Graph%20view.md).

## In the file

Tags are saved at the top of the note's Markdown file. Both of these work:

```yaml
---
tags: [reading, fiction]
---
```

```yaml
---
tags:
  - reading
  - fiction
---
```

## If tags or search look out of date

hnotes keeps up with everything you do in it, and with git pulls. It also catches up at startup on files you changed while it was stopped.

It doesn't notice files you change in another app while it's running. To catch up straight away, go to **Settings → Workspaces** and click **Rebuild indexes**.

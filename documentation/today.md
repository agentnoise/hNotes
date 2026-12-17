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
| Active projects | Each folder inside your projects folder, newest change first, with its note count and open tasks. |
| Open tasks | Unchecked checkboxes (`- [ ]`) from anywhere in the workspace, newest notes first. Tasks inside databases are not counted yet. |
| Currently reading | The most recently changed notes in your reading folder. |
| Recently changed | The notes changed most recently in the workspace. |

## Settings

**Settings → Today** chooses the two folders:

- **Projects folder**: by default the first of `Projects/Active` or
  `Projects` that exists.
- **Reading folder**: by default the first of `Learning` or `Reading` that
  exists.

Pins and these settings are saved in the workspace
(`.hnotes/config/pins.json` and `.hnotes/config/today.json`), so they travel
with it and are tracked by git.

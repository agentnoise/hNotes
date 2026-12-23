# Databases in git

hnotes can keep the history of a workspace in git, and sync it with a server such as GitHub. Your databases are part of that: each one gets a text copy that git can compare and merge row by row.

## Turn on git

1. Go to **Settings → Sync / Git** and click **Enable git for this workspace**.
2. Click **Commit now** whenever you want to save a version. A message is optional.

To see or bring back an older version of a note, open it and click the clock icon under its title.

To sync with a server, fill in the repository's `https://` address and an access token under **Remote**, and click **Save remote**. **Push** sends your commits, and **Pull** gets those made elsewhere. Push and pull don't happen by themselves.

## What happens to databases

Next to `jobs.hnotesdb`, hnotes keeps `jobs.hnotesdb.jsonl`: the same database as text, with one line per row. Git stores the text file and leaves out the database file itself.

You don't have to do anything for it:

- The text is updated each time the database changes. It moves along when you rename, move or trash the database.
- After a pull, hnotes updates the database from the text.
- When you open a fresh copy of the repository in hnotes, the databases are made from the text when the server starts.

The text files aren't shown in the file tree. Keep them, and don't add them to `.gitignore`: without them your databases aren't in git at all.

## Working on two devices

Changes to different rows on two devices are both kept when you pull. If both changed the same row, or two rows that are next to each other in the text file, your own version stays. The other device's whole file is saved next to it with `.conflict` added to its name. The same goes for lines in a note. The file tree doesn't show these files, so look for them in the workspace's folder.

## Changing the text yourself

You can edit the `.jsonl` file in another program while hnotes is stopped. The database is updated from it at the next start. If hnotes can't read the text, for example because git left conflict marks in it, the database stays as it was.

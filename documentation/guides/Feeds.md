# Feeds

The **Feeds → Sources** plugin reads RSS and Atom feeds every 30 minutes and adds new posts and episodes to your [Sources](Sources.md) database as things to read.

## Set it up

1. Make sure the Sources database exists: add one source from the Today page's Sources section (it's created at `Learning/sources.hnotesdb`).
2. Install the plugin: Settings → Plugins → upload `feeds.zip` (built from `plugins/feeds` in the [plugin repo](https://github.com/agentnoise/hnotes-plugins)). See [Plugins](Plugins.md).
3. Enable it in this workspace and open its settings:
   - **Feeds**: add one card per feed, with a name and the feed's address. **Type** sets the Sources type for that feed (e.g. Podcast). Leave it blank to use the default.
   - **Sources database**: change this if your Sources database lives elsewhere.
   - **Default type**: Article unless you choose otherwise.
   - **Items to add on a feed's first check**: how many of a new feed's latest posts to add (default 5; 0 adds none and only remembers what's there).

## What it adds

Each new item becomes a row with Status **To read**, its title, its link, the type and the author (the feed's name when the post doesn't name one). Note, Started, Finished and Rating stay empty for you to fill in.

An item is never added twice. The plugin remembers what it has seen, and it also skips any link already in the database. So you can delete a row you don't want, and it won't come back unless the feed is new again.

## Check now

Run **Feeds: check now** from the command palette (⌘/). It answers with how many items were added, and names any feed that failed (a broken address, a server error). A failing feed doesn't stop the others.

## Good to know

- If the Sources database is missing, nothing is added, and the check tells you to create it.
- Feeds must be on the public internet.
- Permissions: web requests, reading and writing databases, and its own storage.

# Calendar

The **Calendar** plugin shows a day's events from your calendars inside a note, which is handy in [Daily notes](Daily%20notes.md). It reads calendar subscription links (ICS/iCal) and only ever reads them; it can't change your calendar.

## Get your calendar's link

- **Google Calendar**: Settings → your calendar → Integrate calendar → **Secret address in iCal format**.
- **iCloud**: Calendar app → share the calendar → Public Calendar → copy the link (`webcal://` links work).
- **Nextcloud**: the calendar's ⋯ menu → Copy subscription link.
- **Outlook**: Settings → Calendar → Shared calendars → Publish a calendar → copy the ICS link.

These links give anyone who has them read access to the calendar, so hnotes keeps them as secrets on the server, never in the workspace or git.

## Set it up

1. Install the plugin: Settings → Plugins → upload `calendar.zip` (built from `plugins/calendar` in the [plugin repo](https://github.com/agentnoise/hnotes-plugins)). See [Plugins](Plugins.md).
2. Enable it in this workspace and open its settings:
   - **Calendars**: one card per calendar, with a name, the link and an optional colour (like `#3b82f6`).
   - **Time zone**: your zone, like `America/Chicago`. Times are shown in it, and the day runs midnight to midnight there.
   - **Time format**: 24h or 12h.
   - **Refresh**: how many minutes a downloaded calendar is reused before it's fetched again (default 15).

## In a note

Add a code block with the language `calendar`. Either type ` ```calendar ` and press Enter, or make any code block and type `calendar` into the small language box in its top-right corner (it suggests the languages your plugins add). In markdown it's:

````
```calendar
```
````

An empty calendar block shows as a thin dashed line labelled `calendar` above the events; click into it to type a date.

Empty, it shows the day of the note's date when the note's name has one (`2026-12-19.md`), else today. You can also write a date (`2026-12-24`) or `today`, `tomorrow` or `yesterday` inside it.

It lists all-day events first, then timed events with their times, titles and places, coloured by calendar. If a calendar can't be loaded, it says which one and still shows the rest. If a refresh fails, the last downloaded copy is shown with a note that it may be out of date.

**Insert today's events** (in the `/` menu and the palette) puts the same day's events into the note as a plain list, like `- 09:00–10:00 Standup (Work)`, which stays in the note even when the calendar changes.

## Good to know

- Repeating events, skipped and moved occurrences, cancelled events, multi-day and all-day events, and time zones are handled.
- The block redraws at most every few minutes while a note stays open.
- Permissions: web requests (public internet only) and its own storage.

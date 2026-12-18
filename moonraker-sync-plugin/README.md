# Moonraker Print Sync (hnotes plugin)

Polls one or more Moonraker (Klipper) print servers and syncs every
finished print into a hnotes `.hnotesdb` database so you can track
success / failure rates, durations, filament use, and per-printer
history.

Replaces the standalone `klipper_siyuan_sync.py` script with a real
hnotes plugin running inside the same backend container.

## Permissions

| Permission | Why |
|---|---|
| `http_fetch` | Talks to Moonraker over HTTP. |
| `local_http_fetch` | Moonraker lives on the LAN (`192.168.x.x:7125`), which the default SSRF guard blocks. This permission whitelists the carve-out for the plugin. |
| `write_databases` | Creates the print-history database on first run and inserts a row per finished print. |
| `read_notes` + `write_notes` | Persists the per-printer "last seen job ID" cursor to a small JSON file alongside the database. |

## Configuration

Install the plugin once (Settings → Plugins → Install plugin → pick
`moonraker-sync.zip`). It is then enabled and set up **per workspace**:
open the workspace the prints should go to, click **Enable**, then the
⚙️ gear on the plugin card to open the **Configure** panel. Settings
are saved in that workspace (`.hnotes/config/plugins.json`).

1. **Database path** — relative to the workspace, no extension. Default
   `print-history` → produces `<workspace>/print-history.hnotesdb`.
2. **Printers** — click *Add printer* and fill in:
   - **Name** — e.g. `Voron 2.4`.
   - **Moonraker URL** — `http://192.168.1.50:7125`.
   - **API key** — optional, only needed if Moonraker's
     `[authorization]` module is enabled. Kept on the hnotes server
     (encrypted), never in the workspace or git; the panel shows
     "Saved" once one is set.
   - Click **Test connection** to verify the URL is reachable from
     your browser.
3. Click **Save**.

The scheduler polls every 60 seconds, for each workspace that has the
plugin enabled. Click **Sync now** in the panel to poll right away with
the saved settings.

## What gets synced

For each finished print Moonraker reports, the plugin appends a row
with these typed cells:

| Column | Type | Source |
|---|---|---|
| File | text | `filename` with path stripped and `.gcode` removed |
| Printer | select | printer name (options match the configured list at DB creation time) |
| Status | select | `Success` for `completed`, `Failed` for `cancelled` / `error` / `klippy_shutdown` / `interrupted` |
| Status detail | text | raw Moonraker status when the print failed |
| Start | date | `start_time` |
| End | date | `end_time` |
| Duration (min) | number | `total_duration / 60` |
| Filament (m) | number | `filament_used / 1000` |

## State file

The plugin persists a cursor alongside the database at
`<workspace>/<db_path>-state.json`. Delete it to force a re-bookmark
from the newest Moonraker job (next poll cycle won't insert anything
until a *new* print finishes). Keep it to resume from where the
plugin last left off.

## Known limitations (v1)

- **Material type column is not included** — Moonraker's history
  payload doesn't carry it. You can add a Material column to the DB
  by hand later.
- **Database schema is fixed at creation time.** If you add a new
  printer later, its rows insert correctly but the `Printer` column's
  select-pill options won't include the new name. Edit the column
  options in the hnotes UI to fix.
- **Single workspace** — all printers' rows land in the same DB. If
  you need printers in different workspaces, that's a future
  extension.
- **First run is a bookmark.** Existing print history is not
  back-filled; only prints finished *after* enabling the plugin sync.

## Build

```bash
rustup target add wasm32-unknown-unknown   # one-time
python3 build.py                            # produces moonraker-sync.zip
```

See `build.py` for details.

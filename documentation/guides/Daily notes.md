# Daily Notes

A one-click "Daily Note" button in the file tree header that creates (or opens) today's note, named by a configurable date format, in a configurable folder, optionally seeded from a template. Configured per-workspace via a "Daily Notes" section in Settings.

## File Tree Button

A `CalendarPlus` icon button in `.tree-actions` (between Refresh and the "+ New" dropdown), wired in `FileTree.svelte`.

- **Click**: calls `openOrCreateDailyNote()` from `@stores/dailyNote.svelte`.
- **Disabled state**: `disabled={getWorkspaces().length === 0}` — greyed out and non-interactive when no workspace is active (matches the Graph nav button pattern in `AppShell.svelte`). No toast on click; the button is simply disabled.
- **Styling**: `.icon-btn` + `.icon-btn:disabled` (`opacity: 0.4`, `cursor: not-allowed`) + `.icon-btn:hover:disabled` override (prevents hover background firing on a disabled button).

## Create / Open Flow

`openOrCreateDailyNote()` in `@stores/dailyNote.svelte.ts`:

1. Read config from the active workspace's settings (via `getDailyNoteConfig()`).
2. Compute today's name: `formatDailyNoteName(cfg.format)` (e.g. `2026-06-18` or `2026/06/18`).
3. Compute the full path: `<folder>/<name>.md` (leading/trailing slashes stripped from the folder).
4. **If the path already exists in the tree** → `openTab(path)` and return. No duplicate is created.
5. **If it doesn't exist**:
   - Ensure every folder segment in the full path exists (covers both the configured folder AND any `/`-separated segments from the date format, e.g. `YYYY/MM/DD`). Missing segments are created via `createNote({ path: segment, is_folder: true })`, with a `refreshTree()` after each so the next segment's `pathExists` check sees the just-created parent.
   - If a template is configured → `instantiateTemplate(templatePath, name, folderPath)` (backend copies the template file verbatim), then `refreshTree()` + `openTab(result.path)`. The template's frontmatter (e.g. `tags: [daily]`) lands as-is — no fresh `created:` stamp is injected.
   - If no template → `createNote({ path, content: '' })`, then `expandPath(folder)` + `refreshTree()` + `openTab(path)` + `refreshTags()`.
6. Errors surface via `showToast()` ("Could not create daily note: <reason>").
7. Returns the full path on success, `null` on failure.

## Settings Section — `DailyNotesSection.svelte`

Registered in `FileTree.svelte` `onMount` with id `daily-notes`, label "Daily Notes", icon `CalendarPlus`, lazy-imported.

### Fields

1. **Folder** — text input, relative to workspace root. Default `Daily`. Leading/trailing slashes stripped on save. Helper text: "Where today's note will be created. Relative to the workspace root."
2. **Date format** — text input with live preview. Default `YYYY-MM-DD`. The preview line below shows `→ 2026/06/18.md` updating as the user types. Validation rejects characters outside `[A-Za-z0-9/_\-\.: ]` with an inline error and disables save. Helper text lists the tokens and the `/` nesting behavior.
3. **Template** — dropdown of `getNoteTemplates()` (note-type only) plus a "None (blank note)" option. Default "None". Refreshed on mount via `fetchTemplates()`.

### Persistence (per-workspace)

Three keys in the existing `Workspace.settings` flat `Record<string, string>` bag:

| Key                   | Default      | Example              |
| --------------------- | ------------ | -------------------- |
| `daily_note_folder`   | `Daily`      | `Journal/2026`       |
| `daily_note_format`   | `YYYY-MM-DD` | `YYYY/MM/DD`         |
| `daily_note_template` | `none`       | `templates/daily.md` |

Written via `saveDailyNoteSetting(key, value)` in the dailyNote store, which:

- Spreads existing settings first (the backend replaces `settings` wholesale on PUT).
- Calls `syncActiveWorkspaceSettings(updated)` for instant in-memory consistency (so workspace switches don't read stale settings).
- Fire-and-forgets `apiUpdateWorkspace(ws.id, { settings: updated })` from `@api/workspace`.

This is the lighter theme/sidebar persistence pattern — it does **not** use the heavier `workspaceStore.updateWorkspace` wrapper (which refetches the whole workspace list and reloads the tree on every keystroke).

## Date Format Tokens

`formatDailyNoteName(format, d?)` in `@utils/format.ts`:

| Token  | Replaced with          | Example |
| ------ | ---------------------- | ------- |
| `YYYY` | 4-digit year           | `2026`  |
| `MM`   | 2-digit month (01-12)  | `06`    |
| `DD`   | 2-digit day (01-31)    | `18`    |
| `HH`   | 2-digit hour (00-23)   | `14`    |
| `mm`   | 2-digit minute (00-59) | `05`    |

All other characters pass through verbatim, including `/` which produces folder separators.

### Examples

| Format             | Output (for 2026-06-18) | Note path                      |
| ------------------ | ----------------------- | ------------------------------ |
| `YYYY-MM-DD`       | `2026-06-18`            | `Daily/2026-06-18.md`          |
| `YYYY/MM/DD`       | `2026/06/18`            | `Daily/2026/06/18.md` (nested) |
| `YYYY_MM_DD`       | `2026_06_18`            | `Daily/2026_06_18.md`          |
| `YYYY-MM-DD HH:mm` | `2026-06-18 14:05`      | `Daily/2026-06-18 14:05.md`    |

Tokens are case-sensitive: `yyyy` and `dd` are NOT tokens (pass through literally), but `mm` IS a token (minutes, lowercase by design).

## No Backend Changes

The daily-note feature is entirely frontend. The config lives in `Workspace.settings` (already persisted via `PUT /api/v1/workspaces/:id`). Note creation reuses the existing `POST /api/v1/notes` (`createNote`) and `POST /api/v1/templates/instantiate` (`instantiateTemplate`) endpoints. The backend never learns what a "daily note" is.

## Out of Scope

- Automatic creation at midnight (no cron) — the button is the only trigger.
- Yesterday / tomorrow navigation — just today.
- Fresh `created:` frontmatter stamping on templated notes — template content lands verbatim.
- Keyboard shortcut (e.g. `Cmd/Ctrl+D`) — could be added later via `useKeyboardShortcuts`.
- Global (localStorage) config — config is per-workspace only.

## Daily notes keyed by date (§75)

Daily notes are read by date, whatever their name, so older notes in other naming styles still count.

### How a date is read

- Names: `YYYY-M-D`, or `M-D-YYYY` (US order; `D-M-YYYY` only when the first number can't be a month). `-`, `_` and `.` all separate. Leading zeros are optional.
- A day folder holding a note of the same name (`6-12-2025/6-12-2025.md`, often with that day's Task database) is one daily note.
- A `YYYY` folder segment, and a month segment after it, are a hint. When the name's year disagrees with the folder's (a typo like `6-9-205`, or `10-28-2026` filed under `2025/10`), the folder's year is used and the note is **flagged** with the reason.
- Month and year pages (`04.md`, `2025.md`) and names that aren't date-shaped are not daily notes. Date-shaped names that aren't real dates (`2-30-2026`) are listed as unreadable.
- Only the configured daily-note folder is scanned; hidden entries are skipped.

Backend: `src/daily/mod.rs` (`parse_day`, `scan`, `plan`, `format_day`, `rewrite_links`, unit-tested).

### Journal page

**Journal** in the sidebar (route `/journal`, tab `__journal__`) shows the daily notes newest first: month headings, a heading per day (click to open the note), the day's text rendered under it, a flagged day's reason, and a Jump-to-month menu. Text loads 10 days at a time as the page scrolls. `GET /api/v1/daily-notes?folder=` → `{ notes: [{date, path, folder?, flag?}], unreadable: [{path, reason}] }`, newest first. Frontend: `JournalView.svelte`, `@api/dailyNotes`, `@utils/journal`.

### Tidy names

Settings → Daily Notes → **Tidy names** renames the folder's daily notes to the date format (e.g. `YYYY/MM/YYYY-MM-DD`):

1. **Check names** calls `GET /api/v1/daily-notes/tidy?folder=&format=` → `{ moves: [{date, from, to, note_from, note_to, flag?}], tidy, skipped: [{path, reason}] }`. Nothing changes. A day folder moves as a whole (its database goes with it) and its note is renamed to match. A new name that's taken (a file, or an earlier note of the same day) is skipped, never overwritten. The format must contain `YYYY`, `MM` and `DD` and no time.
2. The list shows each rename with a checkbox; flagged dates start **unticked**.
3. **Rename N** calls `POST /api/v1/daily-notes/tidy {folder, format, moves: [from…]}`. The server works the plan out again and applies only ticked moves still in it, each through `notes::move_note` (indexes, icons, plugin events follow). Then `[[links]]` to renamed notes are updated in every note through `notes::update_note`, keeping each link's style: by path, or by bare name (only when no other note shares the old name); `.md`, `|alias` and `#section` are kept. Response: `{ moved, failed, links_updated }`.

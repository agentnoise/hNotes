# Connecting AI apps (MCP)

hnotes runs an **MCP server**, so AI apps that speak the [Model Context Protocol](https://modelcontextprotocol.io) can work with your notebook: Claude (Desktop, Code, claude.ai), ChatGPT, Cursor, and others. What an app may do depends on its API key:

- **Read** key: search and read only.
- **Read + Write** key: also add notes and tasks, append to and edit notes, tick tasks off, and add or change database rows. It can never delete, move or rename anything, or change a database's columns.

## Setting it up

1. In hnotes, open **Settings → API Keys**.
2. Click **+ Create API Key** and label it after the app (e.g. "Claude Desktop"). Tick **Read**, and **Write** as well if the app may change things.
3. In the key's window, click **Copy MCP config with this key**. Or copy the address from the **Connect an AI app (MCP)** box and give the key to the app yourself.
4. Add it to the AI app as a remote (HTTP) MCP server.

The address looks like:

```
http://<your server>:8383/api/v1/mcp?workspace=<workspace name>
```

and the app must send the key as a header: `Authorization: Bearer <key>`. Many apps take this JSON:

```json
{
  "mcpServers": {
    "hnotes": {
      "type": "http",
      "url": "http://192.168.1.20:8383/api/v1/mcp?workspace=Notes",
      "headers": { "Authorization": "Bearer <your API key>" }
    }
  }
}
```

For Claude Code: `claude mcp add --transport http hnotes "<address>" --header "Authorization: Bearer <key>"`.

- `?workspace=` picks the workspace by name (any case) or id. Without it, the server reads whichever workspace is active in the app.
- Revoking the key in Settings cuts the app off at once.
- The server is only reachable where hnotes is. An app on the same network works as-is; a cloud-hosted app (one that connects from the internet) needs hnotes exposed to the internet, which this guide doesn't cover.

## What the AI can read

| Tool | What it does |
|------|--------------|
| `search_notes` | Search by words and, when semantic search is on, by meaning (`hybrid` / `semantic` / `keyword`). |
| `read_note` | A note's full markdown, frontmatter included. |
| `list_folder` | Notes, databases, whiteboards and folders in a folder; optionally everything below it. |
| `list_tags` / `notes_with_tag` | Tags with counts; the notes carrying a tag. |
| `open_tasks` | Open/done counts and the most pressing open tasks in a folder (checkboxes and task databases). Uses your **Today** settings (Settings → Today → Open tasks: *Only from*, *Leave out*, archived folders), so it lists what the Today page does; the AI can ask for everything except archived folders instead. |
| `read_database` | A database's columns and rows, keyed by column name. |
| `query` | One read-only SQL `SELECT` over notes (`from: notes`), all checkbox tasks (`from: $tasks`) or a database (`from: <path>`, columns as `[Column Name]`). Same engine as [query blocks](query.md). |
| `related_notes` | Notes closest in meaning to a note (needs semantic search). |

## What the AI can change (Write keys)

| Tool | What it does |
|------|--------------|
| `create_note` | A new markdown note; folders are created as needed. Never replaces an existing note. |
| `append_to_note` | Adds text at the end of a note, or at the end of the section under a heading. |
| `edit_note` | Replaces one exact piece of text with another (the frontmatter included). The piece must occur exactly once. |
| `add_task` | In a note: a `- [ ]` checkbox line (optionally under a heading). In a task database: a row with the first not-done status and an optional due date. |
| `set_task_done` | Ticks a task done, or opens it again: a checkbox by its line number, a database task by its row id. |
| `add_database_row` / `update_database_row` | Rows by column name. Values are checked: select options must exist, dates are `YYYY-MM-DD`. |

Changes go through the same code as the app, so search, tags, Today and folder pages pick them up straight away.

**If you have the note open.** Every AI edit to a note re-reads it first and won't write over a version it hasn't seen. If you then type in a note the AI just changed, the editor shows **Conflict**: **Reload** takes the AI's version (your unsaved typing is lost), **Overwrite** keeps yours (the AI's change is lost). An open database view doesn't refresh by itself; reopen it to see new rows.

**Not covered:** auto-attribute rules (Settings → Editor) run in the app, so a note an AI creates doesn't get them until you run the rules ("Run now"). Git commits are still yours to make; an AI change shows up as an uncommitted change.

App files are never served: any path with a hidden part (`.hnotes/…`, `.ai-config.json`, folder overview notes like `Projects/.Projects.md`) is refused.

## For developers

- Transport: MCP Streamable HTTP, stateless. `POST /api/v1/mcp` takes one JSON-RPC message and answers with one `application/json` body. No SSE stream (`GET` → 405), no `Mcp-Session-Id`. Notifications get `202`. Batches are refused.
- Methods: `initialize` (protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`; others get the newest), `ping`, `tools/list`, `tools/call`. Capabilities: `tools` only.
- Auth: an API key in `Authorization: Bearer`, with `read` (or `admin`) permission. `tools/list` includes the write tools only when the key also has `write`; calling one without it returns a tool error. A session cookie alone is refused (`401`), which also keeps web pages from reaching the endpoint through a logged-in browser. A key without read gets `403`.
- Tool results carry the JSON as `text` content, plus `structuredContent`. Failures (missing note, bad SQL, unknown workspace) come back as tool results with `isError: true`, so the model can correct itself; unknown tools and methods are JSON-RPC errors.
- The tools call the same handlers as the HTTP API (`api/mcp.rs`, `api/mcp/write.rs`), so results match the app's. Tool annotations: read tools `readOnlyHint`; `edit_note` and `update_database_row` `destructiveHint`; `set_task_done` and `update_database_row` `idempotentHint`.

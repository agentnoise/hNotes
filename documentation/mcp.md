# Connecting AI apps (MCP)

hnotes runs a **read-only MCP server**, so AI apps that speak the [Model Context Protocol](https://modelcontextprotocol.io) can search and read your notebook: Claude (Desktop, Code, claude.ai), ChatGPT, Cursor, and others. The app can look things up; it can't create, change or delete anything.

## Setting it up

1. In hnotes, open **Settings → API Keys**.
2. Click **+ Create API Key**, label it after the app (e.g. "Claude Desktop") and leave only **Read** ticked.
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

## What the AI can do

| Tool | What it does |
|------|--------------|
| `search_notes` | Search by words and, when semantic search is on, by meaning (`hybrid` / `semantic` / `keyword`). |
| `read_note` | A note's full markdown, frontmatter included. |
| `list_folder` | Notes, databases, whiteboards and folders in a folder; optionally everything below it. |
| `list_tags` / `notes_with_tag` | Tags with counts; the notes carrying a tag. |
| `open_tasks` | Open/done counts and the most pressing open tasks in a folder (checkboxes and task databases; archived folders skipped), as on the Today page. |
| `read_database` | A database's columns and rows, keyed by column name. |
| `query` | One read-only SQL `SELECT` over notes (`from: notes`), all checkbox tasks (`from: $tasks`) or a database (`from: <path>`, columns as `[Column Name]`). Same engine as [query blocks](query.md). |
| `related_notes` | Notes closest in meaning to a note (needs semantic search). |

App files are never served: any path with a hidden part (`.hnotes/…`, `.ai-config.json`, folder overview notes like `Projects/.Projects.md`) is refused.

## For developers

- Transport: MCP Streamable HTTP, stateless. `POST /api/v1/mcp` takes one JSON-RPC message and answers with one `application/json` body. No SSE stream (`GET` → 405), no `Mcp-Session-Id`. Notifications get `202`. Batches are refused.
- Methods: `initialize` (protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`; others get the newest), `ping`, `tools/list`, `tools/call`. Capabilities: `tools` only.
- Auth: an API key in `Authorization: Bearer`, with `read` (or `admin`) permission. A session cookie alone is refused (`401`), which also keeps web pages from reaching the endpoint through a logged-in browser. A key without read gets `403`.
- Tool results carry the JSON as `text` content, plus `structuredContent`. Failures (missing note, bad SQL, unknown workspace) come back as tool results with `isError: true`, so the model can correct itself; unknown tools and methods are JSON-RPC errors.
- The tools call the same handlers as the HTTP API (`api/mcp.rs`), so results match the app's.

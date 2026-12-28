# hNotes

A self-hosted notebook for people who make things. Your notes are plain Markdown files in ordinary folders. hNotes adds an editor, tasks, small databases, search and a daily page on top.

![A project note with a callout, a task list and tags](documentation/images/note.png)

## What it does

- **Write** in a visual editor that saves plain `.md` files: tables, task lists, callouts, code, math, Mermaid diagrams, images, and links between notes with backlinks.
- **Plan** from the Today page: today's note, open tasks from every note, active projects and what you're reading.
- **Organise** with folders, tags, attributes, databases (tables and boards), saved queries and a graph of your notes.
- **Pick your layout:** Classic, with a sidebar and themes, or [Notebook](documentation/guides/Notebook%20layout.md), an open book with your folders as colored tabs.
- **Draw** on whiteboards and in handwritten notes, and mark up PDFs.
- **Search** everything by words, the text of PDFs included, or by meaning if you connect a local [Ollama](https://ollama.com).
- **Keep history** in git: commit, compare, restore, and sync with a remote over HTTPS.
- **Connect AI, if you want it**: chat about your notes through Ollama or Anthropic, or let apps like Claude work with them over MCP. It's off until you set it up.
- **Extend** it with sandboxed [plugins](https://github.com/agentnoise/hnotes-plugins), such as calendars, RSS feeds, cut lists and a 3D model viewer, and clip web pages with the browser extension.

![The Today page](documentation/images/today.png)

![The Notebook layout, with a chat answer kept in the margin](documentation/images/notebook.png)

## Install

**On a server**, to use from any device with a browser. You need Docker or Podman:

```sh
mkdir hnotes && cd hnotes
curl -fsSLO https://raw.githubusercontent.com/agentnoise/hNotes/master/deploy/compose.yaml
docker compose up -d        # or: podman compose up -d
```

Open `http://<your server>:8383` and choose a PIN or password straight away: whoever opens a new server first sets it. Make your workspace inside `/home/hnotes/data`, the folder on the mapped volume: anything outside it is [deleted when you update](documentation/install_server.md#keep-your-notes-on-a-mapped-volume). The [server guide](documentation/install_server.md) covers HTTPS, backups, updates, and running under systemd with Podman.

> [!WARNING]
> One PIN or password protects the whole server, and there are no separate accounts. That's fine on a home network. To reach it from outside, choose a long password and use HTTPS, or better, a VPN: see [Security](documentation/install_server.md#security).

**On one computer**, as a desktop app for Linux or Windows: download an installer from [Releases](https://github.com/agentnoise/hNotes/releases). It keeps everything on that computer and doesn't need a server.

| System | File |
|---|---|
| Windows 10 / 11 | `-setup.exe` or `.msi` |
| Debian 12+, Ubuntu 22.04+ | `.deb` |
| Fedora and other RPM systems | `.rpm` |
| Other Linux | `.AppImage` |

The installers are for 64-bit Intel/AMD and aren't code-signed, so Windows may show a SmartScreen warning: choose **More info → Run anyway**.

## Feature guides

How each part works, from daily notes and tasks to databases, plugins and connecting AI apps: **[the guides](documentation/guides/README.md)**.

## Your data

Notes stay as `.md` files that any editor can open. Each database is a `.hnotesdb` file (SQLite) next to your notes. hNotes doesn't send usage data anywhere. It connects to other servers only for things you use: the plugin store when you open it, a git remote, an AI provider, or a plugin that fetches from the web.

## Build it yourself

You need Rust and Node 22.

```sh
cargo run                              # the server, on port 9080
cd frontend && npm ci && npm run dev   # the web app, in a second terminal
```

- [Container images](documentation/container_build.md)
- [Desktop installers](documentation/desktop_build.md)
- [HTTP API](documentation/api.md)
- [Writing a plugin](documentation/plugin_guide.md)

`context.md` is a map of the code. Run `cargo test --all` for the server's tests, and `npx vitest run` in `frontend/` for the web app's.

## Status

hNotes is young and changes often, so keep backups. Bug reports and ideas are welcome in [Issues](https://github.com/agentnoise/hNotes/issues).

## Licence

[MIT](LICENSE)

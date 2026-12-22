# Plugins

Plugins add features to hnotes: slash commands, command-palette commands, new kinds of code blocks, background jobs (such as syncing 3D printer history into a database), and endpoints that other tools can call.

## Plugins don't run code in the app

A plugin can't run its own code inside the hnotes page. What it adds is listed in its manifest, and hnotes does the work:

- **Commands.** A plugin's `/` commands and ⌘/ commands send the open note and any selected text to the plugin's server code. The plugin replies with text for hnotes to insert after the cursor, a short message, or a note to open. It never touches the editor itself.
- **Code blocks.** A plugin can render a code block language, for example a ```` ```cutlist ```` block. Either its server code sends back a picture (HTML or SVG), which hnotes cleans before showing, or the plugin shows its own page inside the note. To make one, type ```` ```cutlist ```` and press Enter, or set any code block's language in the small box in its top-right corner, which suggests the languages your enabled plugins add.
- **File types.** A plugin can open a kind of file, for example the 3D model viewer opens `.stl` and `.3mf` files. While it's enabled in the workspace, those files appear in the file tree; click one and the plugin's page fills the main area, like a PDF (the address is `/files/<path>`). Turn the plugin off and the files drop out of the tree again. A plugin can't take over hnotes' own types (notes, databases, whiteboards, written notes, PDFs).
- **Plugin pages.** A plugin's own page (in a code block, for a file, or on its settings) runs in a locked-down frame. It can't see the rest of hnotes, your cookies or other notes, and can't load or send anything on the web. It can only ask hnotes for things: call the plugin's own server code, read or save the plugin's settings (on the settings page only, and never the secret values), open a note, or show a message. If a plugin page tries to leave its frame, hnotes closes it.
- **Settings forms** are drawn by hnotes from the manifest, including lists, like Moonraker's printers. Each printer has its own name, address and API key.

A plugin built for an older hnotes shows **Needs update** and doesn't run (no commands, code blocks, background jobs or endpoints) until you install an updated version. Its settings, secrets and data are kept for the update.

## Updating a plugin

Install the new version's `.zip` the same way as a new plugin. hnotes replaces the installed version and keeps its settings, secrets and data in every workspace. If the new version is broken or built for another hnotes, the install is refused with the reason, and the installed version stays as it was.

## The plugin store

The **Store** tab in Settings → Plugins lists plugins from hnotes' plugin store. Every plugin there was built from its published source, checked automatically, and read by a person before it was listed. hnotes only lists the store's index if its signature checks out. It installs a plugin only if the download matches the index exactly and the plugin runs on your hnotes version. If the index fails the check, the Store tab says so and lists nothing.

From backend 0.62.0 the store works without any setup. On 0.61 and older, set `HNOTES_REGISTRY_URL` and `HNOTES_REGISTRY_PUBLIC_KEY` on the server, or install plugins from their `.zip` files. hnotes contacts the store only when someone opens the Store tab or installs from it. To turn the store off, set `HNOTES_REGISTRY_URL` to an empty value.

## Install once, use per workspace

A plugin is **installed once** for the whole hnotes server, in Settings → Plugins → Install plugin (pick its `.zip`) or from the **Store** tab.

It is then **enabled and set up separately in each workspace**. The Plugins list always shows the workspace you are in:

- **Enable** / **Disable** turns the plugin on or off for this workspace only.
- The ⚙️ gear opens its settings for this workspace.
- Switching workspace loads the plugins enabled there and unloads the others.

So a printer-sync plugin can write to your Maker workspace and stay off in your Journal workspace.

Where things are kept:

| What | Where |
|---|---|
| The plugin itself | On the server, shared by all workspaces |
| Enabled + settings | In the workspace: `.hnotes/config/plugins.json`, committed with the rest of the workspace if it uses git |
| Secrets (API keys, tokens) | On the server only, encrypted; never in the workspace or git |
| A plugin's own data | In the workspace: `.hnotes/plugins/<id>/` (not in git) |

## Secrets

Settings a plugin marks as secret (API keys, tokens) show as password fields.

- Once saved, the field is empty and says **Saved (type to replace)**. The value is never sent back to the browser.
- Leave it empty to keep the saved value; type a new one to replace it.
- Secrets are per workspace too, so two workspaces can use different keys.
- Removing a plugin deletes its saved secrets.
- In a list setting (such as printers), each item has its own secret. Removing the item deletes its secret when you save.

## Background jobs

A plugin with a schedule (Moonraker sync polls every 60 seconds) runs once per tick **for each workspace that has it enabled**, using that workspace's settings. A disabled workspace is never touched.

## Calling a plugin from outside

Scripts and browser extensions can call a plugin's endpoint with the workspace in the URL (`?workspace=<id>` or `?root=<path>`). The plugin must be enabled in that workspace; otherwise the call is refused with "Plugin is not enabled in this workspace".

## What a plugin is allowed to do

A plugin only gets the permissions it lists, shown before you install it. Even with those, each run is boxed in:

- **Time and size limits.** A plugin gets a fixed amount of work, memory, calls to hnotes, web requests and time per run. A plugin stuck in a loop or waiting on a slow server is stopped instead of slowing hnotes down.
- **Web requests stay where they're allowed.** A plugin without local-network permission can't reach your LAN or hnotes itself, not even through a redirect or a web address that points there.
- **Files and answers are capped at 32 MB**, so a huge file can't swamp the server.
- **Notes a plugin writes are indexed straight away**, like your own: they show up in search, tags, open tasks and related notes without waiting for a restart. (AI chat's edits are indexed the same way.)
- **A plugin's own saved state can't lose updates.** When two runs of a plugin change the same file at once (a scheduled sync and a command, say), plugins built with the current helper library redo their change on the newer contents instead of overwriting each other.
- **Hidden folders and databases are off limits as files.** A plugin can't reach `.hnotes` or `.git`, can change databases only through hnotes' database functions, and can't delete, move or rename anything in your workspace.

## Plugins that react to changes

A plugin with the "subscribe to events" permission hears about changes in the workspaces it's enabled in, whoever made them: you in the app, an AI app over MCP, AI chat, a git pull, or another plugin. Examples: a new note, a saved note, a database row added or changed. It doesn't hear about its own changes, and changes it makes while reacting don't set off more events, so plugins can't trigger each other in a loop.

## Upgrading from before per-workspace plugins

On the first start after the update, each plugin's old global settings move into a workspace:

- If the plugin had a **Workspace folder** setting (Moonraker did), they go to that workspace.
- Otherwise every workspace gets them.

API keys move to the server's secret store. The old files are kept, renamed `*.migrated`.

## Writing a plugin

The plugin author guide is in the repo at `documentation/plugin_guide.md`. It covers the manifest, permissions, settings (secrets and lists), commands, code blocks, plugin pages, schedules, events and limits, for people and AI agents alike. Plugins are written in Rust with the `hnotes-plugin` helper library (`plugin-sdk/` in the repo), or in any language that compiles to WebAssembly, against host interface 1. Working examples: the five default plugins (Rust) in the [plugin repo](https://github.com/agentnoise/hnotes-plugins), and `test-plugin/` in the hnotes repo (hand-written, uses every part).

# Workspaces

A workspace is a folder that hnotes works in. Everything in it is an ordinary file: notes are Markdown, and you can open or copy them without hnotes.

Use more than one to keep things apart, such as work and home. Each has its own notes, tags, search, trash and settings.

## Create one

The first time you open hnotes, it asks you to choose a folder. To add another later, click the workspace name at the top of the file tree and choose **Create workspace**.

1. Give it a name.
2. Choose the folder. **Browse...** can also make a new one.
3. Leave **Start with folders** ticked if you want a ready-made layout (see below).
4. Click **Create**, then click the new workspace in the list to switch to it.

If hnotes runs on a server, the folder is on the server, not on the device you're using. With Docker or Podman, only folders you've shared with the container are there.

A workspace can't be inside another one.

## Use notes you already have

Choose the folder they're in, for example an Obsidian vault. Your files stay where they are, and no folders are added.

## The ready-made layout

In an empty folder, **Start with folders** adds:

| Folder | For |
|---|---|
| Inbox | Quick notes to sort later |
| Projects | A folder per project, under Active or Archived |
| Journal | Your [Daily notes](Daily%20notes.md) |
| Learning | Reading and study notes |

[Today](Today.md) is set up to use them. If the folder already has something in it, nothing is added and hnotes tells you.

## Switch between them

Click the workspace name at the top of the file tree and pick another. hnotes opens the last one you used. See [Workspace switcher shortcuts](Workspace%20switcher%20shortcuts.md).

## Rename or remove one

Go to **Settings → Workspaces**.

- The pencil changes its name or its folder. Changing the folder doesn't move any files.
- The bin removes it from hnotes. **Your files aren't deleted**, and you can add the folder again later.

## Where settings are kept

Most settings belong to the workspace and are saved in its hidden `.hnotes/config` folder: AI prompts, editor and Today settings, pinned notes, and whiteboard pens. They travel with the folder, and with git if you use it.

A few things stay on each device, such as panel sizes.

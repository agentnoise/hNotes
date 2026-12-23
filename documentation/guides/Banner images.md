# Banner images

A banner is a wide picture across the top of a note.

## Add one

Click **Banner** in the toolbar above the note. (It's only there while the note has no banner.) Then do one of these:

- **Upload** a picture from your computer.
- **Browse** the pictures already in this workspace.
- Paste a picture, or drop one onto the window.
- Type the path of a picture in the workspace.

An uploaded, pasted or dropped picture is used right away. For the others, check the preview and click **Set**.

You can use JPEG, PNG, GIF, WebP and SVG pictures, up to 10 MB each.

## Change or remove it

Click the banner. Pick another picture, or click **Remove banner**. Removing it doesn't delete the picture.

If a banner doesn't show, its picture has probably been moved or deleted.

## In the file

Uploaded pictures are saved in the workspace, in the hidden folder `.assets/images`. The note's file holds the path, starting from the workspace's main folder:

```yaml
---
banner: .assets/images/lamp.jpg
---
```

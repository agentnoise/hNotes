# Banner images

A banner is a wide picture across the top of a note.

## Add one

Click **Banner** in the toolbar above the note. (It's only there while the note has no banner.) In the [Notebook layout](Notebook%20layout.md), click the picture button at the top of the page. Then do one of these:

- **Upload** a picture from your computer.
- **Browse** the pictures already in this workspace.
- Choose an **Artwork**: 100 pictures come with hnotes, from paintings, prints and patterns to maps and photos from space. The one you set is copied into your workspace.
- Paste a picture, or drop one onto the window.
- Type the path of a picture in the workspace.

An uploaded, pasted or dropped picture is used right away. For the others, check the preview and click **Set**.

You can use JPEG, PNG, GIF, WebP and SVG pictures, up to 10 MB each.

## A random picture on every new note

Go to **Settings → Editor → Picture on new notes** and choose where the pictures come from:

- **Artwork**: one of the pictures that come with hnotes.
- **My images**: an image you added to this workspace. That includes images you put inside notes, such as screenshots.
- **Both**: any of them.

Daily notes and notes made from a template get one too, unless the template has its own banner. Notes you already have stay as they are.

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

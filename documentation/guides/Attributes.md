# Attributes

Attributes are small facts about a note, such as `status: draft` or `author: Ursula`. [Query blocks](Query%20blocks.md) can list notes by them.

## Add or change them

Click **Attributes** under the note's title.

- **Add:** fill in the empty key and value boxes, then press Enter or **+**.
- **Change:** edit the value and press Enter.
- **Remove:** click the × next to it, or clear its value.

Press Esc to close the list.

You can also type `/attributes` in the note to edit them all in one window and save them together. That window shows the note's tags as well, separated by commas.

Tags and the banner image have their own controls: see [Tags](Tags.md) and [Banner images](Banner%20images.md).

## Fill them in automatically

**Settings → Editor → Auto attributes** adds attributes and tags to new notes by folder or by name. For example, every new note in `Recipes` can start with `type: recipe`.

## In the file

Attributes are saved at the top of the note's Markdown file, so other apps can read them:

```yaml
---
status: draft
author: Ursula
tags: [reading, fiction]
---
```

An attribute with no value isn't shown in hnotes.

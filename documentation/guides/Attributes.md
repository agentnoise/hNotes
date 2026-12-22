# Attributes Modal — Goal 19

**Version**: v0.10.3
**Date**: 2026-04-29

## Overview

The Attributes Modal provides a user interface for inspecting and editing YAML frontmatter key-value pairs for the current note. It displays all parsed frontmatter entries in editable fields and allows adding new keys and removing existing ones. Changes are committed to the note content on Save.

## Component

### AttributesModal.svelte

A modal component that edits frontmatter key-value pairs.

**Props:**

| Prop | Type | Description |
|------|------|-------------|
| `isOpen` | `boolean` | Whether the modal is open |
| `onClose` | `() => void` | Callback to close the modal |

**Key behaviors:**
- On open, parses the current editor content via `parseFrontmatter()` and populates an editable entries list.
- Each entry has a stable unique `id` (auto-incremented) used as the Svelte `{#each}` key, ensuring correct DOM reconciliation on additions and removals.
- The `tags` key renders as a read-only label with a comma-separated text input (editing tags in the TagsEditor is the intended workflow, but the modal allows comma-separated editing for convenience).
- The `banner` key renders as a read-only display showing the current value, with a hint to use the BannerImagePicker to change it. The banner value cannot be edited through this modal.
- Duplicate key names are prevented: the "+" add button is disabled when the new key name matches an existing entry, and an inline error message is displayed.
- The Save button is disabled when there are entries with empty key names or duplicate keys.
- Frontmatter keys with empty values (e.g., `author:` with no value) are not displayed, since `parseFrontmatter()` skips them. A note in the empty-state area documents this limitation.
- On save, removed keys are deleted via `removeFrontmatterKey()`, new/modified keys are set via `setFrontmatterKey()`, and the `tags` value uses `setTagsInFrontmatter()`. The `banner` key is skipped during save.
- All entry mutations use array-replacement patterns (`entries = entries.map(...)`) rather than direct index mutation, ensuring reliable Svelte 5 reactivity.

**Accessibility:**
- All inputs have `aria-label` attributes (e.g., `aria-label="banner value"`, `aria-label="New key"`).
- The modal uses `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby` via the base `Modal.svelte`.

## Store

### attributesModal.svelte.ts

Manages the open/close state for the Attributes Modal.

**Exports:**

| Function | Description |
|----------|-------------|
| `getIsOpen()` | Returns whether the modal is open |
| `openAttributesModal()` | Opens the attributes modal |
| `closeAttributesModal()` | Closes the attributes modal |
| `resetStore()` | Resets store state (for testing) |

## Entry Points

The Attributes Modal can be opened from three locations:

1. **Toolbar button**: The "📋 Attributes" button in `EditorToolbar.svelte` calls `openAttributesModal()`.
2. **Slash command**: Typing `/attributes` in the editor triggers the slash command, which deletes the trigger text and calls `openAttributesModal()`.
3. **Context menu**: The "Attributes" context menu item on file tree nodes in `FileTreeNode.svelte` calls `openAttributesModal()`.

## Frontmatter Round-Trip Behavior

When the modal saves changes:

1. All keys marked for removal are deleted from the frontmatter (or if no keys remain, the entire frontmatter block is removed).
2. New and modified key-value pairs are written via `setFrontmatterKey()`.
3. The `tags` value is parsed: if it starts with `[`, it's saved as-is; otherwise, comma-separated values are converted to a YAML inline array via `setTagsInFrontmatter()`.
4. The `banner` key is explicitly skipped — banner changes must go through the `BannerImagePicker` modal.
5. Entries with empty values are removed from the frontmatter (the key is deleted).
6. The updated content is pushed to the editor via `setEditorContent()`.

## Known Limitations

1. **Keys with empty values are not displayed**: `parseFrontmatter()` skips keys with no value. A note like `author:` with no value will not appear in the modal. This is documented in the empty-state message.
2. **Banner key is read-only**: The banner frontmatter value cannot be edited through this modal. Use the BannerImagePicker instead.
3. **Tag editing is a simplified input**: Tags can be edited as comma-separated text in the modal, but the full-featured tag editor (TagsEditor) provides a better UX with badge-style editing.

## Tests

`attributesModal.test.ts` — 6 tests covering store state management (open, close, reset, idempotent operations).

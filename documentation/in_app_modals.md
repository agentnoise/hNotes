# In-App Modals — Goal 15

**Version**: v0.7.13
**Date**: 2026-04-18

## Overview

Goal 15 replaces all system dialogs (`window.confirm()`, `window.alert()`, `window.prompt()`) with custom in-app modal components, and changes the note/folder creation flow from auto-naming + rename to modal-based naming.

## Components

### Modal.svelte
Base reusable modal component with:
- Overlay backdrop (click to dismiss)
- Focus trap (Tab cycles within modal)
- Escape key closes modal
- ARIA attributes: `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby`
- Slot for content via Svelte 5 Snippet children
- CSS custom properties for theming
- Svelte transitions (fade in/out)

### ConfirmModal.svelte
Confirmation dialog replacing `window.confirm()`:
- Props: `isOpen`, `title`, `message`, `onConfirm`, `onCancel`
- Buttons: "Cancel" and "Confirm" (or custom labels)
- `destructive` variant for dangerous actions (red confirm button)

### PromptModal.svelte
Text input dialog replacing `window.prompt()`:
- Props: `isOpen`, `title`, `message`, `defaultValue`, `onSubmit`, `onCancel`
- Text input with submit on Enter
- Text pre-selected for easy replacement

### AlertModal.svelte
Alert dialog replacing `window.alert()`:
- Props: `isOpen`, `title`, `message`, `onClose`
- Single "OK" button

### CreateItemModal.svelte
Note/folder creation dialog with custom name:
- Props: `isOpen`, `type: 'note' | 'folder'`, `parentPath: string | null`, `onCreate`, `onCancel`
- Pre-fills default name: "Untitled.md" for notes, "New Folder" for folders
- Text is pre-selected so typing immediately replaces the default
- File extension (.md) is automatically appended for notes if not typed
- Cancel means no item is created

### AttributesModal.svelte
Frontmatter key-value pair editor:
- Props: `isOpen`, `onClose`
- Displays all parsed frontmatter entries in editable fields
- The `tags` key renders as a read-only label with comma-separated editing
- The `banner` key renders as read-only with a hint to use the BannerImagePicker
- Supports adding new keys (with duplicate prevention) and removing existing ones
- Opened via toolbar button, `/attributes` slash command, or context menu

## System Dialog Replacements

| File | Before | After |
|------|--------|-------|
| `NoteViewer.svelte` | `window.confirm()` for wikilink creation | `ConfirmModal` with title "Create Note?" |
| `NoteEditor.svelte` | `window.confirm()` for wikilink creation | `ConfirmModal` with title "Create Note?" |
| `FileTreeNode.svelte` | `confirm()` for delete | `ConfirmModal` with `destructive={true}` |
| `TrashView.svelte` | Inline confirm dialog + custom CSS | `ConfirmModal` with `destructive={true}`, removed inline CSS |

## Creation Flow Change

**Before**: Clicking "New Note" immediately creates "Untitled.md" requiring manual rename.
**After**: Clicking "New Note" opens `CreateItemModal` with "Untitled.md" pre-selected — type custom name or cancel (no auto-creation).

## Accessibility

- All modals use `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby`
- Focus trap cycles Tab through focusable elements
- Escape key closes modals
- Focus returns to trigger element on close

## Theming

All modals use CSS custom properties and support light/dark themes:
- `--color-surface` for modal background
- `--color-text` for text color
- `--color-border` for borders
- `--color-primary` for primary actions
- `--color-danger` for destructive actions
- `--color-hover` for hover states

## Tests

`Modal.test.ts` — 32 tests covering:
- Focus trap selector logic
- Keyboard handling
- Overlay clicks
- ConfirmModal/PromptModal/AlertModal callbacks
- CreateItemModal .md extension logic
- Integration patterns for wikilink creation, delete confirmation, item creation, and empty trash flows

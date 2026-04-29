# Slash Commands — Goal 6 Implementation

**Version**: 0.5.4
**Date**: 2026-04-15
**Status**: Complete — all acceptance criteria met

## Overview

Implements Goal 6: Slash Commands for the hnotes WYSIWYG markdown editor. Typing `/` at the start of a line or after whitespace opens a floating menu with formatting commands. Commands filter as the user types, and selecting a command inserts the formatting at the cursor position.

## Architecture

### Component Structure

```
slashCommandItems.ts (pure TS — command definitions + filtering)
    ↓
slashCommandExtension.ts (pure TS — TipTap extension using @tiptap/suggestion)
    ↓ (renderer injection via setSlashCommandRenderer)
NoteEditor.svelte (Svelte — wires renderer to store)
    ↓
slashMenu.svelte.ts (Svelte 5 store — reactive bridge)
    ↓
SlashMenu.svelte (Svelte — floating menu UI)
```

### Key Design Decisions

1. **Renderer Injection Pattern**: `slashCommandExtension.ts` is pure TypeScript (no Svelte deps) per project conventions. The Svelte-aware render callbacks are injected from `NoteEditor.svelte` via `setSlashCommandRenderer()`, bridging the ProseMirror suggestion plugin with the Svelte reactive store.

2. **@tiptap/suggestion**: Uses TipTap's official suggestion extension for trigger detection, decoration rendering, and keyboard event interception. This is the standard approach used by Notion-like editors.

3. **No tippy.js for positioning**: The menu is positioned using `getBoundingClientRect()` on the decoration node (the `/` trigger span), with `position: fixed` CSS. This avoids an additional dependency for the common case.

4. **TaskList + Table extensions**: Added `@tiptap/extension-task-list`, `@tiptap/extension-task-item`, and the `@tiptap/extension-table` suite to support the Task List and Table slash commands.

## Files Created/Modified

### New Files

| File | Purpose |
|------|---------|
| `src/utils/slashCommandItems.ts` | 13 command definitions with label, description, icon, id, action; `filterSlashCommands()` |
| `src/utils/slashCommandExtension.ts` | TipTap extension using `@tiptap/suggestion`; renderer injection API |
| `src/stores/slashMenu.svelte.ts` | Svelte 5 reactive store: open/close, items, selected index, keyboard nav, execute |
| `src/components/SlashMenu.svelte` | Floating menu UI with items, keyboard nav highlight, click-to-execute, click-outside dismiss |
| `src/types/tippy.js.d.ts` | Type declarations for tippy.js (dependency of @tiptap/suggestion) |

### New Test Files

| File | Tests |
|------|-------|
| `src/utils/slashCommand.probe.test.ts` | 9 tests — verifies @tiptap/suggestion, TaskList, Table, tippy.js work with TipTap v3.22.3 |
| `src/utils/slashCommandItems.test.ts` | 17 tests — command list integrity, filtering logic |
| `src/utils/slashCommandExtension.test.ts` | 8 tests — renderer injection, extension creation, noop mode |
| `src/stores/slashMenu.test.ts` | 23 tests — store state, open/close, keyboard nav, execute, reset |
| `src/components/SlashMenu.test.ts` | 11 tests — integration flow (trigger → filter → navigate → execute → dismiss) |

### Modified Files

| File | Change |
|------|--------|
| `src/utils/editorConfig.ts` | Added TaskList, TaskItem, Table, TableRow, TableCell, TableHeader, SlashCommandExtension |
| `src/components/NoteEditor.svelte` | Added SlashMenu component, wired slash command renderer in onMount with cleanup |
| `src/utils/editorConfig.test.ts` | Added tests for TaskList, Table, and SlashCommand extensions |

## Commands Implemented

| Command | ID | Editor Action |
|---------|-----|---------------|
| Heading 1 | heading1 | `setHeading({ level: 1 })` |
| Heading 2 | heading2 | `setHeading({ level: 2 })` |
| Heading 3 | heading3 | `setHeading({ level: 3 })` |
| Bold | bold | `toggleBold()` |
| Italic | italic | `toggleItalic()` |
| Bullet List | bulletList | `toggleBulletList()` |
| Numbered List | numberedList | `toggleOrderedList()` |
| Task List | taskList | `toggleTaskList()` |
| Code Block | codeBlock | `toggleCodeBlock()` |
| Blockquote | blockquote | `toggleBlockquote()` |
| Horizontal Rule | horizontalRule | `setHorizontalRule()` |
| Table | table | `insertTable({ rows: 3, cols: 3, withHeaderRow: true })` |
| Date | date | `insertContent(today's date)` |
| Tags | tags | `deleteRange()` → `openTagsEditor()` |
| Attributes | attributes | `deleteRange()` → `openAttributesModal()` |

## User Interactions

- **Open**: Type `/` at line start or after whitespace
- **Filter**: Continue typing after `/` (e.g., `/hea` shows Heading 1/2/3)
- **Navigate**: Arrow Up/Down to select, wraps around
- **Execute**: Enter key or click to apply formatting
- **Dismiss**: Escape, click outside, or delete the `/` trigger

## Dependencies Added

| Package | Version | Purpose |
|---------|---------|---------|
| `@tiptap/suggestion` | ^3.22.3 | Slash trigger detection and suggestion plugin |
| `tippy.js` | ^6.3.7 | Popper.js-based positioning (used by @tiptap/suggestion internals) |
| `@tiptap/extension-task-list` | ^3.22.3 | Task list node extension |
| `@tiptap/extension-task-item` | ^3.22.3 | Task item node with checkbox |
| `@tiptap/extension-table` | ^3.22.3 | Table node + re-exports TableRow/TableCell/TableHeader |
| `@tiptap/extension-table-row` | ^3.22.3 | Table row node |
| `@tiptap/extension-table-cell` | ^3.22.3 | Table cell node |
| `@tiptap/extension-table-header` | ^3.22.3 | Table header cell node |

## Test Results

All 316 tests pass across 15 test files:

- 5 new test files (68 new tests)
- 2 modified test files (4 new tests added)
- 10 pre-existing test files (all still passing)

## Known Limitations (Non-blocking)

1. **No scroll-into-view**: When the menu overflows `max-height: 320px` and the user navigates with arrow keys, the selected item may scroll out of view. Mitigation: the menu is scrollable via mouse/touchpad.
2. **Viewport-relative positioning**: `position: fixed` with `getBoundingClientRect()` works for most cases, but if the editor content scrolls independently of the page, the menu won't track the trigger position on scroll.
3. **Hardcoded 'en-US' locale**: The Date command uses `toLocaleDateString('en-US')` instead of `navigator.language`.
4. **Module-level singleton renderer**: Not multi-instance safe (acceptable for single-editor use case).

## Acceptance Criteria Verification

| Criterion | Status |
|-----------|--------|
| `/` opens a menu with at least 5 formatting options | ✅ 13 commands available |
| Typing after `/` filters the command list | ✅ Case-insensitive filter on label + description |
| Selecting a command inserts the correct markdown formatting | ✅ Each command's action calls the correct TipTap chain method |
| Menu dismisses on Escape or outside click | ✅ Escape → closeMenu(), click outside → onExit → closeMenu() |

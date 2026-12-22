# Wikilinks & Backlinks Feature Documentation

**Version**: v0.7.0 (frontend, initially — updated through v0.7.54)
**Goal**: Frontend Goal 7
**Status**: Implemented

## Overview

The wikilinks and backlinks feature enables inter-note linking using `[[wikilink]]` syntax, providing a knowledge-graph-like navigation experience. Wikilinks render as clickable links in view mode, offer autocomplete in edit mode, and support creation of non-existent target notes.

## Architecture

### New Files

| File | Purpose |
|------|----------|
| `src/utils/wikilinkResolver.ts` | Pure TS utility — resolves wikilink targets to file paths, extracts wikilinks from content, filters note names |
| `src/utils/wikilinkExtension.ts` | TipTap extension — `[[` autocomplete trigger using `@tiptap/suggestion` |
| `src/stores/wikilinkMenu.svelte.ts` | Svelte 5 store — reactive bridge between TipTap extension and WikilinkMenu component |
| `src/stores/backlinks.svelte.ts` | Svelte 5 store — backlink scanning and indexing |
| `src/components/WikilinkMenu.svelte` | Floating dropdown component for `[[` autocomplete |
| `src/components/BacklinksPanel.svelte` | Panel showing incoming links to current note |

### Modified Files

| File | Changes |
|------|----------|
| `src/utils/markdown.ts` | Added custom Marked tokenizer for `[[wikilink]]` syntax rendering |
| `src/utils/editorConfig.ts` | Added WikilinkExtension to editor extensions |
| `src/components/NoteViewer.svelte` | Added wikilink click handler, BacklinksPanel, wikilink CSS styling |
| `src/components/NoteEditor.svelte` | Added WikilinkMenu, wikilink renderer/items callback setup |

## Feature Details

### 1. Wikilink Rendering (View Mode)

The `markdown.ts` utility includes a custom Marked inline extension that:
- Detects `[[target]]` syntax using a tokenizer regex
- Renders as `<a class="wikilink" data-wikilink="target" href="#/notes/target">target</a>`
- Passes through DOMPurify with `data-wikilink` attribute allowlisted
- Styled with purple/violet color and dashed underline (distinct from regular blue links)

### 2. Wikilink Click Navigation

In `NoteViewer.svelte`, the `handleWikilinkClick` function:
- Delegates click events on `[data-wikilink]` elements
- Resolves target name to file path using `resolveWikilink()` against the file tree
- If target exists: navigates via `navigateToPath()`
- If target doesn't exist: prompts user with `confirm()` dialog to create it
- On creation confirmation: calls `createNewNote()` and navigates to the new note

### 3. Wikilink Resolution Strategy

The `wikilinkResolver.ts` utility uses a multi-strategy resolution:
1. **Exact match**: Target name matches a note name (without .md) exactly
2. **Case-insensitive match**: Falls back to case-insensitive name matching
3. **Path-prefixed match**: If target contains `/`, matches folder + note name
4. **No match**: Returns non-existent resolution with suggested path for creation

### 4. Editor Autocomplete (Edit Mode)

The `wikilinkExtension.ts` TipTap extension:
- Uses `@tiptap/suggestion` with `char: '['` and `allowedPrefixes: ['[']` to trigger on `[[`
- Items callback searches all note names from the file tree
- On selection, deletes the `[[query` range and inserts `[[name]]`
- Renderer pattern matches the slash command extension (bridge between pure TS and Svelte)

The `WikilinkMenu.svelte` component:
- Positioned below the `[[` trigger using decoration node bounding rect
- Keyboard navigation (ArrowUp/Down, Enter, Escape)
- Mouse hover selection
- Click-outside dismiss
- Shows note name and path for each item

### 5. Backlinks Panel

The `backlinks.svelte.ts` store:
- Scans all notes in the tree (excluding self) for wikilinks referencing the current note
- Uses `extractWikilinks()` to find `[[target]]` syntax in note content
- Matches wikilink targets against the current note name (case-insensitive)
- Uses `Promise.allSettled()` for graceful error handling (skips notes that fail to load)
- Automatically triggered via `$effect()` in NoteViewer when note path changes

The `BacklinksPanel.svelte` component:
- Displays at the bottom of the note viewer
- Shows list of notes containing `[[current-note-name]]`
- Each backlink is clickable, navigating to the linking note
- Shows scanning state, error state, and empty state

## API Usage

### Wikilink Resolver

```typescript
import { resolveWikilink, extractWikilinks, getAllNoteNames, filterNoteNames } from '@utils/wikilinkResolver';

// Resolve a wikilink target
const resolution = resolveWikilink('My Note', tree);
// resolution: { path: 'folder/My Note.md', exists: true }

// Extract wikilinks from content
const targets = extractWikilinks('Hello [[World]] and [[Other Note]]');
// targets: ['World', 'Other Note']

// Get all note names for autocomplete
const names = getAllNoteNames(tree);
// names: [{ name: 'Index', path: 'Index.md' }, ...]

// Filter note names by query
const filtered = filterNoteNames(names, 'read');
```

### Wikilink Extension Setup

```typescript
import { setWikilinkRenderer, setWikilinkItemsCallback } from '@utils/wikilinkExtension';

// Set renderer (typically in NoteEditor.svelte onMount)
setWikilinkRenderer({
  onStart: (props) => openMenu(props.items, props.command, props.decorationNode),
  onUpdate: (props) => updateItems(props.items),
  onKeyDown: ({ event }) => { /* handle ArrowUp/Down/Enter/Escape */ },
  onExit: () => closeMenu(),
});

// Set items callback for note search
setWikilinkItemsCallback((query) => {
  const tree = getTree();
  return filterNoteNames(getAllNoteNames(tree), query);
});
```

## Test Coverage

| Test File | Tests | Coverage |
|----------|-------|----------|
| `wikilinkResolver.test.ts` | 32 | Name extraction, resolution, note name collection, filtering, wikilink extraction |
| `markdown.test.ts` | 7 (new) | Wikilink rendering, data-wikilink attribute, multiple wikilinks, path separators |
| `wikilinkExtension.test.ts` | 7 | Plugin key, renderer set/get/reset, items callback set/get/reset |
| `wikilinkMenu.test.ts` | 16 | Open/close, navigation, selection, execution, index bounds |
| `backlinks.test.ts` | 6 | Initial state, clear, reset |
| `editorConfig.test.ts` | 1 (new) | WikilinkExtension present in extensions |

**Total new tests**: 74 (439 total passing)

## CSS Styling

Wikilinks are styled with a purple/violet theme distinct from regular blue links:

```css
.prose a.wikilink {
  color: #7c3aed;
  text-decoration: none;
  border-bottom: 1px dashed #7c3aed;
  cursor: pointer;
}

.prose a.wikilink:hover {
  color: #5b21b6;
  border-bottom-style: solid;
  background: #f5f3ff;
  border-radius: 2px;
}
```

## Acceptance Criteria Status

- ✅ `[[wikilink]]` syntax renders as a clickable link in view mode
- ✅ Clicking a wikilink navigates to the target note
- ✅ Non-existent wikilink targets prompt for creation
- ✅ Backlinks panel shows incoming links to the current note
- ✅ Editor autocomplete dropdown when typing `[[`

## Known Limitations

1. **Backlink scan performance**: Phase 1 implementation scans all notes via API. Phase 2 will add a dedicated search index for better performance with large note collections.
2. **Wikilink autocomplete trigger**: Uses single `[` char with `allowedPrefixes: ['[']`. The first `[` in regular markdown links could theoretically trigger a false activation, but this is mitigated by the prefix check.
3. **No wikilink renaming**: If a note is renamed, existing wikilinks referencing the old name will break. This is a Phase 2+ feature.
4. **No broken wikilink indicator**: Non-existent wikilink targets don't have a distinct visual indicator in view mode. This could be added as a future enhancement.

## Changelog

### v0.10.9 — Keyboard navigation fix (Bug 12)

Arrow key navigation (ArrowUp/ArrowDown) and Enter key in the wikilink autocomplete menu did not work because TipTap's cursor-movement keymap consumed the events before the Suggestion plugin could process them. Fixed by adding document-level capture-phase keydown listeners in `NoteEditor.svelte` that intercept these events before they reach ProseMirror. See [Slash commands](Slash%20commands.md) for full details.

---
*Last updated: 2026-04-29. Wikilink/backlinks system stable through v0.10.9.*

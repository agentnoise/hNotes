# Wikilink Bug Fixes — Consolidated History

This document consolidates all wikilink-related bug fixes from the development cycle.

---

## v0.7.2 — Autocomplete Re-trigger Fix

**Bug**: After inserting `[[name]]`, the autocomplete re-triggered showing "No matching notes".

**Fix**: Added `allow()` callback to reject queries containing `]]` (indicates complete wikilink). Updated `markdown.ts` `start()` to skip past complete `[[...]]` wikilinks.

---

## v0.7.3 — P1 Blocker Fixes

**Bug 1 (P1-001)**: Single `[` key consumed by suggestion plugin, preventing regular markdown links.

**Fix**: Changed trigger from `char: '['` with `allowedPrefixes: ['[']` to `char: '[['` with `allowedPrefixes: [' ']`.

**Bug 2 (P1-002)**: tiptap-markdown round-trip escaped `[[` as `\[\[`.

**Fix**: Added `WikilinkMark` to editor extensions; command inserts text with mark applied instead of plain `[[name]]`.

---

## v0.7.4 — Trigger Fix (Final)

**Bug**: `char: '[['` caused IME/keyboard issues deleting the second bracket.

**Fix**: Reverted to `char: '['` with `allowedPrefixes: null` and `allow()` callback using `isPrecedingCharOpenBracket()` to verify `[[` trigger. Updated `markdown.ts` `start()` with skip-past-complete-wikilinks logic.

---

## v0.7.5 — Navigation URL Fix

**Bug**: Wikilinks used hash routing (`#/notes/...`) ignored by History API router.

**Fix**: Changed `wikilinkMark.ts` href from `#/notes/` to `/notes/`. NoteEditor click handler restructured to always `preventDefault()` then navigate on Ctrl/Cmd+Click.

---

## v0.7.6 — Two Navigation Fixes

**Bug 1**: Viewer wikilink renderer still used hash URL (`#/notes/...`) — missed in v0.7.5.

**Fix**: Updated `markdown.ts` renderer href from `#/notes/` to `/notes/`.

**Bug 2**: Editor required Ctrl+Click to navigate (viewer used single-click).

**Fix**: Removed Ctrl/Cmd modifier requirement in `NoteEditor.svelte`. Single click now navigates.

---

## v0.7.7 — Navigation State Fix

**Bug**: Clicking wikilink updated URL but didn't load the target note.

**Root Cause**: Handlers called `navigateToPath()` instead of `setSelectedPath()`, so App.svelte's `$effect` never fired to load the note.

**Fix**: Changed both `NoteEditor.svelte` and `NoteViewer.svelte` handlers to call `setSelectedPath(resolution.path)`.

---

## v0.7.8 — Effect Chain Fix

**Bug**: Wikilinks still not navigating reliably after v0.7.7.

**Root Cause**: NoteEditor's `$effect` #3 used `$derived` wrappers over cross-module store getters which didn't propagate async `$state` changes reliably. Also, `editor` variable was only read inside `untrack()` so not tracked as a dependency.

**Fix**: Track `hasEditor = !!editor` outside `untrack()` as a dependency. Use direct store getter calls instead of `$derived` wrappers.

---

## v0.7.31 — Path Encoding Fix (P2-015)

**Bug**: `encodeURIComponent('folder/note')` produced `'folder%2Fnote'`, breaking path-based wikilinks.

**Fix**: Added `encodeWikilinkPath()` that encodes each path segment separately, preserving `/` separators.

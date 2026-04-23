# Tagging System — Frontend Implementation

**Version**: 0.7.15  
**Last Updated**: 2026-04-20

## Overview

The frontend tagging system provides tag display, navigation, and a tag panel for the hnotes application. Tags are extracted from markdown content by the backend using `#tag` syntax and served via the Tag API.

## Component Architecture

```
App.svelte
├── FileTree.svelte
├── TagsPanel.svelte      (NEW - sidebar tag browser)
└── NoteEditor.svelte
    └── NoteViewer.svelte
        └── tag badge rendering in markdown
        └── tag click handler (event delegation)
```

### New Files

| File | Purpose |
|------|----------|
| `src/stores/tags.svelte.ts` | Tag state management (Svelte 5 runes) |
| `src/components/TagsPanel.svelte` | Sidebar tag panel UI |
| `src/stores/tags.test.ts` | Tag store unit tests (18 tests) |

### Modified Files

| File | Changes |
|------|----------|
| `src/types/index.ts` | Added `TagCount` and `TagNote` interfaces |
| `src/api/client.ts` | Added `getTags()` and `getTagNotes()` API functions |
| `src/utils/markdown.ts` | Added `#tag` tokenizer extension + DOMPurify config |
| `src/components/NoteViewer.svelte` | Tag click handler + tag badge CSS |
| `src/stores/fileTree.svelte.ts` | `refreshTags()` calls after CRUD operations |
| `src/stores/noteEditor.svelte.ts` | `refreshTags()` call after save |
| `src/stores/trash.svelte.ts` | `refreshTags()` call after restore |
| `src/App.svelte` | Integrated TagsPanel in sidebar |
| `src/utils/markdown.test.ts` | Added tag rendering tests (12 tests) |

## Store API — `tags.svelte.ts`

### State

| Function | Returns | Description |
|----------|---------|-------------|
| `getTagsList()` | `TagCount[]` | All tags with note counts |
| `getSelectedTag()` | `string \| null` | Currently selected tag |
| `getTagNotesList()` | `TagNote[]` | Notes for the selected tag |
| `isTagsLoading()` | `boolean` | Loading state |
| `getTagsError()` | `string \| null` | Error message |

### Actions

| Function | Description |
|----------|------------|
| `fetchTags()` | Load all tags from backend API |
| `selectTag(tag)` | Select a tag and load its notes |
| `clearTagSelection()` | Deselect tag and clear notes |
| `refreshTags()` | Background refresh (no error state update) |
| `resetStore()` | Reset for test isolation |

## Tag Rendering Rules

Tags in markdown content are rendered as clickable badges using a custom Marked inline extension.

### What IS a tag
- `#` followed by `[a-zA-Z0-9_-]+` characters
- NOT preceded by a word character (lookbehind `(?<!\w)`)
- `#tag` at start of line IS a tag (only `# ` with space is a heading)
- Trailing punctuation is stripped: `#tag.` → tag is `tag`

### What is NOT a tag
- `# Heading` — space after `#` means heading
- `## heading` — heading marker
- `#mytag` inside heading text (e.g., `# Title #mytag`) — excluded via `walkTokens` hook to match backend extraction rules
- `C#` — hash inside a word
- Tags inside fenced code blocks (Marked processes code blocks first)
- Tags inside inline code
- Tags in YAML frontmatter (frontmatter is stripped before rendering to match backend exclusion)

### Frontend/Backend Alignment

The frontend tag rendering must match the backend extraction rules exactly to avoid broken UX where a user clicks a visible tag badge but the current note doesn't appear in results.

| Context | Backend | Frontend |
|---------|---------|----------|
| Body text `#tag` | Extracted | Rendered as badge |
| Heading marker `# ` | Not a tag | Not a tag (heading) |
| Tag in heading text `# Title #tag` | Entire heading line skipped | Tag token removed via `walkTokens` |
| Code block `\`\`\` #tag \`\`\`` | Excluded | Not tokenized (Marked handles) |
| Inline code `` `#tag` `` | Excluded | Not tokenized (Marked handles) |
| Frontmatter `---` block | Excluded | Frontmatter stripped before parsing |

### Rendered HTML

```html
<a class="tag-badge" href="/notes?tag=tagname" data-tag="tagname">#tagname</a>
```

DOMPurify allows `data-tag` attribute and `tag-badge` class through.


## Navigation Flow

1. **From TagsPanel**: Click tag → `selectTag(tag)` → shows notes list → click note → `setSelectedPath(path)`
2. **From NoteViewer**: Click tag badge in rendered markdown → `selectTag(tag)` → TagsPanel shows tag selected with notes
3. **From both**: Click × button → `clearTagSelection()`

## Auto-Refresh

`refreshTags()` is called after:
- Creating a note (`fileTree.svelte.ts`)
- Creating a folder (`fileTree.svelte.ts`)
- Deleting a note/folder (`fileTree.svelte.ts`)
- Moving/renaming a note/folder (`fileTree.svelte.ts`)
- Saving a note (`noteEditor.svelte.ts`)
- Restoring from trash (`trash.svelte.ts`)

`refreshTags()` is a background refresh that does not update the error state, avoiding unnecessary UI disruption.

## TagsPanel Component

- Displays all tags as clickable badges with note counts
- Selected tag is highlighted with primary color
- Shows notes for selected tag in a list below
- Each note is clickable and navigates to that note
- × button clears the selection
- Empty state when no tags exist
- Loading state while fetching
- Uses CSS custom properties for theming: `--color-primary`, `--color-surface`, `--color-border`, etc.

## Test Coverage

- **tags.test.ts**: 19 tests covering initial state, fetchTags, selectTag (including race condition handling), clearTagSelection, refreshTags, resetStore
- **markdown.test.ts**: 20 tag rendering tests covering basic tags, multiple tags, headings exclusion, heading text tag exclusion (P1-001), code blocks, C# exclusion, hyphens/underscores, numbers, punctuation, wikilink coexistence, frontmatter exclusion (P2-002), and frontmatter-only-stripping-at-start
- **Total new tests**: 38 (19 tags store + 20 markdown tag tests, up from 30)
- **Total test count**: 630 (up from 590)

## Changelog

### v0.7.15 (2026-04-20)

**P1-001**: Fixed tag tokens inside heading text being rendered as clickable badges when backend excludes them. Added `walkTokens` hook to Marked to filter out tag tokens from heading content. This ensures clicking a tag badge always includes the current note in results.

**P2-001**: Fixed race condition in `selectTag()` where rapid clicks could cause stale API responses to overwrite current tag notes. Added version counter pattern to discard out-of-order responses.

**P2-002**: Fixed YAML frontmatter tags being rendered as badges when backend excludes them. Frontmatter is now stripped before Marked parsing in `renderMarkdown()`.

**P2-004**: Added `aria-pressed` attribute to tag toggle buttons in TagsPanel for screen reader accessibility.

**P2-005**: Added `role="group"` and `aria-label="Filter notes by tag"` to tag list container in TagsPanel for accessibility.

**P3-001**: Removed duplicate `allows data-wikilink attribute through DOMPurify` test in markdown.test.ts.

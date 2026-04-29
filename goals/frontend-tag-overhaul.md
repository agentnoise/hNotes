---
goal_id: frontend-tag-overhaul
phase: Middle
priority: P1
status: not_started
owner_skill: hnotes-frontend-dev
depends_on: [backend-tag-overhaul]
requirements_refs:
  - requirements.md#9-tagging-system-frontmatter-only
---

# Goal 9b: Frontend — Tag Overhaul (Frontmatter-Only Tags)

## Objective

Update the frontend to treat tags as frontmatter-only metadata. Remove the TipTap `tagExtension` that rendered inline `#tag` as styled badges, remove the `[data-tag]` click handler and `.tag-badge` CSS from `NoteViewer.svelte`, and add tag editing UI via toolbar button, `/tags` slash command, and the Attributes modal.

## Tasks

1. **Remove `tagExtension` from `src/utils/markdown.ts`**: delete the TipTap extension that parsed inline `#tag` text and created `[data-tag]` nodes. Remove any imports or references to the extension from the editor configuration.

2. **Remove `[data-tag]` handling from `NoteViewer.svelte`**: delete the click event handler that detected clicks on `[data-tag]` spans and navigated to the tag filter. Delete the `.tag-badge` CSS class and any related styles.

3. **Add `/tags` slash command** to the editor's slash command menu. When invoked, it opens a tags editor (inline popover or modal) that shows the note's current `tags:` frontmatter values and allows adding/removing tags.

4. **Add a "Tags" toolbar button** to `EditorToolbar.svelte` that opens the same tags editor as the slash command.

5. **Update the tags panel** (`TagsPanel.svelte` or equivalent) to display frontmatter-only tags. Ensure it queries `GET /api/v1/tags` (which now returns only frontmatter tags) and filters notes by tag. Make the panel collapsible with a collapsed-by-default state: add a clickable header with a chevron/arrow toggle that expands to reveal the tag list. When collapsed, only the header (with a tag count badge) is visible.

6. **Update `tags.svelte.ts` store** to work with frontmatter tags: when a tag is added/removed, use `setFrontmatterKey()` / `removeFrontmatterKey()` from `frontmatter.ts` to modify the note's `tags:` field and save.

7. **Write tests** for:
   - `tagExtension` is no longer registered in the markdown processor.
   - `NoteViewer` does not render `[data-tag]` elements.
   - Tags panel displays tags from `GET /api/v1/tags` API response.
   - Removing `tagExtension` does not break existing markdown rendering tests.

8. **Bump version** in `package.json`.

## Acceptance Criteria

- [ ] Typing `#tag` in the editor renders as plain text, not as a styled tag badge.
- [ ] The TipTap `tagExtension` is completely removed from `src/utils/markdown.ts` and not imported anywhere.
- [ ] `NoteViewer.svelte` has no `[data-tag]` click handler and no `.tag-badge` CSS class.
- [ ] The `/tags` slash command is available in the editor and opens a tags editor showing the note's current frontmatter tags.
- [ ] The "Tags" toolbar button in `EditorToolbar.svelte` opens the same tags editor.
- [ ] Adding a tag via the tags editor writes `tags: [...]` to the note's YAML frontmatter and the change is persisted on save.
- [ ] Removing a tag via the tags editor removes it from the `tags:` frontmatter array and the change is persisted on save.
- [ ] The tags panel is collapsed by default. Clicking the panel header toggles between collapsed (header + count only) and expanded (full tag list).
- [ ] The tags panel still displays all tags (now from frontmatter only) and clicking a tag filters notes correctly.
- [ ] All 1068+ existing frontend tests continue to pass.

## Out of Scope

- Backend tag extraction changes (handled by `backend-tag-overhaul` goal).
- Attributes modal (handled by `frontend-attributes-modal` goal), though the tags editor is also accessible from it.
- Tag autocomplete or suggestion system.
- Migration of existing inline tags to frontmatter (no real data, clean replacement).

## Notes

- The tags editor should use `setFrontmatterKey()` and `removeFrontmatterKey()` from `frontmatter.ts` to programmatically modify YAML, not manual string manipulation.
- Since no real user data exists, there's no migration path needed. This is a clean replacement.
- The `/tags` slash command and toolbar button both open the same tags editor UX — code reuse is expected.
---
goal_id: frontend-attributes-modal
phase: Middle
priority: P1
status: not_started
owner_skill: hnotes-frontend-dev
depends_on: [backend-tag-overhaul]
requirements_refs:
  - requirements.md#19-attributes-modal
---

# Goal 19: Frontend — Attributes Modal

## Objective

Create a modal that allows users to inspect and edit YAML frontmatter key-value pairs for the selected note. The modal displays all frontmatter keys with their current values in an editable form, supports adding new keys and removing existing ones, and integrates with the tag system (Goal 9). Utility functions for programmatic frontmatter manipulation are extracted into `frontmatter.ts`.

## Tasks

1. **Add `setFrontmatterKey(content, key, value)` to `src/utils/frontmatter.ts`**: takes a note's full content string, a key name, and a value. Inserts the key if it doesn't exist, or updates the value if it does. Returns the modified content string. Handles both simple values (`banner: path.jpg`) and array values (`tags: [a, b, c]`).

2. **Add `removeFrontmatterKey(content, key)` to `src/utils/frontmatter.ts`**: takes a note's full content string and a key name. Removes the key-value pair from frontmatter. Returns the modified content string. If removing the key leaves the frontmatter empty (no keys remain), removes the frontmatter delimiters entirely.

3. **Create `AttributesModal.svelte`** component that:
   - Receives the current note's content as a prop (or reads from the editor store).
   - Parses the note's frontmatter and displays each key-value pair in an editable form (label + input field).
   - Provides an "Add key" button that adds a new empty key-value row.
   - Provides a "Remove" button next to each key that removes it.
   - For the `tags` key, renders a tag editor (comma-separated or chip input) rather than a plain text input.
   - On save, applies all frontmatter changes and triggers a note save.
   - On cancel, discards changes.

4. **Create `attributesModal.svelte.ts` store** using the `createFloatingMenuStore` pattern (or similar shared modal state pattern) to manage the modal's open/close state and pass the target note path.

5. **Add "Attributes" context menu item to `FileTreeNode.svelte`**: right-clicking a note in the file tree shows an "Attributes" option that opens the Attributes modal for that note.

6. **Add `/attributes` slash command** to the editor's slash command menu that opens the Attributes modal for the current note.

7. **Add an "Attributes" toolbar button** to `EditorToolbar.svelte` that opens the Attributes modal for the current note.

8. **Write tests** for:
   - `setFrontmatterKey` adds a new key to frontmatter.
   - `setFrontmatterKey` updates an existing key's value.
   - `removeFrontmatterKey` removes a key from frontmatter.
   - `removeFrontmatterKey` removes frontmatter delimiters if no keys remain.
   - `setFrontmatterKey` handles array values (e.g., `tags: [a, b, c]`).
   - AttributesModal opens with the correct frontmatter keys displayed.
   - AttributesModal save persists changes to the note.

9. **Bump version** in `package.json`.

## Acceptance Criteria

- [ ] `setFrontmatterKey("---\ntitle: Hello\n---\nContent", "banner", "img.jpg")` returns content with `banner: img.jpg` in the frontmatter.
- [ ] `removeFrontmatterKey("---\ntitle: Hello\nbanner: img.jpg\n---\nContent", "banner")` returns content without the `banner` key.
- [ ] `removeFrontmatterKey` removes the `---` delimiters entirely when no frontmatter keys remain.
- [ ] Right-clicking a note in the file tree shows an "Attributes" menu item that opens the modal.
- [ ] Typing `/attributes` in the editor opens the Attributes modal for the current note.
- [ ] Clicking the "Attributes" toolbar button opens the Attributes modal for the current note.
- [ ] The Attributes modal displays all frontmatter key-value pairs as editable fields.
- [ ] Adding a new key in the modal and saving persists the key in the note's frontmatter.
- [ ] Removing a key in the modal and saving removes it from the note's frontmatter.
- [ ] The `tags` key renders as a tag editor (not a plain text input) in the Attributes modal.
- [ ] All 1068+ existing frontend tests continue to pass.

## Out of Scope

- Backend changes (frontmatter is already stored and parsed by the backend).
- Creating new notes from the modal (only editing existing frontmatter).
- Non-YAML frontmatter formats (only YAML is supported).
- Reordering frontmatter keys (display order matches insertion order).

## Notes

- The `setFrontmatterKey` and `removeFrontmatterKey` functions are the foundation for programmatic frontmatter changes across the app. Other features (banner removal, tag editing) should use these utilities rather than hand-rolling string manipulation.
- The modal should reuse existing `.modal-*` shared CSS classes from `theme.css` for consistent styling.
- The `attributesModal.svelte.ts` store should follow the same pattern as existing modal stores (e.g., `createItemModal.svelte.ts`, `wikilinkCreate.svelte.ts`).
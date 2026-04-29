---
goal_id: frontend-banner-behavior
phase: Middle
priority: P1
status: not_started
owner_skill: hnotes-frontend-dev
depends_on: []
requirements_refs:
  - requirements.md#12-note-banner-images
---

# Goal 12: Frontend — Banner Behavior Change (No Default Gradient)

## Objective

Change the banner area behavior: when no banner image is set, show no default gradient/placeholder. Instead, display an "Add banner" button in the editor toolbar that allows users to add a banner without editing frontmatter. When a banner is set, the toolbar shows "Change banner" / "Remove banner" actions.

## Tasks

1. **Remove default gradient from `NoteBanner.svelte`**: when `banner` is `null`, render nothing (no gradient, no placeholder, no reserved space). The banner area should only appear when a banner image is set.

2. **Add "Add banner" button to `EditorToolbar.svelte`**: visible when the current note has no `banner` frontmatter. Clicking it opens the `BannerImagePicker` modal. After the user selects/enters a banner path, the toolbar updates to show "Change banner" / "Remove banner".

3. **Add "Change banner" / "Remove banner" actions to `EditorToolbar.svelte`**: visible when the current note has a banner. "Change banner" opens the `BannerImagePicker` modal. "Remove banner" removes the `banner:` key from the note's frontmatter using `removeFrontmatterKey()`.

4. **Update `NoteBanner.svelte`** to only render the `<img>` when a banner is actually set (not null/empty). Remove the fallback gradient CSS entirely. Remove the `--color-banner-default` CSS custom property if it was only used for the gradient.

5. **Ensure `NoteViewer.svelte`** also handles the no-banner state correctly (if it has a separate banner rendering path).

6. **Write tests** for:
   - `NoteBanner` renders no element when `banner` is `null`.
   - `NoteBanner` renders an `<img>` when `banner` is a valid path.
   - EditorToolbar shows "Add banner" when note has no banner.
   - EditorToolbar shows "Change banner" / "Remove banner" when note has a banner.
   - Clicking "Remove banner" removes the `banner` key from frontmatter and saves.

7. **Bump version** in `package.json`.

## Acceptance Criteria

- [ ] Opening a note without a `banner` frontmatter field shows no gradient, no placeholder, and no reserved space at the top of the note.
- [ ] Opening a note with a `banner` frontmatter field shows the banner image at the top as before.
- [ ] The editor toolbar shows an "Add banner" button when the current note has no banner.
- [ ] Clicking "Add banner" opens the BannerImagePicker modal.
- [ ] After setting a banner via the picker, the "Add banner" button is replaced by "Change banner" and "Remove banner" actions.
- [ ] Clicking "Remove banner" removes the `banner:` key from frontmatter and the note displays no banner area.
- [ ] The `--color-banner-default` CSS custom property (gradient) is removed or repurposed — no default gradient is shown.
- [ ] All 1068+ existing frontend tests continue to pass.

## Out of Scope

- Backend changes (no backend work needed for this goal).
- Banner image upload (already shipped in v0.8.0).
- Attributes modal (separate goal).
- Tag system changes (separate goal).

## Notes

- The `removeFrontmatterKey(content, "banner")` utility from `frontmatter.ts` should be used to remove the banner key cleanly.
- The "Add banner" button should be visually consistent with other toolbar actions (using existing toolbar button styles).
- Removing the default gradient means `NoteBanner.svelte` becomes a conditional component — it either renders an `<img>` or renders nothing. Consider rendering it only when `banner` is truthy.
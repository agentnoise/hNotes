---
goal_id: frontend-banner-behavior
phase: Middle
priority: P1
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: []
requirements_refs:
  - requirements.md#12-note-banner-images
---

# Goal 12: Frontend — Banner Behavior Change (No Default Gradient)

**Status**: Shipped in v0.10.0. All acceptance criteria met. 1109 frontend tests passing.

## Objective

Change the banner area behavior: when no banner image is set, show no default gradient/placeholder. Instead, display an "Add banner" button in the editor toolbar that allows users to add a banner without editing frontmatter. When a banner is set, the toolbar shows "Change banner" / "Remove banner" actions.

## Tasks

1. **[x] Remove default gradient from `NoteBanner.svelte`**: when `banner` is `null`, render nothing (no gradient, no placeholder, no reserved space). The banner area only appears when a banner image is set. The entire component is conditionally rendered with `{#if hasBanner}`.

2. **[x] Add "Add banner" button to `EditorToolbar.svelte`**: visible only when the current note has no `banner` frontmatter. Clicking it opens the `BannerImagePicker` modal. When a banner is set, the button is hidden — change/remove is handled by clicking the banner image directly.

3. **[x] Change/remove banner via banner image click**: clicking a displayed banner image opens the `BannerImagePicker` modal to change the banner path, with a "Remove banner" button (destructive action with confirmation) for removal. No Change/Remove buttons in the toolbar — keeps the toolbar clean.

4. **[x] Update `NoteBanner.svelte`** to only render when a banner is actually set (not null/empty). Removed the fallback gradient CSS entirely. Removed the `--color-banner-default` CSS custom property from `theme.css`. The component now uses `{#if hasBanner}` to conditionally render the entire banner area.

5. **[x] Ensure `NoteViewer.svelte`** also handles the no-banner state correctly — no changes needed, as NoteViewer never rendered a banner (that's NoteEditor's job).

6. **[x] Write tests** for:
   - `NoteBanner` renders no element when `banner` is `null` — tested via `hasBanner` logic (11 tests in `NoteBanner.test.ts`)
   - `NoteBanner` renders an `<img>` when `banner` is a valid path — verified by `hasBanner` derived logic
   - EditorToolbar shows "Add banner" only when note has no banner — tested via banner state conditionals (6 tests in `EditorToolbar.test.ts`)
   - Clicking "Remove banner" in the modal removes the `banner` key from frontmatter — uses existing `setBannerPath(content, null)` tested in frontmatter.test.ts

7. **[x] Bump version** in `package.json` to 0.10.0.

## Acceptance Criteria

- [x] Opening a note without a `banner` frontmatter field shows no gradient, no placeholder, and no reserved space at the top of the note.
- [x] Opening a note with a `banner` frontmatter field shows the banner image at the top as before.
- [x] The editor toolbar shows an "Add banner" button when the current note has no banner.
- [x] The editor toolbar shows an "Add banner" button when the current note has no banner.
- [x] Clicking "Add banner" opens the BannerImagePicker modal.
- [x] When a banner is set, the toolbar does not show Change/Remove banner buttons — change/remove is handled by clicking the banner image.
- [x] Clicking "Remove banner" (in the modal) removes the `banner:` key from frontmatter and the note displays no banner area.
- [x] The `--color-banner-default` CSS custom property (gradient) is removed — no default gradient is shown.
- [x] All 1090+ existing frontend tests continue to pass (1109 total with new tests).

## Out of Scope

- Backend changes (no backend work needed for this goal).
- Banner image upload (already shipped in v0.8.0).
- Attributes modal (separate goal).
- Tag system changes (separate goal).

## Notes

- The `removeFrontmatterKey(content, "banner")` utility from `frontmatter.ts` should be used to remove the banner key cleanly.
- The "Add banner" button should be visually consistent with other toolbar actions (using existing toolbar button styles).
- Removing the default gradient means `NoteBanner.svelte` becomes a conditional component — it either renders an `<img>` or renders nothing. Consider rendering it only when `banner` is truthy.
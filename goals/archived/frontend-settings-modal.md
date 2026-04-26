---
goal_id: frontend-settings-modal
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [frontend-theme-css-foundation, frontend-theme-toggle]
requirements_refs:
  - requirements.md#3-theme-system
---

# Goal 11c: Settings Modal Framework

## Objective
Create a settings modal that serves as an extensible framework for all user-facing settings. The modal opens via a gear icon button, contains an "Appearance" section for theme configuration, and is designed so that future sections (Editor, Keyboard Shortcuts, etc.) can be added without restructuring. This goal provides the container — the actual theme editor controls are in Goal 11e.

## Tasks
1. Add a gear/settings icon button in the file tree header area (top-left, alongside the + create button and the theme toggle).
2. Create `SettingsModal.svelte` using the existing `Modal.svelte` as the base component (inherits overlay, focus trap, Escape-to-close, ARIA).
3. Design the modal layout with a left sidebar for section navigation and a right content area for the active section.
4. Create a section registry pattern: each section has an `id`, `label`, `icon`, and a Svelte component to render in the content area. Sections are registered in an array.
5. Implement the "Appearance" section as the first registered section: `AppearanceSection.svelte` with placeholder content ("Theme settings will appear here" — actual controls come in Goal 11e).
6. Clicking a section in the sidebar highlights it and renders the corresponding component in the content area.
7. The settings modal persists its last-opened section in `localStorage` key `hnotes-settings-section` so it reopens to the same section.
8. Add unit tests for: modal opens on gear icon click, section switching, section registry, localStorage persistence of active section.

## Acceptance Criteria
- [ ] A gear icon button exists in the file tree header area (top-left, alongside + and theme toggle buttons).
- [ ] Clicking the gear icon opens `SettingsModal.svelte`; clicking the overlay or pressing Escape closes it.
- [ ] The modal has a left sidebar listing sections and a right content area showing the active section's component.
- [ ] At minimum, "Appearance" is listed as a section and renders `AppearanceSection.svelte` when selected.
- [ ] Adding a new section requires only appending an entry to the section registry array — no modal restructuring needed.
- [ ] The last-viewed section persists in `localStorage.hnotes-settings-section` and is restored on modal reopen.
- [ ] `SettingsModal.svelte` uses the existing `Modal.svelte` component (focus trap, Escape, ARIA all inherited).
- [ ] Vitest tests cover: gear icon opens modal, section switching, registry extensibility, localStorage persistence.

## Out of Scope
- Theme selector dropdown (covered by Goal 11e)
- Custom theme editor with color pickers (covered by Goal 11e)
- Backend theme API (covered by Goal 11d)
- Any settings sections beyond Appearance (future work; this goal only provides the framework)
- Actual theme configuration controls inside Appearance (Goal 11e)

## Notes
- This goal is frontend-only. No backend changes.
- The settings modal is a framework, not just a theme dialog. It must support adding "Editor", "Keyboard Shortcuts", "About", etc. later.
- The gear icon goes in the same row as the + button and theme toggle in the file tree header.
- `AppearanceSection.svelte` is a shell in this goal — it will be populated with the theme selector and custom editor in Goal 11e.
- Reuse `Modal.svelte` (from Goal 15) — do not build a new modal from scratch.

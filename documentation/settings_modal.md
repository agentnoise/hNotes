# Settings Modal Framework

**Goal**: 11c (frontend-settings-modal)  
**Frontend Version**: v0.7.33 (initially — updated through v0.7.54)
**Phase**: Middle (Phase 2)

## Overview

The Settings Modal Framework provides an extensible container for all user-facing settings. It opens via a gear icon in the file tree header and displays a left sidebar for section navigation and a right content area for the active section's component.

## Architecture

### Components

| Component | Purpose |
|-----------|---------|
| `SettingsModal.svelte` | Modal container using `Modal.svelte` as base. Renders sidebar + content area. |
| `AppearanceSection.svelte` | Placeholder shell for theme configuration (Goal 11e). |
| `FileTree.svelte` | Hosts the gear icon button and registers settings sections on mount. |

### Store

| Store | Purpose |
|-------|---------|
| `settings.svelte.ts` | Section registry (`registerSection`), active section state (`setActiveSection`), and localStorage persistence (`hnotes-settings-section`). |

## Section Registry Pattern

Sections are registered as an array of objects:

```ts
interface SettingsSection {
  id: string;
  label: string;
  icon: string;
  component: () => Promise<{ default: Component }>;
}
```

Adding a new section requires only appending to the registry:

```ts
registerSection({
  id: 'editor',
  label: 'Editor',
  icon: '📝',
  component: () => import('@components/EditorSection.svelte'),
});
```

The first registered section becomes the default active section.

## Persistence

- **Active section**: Persisted to `localStorage` key `hnotes-settings-section` via `setActiveSection()`.
- **Restoration**: `loadActiveSection()` reads the stored key on modal open and falls back to the first registered section if invalid or missing.

## Accessibility

- `role="tablist"` on the sidebar container.
- Each section button has `role="tab"`, `aria-selected`, `aria-controls`, and `id` for `aria-labelledby` linkage.
- Content area has `role="tabpanel"` with `aria-labelledby` pointing to the active tab.
- Inherits focus trap, Escape-to-close, and ARIA attributes from `Modal.svelte`.

## Theme Support

All styling uses CSS custom properties (`var(--color-*)`) with fallback values matching `theme.css`. The modal works in both light and dark themes via the inherited `data-theme` attribute.

## Testing

| Test File | Tests |
|-----------|-------|
| `src/stores/settings.test.ts` | 12 tests — registry, active section, localStorage persistence, reset |
| `src/components/SettingsModal.test.ts` | 8 tests — section switching, registry extensibility, persistence |
| `src/components/AppearanceSection.test.ts` | 3 tests — placeholder content verification |

## Out of Scope

- Theme selector dropdown (Goal 11e)
- Custom theme editor with color pickers (Goal 11e)
- Backend theme API (Goal 11d)
- Additional settings sections beyond Appearance (future work)

## Acceptance Criteria

- [x] Gear icon button exists in the file tree header (top-left, alongside + and theme toggle).
- [x] Clicking the gear icon opens `SettingsModal.svelte`; overlay click or Escape closes it.
- [x] Modal has a left sidebar listing sections and a right content area.
- [x] "Appearance" is listed as a section and renders `AppearanceSection.svelte` when selected.
- [x] Adding a new section requires only appending to the registry array.
- [x] Last-viewed section persists in `localStorage.hnotes-settings-section` and restores on reopen.
- [x] `SettingsModal.svelte` uses the existing `Modal.svelte` component.
- [x] Vitest tests cover gear icon opens modal, section switching, registry extensibility, localStorage persistence.

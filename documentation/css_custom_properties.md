# CSS Custom Properties Foundation (v0.7.17)

## Overview

The hnotes frontend uses a centralized CSS custom properties system defined in
`frontend/src/styles/theme.css`. This provides the variable layer required for
light/dark theme switching (Goal 11b), custom themes (Goal 11e), and consistent
color usage across all components.

## Architecture

### Theme File
`frontend/src/styles/theme.css` — imported at app startup via `main.ts`.

### Selectors
| Selector | Purpose |
|----------|--------|
| `:root` | Fallback defaults (light values) when no data-theme attribute |
| `:root[data-theme="light"]` | Explicit light theme (identical to :root) |
| `:root[data-theme="dark"]` | Dark theme (Goal 11b) |

### Initialization
`App.svelte` sets `data-theme="light"` on `<html>` during onMount:
```ts
document.documentElement.setAttribute('data-theme', 'light');
```

## Naming Convention
`--{category}-{role}[-variant]`

Categories: surface, text, border, primary (indigo), interactive (blue),
danger (red), success (green), warning (amber), info (blue)

## Property Groups

### Surfaces (10)
`--color-surface-primary` (#ffffff), `--color-surface-secondary` (#f9fafb),
`--color-surface-tertiary` (#f3f4f6), `--color-surface-sidebar` (#fafafa),
`--color-surface-hover` (rgba(0,0,0,0.05)), `--color-surface-hover-strong`,
`--color-surface-active` (#eff6ff), `--color-surface-inverse` (#1f2937),
`--color-surface-code` (#282c34), `--color-surface-toast` (#1f2937)

### Text (11)
`--color-text-primary` (#374151), `--color-text-heading` (#111827),
`--color-text-secondary` (#6b7280), `--color-text-tertiary` (#9ca3af),
`--color-text-menu` (#333333),
`--color-text-placeholder` (#adb5bd), `--color-text-link` (#2563eb),
`--color-text-wikilink` (#7c3aed), `--color-text-backlink` (#4f46e5),
`--color-text-danger-soft` (#fca5a5)

### Borders (8)
`--color-border-primary` (#e5e7eb), `--color-border-secondary` (#d1d5db),
`--color-border-menu` (#ddd), `--color-border-focus` (#3b82f6),
`--color-border-active` (#bfdbfe), `--color-border-disabled` (#9ca3af),
`--color-border-danger` (#fca5a5), `--color-border-interactive` (#93c5fd)

### Primary/Indigo (10)
`--color-primary` (#6366f1), `--color-primary-dark` (#4338ca),
`--color-primary-medium` (#4f46e5), `--color-primary-light` (#e0e7ff),
`--color-primary-ghost`, `--color-primary-ghost-hover`,
`--color-primary-accent` (#7c3aed), `--color-primary-accent-dark` (#5b21b6),
`--color-primary-subtle` (#eef2ff), `--color-primary-subtle-hover` (#f5f3ff)

### Interactive/Blue (8)
`--color-interactive` (#3b82f6), `--color-interactive-hover` (#2563eb),
`--color-interactive-active` (#1d4ed8), `--color-interactive-light` (#dbeafe),
`--color-interactive-subtle` (#eff6ff), `--color-interactive-muted` (#e5e7eb),
`--color-interactive-muted-hover` (#d1d5db), `--color-interactive-muted-fg` (#374151)

### Danger/Red (6)
`--color-danger` (#dc2626), `--color-danger-bright` (#ef4444),
`--color-danger-dark` (#991b1b), `--color-danger-light` (#fef2f2),
`--color-danger-ghost`, `--color-danger-ghost-subtle`

### Success/Green (4)
`--color-success` (#16a34a), `--color-success-text` (#059669),
`--color-success-light` (#ecfdf5), `--color-success-light-alt` (#f0fdf4)

### Warning/Amber (2)
`--color-warning` (#d97706), `--color-warning-light` (#fffbeb)

### Info/Blue (2)
`--color-info` (#3b82f6), `--color-info-light` (#eff6ff)

### Shadows (7)
`--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--shadow-dropdown`,
`--shadow-modal`, `--shadow-toast`, `--shadow-focus-ring`

### Special (6)
`--color-overlay`, `--color-drag-over`, `--color-drag-active`,
`--color-spinner-border`, `--color-spinner-active`, `--color-code-background`

**Total: 74 unique CSS custom properties**

## Legacy Property Migration
| Legacy | New |
|--------|-----|
| --color-surface (TagsPanel) | --color-surface-secondary |
| --color-border (TagsPanel) | --color-border-primary |
| --color-hover (TagsPanel) | --color-surface-hover |
| --color-error (TagsPanel) | --color-danger |
| --modal-fg | --color-text-primary |
| --modal-muted | --color-text-secondary |
| --modal-cancel-bg | --color-interactive-muted |
| --modal-cancel-fg | --color-interactive-muted-fg |
| --modal-cancel-hover-bg | --color-interactive-muted-hover |
| --modal-confirm-bg | --color-interactive |
| --modal-confirm-hover-bg | --color-interactive-hover |
| --modal-danger-bg | --color-danger-bright |
| --modal-danger-hover-bg | --color-danger |
| --modal-input-border | --color-border-secondary |
| --modal-input-focus-border | --color-border-focus |

## Usage Pattern
Always use `var(--property, fallback)` with a literal fallback:
```css
color: var(--color-text-primary, #374151);
background: var(--color-surface-secondary, #f9fafb);
border: 1px solid var(--color-border-primary, #e5e7eb);
```

## Tests
`frontend/src/styles/theme.test.ts` (7 tests):
1. theme.css exists and is non-empty
2. All 7 required property groups defined
3. Both :root and :root[data-theme="light"] selectors present
4. Every var() reference in components is defined in theme.css
5. At least 40 unique CSS custom properties
6. No hardcoded hex colors remain in .svelte style sections
7. Fallback values in var() calls match theme.css definitions

## Changelog

### v0.7.17 — Fallback alignment fix
- Fixed 21 mismatched CSS custom property fallback values across 8 component files
- All fallback values now exactly match their theme.css definitions
- Affected files: WikilinkMenu, SlashMenu, Toast, FileTree, FileTreeNode, NoteViewer, EditorToolbar, TagsPanel
- Added automated test verifying fallback integrity (test #7)

### v0.7.16 — Initial CSS custom properties foundation
- Created theme.css with 74 CSS custom properties
- Replaced all hardcoded colors in component style sections with var() references
- Both :root and :root[data-theme="light"] selectors carry identical values

## Future Goals
- **Goal 11b**: Dark theme + toggle button
- **Goal 11c**: Settings modal
- **Goal 11d**: Backend Theme API
- **Goal 11e**: Custom theme editor

*Last updated: 2026-04-21 (v0.7.17)*

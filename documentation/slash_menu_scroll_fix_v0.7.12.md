# Slash Menu Scroll Fix — v0.7.12

## Bug Reference
Bug 12 (P2 — UX): Slash menu doesn't scroll with arrow keys

## Problem
When using arrow keys to navigate down the slash command menu, the list did not scroll to keep the selected item visible. Items below the visible area were unreachable via keyboard navigation.

## Root Cause
The `SlashMenu.svelte` component updated `selectedIndex` on keyboard navigation (via `selectUp()`/`selectDown()`) and applied the `slash-menu__item--selected` CSS class, but never called `scrollIntoView()` on the selected element. The menu container has `max-height: 320px` and `overflow-y: auto`, so items beyond the visible area were scrolled out of view with no mechanism to bring them back.

## Fix

### SlashMenu.svelte
1. **Added `$effect()` for scroll behavior**: A reactive effect watches `selectedIndex` and calls `scrollIntoView({ block: 'nearest', behavior: 'smooth' })` on the selected element whenever the menu is open and a valid index is selected. Uses `requestAnimationFrame` to ensure the selected CSS class is applied before scrolling.

2. **Added `aria-activedescendant`**: The menu container (`role="listbox"`) now has `aria-activedescendant={selectedIndex >= 0 ? 'slash-menu-item-{selectedIndex}' : undefined}` for accessibility (P2-002 from code review).

3. **Added `id` attributes to item buttons**: Each `<button>` in the menu loop now has `id="slash-menu-item-{index}"` to support `aria-activedescendant` referencing.

### SlashMenu.test.ts
Added 7 new integration tests:
- **Scroll behavior (Bug 12)**:
  - `calls scrollIntoView when navigating down through items`
  - `calls scrollIntoView when navigating up through items`
  - `does not call scrollIntoView when menu is closed`
  - `uses requestAnimationFrame to ensure DOM is updated before scrolling`
- **aria-activedescendant accessibility**:
  - `generates correct item IDs following the pattern slash-menu-item-{index}`
  - `aria-activedescendant follows selectedIndex through navigation`
  - `resets selectedIndex to valid range when items are filtered`

## Files Changed
- `frontend/src/components/SlashMenu.svelte` — Added scroll effect, aria-activedescendant, and item IDs
- `frontend/src/components/SlashMenu.test.ts` — Added 7 new tests (18 total, up from 11)
- `frontend/package.json` — Version bump 0.7.11 → 0.7.12

## Test Results
- `npx svelte-check`: 0 errors, 11 warnings (pre-existing)
- `npx vitest run`: 558 tests passing (25 test files)

## Accessibility Improvement
The `aria-activedescendant` attribute on the listbox container, combined with `id` attributes on each option button, provides proper ARIA combobox/listbox accessibility pattern. Screen readers can now announce the currently selected item when navigating with arrow keys.

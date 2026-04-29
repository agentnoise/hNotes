# Frontend Fix Plan — hnotes v0.9.x

**Created**: 2026-04-28
**Based on**: `critique/full_review_findings.md` Sections 6-11
**Current state**: 1055 tests pass, svelte-check 0 errors
**Strategy**: Fix P1s first (correctness/security), then P2s in order of impact

---

## Phase 1: Frontmatter Parser Parity & Correctness (P1s SEC-037, SEC-038, SEC-044, SEC-045)

These are correctness and security fixes that affect data integrity.

### 1.1 Extract `findFrontmatterBounds()` in `frontmatter.ts`
**Files**: `frontend/src/utils/frontmatter.ts`
**Finding**: SEC-037 — delimiter parsing logic is copy-pasted 3 times

**Changes**:
- Add a `findFrontmatterBounds()` helper that returns `{ afterOpen, closeIdx, afterClose, bodyStart } | null`
- The helper MUST trim leading whitespace before checking for `---` (parity with Rust backend — SEC-044)
- The helper validates closing `---` is on its own line (next char is `\n`, `\r`, or EOF)
- Refactor `parseFrontmatter()`, `stripFrontmatter()`, and `setBannerPath()` to use this helper
- Add tests for leading whitespace before `---` (Rust parity)

### 1.2 Fix `markdown.ts` to use `stripFrontmatter()`
**Files**: `frontend/src/utils/markdown.ts`
**Finding**: SEC-038 / SEC-045 — naive frontmatter stripping diverges from `frontmatter.ts`

**Changes**:
- Import `stripFrontmatter` from `./frontmatter`
- Replace lines 153-158 with: `const { body } = stripFrontmatter(content); content = body;`
- Remove the inline `indexOf('---', 3)` logic entirely
- Add test for content with `---` in the body (horizontal rule) to verify it's not stripped

### 1.3 Add `formatRelativeTimeISO()` to `format.ts`
**Files**: `frontend/src/utils/format.ts`, `frontend/src/components/TrashView.svelte`
**Finding**: DRY-028 — `formatDeletedAt` duplicates `formatRelativeTime`

**Changes**:
- Add `formatRelativeTimeISO(dateString: string): string` to `format.ts` that converts ISO 8601 to epoch seconds and delegates to `formatRelativeTime()`
- In `TrashView.svelte`, import `formatRelativeTimeISO` and replace the local `formatDeletedAt` function with a call to it
- Add test for ISO-to-epoch conversion

**Test verification**: Run `npx vitest run` — all 1055+ tests must pass, plus new tests for the above changes.

---

## Phase 2: Structural DRY — Floating Menu & CreateItemModal (P1s DRY-019, DRY-024, DRY-027, DRY-030)

### 2.1 Extract `createFloatingMenuStore<T>()` factory
**Files**: NEW `frontend/src/stores/floatingMenu.svelte.ts`, MODIFY `slashMenu.svelte.ts`, `wikilinkMenu.svelte.ts`
**Finding**: DRY-019 — stores are structural clones

**Changes**:
- Create `floatingMenu.svelte.ts` with a generic factory:
  ```ts
  export function createFloatingMenuStore<T>() {
    // All shared state: isOpen, items, selectedIndex, commandCallback, decorationNode
    // All shared actions: openMenu, updateItems, closeMenu, selectUp, selectDown, 
    //                     executeSelected, executeByIndex, setSelectedIndex, resetStore
    // Return { getState, getItems, ... } getters + action functions
  }
  ```
- Refactor `slashMenu.svelte.ts` to call `createFloatingMenuStore<SlashCommandItem>()`
- Refactor `wikilinkMenu.svelte.ts` to call `createFloatingMenuStore<WikilinkItem>()`
- Keep the same public API (getters + action functions) so component changes are minimal
- Update imports in `slashMenu.test.ts` and `wikilinkMenu.test.ts`

### 2.2 Extract `<FloatingMenu>` component
**Files**: NEW `frontend/src/components/FloatingMenu.svelte`, MODIFY `SlashMenu.svelte`, `WikilinkMenu.svelte`
**Finding**: DRY-027 — components are structural clones

**Changes**:
- Create `FloatingMenu.svelte` with props: `items`, `isOpen`, `selectedIndex`, `onSelect`, `onSelectByIndex`, `onClose`, `decorationNode`, `menuClassPrefix`, `renderItem` (snippet)
- Extract shared position-calculation logic (viewport clamping, from WikilinkMenu)
- Extract shared scroll-into-view logic (from SlashMenu)
- Extract shared click-outside handler
- SlashMenu becomes a thin wrapper that provides `slashMenu` store + render callback
- WikilinkMenu becomes a thin wrapper that provides `wikilinkMenu` store + render callback
- Add viewport-clamping to SlashMenu (currently missing — FE-006 from subagent review)
- Add scroll-into-view to WikilinkMenu (currently missing — FE-008)

### 2.3 Extract CreateItemModal orchestration
**Files**: NEW `frontend/src/stores/createItemModal.svelte.ts`, MODIFY `FileTree.svelte`, `FileTreeNode.svelte`
**Finding**: DRY-024 — state tuple + handlers duplicated

**Changes**:
- Create `createItemModal.svelte.ts` with:
  ```ts
  let isOpen = $state(false);
  let type = $state<'note' | 'folder'>('note');
  let parentPath = $state<string | null>(null);
  // getters + openCreateItemModal + closeCreateItemModal + confirmCreateItem + resetStore
  ```
- `confirmCreateItem` calls `createNewNote` or `createNewFolder` from `fileTree.svelte`
- Both FileTree and FileTreeNode import `openCreateItemModal` instead of managing local state
- Both components still render `<CreateItemModal>` but bind to the shared store

### 2.4 Rewrite MultiSelectActionBar move modal to use Modal.svelte
**Files**: `frontend/src/components/MultiSelectActionBar.svelte`
**Finding**: DRY-030 — reimplements entire modal

**Changes**:
- Remove hand-coded modal overlay, dialog, focus trap, and inline CSS
- Use `<Modal isOpen={showMoveModal} onclose={closeMoveModal}>` pattern (like CreateItemModal)
- Remove the manual focus trap code (lines 70-100) — Modal.svelte handles this
- Remove duplicate `.modal-overlay` / `.modal` CSS (lines 219-236)
- Move the move form into the Modal slot content
- Keep the same UX (Enter to submit, Escape to close)
- Fix `requestAnimationFrame` focus issue (STYLE-021) by using Modal.svelte's built-in focus management

**Test verification**: Run `npx vitest run` — all tests must pass. Manually verify SlashMenu, WikilinkMenu, CreateItemModal, and MultiSelectActionBar still function.

---

## Phase 3: Security & API Fixes (P2s)

### 3.1 Remove console.log/console.debug from production code
**Files**: `noteEditor.svelte.ts`, `noteViewer.svelte.ts`, `FileTree.svelte`, `FileTreeNode.svelte`, `App.svelte`
**Finding**: SEC-026, SEC-031, SEC-043

**Changes**:
- Remove all `console.log('[noteEditor]...')` calls from `noteEditor.svelte.ts`
- Remove all `console.debug('[WIKILINK-BUG]...')` calls from `noteViewer.svelte.ts` and `App.svelte`
- Remove `console.warn('Rename failed after retry:')` from `FileTreeNode.svelte`
- Remove `console.error('Delete operation failed:')` from `FileTreeNode.svelte`
- Keep `console.error`/`console.warn` in catch blocks where they're the only error handling (e.g., workspace store, file tree store) — these are legitimate error logging
- For the `noteEditor` and `noteViewer` debug logs: either remove entirely or gate behind `import.meta.env.DEV`

### 3.2 Fix EditorToolbar link dialog `javascript:` URI vulnerability
**Files**: `frontend/src/components/EditorToolbar.svelte`
**Finding**: SEC-033

**Changes**:
- Add URL validation in `submitLink()`: reject `javascript:`, `data:`, `vbscript:` URIs
- Only allow `http://`, `https://`, `mailto:`, and relative paths (starting with `/`, `#`, or no protocol)
- Add a test case for `javascript:alert(1)` being rejected

### 3.3 Fix EditorToolbar `any` type
**Files**: `frontend/src/components/EditorToolbar.svelte`
**Finding**: SEC-034

**Changes**:
- Replace `editor: any` with `editor: Editor` importing `import type { Editor } from '@tiptap/core'`
- Remove the eslint-disable comment

### 3.4 Fix `request()` Content-Type for non-JSON bodies
**Files**: `frontend/src/api/client.ts`
**Finding**: API-009

**Changes**:
- In `request()`, change the Content-Type logic:
  ```ts
  // Only set Content-Type: application/json if body exists AND is a string (JSON)
  // FormData bodies should NOT have Content-Type set (browser handles it)
  const headers: Record<string, string> = {};
  if (options.body && typeof options.body === 'string') {
    headers['Content-Type'] = 'application/json';
  }
  ```
- Actually, looking more carefully: `request()` is only used for JSON bodies. The only non-JSON caller is `uploadAsset` which bypasses `request()` entirely. The current spread order (`{...body ? { 'Content-Type': 'application/json' } : {}, ...options.headers}`) is correct because `options.headers` always wins. Add a JSDoc comment noting this limitation.

### 3.5 Add `cache: 'no-store'` to `request()`
**Files**: `frontend/src/api/client.ts`
**Finding**: API-011

**Changes**:
- Add `cache: 'no-store'` to the default options in `request()` (matching `requestStream()`)
- This prevents stale data from the browser HTTP cache for all API calls, which is important for OCC conflict detection

### 3.6 Fix `banner:` key greedy match
**Files**: `frontend/src/utils/frontmatter.ts`
**Finding**: EFF-025

**Changes**:
- In `setBannerPath()`, change `trimmed.startsWith('banner:')` to exact key matching:
  ```ts
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx !== -1 && trimmed.substring(0, colonIdx).trim() === 'banner') {
  ```
- Add test for `banner-alt:` not being matched

### 3.7 Fix path encoding inconsistency
**Files**: `frontend/src/api/client.ts`
**Finding**: API-015

**Changes**:
- Update `joinWorkspacePath()` to ensure consistent path handling (already correct — it strips slashes)
- Update the 3 `encodeURIComponent(fullPath)` calls in `getNote`, `updateNote`, `deleteNote` to use `/`-preserving encoding:
  ```ts
  fullPath.split('/').map(encodeURIComponent).join('/')
  ```
- This matches the pattern used in `router.svelte.ts` and `wikilinkMark.ts`
- Update `batchTrash` and `batchMove` to also prefix individual paths with `joinWorkspacePath` when `root` is provided (EFF-016 from API findings)

### 3.8 Extract shared asset URL builder
**Files**: NEW `frontend/src/utils/assetUrls.ts`, MODIFY `NoteBanner.svelte`, `BannerImagePicker.svelte`
**Finding**: DRY-025

**Changes**:
- Create `assetUrls.ts` with `getAssetUrl(path: string, root?: string): string`
- Move the URL construction logic from NoteBanner (lines 44-49) and BannerImagePicker (lines 85-91)
- Both components import and use `getAssetUrl`

### 3.9 Extract `safeLocalStorage` helpers
**Files**: NEW `frontend/src/utils/storage.ts`, MODIFY `settings.svelte.ts`, `theme.svelte.ts`, `workspaceStore.svelte.ts`
**Finding**: DRY-020

**Changes**:
- Create `storage.ts` with exported `safeSetItem(key, value)` and `safeGetItem(key)`
- Remove the duplicated implementations from all three stores
- Update imports

### 3.10 Fix `wikilinkMark.ts` empty target guard
**Files**: `frontend/src/utils/wikilinkMark.ts`
**Finding**: SEC-040

**Changes**:
- In the `href` rendering, add a guard: if `data-wikilink` is empty/undefined, skip the `href` attribute entirely and render as a `<span>` instead of `<a>`

### 3.11 Fix `filePicker.ts` listener leak
**Files**: `frontend/src/utils/filePicker.ts`
**Finding**: SEC-041

**Changes**:
- Store the focus handler reference and call `removeEventListener` after the picker settles
- Wrap in a try/finally to ensure cleanup

### 3.12 Remove duplicated `:root[data-theme="light"]` block from theme.css
**Files**: `frontend/src/styles/theme.css`
**Finding**: DRY-034

**Changes**:
- Remove the `:root[data-theme="light"]` block (lines 131-241) since it's identical to the `:root` fallback
- Add a comment noting that light theme is the default and `:root` declarations serve as light values

### 3.13 Fix `main.ts` non-null assertion
**Files**: `frontend/src/main.ts`
**Finding**: SEC-042

**Changes**:
- Replace `document.getElementById('app')!` with explicit check:
  ```ts
  const el = document.getElementById('app');
  if (!el) throw new Error('Root #app element not found');
  mount(App, { target: el });
  ```

---

## Phase 4: CSS/Style DRY (P2s — lower priority)

These are DRY and style consistency fixes that reduce maintenance burden but don't affect correctness.

### 4.1 Extract shared modal CSS
**Files**: `frontend/src/styles/theme.css` or NEW shared CSS, MODIFY `AlertModal`, `ConfirmModal`, `CreateItemModal`, `PromptModal`, `MultiSelectActionBar`

**Changes**:
- Add shared `.modal-title`, `.modal-message`, `.modal-actions`, `.btn-cancel`, `.btn-confirm`, `.btn-danger` classes to `theme.css`
- Remove duplicated CSS from each modal component
- Standardize `border-radius` (some use 6px, some 8px), `padding`, and `width`

### 4.2 Extract dropdown menu CSS
**Files**: Similar to 4.1, affect `FileTree`, `FileTreeNode`, `WorkspaceSwitcher`, `MultiSelectActionBar`

**Changes**:
- Add `.dropdown-menu` and `.dropdown-overlay` shared classes
- Remove per-component duplicate dropdown CSS

### 4.3 Standardize color token naming
**Files**: `theme.css`, affected components
**Finding**: STYLE-020

**Changes**:
- Decide: `--color-interactive` (blue) for all actions, or `--color-primary` (indigo) for branding
- Replace all instances of the non-canonical token
- Add missing tokens for overlay colors (`--color-overlay-light`, `--color-overlay-medium`)

### 4.4 Add missing CSS custom properties for hardcoded values
**Files**: `theme.css`, `NoteBanner.svelte`, `BannerImagePicker.svelte`
**Finding**: STYLE-018, STYLE-021 from subagent review

**Changes**:
- Add `--color-banner-overlay`, `--color-banner-cta-bg`, `--shadow-sm` to `theme.css`
- Replace hardcoded `rgba()` and `box-shadow` values

### 4.5 Fix monospace font stack inconsistency
**Files**: `theme.css`

**Changes**:
- Add `--font-mono` and `--font-sans` custom properties to `theme.css`
- Replace hardcoded font stacks in NoteEditor, NoteViewer, AppearanceSection

---

## P3 Items (deferred)

All P3 items are deferred to a future iteration. They are documented in `critique/full_review_findings.md` and include:
- Magic z-index values → tokenized `--z-*` scale
- Sidebar dimensions → CSS custom properties
- ARIA IDs hardcoded → unique ID generator
- `requestAnimationFrame` focus cleanup (CreateItemModal, Modal.svelte)
- Emoji icons → SVG icons
- Various minor style inconsistencies
- No contract tests between Rust and TypeScript
- `u64` vs `Number.MAX_SAFE_INTEGER` documentation
- Frontmatter parser empty-result semantic mismatch

---

## Testing Strategy

Every phase must:
1. Run `npx vitest run` — all 1055+ tests must pass
2. Run `npx svelte-check` — 0 errors
3. Add new tests for:
   - `findFrontmatterBounds()` helper (leading whitespace, CRLF, mid-line `---`)
   - `formatRelativeTimeISO()` 
   - `createFloatingMenuStore<T>()` factory
   - `getAssetUrl()` helper
   - `safeLocalStorage` helpers
   - EditorToolbar `javascript:` URI validation
   - Path encoding with `/`-preserving approach
   - `banner:` exact key matching (`banner-alt:` not matched)

## Rollback Strategy

Each phase is committed separately. If a phase breaks tests:
1. Revert the commit
2. Debug and fix on a branch
3. Re-commit when green

---

## Estimated Scope

| Phase | Files Changed | New Files | Risk | Estimated Time |
|-------|--------------|-----------|------|---------------|
| Phase 1 | 5 | 0 | Low | 2-3 hours |
| Phase 2 | 10 | 2 | Medium | 4-6 hours |
| Phase 3 | 12 | 2 | Low-Medium | 3-4 hours |
| Phase 4 | 8 | 0 | Low | 2-3 hours |
| **Total** | **35** | **4** | | **11-16 hours** |

**Recommended execution order**: Phase 1 → Phase 3 (skip Phase 2 initially) → Phase 2 → Phase 4

Phase 2 (structural DRY) is the highest-risk because it changes the SlashMenu/WikilinkMenu/Modal architecture. It should be done after Phase 3 (security fixes) because Phase 3 changes are more isolated and lower risk.
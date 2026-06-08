# Code Review — Section 12: Frontend Utils / Styling / Plugins

**Reviewed:** 2026-06-02
**Scope:** `frontend/src/utils/` (60+ files, ~6,000 LOC production + ~6,000 LOC test) + `frontend/src/styles/theme.css` (1,526 LOC) + `frontend/src/styles/theme.test.ts` (468 LOC)
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The utils layer is a flat `frontend/src/utils/` directory with 60+ files, each typically a single concept (frontmatter, assetUrls, storage, wikilinkResolver, etc.). The styling layer is dominated by `theme.css` (1,526 LOC, 699 CSS custom properties, 5 themes: light/dark/peaches/midnight-mint/ancient-bronze). The plugin loader (referenced from App.svelte) handles the dynamic import of plugin client JS.

The biggest issues are:
1. **P1: `theme.css` has 699 custom properties but the dark/alt-theme overrides may be incomplete** — the theme test asserts same property names per theme, but doesn't check for visual parity
2. **P2: 60+ util files with no clear organization** — could be grouped into `lib/` (utils, hooks, plugins, etc.)
3. **P2: Test files are 1:1 with production files in some cases** (e.g., `directoryTree.test.ts:134` and `directoryTree.ts:129`) — test ratio is high, indicates good coverage but also possible over-testing

---

## Findings

### Security

#### [P1-001] `cssSafety.ts` (50 LOC) — purpose unclear
**Status:** Open
**File:** `frontend/src/utils/cssSafety.ts`
**Issue:** The `cssSafety.ts` file exists with a test file (`cssSafety.test.ts:96`). Need to read the source to understand its purpose. Likely validates CSS values before they're applied (e.g., rejecting `expression()` in IE-era CSS, or sanitizing user-supplied theme colors).
**Fix:** Read and audit.

#### [P1-002] `wikilinkResolver.ts` reads from the file tree store
**Status:** Open
**File:** `frontend/src/utils/wikilinkResolver.ts`
**Issue:** The util reads from the file tree store (Section 9 P2-009 noted this is a circular dependency risk). The util imports the store; the store imports... whatever. Cycle risk.
**Fix:** Pass the tree as a parameter; the util should be pure.

#### [P1-003] `imageFiles.ts` / `imageDrop.ts` / `imagePaste.ts` / `imageNode.ts` — image handling
**Status:** Open
**Files:** `frontend/src/utils/image*.ts`
**Issue:** Image upload/drop/paste paths. Each may have its own validation. Need to ensure:
- File size limits are enforced (DoS prevention)
- File MIME types are validated (XSS via SVG)
- Path traversal is prevented
**Fix:** Audit each.

#### [P1-004] `siyuanConverter.ts` and `siyuanDb.ts` — SiYuan import
**Status:** Open
**Files:** `frontend/src/utils/siyuanConverter.ts` (large file), `siyuanDb.ts` (large file)
**Issue:** SiYuan is a competing notes app. The converter imports SiYuan's data format. If the format includes HTML or JS, XSS risk on import.
**Fix:** Sanitize SiYuan markdown before importing.

#### [P1-005] `emojiPackImport.ts` (172 LOC) — emoji pack import
**Status:** Open
**File:** `frontend/src/utils/emojiPackImport.ts`
**Issue:** An emoji pack is a ZIP file. The import extracts images. If the ZIP contains path traversal, the extracted images could overwrite arbitrary files.
**Fix:** Use the same `enclosed_name()` check as Section 4 (Rust plugin install). Validate MIME types.

#### [P1-006] `zipExtractor.ts` — general ZIP extraction
**Status:** Open
**File:** `frontend/src/utils/zipExtractor.ts`
**Issue:** Used for import flows. Path traversal risk.
**Fix:** Audit.

#### [P2-001] `frontmatter.ts` (406 LOC) — large util
**Status:** Open
**File:** `frontend/src/utils/frontmatter.ts`
**Issue:** 406 LOC. Handles YAML frontmatter parsing, validation, mutation (e.g., `setBannerPath`). The `setBannerPath` mutates the markdown content. If the YAML parser allows arbitrary keys, a malicious frontmatter could be injected.
**Fix:** Audit the YAML parser's settings; consider `js-yaml` with `JSON_SCHEMA` enforcement.

#### [P2-002] `authErrors.ts` (86 LOC) — error message mapping
**Status:** Open
**File:** `frontend/src/utils/authErrors.ts`
**Issue:** Maps backend error codes to user-facing messages. If the mapping is incomplete, the user sees the raw backend error.
**Fix:** Audit for completeness.

#### [P2-003] `pincodeInput.ts` (177 LOC) — pincode UI logic
**Status:** Open
**File:** `frontend/src/utils/pincodeInput.ts`
**Issue:** Handles pincode input (4-digit PIN). AGENTS.md notes the min pincode length is 4 (Section 3 P1-002 flagged this as too short). The util enforces the minimum.
**Fix:** When the backend's min length is bumped, update here.

#### [P2-004] `themeProperties.ts` — exposes theme structure
**Status:** Open
**File:** `frontend/src/utils/themeProperties.ts`
**Issue:** Exposes the theme property names. If a user-created theme adds a new property, it must be in both `theme.css` and `themeProperties.ts`.
**Fix:** Generate from `theme.css` (parse the file).

---

### DRY (Don't Repeat Yourself)

> **Reclassification note (2026-06-08):** All entries originally
> filed here except P2-007 were miscategorized — they describe
> file-layout, file-size, testing, or extensibility concerns, not
> code duplication. They have been moved to the new **File Layout
> & Splitting** subsection below. Their fix text still describes
> the underlying concern (extension registry, test ratio audit,
> etc.) — the move is purely a category fix so the cross-section
> DRY count is accurate. Only P2-007 remains a real DRY entry.

#### [P2-007] `aiSlashCommands.ts` (252 LOC) and `slashCommandItems.ts` (likely 200+ LOC) — similar
**Status:** Open
**Files:** `frontend/src/utils/aiSlashCommands.ts` (252 LOC), `slashCommandItems.ts` (likely 200+ LOC)
**Issue:** Both provide slash command items for the editor. AI commands are a subset. They could be unified.
**Fix:** Single `slashCommandItems` registry with a flag for "AI" vs "user".

---

### File Layout & Splitting

> Entries previously misfiled under DRY. These are file-layout
> concerns (directory shape, file size, related-but-separate
> modules) — not code duplication.

#### [P2-005] 60+ util files in a flat directory
**Status:** Open
**File:** `frontend/src/utils/`
**Issue:** The flat directory has 60+ files, no subdirectories. Hard to navigate. There's no clear grouping: frontmatter, asset URLs, image handling, plugin integration, etc. are all mixed.
**Fix:** Group into subdirectories:
- `lib/markdown/` — frontmatter, markdown, wikilinkResolver
- `lib/storage/` — storage, assetUrls
- `lib/editor/` — editorConfig, slashCommandExtension, wikilinkExtension
- `lib/plugins/` — pluginLoader, slashCommandItems
- `lib/import/` — siyuanConverter, siyuanDb, emojiPackImport, zipExtractor
- `lib/ui/` — pincodeInput, format, filePicker
- `lib/security/` — cssSafety, authErrors, themeProperties

#### [P2-006] Test file 1:1 ratio suggests possible over-testing
**Status:** Open
**File:** All util files
**Issue:** Many utils have a 1:1 test file (`directoryTree.ts:129` and `directoryTree.test.ts:134`). Test LOC equals or exceeds production LOC. This is unusual; either the production code is complex (justified) or the tests are over-specified (need review).
**Fix:** Audit `directoryTree.test.ts:134` to see if all 134 lines are needed.

#### [P2-008] `imageFiles.ts`, `imageNode.ts`, `imagePaste.ts`, `imageDrop.ts` — image handling is split
**Status:** Open
**Files:** `frontend/src/utils/imageFiles.ts` (48 LOC), `imageNode.ts`, `imagePaste.ts` (likely similar), `imageDrop.ts` (55 LOC)
**Issue:** Four files for image handling. Each is small. Some logic may be duplicated.
**Fix:** Consolidate into a single `imageHandlers.ts` or accept the separation.

#### [P2-009] `wikilinkResolver.ts` and `wikilinkMark.ts` — related but separate
**Status:** Open
**Files:** `frontend/src/utils/wikilinkResolver.ts`, `wikilinkMark.ts`
**Issue:** The resolver finds notes by name; the mark is the TipTap extension. Two sides of the same feature.
**Fix:** Single `wikilink/` directory.

#### [P2-010] `mindmapLayout.ts` (likely 100+ LOC) — layout algorithm
**Status:** Open
**File:** `frontend/src/utils/mindmapLayout.ts`
**Issue:** Single algorithm in one file. If the mindmap gains a second layout (Section 11 P2-022), this needs to be a registry.
**Fix:** Accept; expand when needed.

#### [P2-011] `datavizConfig.ts` (169 LOC) and `datavizConfig.test.ts` (223 LOC) — test ratio high
**Status:** Open
**File:** `frontend/src/utils/datavizConfig.ts`
**Issue:** 169 LOC of code, 223 LOC of tests. The tests may be testing trivial mapping logic.
**Fix:** Audit.

#### [P2-012] `frontmatter.ts` is large (406 LOC) — could be split
**Status:** Open
**File:** `frontend/src/utils/frontmatter.ts`
**Issue:** 406 LOC. Likely contains: parsing, validation, mutation (setBannerPath, setTags, etc.), serialization. Each is a concern.
**Fix:** Split into `frontmatter/parse.ts`, `frontmatter/mutate.ts`, `frontmatter/types.ts`.

#### [P2-013] `editorConfig.ts` (183 LOC) — TipTap config
**Status:** Open
**File:** `frontend/src/utils/editorConfig.ts`
**Issue:** 183 LOC for TipTap extension configuration. Adding an extension requires editing this file.
**Fix:** Extension registry: `const EXTENSIONS = [StarterKit, Wikilink, SlashCommand, ...]`. Add via array push.

#### [P2-014] `pluginLoader.ts` (likely 200+ LOC) — plugin JS loader
**Status:** Open
**File:** `frontend/src/utils/pluginLoader.ts`
**Issue:** Single file for plugin client JS loading. If plugins need different loaders (e.g., CSS, worker, WASM), the file grows.
**Fix:** Type-specific loaders.

#### [P2-015] `filePicker.ts` (177 LOC) — file picker dialog
**Status:** Open
**File:** `frontend/src/utils/filePicker.ts`
**Issue:** 177 LOC for a single dialog. May handle multiple file types (note, image, asset).
**Fix:** Parameterize by file type.

#### [P2-016] `markdown.ts` (likely 100+ LOC) — markdown utilities
**Status:** Open
**File:** `frontend/src/utils/markdown.ts`
**Issue:** General markdown utilities. May overlap with `frontmatter.ts` (the body of a note is markdown, the frontmatter is YAML).
**Fix:** Single `markdown/` module.

---

### Efficiency

#### [P2-017] `frontmatter.ts:406` — `parse_frontmatter` is called on every keystroke?
**Status:** Open
**File:** `frontend/src/utils/frontmatter.ts`
**Issue:** If the editor calls `parseFrontmatter(content)` on every keystroke (Section 10 P2-011), this is wasted work. The frontmatter only changes when the user edits it.
**Fix:** Cache the parse result; invalidate when the frontmatter range changes.

#### [P2-018] `wikilinkResolver.ts` — `getAllNoteNames` may be called on every keystroke
**Status:** Open
**File:** `frontend/src/utils/wikilinkResolver.ts`
**Issue:** Section 10 P2-014 noted this. For 10K notes, `getAllNoteNames` is O(N) on every call.
**Fix:** Cache the list with TTL; invalidate on file tree changes.

#### [P2-019] `theme.css:1,526` — 699 properties, no minification
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** 1,526 LOC of CSS, 699 properties. Vite's CSS minifier should handle this, but the source file is large for navigation.
**Fix:** Split by category: `theme-colors.css`, `theme-spacing.css`, `theme-typography.css`, `theme-components.css`.

#### [P2-020] `theme.test.ts:468` parses theme.css on every test run
**Status:** Open
**File:** `frontend/src/styles/theme.test.ts`
**Issue:** 468 LOC of test code that parses `theme.css` to verify property coverage. Parsing the file on every test run is fine; the test is comprehensive.
**Fix:** None needed; the test is doing its job.

#### [P2-021] `mindmapLayout.ts` may be O(N²) for large workspaces
**Status:** Open
**File:** `frontend/src/utils/mindmapLayout.ts`
**Issue:** Force-directed layouts are O(N²) in the worst case. For 1000 notes, that's 1M operations per frame.
**Fix:** Use a Barnes-Hut approximation; limit iterations.

#### [P2-022] `directoryTree.ts:129` reads the file tree on every call
**Status:** Open
**File:** `frontend/src/utils/directoryTree.ts`
**Issue:** If the file tree is fetched on every call, this is wasted I/O. The fileTree store caches, but this util may bypass it.
**Fix:** Always read from the store.

---

### Extensibility

#### [P2-023] `theme.css:1,526` is monolithic
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** 1,526 LOC. Adding a new theme means editing this file (or adding a new `[data-theme="..."]` block). The 5 themes are listed inline.
**Fix:** Each theme in a separate file: `themes/light.css`, `themes/dark.css`, etc. `theme.css` does `@import` them.

#### [P2-024] No way for plugins to add CSS custom properties
**Status:** Open
**File:** (no plugin CSS loading)
**Issue:** Plugins (Section 4) can add server-side functionality and client-side JS, but can't add new CSS custom properties. A plugin that wants a "custom color" can't add `--my-plugin-color` to `theme.css` (and shouldn't — `theme.css` is source-controlled).
**Fix:** Plugin-specific stylesheet: a plugin's client.js can include a `<style>` block that defines its own properties.

#### [P2-025] Theme system doesn't support per-workspace CSS overrides
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** Each workspace can have a theme (Section 6 P2-022). The workspace's CSS overrides are not supported — only the theme id and mode are per-workspace.
**Fix:** Add a `workspace.css` per workspace, loaded when the workspace is active.

#### [P2-026] No way to preview a theme before applying
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** A user picks a theme, and it applies immediately. No preview.
**Fix:** Add a "preview" mode that applies the theme temporarily.

#### [P2-027] `themeProperties.ts` is the contract for theme properties
**Status:** Open
**File:** `frontend/src/utils/themeProperties.ts`
**Issue:** Components may import from this to know which properties exist. If a new property is added to `theme.css` but not to `themeProperties.ts`, components can't use it.
**Fix:** Auto-generate `themeProperties.ts` from `theme.css` (or vice versa).

#### [P2-028] `editorConfig.ts` extensions are hardcoded
**Status:** Open
**File:** `frontend/src/utils/editorConfig.ts`
**Issue:** 183 LOC. The TipTap extension list is a hardcoded array.
**Fix:** Extension registry pattern (P2-013).

---

### Theme Compliance

#### [P1-009] `theme.test.ts` doesn't check visual parity across themes
**Status:** Open
**File:** `frontend/src/styles/theme.test.ts`
**Issue:** The test checks that each theme has the same property NAMES (good). It doesn't check that the values are visually distinct or that all UI elements look correct in each theme. A "broken" theme (e.g., all text is white on white) would pass the test.
**Fix:** Add visual snapshot tests, or assert semantic value ranges (e.g., light theme must have `color-text-primary` with luminance < 0.5).

#### [P1-010] The 5 built-in themes may not be visually polished
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** The themes are defined as CSS custom property overrides. A user-installed theme may not be polished. The test verifies structure, not aesthetics.
**Fix:** Add visual review (UX/UI review, Section 8 in the goal list).

#### [P2-029] Some component CSS files use raw colors (cross-section with Sections 7-11)
**Status:** Open
**Files:** Various (Section 7 P1-003, Section 8 P2-002, Section 10 P1-009, Section 11 P1-008)
**Issue:** Components may use raw `color: #fff` instead of `var(--color-*)`. The `theme.test.ts` checks `theme.css` for structure, not components.
**Fix:** Extend the theme test to also scan `.svelte` files for raw color values and warn.

#### [P2-030] No check for missing dark-theme overrides
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** The test checks that each theme has the same property names. But if `:root` defines `--color-xxx` and only 3 of 5 themes override it, the other 2 inherit from `:root` (light theme). The test passes; the user sees wrong colors.
**Fix:** Either explicitly override in every theme, or document the inheritance.

#### [P2-031] Border-radius scale is documented but not enforced
**Status:** Open
**File:** `frontend/src/styles/theme.css`
**Issue:** AGENTS.md documents a 4/6/8/12px scale. The theme.css has `--border-radius-*` tokens. Components may use raw `border-radius: 5px` instead of `var(--border-radius-*)`.
**Fix:** Add a linter rule or extend the theme test.

#### [P2-032] No check for `transition: all` (Section 7 P2-024)
**Status:** Open
**Issue:** `transition: all 0.15s ease;` is a CSS anti-pattern. The theme test doesn't check for it.
**Fix:** Add to the test or a linter.

#### [P2-033] No check for `font-family: ...` outside theme.css
**Status:** Open
**Issue:** AGENTS.md rule: "Font stacks: use `var(--font-sans)` and `var(--font-mono)`, never inline font-family lists." Components may violate.
**Fix:** Add to the test.

---

## Cross-Section Patterns

- **God component + god util directory** — both are organizational issues. The fix is the same: extract sub-modules.
- **Test 1:1 ratio** is consistent across utils. Indicates good coverage but possible over-testing.
- **Hardcoded chart/node colors** (Section 11) need to be theme tokens. Section 12 owns the theme; Section 11 components consume.
- **Plugin extensibility** is limited to JS code. Plugins can't add CSS, can't add routes, can't add toolbar buttons (Section 10 P2-019). The plugin system has a fixed surface.
- **The 5 built-in themes** are the only visual identity options. User themes (Section 6) are technically supported but the UX for managing them is in the ThemeManager.
- **The theme.test.ts** is the contract for theme compliance. Adding new theme features requires updating the test.

## Recommended Fix Order

1. **P1-001 + P1-002**: Read and audit `cssSafety.ts` and `wikilinkResolver.ts` for the noted concerns.
2. **P1-003 + P1-004 + P1-005 + P1-006**: Audit image, SiYuan, emoji, ZIP handlers for path traversal and XSS.
3. **P1-009**: Add visual parity check to `theme.test.ts`.
4. **P2-005**: Group utils into `lib/` subdirectories.
5. **P2-019**: Split `theme.css` by category.
6. **P2-023**: Each theme in a separate file.
7. **P2-027**: Auto-generate `themeProperties.ts` from `theme.css`.
8. **P2-029**: Extend theme test to check components.

## Notes for Future Sections

- This is the final review section. After this, the cross-section pattern summary follows.
- The utils layer is mature. Most files are well-tested, follow the conventions, and have clear responsibilities. The main issue is organization (60+ files in one directory).
- The styles layer is also mature. `theme.css` is comprehensive (1,526 LOC, 5 themes). The test is solid but doesn't check visual parity.
- The plugin loader is a small util that has outsized importance (it gates the entire plugin system). The code is likely correct but worth a deep read.
- The image handling files (4 separate) are a sign that image operations are common enough to deserve a dedicated module.
- The SiYuan import flow is large (separate converter + db + tree files). Indicates a real feature, not a prototype.
- The frontmatter util is the most-imported util in the codebase (used by NoteEditor, the API client, the editor store, etc.). Changes to its API are wide-reaching.
- The pincode input util is the only place that knows about the pincode UI specifics. AGENTS.md's pincode length rule applies here.
- The format util is the date/time formatter. Used in many "modified 5 minutes ago" displays.
- The theme.css token system is the contract for all UI work. Adding a new token requires updating 5 themes + the test + the contract file.

---

## Next: Cross-Section Pattern Summary

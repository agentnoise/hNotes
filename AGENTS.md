# hnotes Project Rules

Rules that OpenCode agents must follow when working on this project. These are always in context and apply to all skills.

## Documentation Context Files

The project keeps three hand-maintained context files that are meant to be the **first thing you read** when starting work in a given area, and the **last thing you update** when your changes invalidate something they claim:

| File | Scope |
|------|-------|
| `context.md` | Project root — phases shipped, tech stack, version, repo layout. |
| `frontend/context.md` | Frontend — directory purposes, full Store/API/Hook/Utility import map, state-management bullets, component conventions, test setup. |
| `backend/context.md` | Backend — Rust deps, module layout, storage/tag-index/API-surface notes, error/logging conventions, architecture boundaries. |

### Read Before Starting

Before editing files under `frontend/src/`, `src/` (backend), or `documentation/`, **read the relevant context.md first.** Quote-or-paraphrase the section that applies in your first user-facing message so the user knows you grounded yourself. If the user's request contradicts something in the doc, surface the contradiction *before* coding — the doc might be stale, or the request might miss prior context.

### Feature Guides Live In hnotes

User-facing feature guides (how Today, Sources, query blocks, callouts… work) are notes in the live hnotes workspace, folder **`hnotes Docs/`**, with `hnotes Docs/Index.md` listing them by group. Those notes are the originals. `documentation/guides/` holds copies for readers on GitHub.

- **Never edit `documentation/guides/` by hand.** After changing a guide note, refresh the copies in the same commit: `python3 scripts/sync_guides.py <folder or .zip>`, with the `hnotes Docs` folder exported from the app (Export as ZIP) or the notes read over MCP and saved as `.md` files.
- The repo is public: keep addresses, names and other private details out of the guides.
- When a feature ships or changes, write or update its guide in `hnotes Docs/` **through the hnotes MCP tools** (`create_note`, `edit_note`, `append_to_note`), and add new guides to the Index. Read a note before editing it.
- The rest of `documentation/` is developer docs: API references (`api.md`, `databases_api.md`, `search_api.md`, `batch_operations_api.md`, `import_api.md`), deployment and builds, `modules.md`, `rate_limiting.md`, `security_utilities.md`, and frontend internals (`settings_modal.md`, `in_app_modals.md`, `url_routing.md`). New endpoints still go in `api.md`.
- Refer to a guide from code docs by its note name, e.g. "Sources" in hnotes Docs, not by a file path.

### Update On The Same Commit

If your change invalidates a claim in a context.md (renamed/removed/added export, new directory, dropped feature, changed signature, new API endpoint, schema change), **update the doc in the same commit as the code change.** Triggers — non-exhaustive:

- Add or remove a file in `src/stores/`, `src/api/`, `src/utils/`, `src/hooks/`, `src/constants/`, or `src/components/<subdir>/` (frontend) — update the corresponding inventory in `frontend/context.md`.
- Add or remove a Rust dependency, a module in `src/`, or an HTTP endpoint — update `backend/context.md` (Key Crates / Module Layout / API Surface).
- Change the published `SaveStatus` / `AppView` / `WikilinkItemKind` / similar central types — update the State Management bullet that names them.
- Bump backend or frontend version (you do this on every change per the rule below) — also bump the `**Current Version**:` line in the relevant context.md.

If a context.md claim is already wrong before your change, **don't silently work around it.** Either fix it as part of your PR, or flag it to the user — never read a doc claim and act on it without verifying.

### Don't Trust Counts, Verify Files

Numeric inventories (e.g. "52 stores", "957 backend tests") in context.md rot fast and are *unreliable* as authoritative numbers — they're recorded as orientation hints, not as guarantees. When the *exact count* matters, derive it from disk (`ls`, `find`, `grep -c`). Same for export lists: the import map is a useful starting point but should be verified against the source if you're about to write an import you're not 100% sure about.

### Self-Check on Stale Doc Claims

If you spot a context.md claim that contradicts current code (any of: file path that doesn't exist, function name not exported, count off by more than 5%, behavior described differently than the code does it), the doc is **buggy** and the bug is yours to fix or surface in the same PR. The earlier rule "never read a doc claim and act on it without verifying" is the prevention; this rule is the cleanup. See `feedback_verify_context_docs` in agent memory for the history.

## Plugins Live In Their Own Repo

The five default plugins and the store tooling are in the public repo `agentnoise/hnotes-plugins`, checked out at `../hnotes_plugins`, not here. This repo keeps `plugin-sdk/` (the SDK's main copy) and `test-plugin/`. After changing `plugin-sdk/`, sync it to that repo: see "Plugin Store Repo" in `context.md`.

## Verification Rules

### Incremental Verification (MANDATORY)

After **every logical batch of edits** (not just at the end of a phase), run the appropriate verification:

**Frontend:**
```bash
cd frontend && npx svelte-check --threshold error
cd frontend && npx vitest run
```

**Backend:**
```bash
cargo test --all
cargo clippy -- -D warnings
```

Do NOT accumulate multiple batches of changes before verifying. Catch errors early when the context of what you just changed is fresh in mind.

### Pre-Commit Verification

Before committing, run both checks. Zero errors and zero test failures are required.

## Pre-Edit Rules

### Never Guess Import Paths

Before writing any `import { ... } from '...'` statement, **verify the exact module path** by reading the source file or grepping for the export. Common mistakes:

| Wrong | Correct |
|-------|---------|
| `@stores/selection.svelte` | `@stores/selectedNote.svelte` |
| `@api/notes` | `@stores/fileTree.svelte` |
| `@stores/theme` (direct state) | `@stores/theme.svelte.ts` (getter functions) |

### Never Remove Without Grepping

Before removing an import, variable, function, or CSS class, grep the entire `frontend/src/` or `src/` directory for remaining references. Never assume something is unused without verification.

### Re-Read After Multi-Edits

When a file has been edited multiple times in the same session (especially with overlapping edit ranges), re-read the file to confirm no duplicate lines, duplicated import blocks, or merge artifacts were introduced.

## CSS & Theming Rules

### Always Update Both Themes

When adding a CSS custom property to `:root`, **always add the matching override to `[data-theme="dark"]`**. The project has a theme test (`frontend/src/styles/theme.test.ts`) that verifies every light-theme property has a dark override — it will fail if you forget.

### Use Theme Tokens, Not Hardcoded Values

- Font stacks: use `var(--font-sans)` and `var(--font-mono)`, never inline font-family lists.
- Colors: use `var(--color-*)` tokens, never raw hex or rgba values.
- Banner overlays: use `var(--color-banner-overlay)` and `var(--color-banner-cta-bg)`.
- Shadows: use `var(--shadow-*)` tokens.
- Shared component classes: use `.modal-title`, `.btn-confirm`, `.btn-cancel`, `.btn-danger`, `.click-overlay`, etc. from `theme.css` instead of duplicating styles in components.

### Border Radius Scale

The project uses a consistent border-radius scale. Documented in `theme.css`:
- 4px — small buttons in tight spaces (toolbar, action bar)
- 6px — standard buttons, dropdown menus, inputs
- 8px — floating menus, search dropdowns
- 12px — modals, major containers

## Svelte 5 Rules

### Store Pattern

- Store files use `.svelte.ts` suffix.
- Exports are getter functions and action functions — never export `$state` directly.
- For shared modal/state orchestration, use dedicated stores (e.g., `createItemModal.svelte.ts`, `wikilinkCreate.svelte.ts`).
- The `createFloatingMenuStore<T>()` factory in `floatingMenu.svelte.ts` is the pattern for any new floating menu state.

### Component Style Scoping

- Svelte scoped styles (in `<style>` blocks) add a hash class for specificity, making them higher-priority than global `theme.css` rules.
- When extracting shared CSS to `theme.css`, remove the duplicated scoped styles from components.
- Shared component classes in `theme.css` (`.modal-*`, `.btn-*`, `.dropdown-*`, `.click-overlay`, `.prose` table styles) are global and work without scoping.

### Effect Ordering

Svelte 5 `$effect` blocks may fire before parent `$effect`s settle their state. Guard editor/viewer mounting against stale path or null content (e.g. don't read viewer state until its load promise resolves, don't bind a TipTap editor against the wrong path).

## Backend Architecture Rules

### Layer Boundaries

- **API handlers** handle HTTP concerns (extracting params, status codes, response formatting). They delegate business logic to the storage layer.
- **Storage layer** owns path resolution, validation, and filesystem operations. API handlers should not construct paths or resolve roots directly — use `StorageEngine::resolve_root()` or `resolve_effective_root()`.
- **Helpers** (`api/helpers.rs`, `storage/helpers.rs`, `storage/path_util.rs`) contain shared utilities. Before creating a new helper, check these files for an existing one.

### Atomic Operations

- Always prefer atomic primitives: `create_new(true)`, `atomic_write_json`, `rename_exclusive`.
- Never use check-then-act patterns for filesystem operations without atomic guarantees. The TOCTOU window is real.
- When persisting data, write to a temp file then rename to the target (atomic_write_json pattern).

### Error Handling

- Use `AppError::user(err, message)` for 4xx errors with safe user-facing messages.
- Use `AppError::new(err)` for 5xx errors — never leak internal details to the client.
- The `blocking()` free function in `api/state.rs` replaces `spawn_blocking+map_error` boilerplate. Use it for all blocking operations.

### Security

- Validate all user-provided paths with `validate_path()` or `sanitize_path()`.
- Use `percent_encoding::utf8_percent_encode` for URL path segments — never hand-roll encoding.
- CORS origins are config-driven via `cors_origins` in `config.yaml`. Default `["*"]` allows all.

## Frontend API & Data Rules

### API Client

- All backend calls go through `@api/client.ts` using the `request<T>()` wrapper.
- `createNewNote` and `createNewFolder` live in `@stores/fileTree.svelte`, not `@api/notes` (which doesn't exist).
- Always use `cache: 'no-store'` in API requests to prevent stale data.

### Frontmatter Handling

- Always use `stripFrontmatter()` from `@utils/frontmatter.ts` — never use `indexOf('---')` or regex to strip frontmatter.
- Banner path extraction uses exact key matching: `banner:` (with colon), not substring search.
- `findFrontmatterBounds()` uses `trimStart()` on the closing delimiter for Rust parity.

### Path Encoding

- Use `getAssetUrl()` from `@utils/assetUrls.ts` for banner/asset URLs.
- Path parameters use split-map-join encoding: split on `/`, encode each segment individually with `encodeURIComponent`, rejoin. This preserves `/` separators.
- URL construction for wikilinks respects this encoding.

### localStorage Safety

- Use `safeSetItem()` and `safeGetItem()` from `@utils/storage.ts` for all localStorage access — they handle the Safari private-mode quota exception.
- Never use `localStorage.setItem` or `localStorage.getItem` directly.

### Settings Live In The Workspace

- Anything the user creates or configures is saved **per workspace** via `@stores/workspaceConfig.svelte` (`<root>/.hnotes/config/<name>.json`, git-tracked): register a binding with `registerConfigBinding({ name, apply, readLegacy })` and write with `setConfigDoc`.
- localStorage is only for per-device UI state (theme, panel widths, active workspace, last Settings section). Never add new localStorage persistence for user-authored settings.

### Security

- Use `isSafeLinkUrl()` or `isSafeHrefUrl()` from `@utils/urlSafety.ts` to reject `javascript:`, `data:`, `vbscript:` URIs.
- Wikilink marks with empty targets render as `<span>` (not `<a>`), preventing empty-anchor navigation.

## Version Bumping

After **any** code change to the backend or frontend, bump the version number:
- Backend: `Cargo.toml` `version` field
- Frontend: `package.json` `version` field

This is non-negotiable. The review skills check for version bumps.
---
round: 4
status: changes_requested
reviewed_version: 0.42.3
---

# Frontend Code Critique — Round 4 (§53 Task Aggregation Phase 2)

## Summary

Round 4 reviews §53 Phase 2 on branch `goal-53-task-aggregation-phase-2` (commits 17c98ec → 2360974), the first §53-related frontend review since round 3 approved the §49 App.svelte refactor at v0.27.0. The change ships two independent pieces: (2a + 2a-bis) a generic "go to source" affordance in `QueryEmbed.svelte` plus a one-shot `pendingScroll` store consumed by `NoteEditor.svelte` after the doc loads, with the line→ProseMirror-position mapping extracted into the pure `@utils/lineScroll.ts`; and (2b) a four-command `/tasks-*` starter-query slash family in `@utils/slashCommandItems.ts`.

The store/utility extraction is clean and well-tested (31 new tests across `lineScroll.test.ts`, `pendingScroll.test.ts`, `QueryEmbed.test.ts`; 2758/2758 pass, 0 svelte-check errors). Version bumped 0.27.0 → 0.42.3, `frontend/context.md` updated (53 stores, lineScroll + pendingScroll import-map rows, SLASH_COMMANDS 33), `documentation/tasks.md` and `requirements.md` §53 status block updated.

Two blockers remain. The `/tasks-chart` template generates SQL the backend always rejects (`Unknown column(s) in [brackets]: done` — `buildChartSQL` emits `FROM data` + `[done]`, but the tasks sidecar's table is `tasks` and its `_hnotesdb_columns` is empty), so the spec's "verify this renders" chart example does not render as shipped. And the NoteEditor pending-scroll branch places the cursor but does not actually scroll it into view: `setTextSelection` carries no `scrollIntoView`, and the manual `querySelector('.ProseMirror-selectednode, .ProseMirror-selection')` finds nothing for a *text* selection (`.ProseMirror-selection` is not a real ProseMirror class; `.ProseMirror-selectednode` only applies to node selections). These are addressed in the items below.

## Items

### [P1-001] `/tasks-chart` template produces SQL the backend rejects
**Priority:** P1 (blocker)
**Location:** `frontend/src/utils/slashCommandItems.ts:416-438` (the `tasks-chart` item); root cause `frontend/src/utils/queryConfig.ts:237-253` (`buildChartSQL`)
**Issue:** The `/tasks-chart` starter inserts:
```
from: $tasks
view: chart
chart: pie
x: done
y: count
```
With no `sql:` line, `parseQueryFence` succeeds and `buildQuerySQL` dispatches to `buildChartSQL`, which for a database source emits:
```sql
SELECT [done] AS "done", COUNT(*) AS "count" FROM data GROUP BY [done]
```
Two things break this against the tasks sidecar (`<root>/.hnotes/tasks.hnotesdb`):

1. **`FROM data` targets the wrong table.** The sidecar's user-facing table is `tasks` (per `src/tasks/storage.rs:27`); `data` is the empty standard `_hnotesdb_*` table. So even if the bracket resolved, the query would return zero rows.
2. **`[done]` cannot resolve.** `query_database` → `resolve_sql` (`src/databases/query.rs:369-384`) rewrites `[Name]` identifiers against the `name → col_id` map built from `_hnotesdb_columns`. The tasks sidecar's `_hnotesdb_columns` is **present-but-empty** (it's a fixed-schema system table, not a user-shaped database — see `requirements.md` §53 status block). With no `done` logical column registered, `resolve_sql` returns `Err("Unknown column(s) in [brackets]: done")`, and `post_query` surfaces that as a 4xx. The frontend `QueryEmbed.svelte` then renders `query: Unknown column(s) in [brackets]: done` instead of a chart.

The spec explicitly requires this to work — §53 Phase 2b: *"a `view: chart` query proving the §67 chart path works over the sidecar … verify this renders"* (requirements.md:519). As shipped it does not render. No test exercises the generated SQL against the sidecar (`queryConfig.test.ts:86-89` only asserts the *frontend* SQL string shape, not that the backend accepts it), so the failure is invisible to CI.

**Suggested fix:** Give the template a `sql:` escape hatch that targets the real `tasks` table with bare (unbracketed) columns, and keep `view: chart` + the `x:`/`y:` lines so the renderer still picks up the column names:
```
from: $tasks
sql: SELECT done, COUNT(*) AS count FROM tasks GROUP BY done
view: chart
chart: pie
x: done
y: count
```
`buildQuerySQL` checks `config.rawSql` *before* the `view === 'chart'` branch (`queryConfig.ts:256`), so the raw SQL wins and `analyze_select` runs it verbatim against the sidecar (the `tasks` table exists; bare `done`/`COUNT(*)` need no `[_hnotesdb_columns]` resolution). Add a backend integration test mirroring `src/api/tests.rs:9460` that posts this SQL via `$tasks` and asserts a 2-row `{done,count}` result, so the chart path is actually covered end-to-end. Alternatively (larger), teach `buildChartSQL` to target `tasks` instead of `data` when `from === '$tasks'` — but the `sql:`-override is the smaller, spec-faithful fix.

### [P1-002] Pending-scroll cursor is placed but not scrolled into view
**Priority:** P1 (blocker)
**Location:** `frontend/src/components/NoteEditor.svelte:332-357` (the pending-scroll branch of the editor-creation `$effect`)
**Issue:** After computing `targetPos` from the pending line, the code does:
```js
newEditor.commands.setTextSelection(clamped);  // sets selection, NO scrollIntoView
newEditor.commands.focus();                     // focuses; its own scrollIntoView targets the PRE-selection position
requestAnimationFrame(() => {
  const selEl = scrollEl.querySelector('.ProseMirror-selectednode, .ProseMirror-selection');
  if (selEl) selEl.scrollIntoView({ block: 'center' });
});
```
This does not scroll to the new cursor position for the common (text-selection) case:

- `setTextSelection` (`@tiptap/core` `setTextSelection`) calls `tr.setSelection(selection)` with **no** `tr.scrollIntoView()` — confirmed in `node_modules/@tiptap/core/dist/index.js:2628-2640`. So the selection transaction does not request a scroll.
- The preceding `focus()` defaults `scrollIntoView: true` and calls `editor.commands.scrollIntoView()` internally, but it runs *before* `setTextSelection` changes the selection, so ProseMirror scrolls to wherever the cursor was before the line jump (typically doc start on a freshly-loaded note), not to the target line.
- The fallback `querySelector('.ProseMirror-selectednode, .ProseMirror-selection')` never matches a text selection: `.ProseMirror-selectednode` is added only to a *node* selection's DOM (`prosemirror-view/dist/index.js:1491`), and `.ProseMirror-selection` is **not a class ProseMirror emits at all** (the real selection-hiding class is `.ProseMirror-hideselection`, applied to the editor root, not the selection). So `selEl` is `null` and `scrollIntoView` is never called.

Net effect: the cursor lands on the target line, but the viewport stays wherever `focus()` left it. For a long note where the target line is off-screen, the user clicks a task row, the note opens, and nothing visibly scrolls — defeating the "scroll to source" half of the feature.

**Suggested fix:** Use ProseMirror/TipTap's own scroll primitive, which dispatches a transaction flagged for `view` to scroll the *current* selection into view. Replace the manual `querySelector` block with a chained command:
```js
newEditor
  .chain()
  .setTextSelection(clamped)
  .scrollIntoView()
  .run();
```
(or `newEditor.commands.setTextSelection(clamped); newEditor.commands.scrollIntoView();`). Drop the inner `requestAnimationFrame` + `querySelector` entirely. `scrollIntoView()` is a built-in TipTap command (`@tiptap/core` `scrollIntoView` → `tr.scrollIntoView()`, `node_modules/@tiptap/core/dist/index.js:1154`) and is the canonical, selection-aware mechanism — no DOM-class guessing. Keep `newEditor.commands.focus()` first if you want the editor focused; the order `focus() → setTextSelection().scrollIntoView()` is fine.

### [P2-001] Go-to-source on the already-active note is a no-op (pending scroll leaks)
**Priority:** P2 (should fix)
**Location:** `frontend/src/components/QueryEmbed.svelte:139-151` (`openRow` → `openTab`); `frontend/src/App.svelte:135-160` (activeTab→loadNote guard); `frontend/src/components/NoteEditor.svelte:310-388` (editor-creation effect)
**Issue:** When the user clicks a query row whose `path` is the **currently-active note tab**, `openTab(path)` sets `activeTab = path` (a no-op since it equals the current value), and App.svelte's activeTab `$effect` early-returns on `active === previousActiveTab` (line 136) — so `loadNote` is not re-invoked, the noteViewer store doesn't transition through loading, and NoteEditor's editor-creation `$effect` (guarded on `!isLoading && vPath === path && !hasEditor`) does not re-fire because the editor already exists. Consequently `consumePendingScroll(path)` is never called: the cursor doesn't move to the target line, and the `{path, line}` entry lingers in the `pendingScroll` store indefinitely (path-scoping means it can't poison a *different* note, but it will fire the next time this same note is loaded fresh — e.g. after a tab switch away and back — landing the cursor on a line the user no longer expects).

The spec's "go to source" affordance is generic and implicitly covers the re-click-on-current-note case; the current implementation only handles "open a *different* note."

**Suggested fix:** In `openRow`, after `openTab(path)`, if the path is already active and a line was recorded, drive the scroll directly rather than via the deferred consume path — e.g. expose a `NoteEditor`-level imperative `scrollToLine(path, line)` (or have `QueryEmbed`/a small orchestration call `mapLineToEditorPos` against the live editor instance) and invoke it when the tab is already active. Alternatively, broaden the editor-creation effect (or add a sibling `$effect`) to also consume a pending scroll when the editor is already mounted for the matching path. Either way, the pending entry must be consumed on every successful navigation, including same-tab re-clicks. At minimum, clear the pending entry when the target is the active tab to avoid the latent surprise scroll on next reload.

### [P2-002] `frontmatterLineCount` under-counts when the closing `---` has no trailing newline
**Priority:** P2 (should fix)
**Location:** `frontend/src/utils/lineScroll.ts:33-37` (as invoked from `frontend/src/components/NoteEditor.svelte:100-105`)
**Issue:** `NoteEditor.frontmatterLineCount` slices `content.slice(0, bounds.bodyStart)` and counts `split('\n').length - 1`. `findFrontmatterBounds` sets `bodyStart` to skip the newline after the closing `---` when one exists (`frontmatter.ts:67-76`), so for `---\ntitle: Hi\n---\n` the slice is `---\ntitle: Hi\n---\n` → 4 parts → 3 lines (correct: opening, key, closing). But for `---\ntitle: Hi\n---` (no trailing `\n`), `bodyStart` lands at `trimmed.length` and the slice is the whole string → 3 parts → 2 lines, **one short** of the true 3-line frontmatter. The resulting `bodyLine = sourceLine - 2` then overshoots, placing the cursor one block too low.

Notes are normally saved with a trailing newline (so this is rare), but the §53 task extractor's `line_number` is derived from `content.lines()` which counts the closing `---` regardless of trailing newline, so the off-by-one would silently mis-place the cursor on any note whose frontmatter lacks a final newline.

**Suggested fix:** Make `frontmatterLineCount` robust to the no-trailing-newline case — e.g. count via the bounds directly: `frontmatterLineCount = number of '\n' in content[0..afterClose] + 1` (the `+1` accounts for the opening `---` line, and `afterClose` excludes the trailing newline so it isn't double-counted). Add a `lineScroll.test.ts` case for a no-trailing-newline frontmatter (or, simpler, have `NoteEditor.frontmatterLineCount` call `frontmatterLineCount` on `content.slice(0, bounds.afterClose)` rather than `bodyStart`, since `afterClose` is the position right past `---` and is newline-agnostic). Verify against the §53 extractor's 1-based line numbering.

### [P3-001] Root `context.md` version line is stale
**Priority:** P3 (nice to have)
**Location:** `context.md:5`
**Issue:** The root project context still reads "Currently at **v0.28.1** (backend) / **v0.27.21** (frontend)." The frontend is now at **v0.42.3** (this PR's `package.json` + `frontend/context.md`). The line was already stale before this PR (the §53 diff only touches the §53 future-work sentence and a whitespace fix on the tech-stack row), so it isn't a regression introduced here, but per `AGENTS.md` ("Self-Check on Stale Doc Claims") a context.md claim that contradicts current code should be fixed or surfaced in the same PR. Flagging here so it gets corrected on the next pass through the root doc.
**Suggested fix:** Update `context.md:5` to the current backend/frontend versions (derive from `Cargo.toml` and `frontend/package.json`), or at least bump the frontend half to v0.42.3.

### [P3-002] Table-view go-to-source rows are mouse-only (pre-existing a11y gap, widened by this PR)
**Priority:** P3 (nice to have)
**Location:** `frontend/src/components/QueryEmbed.svelte:215` (`<tr class:clickable={hasPath} onclick=...>`)
**Issue:** The table view renders clickable rows as `<tr class:clickable onclick={...}>` with no `tabindex`, `role`, or keyboard handler — keyboard users can't activate go-to-source from the table view. The list and board views correctly use `<button>` elements (lines 186, 200), so they're keyboard-accessible. This pattern is **pre-existing** on master (master already had `<tr class:clickable={pathIndex >= 0} onclick=...>` for the notes source), so it isn't a regression — but this PR generalizes the clickable surface (`pathIndex >= 0` → `hasPath`, covering database-source visible-`path` rows too), meaning more rows are now reachable by mouse and not by keyboard. Worth a P3 carry-over so the next QueryEmbed pass makes the table row keyboard-activatable (e.g. `tabindex="0"` + `onkeydown` Enter/Space → `openRow`, with `role="button"` and an `aria-label`).
**Suggested fix:** Add `tabindex={hasPath ? 0 : undefined}`, `role="link"`, and an `onkeydown` (Enter/Space → `openRow(row)`) to the clickable `<tr>`, mirroring the list/board `<button>` affordance.

## Non-Issues (Verified Clean)

These were considered and found correctly handled — listed for the record so the next reviewer doesn't re-raise them:

- **`pendingScroll` one-shot + path-scoped semantics**: `consumePendingScroll(path)` only consumes on exact path match and leaves non-matching entries intact (`pendingScroll.svelte.ts:38-45`); `setPendingScroll` overwrites any prior target. Covered by 8 tests in `pendingScroll.test.ts`. A stale entry cannot hijack a different note.
- **`line_number` coercion + invalid handling**: `openRow` tolerates stringified integers via `parseInt` and guards `Number.isFinite(line) && line > 0`, so `0`, `NaN`, and negative lines don't set a pending scroll (the note still opens). Covered by `QueryEmbed.test.ts:187-214`.
- **Case-insensitive `path`/`line_number` matching**: `colIndexCI` matches case-insensitively for the visible `path`/`line_number` columns, while the notes-source hidden `_path` uses exact `colIndex` (so a database-source column literally named `_path` wouldn't be mistaken for the notes plumbing). Tested at `QueryEmbed.test.ts:118-124`.
- **OCC timestamp propagation**: §53 doesn't touch `noteEditor.svelte.ts` or `startEditing`; the editor-creation effect still calls `startEditing(path, content, getViewerModified())` (`NoteEditor.svelte:320`) reading the viewer's current `modified`, not a stale value. Unchanged from round 3.
- **Svelte 5 effect ordering**: The editor-creation `$effect` retains the `vPath === path` guard (`NoteEditor.svelte:317`) from Bug 11/v0.5.3, so a stale viewer path can't bind a new editor against the wrong note. The pending-scroll consume reads `path` (the selected path) and is guarded by the same `vPath === path` precondition, so it only fires for the correctly-loaded note.
- **Pure-logic extraction**: `lineToEditorPos`/`frontmatterLineCount` are in `@utils/lineScroll.ts` with no Svelte/ProseMirror imports (`BlockText[]` is the only input), enabling the 11 unit tests to run without a live editor. `NoteEditor.mapLineToEditorPos` is a thin adapter that walks `doc.forEach` and delegates — the right seam.
- **Test coverage of changed code**: `lineScroll.test.ts` (11), `pendingScroll.test.ts` (8), `QueryEmbed.test.ts` (12, including case-insensitivity, coercion, empty-path, end-to-end consume) all pass; `slashCommandItems.test.ts` bumped to 33 with a dedicated `/tasks-*` family block (lines 78-91). The only coverage gap is the chart SQL against the backend (see P1-001).
- **Minimum-dependency philosophy**: No new runtime deps. `pendingScroll` is a 55-line `.svelte.ts` store following the existing getter/action pattern; `lineScroll` is 67 lines of pure TS. Both fit the existing import map conventions.
- **Doc sync**: `frontend/context.md` (53 stores, lineScroll + pendingScroll rows, SLASH_COMMANDS 33, §53 bullet updated, version 0.42.3), `documentation/tasks.md` (starter-templates table + go-to-source section), and `requirements.md` §53 status + phasing all match the implementation. The `SLASH_COMMANDS` count claim (33) is exact per `slashCommandItems.test.ts:18`.